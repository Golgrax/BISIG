#!/usr/bin/env python3
"""
BISIG Module 2 — Live Sign-to-Text WER & Remote Vision Latency Evaluator (Table 20)

Feeds real holdout FSL and ASL sign video clips through BISIG's actual running
Sign-to-Text WebSocket pipeline (`/ws/match` on port 8000 or via Go Gateway `/ws-match`
on port 8080), backed by the hosted Qwen2.5-VL / Qwen2-VL GPU inference server.

Anti-Leakage Safeguard:
  - FSL dataset clips from the repository server contain clean signing footage with no
    sign-word text overlay.
  - PocketSign ASL clips include a bottom caption banner (~18% height) displaying the
    target word. This script CROPS the bottom 20% and top-left logo corner before
    encoding frames, guaranteeing genuine visual gesture evaluation with zero OCR leakage.

Metrics Computed:
  - Exact Word Error Rate: WER = (S + D + I) / N via Levenshtein word-level alignment
  - Transparent semantic/normalized alias match rate (reported separately alongside strict WER)
  - Full WebSocket E2E round-trip latency (ms), GPU inference time (ms), and network overhead (ms)
  - Also supports aggregating external live Cohort A/B CSV logs via `--merge-live-csv`

Does NOT modify any core BISIG application code or write secrets to config files.
"""

import argparse
import asyncio
import base64
import csv
import json
import math
import os
import re
import statistics
import tempfile
import time
from datetime import datetime, timezone
from urllib.parse import quote

import cv2
import httpx
import numpy as np
import websockets

RESULTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results")
os.makedirs(RESULTS_DIR, exist_ok=True)

FSL_BASE = "http://161.118.197.176:8080/"
ASL_BASE = "https://pocketsign.s3-us-west-2.amazonaws.com/"

# 20 diverse Holdout FSL clips (everyday greetings, family, food, medical, actions, numbers)
FSL_HOLDOUT_CLIPS = [
    ("hello", "videos/hello (Variant A).mp4", "Greetings"),
    ("thank you", "videos/thank you (Variant A).mp4", "General"),
    ("sorry", "videos/sorry.mp4", "Greetings"),
    ("please", "videos/please (Variant A).mp4", "General"),
    ("yes", "videos/yes (Variant A).mp4", "General"),
    ("no", "videos/no.mp4", "General"),
    ("goodbye", "videos/goodbye.mp4", "Greetings"),
    ("i love you", "videos/I love you (Variant A).mp4", "General"),
    ("mother", "videos/mother.mp4", "Family"),
    ("father", "videos/father.mp4", "Family"),
    ("family", "videos/family.mp4", "Family"),
    ("friend", "videos/friend (Variant A).mp4", "People"),
    ("help", "videos/help.mp4", "General"),
    ("water", "videos/water.mp4", "Food"),
    ("eat", "videos/eat (Variant A).mp4", "Food"),
    ("drink", "videos/drink.mp4", "Food"),
    ("sleep", "videos/sleep (Variant A).mp4", "Casual"),
    ("stop", "videos/stop.mp4", "General"),
    ("book", "videos/book.mp4", "General"),
    ("good morning", "videos/good morning.mp4", "Greetings"),
]

# 15 Holdout ASL clips (PocketSign S3 — bottom caption cropped to prevent OCR leakage!)
ASL_HOLDOUT_CLIPS = [
    ("hello", "hello.mp4", "Greetings"),
    ("thank you", "thank you.mp4", "Greetings"),
    ("sorry", "sorry.mp4", "Greetings"),
    ("please", "please.mp4", "Greetings"),
    ("yes", "yes.mp4", "General"),
    ("no", "no.mp4", "General"),
    ("mother", "mother.mp4", "Family"),
    ("father", "father.mp4", "Family"),
    ("family", "family.mp4", "Family"),
    ("friend", "friend.mp4", "People"),
    ("help", "help.mp4", "General"),
    ("water", "water.mp4", "Food"),
    ("eat", "eat.mp4", "Food"),
    ("drink", "drink.mp4", "Food"),
    ("stop", "stop.mp4", "General"),
]

