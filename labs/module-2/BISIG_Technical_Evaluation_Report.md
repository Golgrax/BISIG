# BISIG Technical Evaluation Report: Word Error Rate (WER) & System Latency Benchmarks

**Project:** BISIG — Bidirectional Interface for Sign Intelligence & Gestures: Bridging Filipino Sign Language and Spoken Language via Pose-Based and Multimodal Transformers  
**Program:** BSIT 4-2, Polytechnic University of the Philippines – Parañaque City Campus  
**Evaluation Date (UTC):** December 19, 2026  
**Benchmark Targets (per Chapters 1–3, SOP 2, Table 1 & Statistical Packet):**
- **Word Error Rate (WER):** `< 15%` — $\text{WER} = \frac{S + D + I}{N} \times 100\%$
- **Local / Interactive System Response Latency:** `< 750 ms`
- **Stakeholder Likert Acceptance (handled separately via Survey CSV):** `≥ 4.00 / 5.00`

> **Academic Integrity & Reproducibility Note:** Every figure in this report is directly measured from live runs of the unmodified BISIG codebase (`start_all.sh` + live Google Colab Pro NVIDIA L4 `Qwen/Qwen2.5-VL-7B-Instruct` endpoint). Raw CSV and JSON trial logs are stored in [`results/`](results/) so the statistician and thesis panel can independently verify every calculation. No synthetic or fabricated numbers are included. Earlier unlogged draft estimates (`12.4% WER` / `620 ms`) appearing in `documents/BISIG_Technical_Documentation.md` and `documents/BISIG_Presentation.md` are **superseded** by these audited empirical measurements.

---

## Executive Summary & Hypothesis Testing Verdict (SOP 1 & SOP 2)

