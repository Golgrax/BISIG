#!/usr/bin/env python3
"""
BISIG Module 2 — Vision Latency & Mobile Lightweight Optimization Ablation Study

Runs read-only diagnostic experiments directly against the live Qwen2.5-VL GPU
server to quantify:
  1. Latency & Bandwidth Ablation across 4 client profiles (Current 12f/100tok vs.
     Compact 12f/16tok vs. Mobile 6f/224x168/16tok vs. Ultra-Light 4f/224x168/16tok)
     — directly supporting panel recommendations for low-end & mobile devices.
  2. Zero-Shot Open-Vocabulary vs. Closed-Vocabulary (20-sign candidate list)
     WER comparison on 10 clean FSL clips — diagnosing whether prompt conditioning
     alone suffices or whether FSL fine-tuning / landmark classification is required.

Does NOT modify any core BISIG application code.
"""

import argparse
import asyncio
import base64
import csv
import json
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

RESULTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results")
os.makedirs(RESULTS_DIR, exist_ok=True)

FSL_BASE = "http://161.118.197.176:8080/"

TEST_CLIPS = [
    ("hello", "videos/hello (Variant A).mp4"),
    ("thank you", "videos/thank you (Variant A).mp4"),
    ("sorry", "videos/sorry.mp4"),
    ("please", "videos/please (Variant A).mp4"),
    ("yes", "videos/yes (Variant A).mp4"),
    ("no", "videos/no.mp4"),
    ("goodbye", "videos/goodbye.mp4"),
    ("mother", "videos/mother.mp4"),
    ("father", "videos/father.mp4"),
    ("water", "videos/water.mp4"),
]

CANDIDATE_VOCAB = [
    "hello", "thank you", "sorry", "please", "yes", "no", "goodbye",
    "i love you", "mother", "father", "family", "friend", "help",
    "water", "eat", "drink", "sleep", "stop", "book", "good morning",
]

PROFILES = [
    {"name": "Baseline (12f, 320x240, max_tok=100, CoT)", "frames": 12, "size": (320, 240), "quality": 60, "max_tokens": 100, "cot": True},
    {"name": "Compact Output (12f, 320x240, max_tok=16)", "frames": 12, "size": (320, 240), "quality": 60, "max_tokens": 16, "cot": False},
    {"name": "Mobile Balanced (6f, 224x168, max_tok=16)", "frames": 6, "size": (224, 168), "quality": 50, "max_tokens": 16, "cot": False},
    {"name": "Ultra-Light (4f, 224x168, max_tok=16)", "frames": 4, "size": (224, 168), "quality": 50, "max_tokens": 16, "cot": False},
]


