#!/usr/bin/env python3
"""
BISIG Module 2 — Reproducible Technical Benchmarks (Tables 16–19 & Live Service Latency)

Executes non-destructive, reproducible measurements against the live BISIG ecosystem
started via `start_all.sh`:
  - Study 1: FSL Corpus Audit (Frontend/src/data/fsl_dictionary.json & verified_signs.json)
  - Study 2: Local Kernel Microbenchmarks (Backend-API/services/skeleton_service.py,
             Backend-API/services/vision_service.py) — reproduces & logs Chapter 4 Table 19
  - Study 3: Live Microservice E2E Latency (Text-to-Sign REST :8000, Go Gateway :8080,
             WebSocket /ws/translate :8000, Express Auth/SQLite :3001, Sign-to-Text :8005)

All raw outputs are written under labs/module-2/results/ as JSON and CSV files.
Does NOT modify any core BISIG application code.
"""

import asyncio
import copy
import csv
import json
import math
import os
import re
import statistics
import subprocess
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from urllib.parse import quote

import httpx
import websockets

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BACKEND_DIR = os.path.join(ROOT_DIR, "Backend-API")
RESULTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results")
os.makedirs(RESULTS_DIR, exist_ok=True)

sys.path.insert(0, BACKEND_DIR)
from services import skeleton_service, vision_service  # noqa: E402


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
        "mean_ms": round(statistics.mean(values), 3),
        "median_ms": round(statistics.median(values), 3),
        "sd_ms": round(statistics.stdev(values), 3) if len(values) > 1 else 0.0,
        "p95_ms": round(percentile(values, 95), 3),
        "min_ms": round(min(values), 3),
        "max_ms": round(max(values), 3),
    }