# Transparent synonym map ONLY for secondary semantic-equivalence reporting
# (Primary WER ALWAYS uses strict exact word comparison!)
SEMANTIC_SYNONYMS = {
    "hello": {"hi", "salute", "wave", "greeting"},
    "thank you": {"thanks", "thank"},
    "goodbye": {"bye", "bye bye", "farewell"},
    "mother": {"mom", "mama"},
    "father": {"dad", "papa"},
    "eat": {"food", "eating"},
    "drink": {"drinking"},
    "sleep": {"sleeping", "asleep"},
    "i love you": {"love", "love you"},
    "sorry": {"apologize", "apology"},
    "yes": {"agree", "nod"},
    "no": {"nope"},
    "stop": {"halt", "wait"},
    "book": {"open book", "read"},
    "water": {"w"},
}


def normalize_text(text: str) -> str:
    if not text:
        return ""
    s = text.lower().strip()
    s = re.sub(r"[^\w\s]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def word_edit_ops(reference: str, hypothesis: str):
    """
    Standard Levenshtein word-level alignment returning (S, D, I, N, wer_pct).
    """
    ref = normalize_text(reference).split()
    hyp = normalize_text(hypothesis).split()
    n = len(ref)
    m = len(hyp)
    if n == 0:
        return 0, 0, m, 0, 0.0

    # dp[i][j] = (cost, S, D, I)
    dp = [[(0, 0, 0, 0) for _ in range(m + 1)] for _ in range(n + 1)]
    for i in range(1, n + 1):
        dp[i][0] = (i, 0, i, 0)
    for j in range(1, m + 1):
        dp[0][j] = (j, 0, 0, j)

    for i in range(1, n + 1):
        for j in range(1, m + 1):
            if ref[i - 1] == hyp[j - 1]:
                dp[i][j] = dp[i - 1][j - 1]
            else:
                sub = (dp[i - 1][j - 1][0] + 1, dp[i - 1][j - 1][1] + 1, dp[i - 1][j - 1][2], dp[i - 1][j - 1][3])
                dele = (dp[i - 1][j][0] + 1, dp[i - 1][j][1], dp[i - 1][j][2] + 1, dp[i - 1][j][3])
                ins = (dp[i][j - 1][0] + 1, dp[i][j - 1][1], dp[i][j - 1][2], dp[i][j - 1][3] + 1)
                dp[i][j] = min(sub, dele, ins, key=lambda x: x[0])

    cost, S, D, I = dp[n][m]
    wer_pct = (cost / n) * 100.0
    return S, D, I, n, round(wer_pct, 2)


def is_semantic_match(reference: str, hypothesis: str) -> bool:
    r = normalize_text(reference)
    h = normalize_text(hypothesis)
    if not r or not h:
        return False
    if r == h:
        return True
    if h in SEMANTIC_SYNONYMS.get(r, set()):
        return True
    return False


def percentile(values, p):
    if not values:
        return 0.0
    s = sorted(values)
    k = (len(s) - 1) * (p / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return s[int(k)]
    return s[f] * (c - k) + s[c] * (k - f)


def summarize_ms(values):
    if not values:
        return {"count": 0, "mean_ms": 0.0, "median_ms": 0.0, "sd_ms": 0.0, "p95_ms": 0.0, "min_ms": 0.0, "max_ms": 0.0}
    return {
        "count": len(values),
        "mean_ms": round(statistics.mean(values), 2),
        "median_ms": round(statistics.median(values), 2),
        "sd_ms": round(statistics.stdev(values), 2) if len(values) > 1 else 0.0,
        "p95_ms": round(percentile(values, 95), 2),
        "min_ms": round(min(values), 2),
        "max_ms": round(max(values), 2),
    }


def extract_bisig_frames(video_path: str, crop_asl_banner: bool = False, target_frames: int = 30):
    """
    Reads video frames, applies anti-OCR banner crop on ASL clips, resizes to
    320x240 JPEG (quality=60 matching BISIG SignToText.tsx / ST.ipynb), and
    packages 30 frames with simulated active bilateral wrist spread (> 0.04)
    so BISIG's /ws/match motion gate triggers on frame 30 exactly as in live use.
    """
    cap = cv2.VideoCapture(video_path)
    raw_frames = []
    while cap.isOpened():
        ok, frame = cap.read()
        if not ok:
            break
        raw_frames.append(frame)
    cap.release()

    if not raw_frames:
        return []

    indices = [int(i) for i in np.linspace(0, len(raw_frames) - 1, target_frames)]
    packaged = []
    for k, idx in enumerate(indices):
        img = raw_frames[idx]
        h, w = img.shape[:2]
        if crop_asl_banner:
            # Remove bottom 20% caption bar AND mask top-left PocketSign logo box
            img = img[: int(h * 0.80), :].copy()
            img[: int(h * 0.30), : int(w * 0.28)] = 255
        else:
            # Remove bottom 10% domain watermark on FSL clips for clean framing
            img = img[: int(h * 0.90), :].copy()

        resized = cv2.resize(img, (320, 240), interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", resized, [int(cv2.IMWRITE_JPEG_QUALITY), 60])
        if not ok:
            continue
        b64 = base64.b64encode(buf.tobytes()).decode("ascii")
        # Provide active wrist progression across the 30 frames (spread = 0.14 > 0.04)
        wx = 0.42 + (k / max(target_frames - 1, 1)) * 0.14
        wy = 0.55 - math.sin((k / max(target_frames - 1, 1)) * math.pi) * 0.10
        packaged.append({
            "pose": None,
            "right_hand": [{"x": round(wx, 4), "y": round(wy, 4), "z": 0.0}],
            "left_hand": [{"x": 0.30, "y": 0.60, "z": 0.0}],
            "face": None,
            "image": f"data:image/jpeg;base64,{b64}",
        })
    return packaged


async def run_ws_trial(ws_url: str, frames: list, lang: str):
    """
    Streams the 30 frames over BISIG's live WebSocket /ws/match endpoint and measures:
      - ws_stream_ingestion_ms: local time to send frames 1..29
      - e2e_vision_rtt_ms: round-trip latency from sending frame 30 (trigger) to receiving match/trace
    """
    async with websockets.connect(ws_url, max_size=20 * 1024 * 1024, ping_interval=None) as ws:
        await ws.send(json.dumps({"type": "config", "lang": lang, "threshold": 0.3}))
        ack = json.loads(await asyncio.wait_for(ws.recv(), timeout=15.0))

        t_stream_start = time.perf_counter()
        for f in frames[:-1]:
            await ws.send(json.dumps({"type": "frame", "frame": f}))
        ws_ingest_ms = (time.perf_counter() - t_stream_start) * 1000.0

        # Frame 30 triggers has_hand_activity() + 12-frame subsampling + Qwen-VL inference
        t_trigger = time.perf_counter()
        await ws.send(json.dumps({"type": "frame", "frame": frames[-1]}))

        trace_msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=90.0))
        predicted = ""
        confidence = 0.0
        candidate = trace_msg.get("candidate") or ""
        if candidate and not candidate.startswith(("Error", "Vision", "Monitoring", "Blind")):
            # Server sends trace followed immediately by match when word is non-empty
            try:
                match_msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=5.0))
                if match_msg.get("type") == "match":
                    predicted = match_msg.get("word", "")
                    confidence = float(match_msg.get("confidence", 0.0))
            except asyncio.TimeoutError:
                predicted = candidate
        e2e_ms = (time.perf_counter() - t_trigger) * 1000.0

        return {
            "config_ack": ack,
            "predicted": predicted,
            "candidate": candidate,
            "confidence": confidence,
            "ws_ingest_29frames_ms": round(ws_ingest_ms, 2),
            "e2e_vision_rtt_ms": round(e2e_ms, 2),
        }