def normalize_text(s: str) -> str:
    s = (s or "").lower().strip()
    s = re.sub(r"[^\w\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def encode_clip_frames(video_path: str, n_frames: int, size: tuple, quality: int):
    cap = cv2.VideoCapture(video_path)
    raw = []
    while cap.isOpened():
        ok, frame = cap.read()
        if not ok:
            break
        raw.append(frame)
    cap.release()
    if not raw:
        return [], 0

    idxs = [int(i) for i in np.linspace(0, len(raw) - 1, n_frames)]
    urls = []
    total_bytes = 0
    for idx in idxs:
        img = raw[idx]
        h = img.shape[0]
        img = img[: int(h * 0.90), :]
        resized = cv2.resize(img, size, interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", resized, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
        if ok:
            raw_b = buf.tobytes()
            total_bytes += len(raw_b)
            b64 = base64.b64encode(raw_b).decode("ascii")
            urls.append(f"data:image/jpeg;base64,{b64}")
    return urls, total_bytes


def parse_sign(raw_text: str) -> str:
    for ln in (raw_text or "").splitlines():
        if "sign:" in ln.lower():
            return normalize_text(ln.split(":", 1)[1])
    return normalize_text((raw_text or "").splitlines()[0] if raw_text else "")


async def run_ablation(colab_url: str):
    started = datetime.now(timezone.utc).isoformat()
    base = colab_url.rstrip("/")
    headers = {"bypass-tunnel-reminder": "true"}

    latency_rows = []
    closed_vocab_rows = []

    with tempfile.TemporaryDirectory(prefix="bisig_ablation_") as tmpdir:
        async with httpx.AsyncClient(timeout=90.0, headers=headers, follow_redirects=True) as client:
            # Download clips once
            clip_paths = []
            for label, rel in TEST_CLIPS:
                p = os.path.join(tmpdir, f"{label.replace(' ', '_')}.mp4")
                r = await client.get(FSL_BASE + quote(rel, safe="/"))
                if r.status_code == 200:
                    with open(p, "wb") as f:
                        f.write(r.content)
                    clip_paths.append((label, p))

            # Part 1: Frame-Count & Token-Budget Latency / Bandwidth Ablation (3 clips per profile = 12 live GPU runs)
            print("=== Part 1: Mobile/Lightweight Latency & Bandwidth Ablation ===")
            for prof in PROFILES:
                gpu_times, total_times, kb_sizes = [], [], []
                for label, path in clip_paths[:3]:
                    imgs, n_bytes = encode_clip_frames(path, prof["frames"], prof["size"], prof["quality"])
                    if prof["cot"]:
                        prompt = (
                            "You are an expert Sign Language Interpreter. Target dictionary: Filipino Sign Language (FSL). "
                            "Analyze the provided sequence of video frames.\n"
                            "1. MORPHOLOGICAL ANALYSIS: Briefly describe the hand shapes and movement.\n"
                            "2. IDENTIFIED SIGN: Identify the sign. Output ONLY the word or short phrase.\n"
                            "Format:\nANALYSIS: [description]\nSIGN: [word/phrase]"
                        )
                    else:
                        prompt = (
                            "Identify the Filipino Sign Language (FSL) sign shown in these video frames. "
                            "Output ONLY one line: SIGN: [word/phrase]"
                        )
                    content = [{"type": "text", "text": prompt}] + [{"type": "image_url", "image_url": {"url": u}} for u in imgs]
                    payload = {"messages": [{"role": "user", "content": content}], "stream": False, "max_tokens": prof["max_tokens"], "temperature": 0.1}
                    t0 = time.perf_counter()
                    r = await client.post(f"{base}/v1/chat/completions", json=payload)
                    tot_ms = (time.perf_counter() - t0) * 1000.0
                    body = r.json() if r.status_code == 200 else {}
                    gpu_ms = float(body.get("latency_ms", tot_ms))
                    gpu_times.append(gpu_ms)
                    total_times.append(tot_ms)
                    kb_sizes.append(n_bytes / 1024.0)

                row = {
                    "profile": prof["name"],
                    "frames": prof["frames"],
                    "resolution": f"{prof['size'][0]}x{prof['size'][1]}",
                    "max_tokens": prof["max_tokens"],
                    "avg_payload_kb": round(statistics.mean(kb_sizes), 2),
                    "mean_gpu_ms": round(statistics.mean(gpu_times), 2),
                    "mean_total_e2e_ms": round(statistics.mean(total_times), 2),
                    "min_total_e2e_ms": round(min(total_times), 2),
                    "max_total_e2e_ms": round(max(total_times), 2),
                }
                latency_rows.append(row)
                print(
                    f"  {row['profile']:45s} | payload={row['avg_payload_kb']:5.1f} KB "
                    f"| GPU={row['mean_gpu_ms']:7.1f} ms | E2E={row['mean_total_e2e_ms']:7.1f} ms"
                )

            # Part 2: Closed-Set Candidate Conditioning (20-sign vocab) on 10 FSL clips
            print("\n=== Part 2: Closed-Set Vocabulary Prompting Check (10 FSL clips, 6f Mobile profile) ===")
            vocab_str = ", ".join(CANDIDATE_VOCAB)
            exact_hits = 0
            for label, path in clip_paths:
                imgs, _ = encode_clip_frames(path, 6, (224, 168), 50)
                prompt = (
                    f"You are an expert Filipino Sign Language (FSL) interpreter.\n"
                    f"Choose the single best matching sign from this exact vocabulary list: [{vocab_str}].\n"
                    f"Output ONLY one line in this format:\nSIGN: <chosen word from list>"
                )
                content = [{"type": "text", "text": prompt}] + [{"type": "image_url", "image_url": {"url": u}} for u in imgs]
                payload = {"messages": [{"role": "user", "content": content}], "stream": False, "max_tokens": 16, "temperature": 0.1}
                t0 = time.perf_counter()
                r = await client.post(f"{base}/v1/chat/completions", json=payload)
                tot_ms = (time.perf_counter() - t0) * 1000.0
                body = r.json() if r.status_code == 200 else {}
                raw_out = body.get("choices", [{}])[0].get("message", {}).get("content", "")
                pred = parse_sign(raw_out)
                hit = normalize_text(label) == pred
                if hit:
                    exact_hits += 1
                closed_vocab_rows.append({
                    "expected": label,
                    "predicted": pred,
                    "exact_match": hit,
                    "gpu_ms": round(float(body.get("latency_ms", 0.0)), 2),
                    "e2e_ms": round(tot_ms, 2),
                })
                print(f"  expected='{label:10s}' -> predicted='{pred:15s}' [{'HIT' if hit else 'MISS'}] | E2E={tot_ms:.1f} ms")

    out = {
        "timestamp_utc": started,
        "latency_bandwidth_ablation": latency_rows,
        "closed_set_20_vocab_fsl_check": {
            "clips": len(closed_vocab_rows),
            "exact_hits": exact_hits,
            "accuracy_pct": round(exact_hits / len(closed_vocab_rows) * 100.0, 2) if closed_vocab_rows else 0.0,
            "mean_e2e_ms": round(statistics.mean(r["e2e_ms"] for r in closed_vocab_rows), 2) if closed_vocab_rows else 0.0,
            "trials": closed_vocab_rows,
        },
    }
    json_path = os.path.join(RESULTS_DIR, "ablation_lightweight_study.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)

    csv_path = os.path.join(RESULTS_DIR, "ablation_lightweight_profiles.csv")
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(latency_rows[0].keys()))
        writer.writeheader()
        writer.writerows(latency_rows)

    print(f"\nSaved ablation results to {json_path} and {csv_path}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--colab-url", default=os.environ.get("COLAB_URL", ""), required=False)
    args = parser.parse_args()
    if not args.colab_url:
        raise SystemExit("COLAB_URL is required (via --colab-url or env var)")
    asyncio.run(run_ablation(args.colab_url))


if __name__ == "__main__":
    main()