def sanitize_token(text: str) -> str:
    cleaned = text.strip().lower()
    cleaned = re.sub(r"[^\w\s-]", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned


# ---------------------------------------------------------------------------
# Study 1: Corpus & Static Build Audit
# ---------------------------------------------------------------------------
def run_corpus_audit():
    fsl_path = os.path.join(ROOT_DIR, "Frontend/src/data/fsl_dictionary.json")
    dict_path = os.path.join(ROOT_DIR, "Frontend/src/data/dictionary.json")
    verified_path = os.path.join(ROOT_DIR, "Frontend/src/data/verified_signs.json")
    missing_asl_path = os.path.join(ROOT_DIR, "Backend-API/null/asl/missing_words.md")

    with open(fsl_path, "r", encoding="utf-8") as f:
        fsl_data = json.load(f)
    with open(dict_path, "r", encoding="utf-8") as f:
        starter_data = json.load(f)
    with open(verified_path, "r", encoding="utf-8") as f:
        verified_data = json.load(f)

    cats = Counter(item.get("category", "Uncategorized") for item in fsl_data)
    single_word = sum(1 for x in fsl_data if " " not in x["word"].strip())
    multi_word = len(fsl_data) - single_word
    variants = sum(1 for x in fsl_data if "(Variant" in x["word"])

    missing_asl_count = 0
    if os.path.exists(missing_asl_path):
        with open(missing_asl_path, "r", encoding="utf-8") as f:
            missing_asl_count = sum(1 for line in f if line.strip().startswith("- "))

    cat_rows = []
    for cat, cnt in cats.most_common():
        cat_rows.append({
            "category": cat,
            "entries": cnt,
            "share_pct": round(cnt / len(fsl_data) * 100.0, 2),
        })

    return {
        "total_fsl_entries": len(fsl_data),
        "categories_count": len(cats),
        "single_token_entries": single_word,
        "multi_word_entries": multi_word,
        "variant_entries": variants,
        "verified_signs_count": len(verified_data),
        "starter_dictionary_count": len(starter_data),
        "tracked_missing_asl_count": missing_asl_count,
        "category_distribution": cat_rows,
    }


def run_build_and_static_checks():
    checks = {}

    # 1. Static scanner (bisig_scanner.py)
    t0 = time.perf_counter()
    res = subprocess.run(
        [sys.executable, os.path.join(ROOT_DIR, "labs/module-1/bisig_scanner.py")],
        capture_output=True,
        text=True,
        cwd=ROOT_DIR,
    )
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    checks["bisig_scanner"] = {
        "returncode": res.returncode,
        "elapsed_ms": elapsed_ms,
        "summary_lines": [
            ln.strip()
            for ln in res.stdout.splitlines()
            if any(k in ln for k in ["Directories Scanned", "Files Scanned", "Lines of Code", "Compilation Status", "Syntax Errors", "Build Health"])
        ],
    }

    # 2. TypeScript compiler (npx tsc --noEmit)
    t0 = time.perf_counter()
    ts_res = subprocess.run(
        ["npx", "tsc", "--noEmit"],
        capture_output=True,
        text=True,
        cwd=os.path.join(ROOT_DIR, "Frontend"),
    )
    checks["typescript_check"] = {
        "returncode": ts_res.returncode,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
        "diagnostics": (ts_res.stdout + ts_res.stderr).strip()[:500],
    }

    return checks


# ---------------------------------------------------------------------------
# Study 2: Local Algorithmic Kernel Microbenchmarks (Table 19)
# ---------------------------------------------------------------------------
def build_full_553_frame(offset=0.0):
    neutral = copy.deepcopy(skeleton_service.GET_NEUTRAL_POSE())
    pose = neutral.get("pose") or [{"x": 0.5, "y": 0.5, "z": 0.0, "visibility": 1.0} for _ in range(33)]
    face = neutral.get("face") or [{"x": 0.5, "y": 0.3, "z": 0.0} for _ in range(478)]

    def make_hand(wx, wy):
        pts = []
        for idx in range(21):
            pts.append({
                "x": wx + (idx % 5) * 0.015 + offset,
                "y": wy - (idx // 5) * 0.02 + offset,
                "z": 0.01 * (idx % 3),
            })
        return pts

    lw = pose[15]
    rw = pose[16]
    return {
        "pose": [{"x": p["x"] + offset, "y": p["y"] + offset, "z": p.get("z", 0.0), "visibility": p.get("visibility", 1.0)} for p in pose],
        "left_hand": make_hand(lw["x"], lw["y"]),
        "right_hand": make_hand(rw["x"], rw["y"]),
        "face": [{"x": f["x"] + offset, "y": f["y"] + offset, "z": f.get("z", 0.0)} for f in face],
    }


def run_local_microbenchmarks():
    fsl_path = os.path.join(ROOT_DIR, "Frontend/src/data/fsl_dictionary.json")

    # 1. Full 9,814-entry FSL dictionary JSON load (10 runs)
    load_times = []
    fsl_data = None
    for _ in range(10):
        t0 = time.perf_counter()
        with open(fsl_path, "r", encoding="utf-8") as f:
            fsl_data = json.load(f)
        load_times.append((time.perf_counter() - t0) * 1000.0)

    # 2. Normalized token lookup (10,000 queries)
    index = {sanitize_token(item["word"]): item["videoUrl"] for item in fsl_data}
    sample_queries = [fsl_data[i % len(fsl_data)]["word"] for i in range(10000)]
    t0 = time.perf_counter()
    hits = 0
    for q in sample_queries:
        if sanitize_token(q) in index:
            hits += 1
    lookup_total_ms = (time.perf_counter() - t0) * 1000.0

    # 3. Linear interpolation (REST/Batch N=15 & WebSocket N=20) across 553 landmarks (100 runs each)
    frame_a = build_full_553_frame(0.0)
    frame_b = build_full_553_frame(0.08)
    landmark_count = len(frame_a["pose"]) + len(frame_a["left_hand"]) + len(frame_a["right_hand"]) + len(frame_a["face"])

    interp_15_times = []
    for _ in range(100):
        t0 = time.perf_counter()
        out = skeleton_service.interpolate_frames(frame_a, frame_b, num_frames=15)
        interp_15_times.append((time.perf_counter() - t0) * 1000.0)
    assert len(out) == 15

    interp_20_times = []
    for _ in range(100):
        t0 = time.perf_counter()
        out20 = skeleton_service.interpolate_frames(frame_a, frame_b, num_frames=20)
        interp_20_times.append((time.perf_counter() - t0) * 1000.0)
    assert len(out20) == 20

    # 4. Wrist-anchoring hand fallback verification
    frame_missing_hands = copy.deepcopy(frame_a)
    frame_missing_hands["left_hand"] = None
    frame_missing_hands["right_hand"] = None
    anchored = skeleton_service.interpolate_frames(frame_missing_hands, frame_b, num_frames=15)
    wrist_anchor_ok = all(
        f.get("left_hand") and len(f["left_hand"]) == 21 and f.get("right_hand") and len(f["right_hand"]) == 21
        for f in anchored
    )

    # 5. Sign-to-Text bilateral wrist spread gate (> 0.04) — 2,000 checks (1,000 idle + 1,000 active)
    idle_buf = [
        {"right_hand": [{"x": 0.50 + (i % 3) * 0.003, "y": 0.50}], "left_hand": [{"x": 0.30, "y": 0.50}]}
        for i in range(120)
    ]
    active_right_buf = [
        {"right_hand": [{"x": 0.40 + (i / 120.0) * 0.15, "y": 0.50}], "left_hand": [{"x": 0.30, "y": 0.50}]}
        for i in range(120)
    ]
    active_left_buf = [
        {"right_hand": [{"x": 0.50, "y": 0.50}], "left_hand": [{"x": 0.30, "y": 0.40 + (i / 120.0) * 0.12}]}
        for i in range(120)
    ]

    idle_correct = 0
    active_correct = 0
    t0 = time.perf_counter()
    for i in range(1000):
        if not vision_service.has_hand_activity(idle_buf):
            idle_correct += 1
        buf = active_right_buf if i % 2 == 0 else active_left_buf
        if vision_service.has_hand_activity(buf):
            active_correct += 1
    gate_total_ms = (time.perf_counter() - t0) * 1000.0

    return {
        "landmark_count_per_frame": landmark_count,
        "fsl_json_load": summarize_ms(load_times),
        "normalized_token_lookup_10k": {
            "queries": 10000,
            "hits": hits,
            "total_ms": round(lookup_total_ms, 3),
            "per_query_ms": round(lookup_total_ms / 10000.0, 6),
        },
        "linear_interpolation_rest_15": summarize_ms(interp_15_times),
        "linear_interpolation_ws_20": summarize_ms(interp_20_times),
        "wrist_anchoring_fallback": {
            "passed": wrist_anchor_ok,
            "synthesized_points_per_hand": 21,
            "frames_verified": len(anchored),
        },
        "wrist_spread_motion_gate_2k": {
            "total_checks": 2000,
            "total_ms": round(gate_total_ms, 3),
            "per_check_ms": round(gate_total_ms / 2000.0, 4),
            "idle_rejected_rate_pct": round(idle_correct / 1000.0 * 100.0, 2),
            "active_detected_rate_pct": round(active_correct / 1000.0 * 100.0, 2),
            "threshold_normalized": 0.04,
        },
    }


# ---------------------------------------------------------------------------
# Study 3: Live Microservice End-to-End Benchmarks
# ---------------------------------------------------------------------------
TEXT_TO_SIGN_SUITE = [
    # Category, text, lang, mode
    ("FSL Single Word", "hello", "fsl", "pure"),
    ("FSL Single Word", "thank you", "fsl", "pure"),
    ("FSL Single Word", "sorry", "fsl", "pure"),
    ("FSL Single Word", "mother", "fsl", "pure"),
    ("FSL Single Word", "father", "fsl", "pure"),
    ("FSL Single Word", "hospital", "fsl", "pure"),
    ("FSL Single Word", "water", "fsl", "pure"),
    ("FSL Single Word", "doctor", "fsl", "pure"),
    ("FSL Multi-Word Phrase", "hello friend", "fsl", "mixed"),
    ("FSL Multi-Word Phrase", "thank you mother", "fsl", "mixed"),
    ("FSL Multi-Word Phrase", "good morning doctor", "fsl", "mixed"),
    ("FSL Multi-Word Phrase", "please help", "fsl", "mixed"),
    ("FSL Multi-Word Phrase", "food water", "fsl", "mixed"),
    ("ASL / Mixed Mode", "hello", "asl", "pure"),
    ("ASL / Mixed Mode", "family", "asl", "pure"),
    ("ASL / Mixed Mode", "school", "asl", "pure"),
    ("ASL / Mixed Mode", "help", "asl", "pure"),
    ("Fingerspelling Fallback", "bisig", "fsl", "mixed"),
    ("Fingerspelling Fallback", "pup", "fsl", "mixed"),
    ("Fingerspelling Fallback", "xyz", "asl", "pure"),
]


async def benchmark_text_to_sign():
    rows = []
    async with httpx.AsyncClient(timeout=120.0) as client:
        # 1. Warm up & measure format=video and format=full_skeleton (both direct :8000 and Go Gateway :8080)
        for category, text, lang, mode in TEXT_TO_SIGN_SUITE:
            q_text = quote(text)
            for fmt in ["video", "full_skeleton"]:
                url_direct = f"http://127.0.0.1:8000/translate?text={q_text}&format={fmt}&lang={lang}&mode={mode}"
                url_gateway = f"http://127.0.0.1:8080/vm-api/translate?text={q_text}&format={fmt}&lang={lang}&mode={mode}"

                # Cold / first call (may fetch MP4 and extract MediaPipe skeleton once)
                t0 = time.perf_counter()
                r_cold = await client.get(url_direct)
                cold_ms = (time.perf_counter() - t0) * 1000.0

                status = r_cold.status_code
                frames_count = 0
                tokens_count = 0
                raw_bytes = len(r_cold.content)
                if status == 200:
                    payload = r_cold.json()
                    if fmt == "full_skeleton":
                        frames_count = len(payload.get("frames", []))
                    else:
                        tokens_count = len(payload.get("results", []))

                # Warm cache trials (3 direct :8000 + 3 via Go Gateway :8080)
                warm_direct = []
                for _ in range(3):
                    t0 = time.perf_counter()
                    r = await client.get(url_direct)
                    warm_direct.append((time.perf_counter() - t0) * 1000.0)
                    status = r.status_code

                warm_gateway = []
                gzip_bytes = raw_bytes
                for _ in range(3):
                    t0 = time.perf_counter()
                    r = await client.get(url_gateway, headers={"Accept-Encoding": "gzip"})
                    warm_gateway.append((time.perf_counter() - t0) * 1000.0)
                    if r.status_code == 200:
                        gzip_bytes = len(r.raw.read()) if hasattr(r, "raw") and r.raw else len(r.content)

                rows.append({
                    "category": category,
                    "text": text,
                    "lang": lang,
                    "mode": mode,
                    "format": fmt,
                    "http_status": status,
                    "tokens_or_frames": frames_count if fmt == "full_skeleton" else tokens_count,
                    "payload_kb": round(raw_bytes / 1024.0, 2),
                    "cold_first_run_ms": round(cold_ms, 2),
                    "warm_direct_mean_ms": round(statistics.mean(warm_direct), 2),
                    "warm_direct_min_ms": round(min(warm_direct), 2),
                    "warm_direct_max_ms": round(max(warm_direct), 2),
                    "warm_gateway_mean_ms": round(statistics.mean(warm_gateway), 2),
                    "warm_gateway_min_ms": round(min(warm_gateway), 2),
                    "warm_gateway_max_ms": round(max(warm_gateway), 2),
                })

    csv_path = os.path.join(RESULTS_DIR, "text_to_sign_latency.csv")
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    return rows


async def benchmark_ws_translate():
    words = [
        ("hello", "fsl", "mixed"),
        ("thank you", "fsl", "mixed"),
        ("sorry", "fsl", "pure"),
        ("mother", "fsl", "pure"),
        ("father", "fsl", "pure"),
        ("hospital", "fsl", "pure"),
        ("water", "fsl", "pure"),
        ("doctor", "fsl", "pure"),
        ("family", "asl", "pure"),
        ("school", "asl", "pure"),
    ]
    rows = []
    uri = "ws://127.0.0.1:8000/ws/translate"
    async with websockets.connect(uri, max_size=50 * 1024 * 1024) as ws:
        for word, lang, mode in words:
            t0 = time.perf_counter()
            await ws.send(json.dumps({"word": word, "lang": lang, "mode": mode}))
            resp_raw = await ws.recv()
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            resp = json.loads(resp_raw)
            frames = resp.get("frames", [])
            rows.append({
                "word": word,
                "lang": lang,
                "mode": mode,
                "response_type": resp.get("type", "error"),
                "frames_returned": len(frames),
                "payload_kb": round(len(resp_raw.encode("utf-8")) / 1024.0, 2),
                "latency_ms": round(elapsed_ms, 2),
            })

    csv_path = os.path.join(RESULTS_DIR, "websocket_translate_latency.csv")
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    return rows


async def benchmark_services_and_auth():
    health = {}
    endpoints = {
        "backend_api_8000": "http://127.0.0.1:8000/health",
        "sign_to_text_8005": "http://127.0.0.1:8005/health",
        "go_gateway_8080": "http://127.0.0.1:8080/vm-api/health",
        "auth_express_3001": "http://127.0.0.1:3001/api/auth/capabilities",
        "frontend_vite_5173": "http://127.0.0.1:5173/",
    }
    async with httpx.AsyncClient(timeout=15.0) as client:
        for name, url in endpoints.items():
            t0 = time.perf_counter()
            try:
                r = await client.get(url)
                health[name] = {
                    "url": url,
                    "status": r.status_code,
                    "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                }
            except Exception as e:
                health[name] = {"url": url, "status": "ERROR", "error": str(e)}

        # Auth / SQLite read & gateway concurrency benchmark (read-only endpoints -> zero DB pollution)
        api_endpoints = {
            "captcha_gen_3001": "http://127.0.0.1:3001/api/captcha",
            "verified_signs_3001": "http://127.0.0.1:3001/api/verified-signs",
            "interpreters_3001": "http://127.0.0.1:3001/api/interpreters",
            "establishments_3001": "http://127.0.0.1:3001/api/establishments",
            "verified_signs_via_gateway_8080": "http://127.0.0.1:8080/api/verified-signs",
            "fsl_metadata_via_gateway_8080": "http://127.0.0.1:8080/api.json",
        }
        api_stats = {}
        for name, url in api_endpoints.items():
            latencies = []
            ok_count = 0
            for _ in range(10):
                t0 = time.perf_counter()
                r = await client.get(url)
                latencies.append((time.perf_counter() - t0) * 1000.0)
                if r.status_code == 200:
                    ok_count += 1
            api_stats[name] = {
                "ok_count": ok_count,
                **summarize_ms(latencies),
            }

        # Concurrent SQLite/Express WAL load test (20 simultaneous reads through Go Gateway)
        async def _hit():
            t0 = time.perf_counter()
            r = await client.get("http://127.0.0.1:8080/api/verified-signs")
            return r.status_code, (time.perf_counter() - t0) * 1000.0

        conc_results = await asyncio.gather(*[_hit() for _ in range(20)])
        conc_ok = sum(1 for code, _ in conc_results if code == 200)
        conc_lats = [ms for _, ms in conc_results]

    # Bcrypt cost-10 timing using exact Frontend/node_modules/bcryptjs
    bcrypt_script = """
    const bcrypt = require('./Frontend/node_modules/bcryptjs');
    const hashTimes = [];
    const verifyTimes = [];
    for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        const h = bcrypt.hashSync('BisigTestPass2026!', 10);
        hashTimes.push(performance.now() - t0);
        const t1 = performance.now();
        const ok = bcrypt.compareSync('BisigTestPass2026!', h);
        verifyTimes.push(performance.now() - t1);
        if (!ok) throw new Error('verify failed');
    }
    console.log(JSON.stringify({ hashTimes, verifyTimes }));
    """
    node_res = subprocess.run(["node", "-e", bcrypt_script], capture_output=True, text=True, cwd=ROOT_DIR)
    bcrypt_stats = {}
    if node_res.returncode == 0:
        b = json.loads(node_res.stdout)
        bcrypt_stats = {
            "cost": 10,
            "hash": summarize_ms(b["hashTimes"]),
            "verify": summarize_ms(b["verifyTimes"]),
        }

    return {
        "service_health": health,
        "api_latency": api_stats,
        "concurrent_20_gateway_sqlite_reads": {
            "requests": 20,
            "ok_200": conc_ok,
            "errors": 20 - conc_ok,
            **summarize_ms(conc_lats),
        },
        "bcrypt_cost10_benchmark": bcrypt_stats,
    }


async def main():
    started = datetime.now(timezone.utc).isoformat()
    print(f"[BISIG BENCHMARK] Starting technical benchmark suite at {started}")

    print("[1/4] Auditing FSL corpus and static/TypeScript build integrity...")
    corpus = run_corpus_audit()
    build = run_build_and_static_checks()

    print("[2/4] Running local kernel microbenchmarks (Table 19)...")
    micro = run_local_microbenchmarks()
    with open(os.path.join(RESULTS_DIR, "local_microbenchmarks.json"), "w", encoding="utf-8") as f:
        json.dump({"timestamp_utc": started, "corpus_audit": corpus, "build_checks": build, "microbenchmarks": micro}, f, indent=2)

    print("[3/4] Running live Text-to-Sign REST (:8000 & :8080) and WebSocket (/ws/translate) latency benchmarks...")
    t2s_rows = await benchmark_text_to_sign()
    ws_rows = await benchmark_ws_translate()

    print("[4/4] Running service health, Auth/SQLite WAL concurrency, and Bcrypt benchmarks...")
    svc_stats = await benchmark_services_and_auth()

    # Aggregate summaries for quick inspection
    vid_warm_direct = [r["warm_direct_mean_ms"] for r in t2s_rows if r["format"] == "video" and r["http_status"] == 200]
    vid_warm_gw = [r["warm_gateway_mean_ms"] for r in t2s_rows if r["format"] == "video" and r["http_status"] == 200]
    skel_warm_direct = [r["warm_direct_mean_ms"] for r in t2s_rows if r["format"] == "full_skeleton" and r["http_status"] == 200]
    skel_warm_gw = [r["warm_gateway_mean_ms"] for r in t2s_rows if r["format"] == "full_skeleton" and r["http_status"] == 200]
    ws_lats = [r["latency_ms"] for r in ws_rows if r["response_type"] == "frames"]

    summary = {
        "timestamp_utc": started,
        "text_to_sign_video_warm_direct": summarize_ms(vid_warm_direct),
        "text_to_sign_video_warm_gateway": summarize_ms(vid_warm_gw),
        "text_to_sign_full_skeleton_warm_direct": summarize_ms(skel_warm_direct),
        "text_to_sign_full_skeleton_warm_gateway": summarize_ms(skel_warm_gw),
        "websocket_translate_streaming": summarize_ms(ws_lats),
        "services_and_auth": svc_stats,
    }
    with open(os.path.join(RESULTS_DIR, "service_health_and_api_latency.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    print("\n=== SUMMARY ===")
    print(f"FSL Corpus: {corpus['total_fsl_entries']} entries across {corpus['categories_count']} categories")
    print(f"FSL JSON Load (mean): {micro['fsl_json_load']['mean_ms']} ms")
    print(f"Token Lookup (10k):   {micro['normalized_token_lookup_10k']['total_ms']} ms ({micro['normalized_token_lookup_10k']['per_query_ms']} ms/query)")
    print(f"Interp N=15 (mean):   {micro['linear_interpolation_rest_15']['mean_ms']} ms (p95: {micro['linear_interpolation_rest_15']['p95_ms']} ms)")
    print(f"Interp N=20 (mean):   {micro['linear_interpolation_ws_20']['mean_ms']} ms (p95: {micro['linear_interpolation_ws_20']['p95_ms']} ms)")
    print(f"Motion Gate (2k):     {micro['wrist_spread_motion_gate_2k']['total_ms']} ms ({micro['wrist_spread_motion_gate_2k']['per_check_ms']} ms/check)")
    print(f"T2S Video (warm :8000):         mean {summary['text_to_sign_video_warm_direct']['mean_ms']} ms | p95 {summary['text_to_sign_video_warm_direct']['p95_ms']} ms")
    print(f"T2S Full Skeleton (warm :8000): mean {summary['text_to_sign_full_skeleton_warm_direct']['mean_ms']} ms | p95 {summary['text_to_sign_full_skeleton_warm_direct']['p95_ms']} ms")
    print(f"T2S Full Skeleton (warm :8080): mean {summary['text_to_sign_full_skeleton_warm_gateway']['mean_ms']} ms | p95 {summary['text_to_sign_full_skeleton_warm_gateway']['p95_ms']} ms")
    print(f"WS /ws/translate (10 words):    mean {summary['websocket_translate_streaming']['mean_ms']} ms | p95 {summary['websocket_translate_streaming']['p95_ms']} ms")
    print(f"Results written to {RESULTS_DIR}")


if __name__ == "__main__":
    asyncio.run(main())