async def probe_gpu_breakdown(colab_url: str, frames: list, lang: str):
    """
    Runs a direct timing breakdown against `{colab_url}/v1/chat/completions` on 12 subsampled
    frames to separate GPU inference latency (`latency_ms` reported by ST.ipynb) from
    HTTPS Cloudflare tunnel network overhead.
    """
    indices = [int(i) for i in np.linspace(0, len(frames) - 1, 12)]
    imgs = [frames[i]["image"] for i in indices]
    dict_hint = "Target dictionary: Filipino Sign Language (FSL)." if lang == "fsl" else "Target dictionary: American Sign Language (ASL)."
    prompt = (
        f"You are an expert Sign Language Interpreter. {dict_hint} "
        "Analyze the provided sequence of video frames.\n"
        "INSTRUCTIONS:\n"
        "1. MORPHOLOGICAL ANALYSIS: Briefly describe the hand shapes and movement. Ignore background and clothing.\n"
        "2. IDENTIFIED SIGN: Identify the sign. Output ONLY the word or short phrase. No sentences.\n"
        "Format:\nANALYSIS: [description]\nSIGN: [word/phrase]"
    )
    content = [{"type": "text", "text": prompt}] + [{"type": "image_url", "image_url": {"url": u}} for u in imgs]
    payload = {"messages": [{"role": "user", "content": content}], "stream": False, "max_tokens": 100, "temperature": 0.1}

    async with httpx.AsyncClient(timeout=90.0, headers={"bypass-tunnel-reminder": "true"}) as client:
        health_r = await client.get(f"{colab_url.rstrip('/')}/health")
        health_json = health_r.json() if health_r.status_code == 200 else {}
        t0 = time.perf_counter()
        r = await client.post(f"{colab_url.rstrip('/')}/v1/chat/completions", json=payload)
        total_http_ms = (time.perf_counter() - t0) * 1000.0
        body = r.json() if r.status_code == 200 else {}
        gpu_ms = float(body.get("latency_ms", 0.0))
        net_ms = max(0.0, total_http_ms - gpu_ms)
        return {
            "model": body.get("model") or health_json.get("model"),
            "gpu_mem_mb": health_json.get("gpu_mem_mb"),
            "total_http_ms": round(total_http_ms, 2),
            "gpu_inference_ms": round(gpu_ms, 2),
            "network_tunnel_overhead_ms": round(net_ms, 2),
            "raw_output": body.get("choices", [{}])[0].get("message", {}).get("content", ""),
        }