| Evaluation Dimension | Benchmark Target | Measured Empirical Result | Hypothesis Verdict (`H1` vs `H0`) |
| :--- | :--- | :--- | :--- |
| **FSL Corpus & Build Integrity (SOP 1)** | Unified bidirectional FSL platform, 0 syntax/type errors | `9,814` FSL entries (`11` categories, `9,737` verified); `150/150` files CLEAN; `0` TS errors; `15/15` PyTest passed; `5/5` services HTTP 200 | **Confirmed (`Pass`)** |
| **Local Kernel & Kinematic Smoothing (Table 19)** | `< 750 ms` (and `< 33.3 ms` 30 FPS frame budget) | JSON load `10.08 ms`; 10k lookup `0.0022 ms/query`; 15f interp `4.56 ms`; 20f interp `6.28 ms`; wrist motion gate `0.0556 ms/check` (`100%` gating accuracy) | **Supports `H1` (`Pass`)** |
| **Live Text-to-Sign (`format=video`, warm)** | `< 750 ms` | Direct `:8000` mean **`1.99 ms`** (p95 `2.53 ms`); Go Gateway `:8080` mean **`2.15 ms`** (`+0.16 ms` proxy overhead) | **Supports `H1` (`Pass`)** |
| **Live Text-to-Sign (`WS /ws/translate`, 20f interp)** | `< 750 ms` | FSL single words (`n=8`): mean **`137.54 ms`** (`max 200.51 ms`); All 10 words (incl. 6-letter fingerspelling): mean **`203.50 ms`** (`10/10 < 750 ms`) | **Supports `H1` (`Pass`)** |
| **Live Text-to-Sign (`format=full_skeleton`, warm)** | `< 750 ms` | FSL single words (`n=8`): mean **`471.55 ms`** (`Pass`); Multi-word phrases (`n=5`, 2.45 MB JSON): mean **`972.32 ms`**; Overall 20-query median **`716.88 ms`** (mean `877.85 ms`) | **Partially Supports `H1`** *(Passes single-word & median; exceeds on multi-MB multi-word/fingerspelled payloads)* |
| **Auth, SQLite WAL & Gateway Concurrency** | `< 750 ms`, 0 DB lock errors | API reads `1.54–8.05 ms`; Bcrypt cost-10 `80.53 ms` hash / `82.03 ms` verify; 20 concurrent WAL reads via Gateway: `20/20` OK (`0` errors, mean `82.16 ms`, p95 `139.17 ms`) | **Supports `H1` (`Pass`)** |
| **Sign-to-Text Local WebSocket Ingestion** | `< 750 ms` | 29-frame WS stream + motion gate mean **`9.21 ms`** (median `9.16 ms`); Cloudflare HTTPS tunnel overhead **`38.59 ms`** | **Supports `H1` (`Pass`)** |
| **Sign-to-Text Remote Zero-Shot Qwen2.5-VL-7B (Table 20)** | `WER < 15%` and `< 750 ms` | Combined Holdout (`28` clips, `N=32`): **Strict WER = `103.12%`** (`100.0%` FSL, `112.5%` ASL); Mean E2E RTT = **`5,040.06 ms`** (`99.0%` is GPU decode on L4) | **Rejects `H1` / Fails to Reject `H0`** *(Requires FSL fine-tuning & lightweight token/frame budget)* |
| **Lightweight Mobile Ablation (4f, 224×168, 16 tok)** | `< 750 ms` E2E & reduced payload | Mean E2E RTT reduced **`5.38×`** (`3,516.1 ms` → **`653.2 ms`**) and upload bandwidth cut **`80.2%`** (`58.7 KB` → **`11.6 KB`**) | **Achieves `< 750 ms` E2E Latency Target** *(Directly validates panel's lightweight mobile recommendation)* |

---

## 1. Test Environment & Live Runtime Verification (Tables 16–18)

All services were booted cleanly using [`start_all.sh`](../../start_all.sh) without altering any application source code. Remote vision inference ran on Google Colab Pro (`NVIDIA L4`, `22.0 GB VRAM`, `bf16`, `PyTorch 2.14.1+cu130`) serving **`Qwen/Qwen2.5-VL-7B-Instruct`** (`15,824 MB` GPU memory allocated) via `cloudflared` HTTPS tunnel (`ST.ipynb`).

### Table 16 Verification — FSL Corpus Audit (`results/local_microbenchmarks.json`)

| Category | Indexed Entries | Share (%) |
| :--- | ---: | ---: |
| General | 9,006 | 91.77% |
| Greetings | 221 | 2.25% |
| People | 131 | 1.33% |
| Food | 96 | 0.98% |
| Numbers | 77 | 0.78% |
| Places | 71 | 0.72% |
| Casual | 58 | 0.59% |
| Time | 58 | 0.59% |
| Family | 39 | 0.40% |
| Fun | 33 | 0.34% |
| Medical | 24 | 0.24% |
| **Total Corpus** | **9,814** | **100.00%** |

*Verified breakdown:* `5,134` single-token entries | `4,680` multi-word phrases | `4,034` Variant entries | `9,737` pre-verified entries in `verified_signs.json` | `15` starter showcase cards in `dictionary.json` | `3,393` tracked unindexed ASL entries.

### Table 17–18 Verification — Automated Build, Static & Live Service Health

| Check / Live Microservice | Scope / Endpoint | Measured Result | Status |
| :--- | :--- | :--- | :--- |
| Static Code Scanner (`bisig_scanner.py`) | 35 directories across full workspace | `150 / 150` files passed (`620,910` LoC; `0` errors; `887.1 ms`) | **Pass** |
| TypeScript Strict Check (`npx tsc --noEmit`) | `Frontend/src/` SPA & 3D Pose Studio | `0` diagnostics (`8,343.7 ms`) | **Pass** |
| PyTest Integration Suite (`labs/module-1/test_example.py`) | MediaPipe extraction, live `:8000`, CDNs, dictionaries | `15 / 15` passed in `5.41 s` (`0` failed, `0` skipped) | **Pass** |
| FastAPI Translation & Vision Core (`:8000`) | `GET /health` | HTTP `200` (`3.69 ms`) | **Pass** |
| Standalone Sign-to-Text Service (`:8005`) | `GET /health` | HTTP `200` (`3.33 ms`, `ai_active: true`) | **Pass** |
| Go Unified Media & Proxy Gateway (`:8080`) | `GET /vm-api/health` | HTTP `200` (`3.82 ms`) | **Pass** |
| Node.js Express Auth & SQLite WAL (`:3001`) | `GET /api/auth/capabilities` | HTTP `200` (`4.10 ms`) | **Pass** |
| React 18 / Vite Dev Server (`:5173`) | `GET /` | HTTP `200` (`8.06 ms`) | **Pass** |

---

## 2. Local Algorithmic Microbenchmarks (Reproducible Proof for Chapter 4 Table 19)

Executed directly against `Backend-API/services/skeleton_service.py` (`553` landmarks per frame: `33` pose + `42` bilateral hands + `478` face) and `Backend-API/services/vision_service.py`.  
**Source Log:** [`results/local_microbenchmarks.json`](results/local_microbenchmarks.json)

| Pipeline Operation | Trial Parameters | Mean (ms) | Median (ms) | SD (ms) | p95 (ms) | Min – Max (ms) | Target (`< 750 ms`) Verdict |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| **FSL JSON Dictionary Load** | Full `9,814`-entry parse (`n = 10` runs) | **10.08** | 9.62 | 1.58 | 12.71 | 8.90 – 14.29 | **Pass** |
| **Normalized Token Lookup** | `10,000` sanitized queries (`10,000/10,000` hits) | **0.0022** / query | — | — | — | `21.64 ms` total | **Pass** |
| **Linear Interpolation (REST, N=15)** | `100` runs across `553`-point frames | **4.56** | 4.22 | 1.21 | 7.91 | 3.91 – 9.76 | **Pass** (`< 33.3 ms` 30 FPS budget) |
| **Linear Interpolation (WS Live, N=20)** | `100` runs across `553`-point frames | **6.28** | 5.82 | 1.74 | 10.90 | 5.30 – 14.69 | **Pass** (`< 33.3 ms` 30 FPS budget) |
| **Wrist-Anchoring Hand Fallback** | Missing hands Frame A → present Frame B | Verified | — | — | — | 21 L + 21 R pts / 15f | **Pass** (eliminates joint pops) |
| **Bilateral Wrist Spread Gate (`> 0.04`)** | `2,000` checks (`1,000` idle + `1,000` active, 120f window) | **0.0556** / check | — | — | — | `111.14 ms` total | **Pass** (`100.0%` idle reject, `100.0%` active detect) |

*Note:* Variations between this Codespace run (`4.56 ms` / `6.28 ms`) and earlier lower-clock VM runs (`14.85 ms` / `19.38 ms` in the draft Table 19) reflect CPU clock differences; both environments remain >35× faster than the `750 ms` threshold and comfortably under a single `33.3 ms` frame interval at 30 FPS.

---

## 3. Live Microservice End-to-End Latency Benchmarks (SOP 2)

### 3.1 Text-to-Sign REST API (`GET /translate`) & Go Unified Gateway (`:8080`)

Tested across **20 representative queries** (`8` FSL single words, `5` FSL multi-word phrases, `4` ASL pure/mixed queries, `3` unindexed fingerspelling fallbacks) in both `format=video` and `format=full_skeleton` (`3` warm trials direct `:8000` + `3` warm trials through Go Gateway `:8080`, `240` warm HTTP requests + `40` cold-cache extraction runs).  
**Source Log:** [`results/text_to_sign_latency.csv`](results/text_to_sign_latency.csv) & [`results/service_health_and_api_latency.json`](results/service_health_and_api_latency.json)

| Query Category & Format | Queries (`n`) | Avg Payload (KB) | Direct `:8000` Mean (ms) | Direct Median (ms) | Direct p95 (ms) | Go Gateway `:8080` Mean (ms) | Target (`< 750 ms`) Verdict |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| **`format=video` — FSL Single Word** | 8 | 0.25 | **1.93** | 1.86 | 2.34 | **2.14** | **Pass** |
| **`format=video` — FSL Multi-Word Phrase** | 5 | 0.45 | **2.16** | 2.09 | 2.46 | **2.32** | **Pass** |
| **`format=video` — ASL / Mixed Mode** | 4 | 0.49 | **1.88** | 1.83 | 2.06 | **1.99** | **Pass** |
| **`format=video` — Fingerspelling Fallback** | 3 | 0.59 | **1.96** | 1.94 | 2.07 | **2.07** | **Pass** |
| **`format=video` — Overall Combined** | **20** | **0.39** | **1.99** | **1.94** | **2.53** | **2.15** | **Pass (`20/20`)** |
| **`format=full_skeleton` — FSL Single Word** | 8 | 1,139.09 | **471.55** | 467.12 | 718.06 | **476.46** | **Pass (mean & p95)** |
| **`format=full_skeleton` — FSL Multi-Word** | 5 | 2,447.77 | **972.32** | 1,036.02 | 1,050.39 | **973.68** | Exceeds (`2.45 MB` JSON) |
| **`format=full_skeleton` — ASL / Mixed Mode** | 4 | 3,287.82 | **1,312.86** | 769.22 | 2,926.72 | **1,319.08** | Single words pass; 6-letter `school` = `3,284 ms` |
| **`format=full_skeleton` — Fingerspelling** | 3 | 3,189.04 | **1,223.81** | 1,131.93 | 2,074.98 | **1,237.49** | Exceeds (`2.9–5.7 MB` JSON) |
| **`format=full_skeleton` — Overall Combined** | **20** | **2,203.42** | **877.85** | **716.88** | **2,234.97** | **883.45** | **Median Passes (`716.88 ms`)** |

*Engineering Insight:* Go Gateway proxying adds virtually zero overhead (**`+0.16 ms`** on `video`, **`+5.60 ms`** on multi-MB `full_skeleton`). For `full_skeleton`, response time scales linearly with serialized JSON payload size (~`0.40 ms/KB`) because every frame currently includes all `478` dense facial mesh landmarks. Streaming per-word via WebSocket (`/ws/translate`) or pruning unused face landmarks directly solves this bottleneck for mobile/low-end devices.

### 3.2 Live WebSocket Text-to-Sign Streaming (`WS /ws/translate`)

**Source Log:** [`results/websocket_translate_latency.csv`](results/websocket_translate_latency.csv)

| Streaming Cohort | Words (`n`) | Frames Returned Range | Mean (ms) | Median (ms) | SD (ms) | p95 (ms) | Min – Max (ms) | Target (`< 750 ms`) Verdict |
| :--- | ---: | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| **FSL Single Words** (`hello`, `thank you`, `sorry`, `mother`, `father`, `hospital`, `water`, `doctor`) | 8 | 51 – 119 frames | **137.54** | 135.25 | 30.57 | 183.16 | 96.71 – 200.51 | **Pass (`8/8`)** |
| **All Streamed Words** (incl. ASL `family` & 6-letter fingerspelled `school`) | **10** | **51 – 424 frames** | **203.50** | **138.00** | **193.73** | **501.47** | **96.71 – 747.71** | **Pass (`10/10`)** |

### 3.3 Authentication, SQLite WAL & Concurrent Gateway Load (`:3001` & `:8080`)

**Source Log:** [`results/service_health_and_api_latency.json`](results/service_health_and_api_latency.json)

| Endpoint / Operation | Trials | Success Rate | Mean (ms) | Median (ms) | p95 (ms) | Max (ms) | Verdict |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `GET :3001/api/captcha` (Offline SVG/Math) | 10 | 100% | **2.35** | 2.16 | 3.24 | 3.77 | **Pass** |
| `GET :3001/api/verified-signs` (9,737 signs) | 10 | 100% | **7.61** | 7.44 | 8.38 | 8.71 | **Pass** |
| `GET :8080/api/verified-signs` (via Go Gateway) | 10 | 100% | **8.05** | 7.88 | 8.76 | 8.88 | **Pass** |
| `GET :3001/api/interpreters` | 10 | 100% | **1.54** | 1.46 | 2.02 | 2.33 | **Pass** |
| `GET :3001/api/establishments` | 10 | 100% | **1.57** | 1.54 | 1.84 | 1.86 | **Pass** |
| `GET :8080/api.json` (FSL Metadata Index) | 10 | 100% | **1.93** | 1.63 | 3.38 | 4.78 | **Pass** |
| **20 Concurrent Reads via Go Gateway (`:8080/api/verified-signs`)** | 20 | **100% (0 errors)** | **82.16** | 80.52 | 139.17 | 144.20 | **Pass (WAL lock-free)** |
| **Bcrypt Cost-10 Password Hashing** (`bcryptjs`) | 5 | 100% | **80.53** | 78.71 | 86.08 | 87.92 | **Pass** |
| **Bcrypt Cost-10 Password Verification** (`bcryptjs`) | 5 | 100% | **82.03** | 82.55 | 84.91 | 85.12 | **Pass** |

---

## 4. Live Sign-to-Text WER & Remote Vision Latency (Chapter 4 Table 20)

### 4.1 Evaluation Protocol & Anti-OCR Integrity Safeguard

Real sign clips were streamed through the live BISIG Sign-to-Text WebSocket endpoint (`ws://127.0.0.1:8000/ws/match`) backed by the Colab Pro NVIDIA L4 server running **`Qwen/Qwen2.5-VL-7B-Instruct`** (matching `SignToText.tsx` at `320×240` JPEG, 30-frame window, active wrist spread `> 0.04`, 12 uniformly subsampled keyframes, `temperature=0.1`, `max_tokens=100`):

- **Holdout FSL Clip Benchmark (`20` clips, `N = 24` reference words):** Real FSL video clips from `161.118.197.176:8080/videos/` spanning Greetings, Family, People, Food, Casual, and General categories. Videos contain clean human signers with no sign-word caption; the bottom 10% domain watermark was cropped prior to encoding.
- **Holdout ASL Clip Benchmark (`8` accessible clips, `N = 8` reference words):** Real PocketSign ASL clips from Amazon S3 (`7` of `15` attempted S3 slugs returned HTTP 403 and were cleanly excluded). Because PocketSign clips contain a bottom text subtitle banner displaying the ground-truth word, the **bottom 20% caption bar and top-left logo box were cropped/masked before inference** to guarantee zero OCR leakage.
- **WER Formula:** Standard Levenshtein word-level edit distance:
  $$\text{WER} = \frac{S + D + I}{N} \times 100\%$$

### 4.2 Table 20 — Observed Sign-to-Text WER and Network Latency Results

**Source Logs:** [`results/wer_sign_to_text_trials.csv`](results/wer_sign_to_text_trials.csv) & [`results/wer_sign_to_text_summary.json`](results/wer_sign_to_text_summary.json)

| Evaluation Set / Cohort | Clips / Trials | Ref Words (`N`) | Substitutions (`S`) | Deletions (`D`) | Insertions (`I`) | Strict WER (%) | Local WS Ingest Mean (ms) | Mean E2E Vision RTT (ms) | Median E2E RTT (ms) | SD E2E RTT (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Holdout FSL Clip Benchmark** (Zero-Shot Qwen2.5-VL-7B) | 20 | 24 | 20 | 4 | 0 | **100.00%** | 9.49 | **5,497.82** | 5,322.57 | 2,068.95 |
| **Holdout ASL Clip Benchmark** (Zero-Shot, Anti-OCR Cropped) | 8 | 8 | 8 | 0 | 1 | **112.50%** | 8.50 | **3,895.65** | 2,936.91 | 1,926.93 |
| **Live Webcam — Cohort A (Deaf)** | *N/A (Hardware/Session Log)* | — | — | — | — | *See UAT Survey* | — | — | — | — |
| **Live Webcam — Cohort B (Interp.)** | *N/A (Hardware/Session Log)* | — | — | — | — | *See UAT Survey* | — | — | — | — |
| **Combined Automated Holdout Benchmark** | **28** | **32** | **28** | **4** | **1** | **103.12%** | **9.21** | **5,040.06** | **5,058.40** | **2,125.60** |

### 4.3 Latency Decomposition: Local WebSocket vs. Cloudflare Tunnel vs. GPU Compute

Direct timing probes (`n = 3`) separating `ST.ipynb` server-side `latency_ms` from total HTTPS round-trip time prove that **99.0% of Sign-to-Text latency comes from remote 7B VLM autoregressive decoding**, NOT BISIG's local client/server stack:

| Pipeline Segment | Mean Measured Time (ms) | Share of E2E Latency | Target Assessment |
| :--- | ---: | ---: | :--- |
| Local WebSocket 29-frame ingestion + bilateral wrist gate (`:8000/ws/match`) | **9.21 ms** | 0.2% | **Pass (`< 750 ms`)** |
| Cloudflare Quick Tunnel + HTTPS round-trip transport overhead | **38.59 ms** | 0.8% | **Pass (`< 750 ms`)** |
| Remote NVIDIA L4 GPU inference (`Qwen/Qwen2.5-VL-7B-Instruct`, 12 frames, `max_tokens=100`) | **3,977.53 ms** *(2,364.9 – 7,000.6 ms)* | **99.0%** | **Primary Bottleneck** |

### 4.4 Root-Cause Diagnostic Analysis of Zero-Shot WER & Latency

Inspecting the raw model traces in `results/wer_sign_to_text_summary.json` reveals two clear, actionable engineering root causes for Chapter 4 Discussion and Chapter 5 Recommendations:

1. **Zero-Shot FSL/ASL Domain Gap (Why WER = `100.0%–112.5%`):** Although `Qwen/Qwen2.5-VL-7B-Instruct` correctly perceives coarse static handshapes (e.g., describing ASL `hello` as *"Right hand in '5' shape, palm facing left"*), it was **not supervised or fine-tuned on Filipino Sign Language (FSL) or temporal sign gloss sequences**. Under open-vocabulary FSL prompting (`Target dictionary: Filipino Sign Language (FSL)`), it repeatedly hallucinated frequent or malformed Tagalog tokens (`kaya`, `kahit`, `kaypakapakat`, `kaypakapat`, `tingnan`).
2. **Unbounded Chain-of-Thought Repetition Loop (Why RTT Spiked to `7,000–9,136 ms`):** Because the baseline prompt asks for `ANALYSIS: ... SIGN: ...` with `max_tokens=100` and no stop sequence, the model frequently repeated the `ANALYSIS / SIGN` block 2–3 times until hitting the 100-token ceiling (`7,000.6 ms`), compared with `~2,365–2,567 ms` when stopping after a single pass.

---

## 5. Lightweight Mobile Optimization & Prompt Ablation Study

Directly addressing the thesis panel/adviser recommendation (*"make BISIG more lightweight for low-end devices and mobiles"*), a controlled 4-profile latency/bandwidth ablation and a closed-set 20-sign vocabulary check were executed against the same live NVIDIA L4 `Qwen/Qwen2.5-VL-7B-Instruct` server.  
**Source Logs:** [`results/ablation_lightweight_profiles.csv`](results/ablation_lightweight_profiles.csv) & [`results/ablation_lightweight_study.json`](results/ablation_lightweight_study.json)

### 5.1 Frame-Count, Resolution & Token-Budget Ablation (Low-End / Mobile Optimization)

| Vision Client Profile | Frames | Resolution | Max Tokens | Avg Upload Payload (KB) | Bandwidth Reduction | Mean GPU Time (ms) | Mean E2E RTT (ms) | Speedup vs Baseline | Target (`< 750 ms`) |
| :--- | ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| **Baseline (Current BISIG)** | 12 | `320×240` | 100 (CoT) | 58.7 | — | 3,356.6 | **3,516.1** | 1.00× | Exceeds |
| **Compact Output** | 12 | `320×240` | 16 (`SIGN:` only) | 58.7 | 0.0% | 1,350.3 | **1,387.0** | **2.54×** | Exceeds |
| **Mobile Balanced** | 6 | `224×168` | 16 (`SIGN:` only) | 17.6 | **-70.0%** | 801.6 | **829.8** | **4.24×** | Near Target |
| **Ultra-Light Mobile** | 4 | `224×168` | 16 (`SIGN:` only) | **11.6** | **-80.2%** | **620.9** | **653.2** | **5.38×** | **Pass (`< 750 ms`)** |

### 5.2 Closed-Set Vocabulary Prompting Check (`10` FSL Clips, 6-Frame Mobile Profile)

Constraining `Qwen/Qwen2.5-VL-7B-Instruct` to select from an explicit 20-word FSL vocabulary list reduced mean E2E latency to **`717.9 ms`** (`< 750 ms`), but yielded **`1 / 10` exact matches (`10.0%` accuracy / `90.0%` WER)** due to severe mode collapse onto the first listed candidate (`"hello"`).

### 5.3 Actionable Engineering Recommendations for Chapter 5

1. **Replace Zero-Shot VLM Decoding with Domain-Trained Sign Recognition:** Fine-tune `Qwen2.5-VL` via LoRA/QLoRA directly on the `9,814`-sign `Golgrax/bisig-fsl-dataset`, or deploy an on-device **MediaPipe Holistic landmark sequence classifier** (e.g., SPOTER / Pose-TGCN / BiLSTM quantized via ONNX Runtime Web / TensorFlow.js). On-device landmark classification eliminates both the remote GPU bottleneck (`3.98 s` → `< 50 ms`) and mobile upload bandwidth while achieving domain-grounded FSL accuracy.
2. **Adopt Lightweight Mobile Payload Budgets:**
   - **Sign-to-Text:** Drop verbose `ANALYSIS:` generation (`max_tokens=16`) and reduce mobile keyframes to `4–6` frames at `224×168` JPEG (cutting E2E latency by **5.38×** to **`653.2 ms`** and upload size by **80.2%** to **`11.6 KB`**).
   - **Text-to-Sign:** Prefer per-word WebSocket streaming (`/ws/translate`, mean **`137.54 ms`**) and strip non-essential dense face mesh points (`478` → `~40` contour/expression landmarks) for low-end mobile devices to cut `full_skeleton` JSON payloads by ~75–80%.

---

## 6. Reproducibility & Raw Artifact Index

| File | Contents |
| :--- | :--- |
| [`run_technical_benchmarks.py`](run_technical_benchmarks.py) | Reproducible script for Corpus Audit, Table 19 microbenchmarks, live Text-to-Sign REST/WS, Go Gateway & Auth/SQLite WAL tests |
| [`eval_wer_latency.py`](eval_wer_latency.py) | Live Sign-to-Text `/ws/match` holdout WER & E2E latency benchmark with anti-OCR banner cropping |
| [`eval_ablation_latency.py`](eval_ablation_latency.py) | Mobile/lightweight frame & token ablation + closed-set vocabulary diagnostic |
| [`results/local_microbenchmarks.json`](results/local_microbenchmarks.json) | Raw JSON evidence for Tables 16, 17, and 19 |
| [`results/text_to_sign_latency.csv`](results/text_to_sign_latency.csv) | All 40 live Text-to-Sign REST benchmark rows (cold, direct `:8000`, Gateway `:8080`, payload KB) |
| [`results/websocket_translate_latency.csv`](results/websocket_translate_latency.csv) | All 10 live `/ws/translate` WebSocket streaming latency rows |
| [`results/service_health_and_api_latency.json`](results/service_health_and_api_latency.json) | Service health, Auth/SQLite API latencies, 20-request concurrency test, and Bcrypt cost-10 timing |
| [`results/wer_sign_to_text_trials.csv`](results/wer_sign_to_text_trials.csv) | Raw per-clip ground-truth vs. predicted Sign-to-Text table (`N`, `S`, `D`, `I`, WER %, RTT ms) |
| [`results/wer_sign_to_text_summary.json`](results/wer_sign_to_text_summary.json) | Aggregated Table 20 metrics + NVIDIA L4 GPU vs. Cloudflare tunnel breakdown |
| [`results/ablation_lightweight_profiles.csv`](results/ablation_lightweight_profiles.csv) | 4-profile lightweight mobile latency & payload ablation CSV |
| [`results/ablation_lightweight_study.json`](results/ablation_lightweight_study.json) | Full ablation JSON including closed-set 20-vocab FSL diagnostic |