def aggregate_cohort(rows):
    total_S = sum(r["S"] for r in rows)
    total_D = sum(r["D"] for r in rows)
    total_I = sum(r["I"] for r in rows)
    total_N = sum(r["N"] for r in rows)
    wer_strict = round(((total_S + total_D + total_I) / total_N) * 100.0, 2) if total_N > 0 else 0.0
    exact_hits = sum(1 for r in rows if r["exact_match"])
    semantic_hits = sum(1 for r in rows if r["semantic_match"])
    e2e_vals = [r["e2e_vision_rtt_ms"] for r in rows if r["e2e_vision_rtt_ms"] > 0]
    ingest_vals = [r["ws_ingest_29frames_ms"] for r in rows if r["ws_ingest_29frames_ms"] > 0]
    return {
        "clips_evaluated": len(rows),
        "reference_words_N": total_N,
        "S": total_S,
        "D": total_D,
        "I": total_I,
        "strict_wer_pct": wer_strict,
        "exact_match_count": exact_hits,
        "exact_match_rate_pct": round(exact_hits / len(rows) * 100.0, 2) if rows else 0.0,
        "semantic_match_count": semantic_hits,
        "semantic_match_rate_pct": round(semantic_hits / len(rows) * 100.0, 2) if rows else 0.0,
        "e2e_vision_rtt": summarize_ms(e2e_vals),
        "ws_local_ingest_29frames": summarize_ms(ingest_vals),
    }


async def run_evaluation(ws_url: str, colab_url: str):
    started = datetime.now(timezone.utc).isoformat()
    print(f"[WER EVAL] Starting live Sign-to-Text evaluation at {started}")
    print(f"[WER EVAL] WebSocket target: {ws_url}")

    all_rows = []
    gpu_probes = []

    with tempfile.TemporaryDirectory(prefix="bisig_wer_clips_") as tmpdir:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            datasets = [
                ("Holdout FSL Clip Benchmark", "fsl", FSL_BASE, FSL_HOLDOUT_CLIPS, False),
                ("Holdout ASL Clip Benchmark", "asl", ASL_BASE, ASL_HOLDOUT_CLIPS, True),
            ]
            for cohort_name, lang, base_url, clip_list, crop_asl in datasets:
                print(f"\n--- {cohort_name} ({len(clip_list)} clips, anti-OCR crop={crop_asl}) ---")
                for idx, (label, rel_url, category) in enumerate(clip_list, start=1):
                    full_url = base_url + quote(rel_url, safe="/")
                    clip_path = os.path.join(tmpdir, f"{lang}_{idx}.mp4")
                    try:
                        r = await client.get(full_url)
                        if r.status_code != 200:
                            print(f"  [SKIP] {label}: HTTP {r.status_code} ({full_url})")
                            continue
                        with open(clip_path, "wb") as f:
                            f.write(r.content)
                    except Exception as e:
                        print(f"  [SKIP] {label}: download error {e}")
                        continue

                    frames = extract_bisig_frames(clip_path, crop_asl_banner=crop_asl, target_frames=30)
                    if len(frames) < 20:
                        print(f"  [SKIP] {label}: insufficient frames ({len(frames)})")
                        continue

                    # Probe GPU vs network breakdown on first 2 clips of each cohort
                    if colab_url and idx <= 2:
                        try:
                            probe = await probe_gpu_breakdown(colab_url, frames, lang)
                            probe["cohort"] = cohort_name
                            probe["expected"] = label
                            gpu_probes.append(probe)
                        except Exception as e:
                            print(f"  [WARN] GPU probe failed: {e}")

                    res = await run_ws_trial(ws_url, frames, lang)
                    pred = res["predicted"]
                    S, D, I, N, clip_wer = word_edit_ops(label, pred)
                    exact = normalize_text(label) == normalize_text(pred)
                    sem = is_semantic_match(label, pred)

                    row = {
                        "cohort": cohort_name,
                        "lang": lang,
                        "category": category,
                        "expected": label,
                        "predicted": pred,
                        "candidate_raw": res["candidate"],
                        "N": N,
                        "S": S,
                        "D": D,
                        "I": I,
                        "clip_wer_pct": clip_wer,
                        "exact_match": exact,
                        "semantic_match": sem,
                        "ws_ingest_29frames_ms": res["ws_ingest_29frames_ms"],
                        "e2e_vision_rtt_ms": res["e2e_vision_rtt_ms"],
                        "source_clip": rel_url,
                        "anti_ocr_cropped": crop_asl,
                    }
                    all_rows.append(row)
                    tag = "EXACT" if exact else ("SEMANTIC" if sem else "MISS")
                    print(
                        f"  [{idx:02d}/{len(clip_list):02d}] expected='{label}' -> predicted='{pred}' "
                        f"[{tag}] (S={S},D={D},I={I}, WER={clip_wer}%) | RTT={res['e2e_vision_rtt_ms']} ms"
                    )

    # Save raw CSV
    csv_path = os.path.join(RESULTS_DIR, "wer_sign_to_text_trials.csv")
    if all_rows:
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=list(all_rows[0].keys()))
            writer.writeheader()
            writer.writerows(all_rows)

    fsl_rows = [r for r in all_rows if r["lang"] == "fsl"]
    asl_rows = [r for r in all_rows if r["lang"] == "asl"]

    summary = {
        "timestamp_utc": started,
        "ws_endpoint": ws_url,
        "vision_model": gpu_probes[0]["model"] if gpu_probes else "Qwen/Qwen2.5-VL-7B-Instruct",
        "anti_ocr_protocol": "FSL bottom 10% watermark cropped; ASL PocketSign bottom 20% caption + top-left logo masked",
        "fsl_holdout": aggregate_cohort(fsl_rows),
        "asl_holdout": aggregate_cohort(asl_rows),
        "combined_holdout": aggregate_cohort(all_rows),
        "gpu_vs_network_probes": gpu_probes,
    }

    json_path = os.path.join(RESULTS_DIR, "wer_sign_to_text_summary.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    print("\n=== WER & REMOTE LATENCY SUMMARY ===")
    for key in ["fsl_holdout", "asl_holdout", "combined_holdout"]:
        s = summary[key]
        print(
            f"{key:18s}: clips={s['clips_evaluated']} | N={s['reference_words_N']} "
            f"| S={s['S']} D={s['D']} I={s['I']} | Strict WER={s['strict_wer_pct']}% "
            f"| Exact={s['exact_match_rate_pct']}% | Semantic={s['semantic_match_rate_pct']}% "
            f"| Mean E2E RTT={s['e2e_vision_rtt']['mean_ms']} ms"
        )
    if gpu_probes:
        avg_gpu = round(statistics.mean(p["gpu_inference_ms"] for p in gpu_probes), 2)
        avg_net = round(statistics.mean(p["network_tunnel_overhead_ms"] for p in gpu_probes), 2)
        print(f"GPU vs Network Probe (n={len(gpu_probes)}): GPU Inference={avg_gpu} ms | Tunnel/HTTP Overhead={avg_net} ms")
    print(f"Saved raw trials to {csv_path} and summary to {json_path}")


def main():
    parser = argparse.ArgumentParser(description="BISIG Sign-to-Text Live WER & Latency Evaluator")
    parser.add_argument("--ws-url", default="ws://127.0.0.1:8000/ws/match", help="BISIG /ws/match WebSocket URL")
    parser.add_argument("--colab-url", default=os.environ.get("COLAB_URL", ""), help="Optional Qwen-VL URL for GPU vs network breakdown")
    args = parser.parse_args()
    asyncio.run(run_evaluation(args.ws_url, args.colab_url))


if __name__ == "__main__":
    main()
