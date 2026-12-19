# BISIG Lab Module 2 — Empirical WER & System Latency Evaluation Package

This folder contains the reproducible benchmark scripts, raw CSV/JSON measurement logs, and statistician-ready report for **Chapter 4 (Tables 16–20, SOP 1 & SOP 2)**.

## Main Report & Printable Formats (For Statistician / Chapter 4)
- **[BISIG_Technical_Evaluation_Report.md](BISIG_Technical_Evaluation_Report.md)** | **[PDF](BISIG_Technical_Evaluation_Report.pdf)** | **[DOCX](BISIG_Technical_Evaluation_Report.docx)** — Complete summary tables, hypothesis verdicts (`H1` vs `H0`), latency decomposition, and mobile optimization ablation results.
- **[README.pdf](README.pdf)** | **[README.docx](README.docx)** — Printable copy of this package guide.
- **[results/BISIG_Module2_Raw_Data_Logs.xlsx](results/BISIG_Module2_Raw_Data_Logs.xlsx)** — Multi-sheet Excel workbook consolidating all raw CSV/JSON benchmark tables with live `SUM` / `WER` / `AVERAGE` formulas.
- **Module 1 Reference Exports (`module1_docs/`)** — Printable PDF & DOCX copies of `Part1_Testing_Tools` and `Part2_Test_Documentation` (with embedded verification screenshots).

## Raw Data Logs (`results/`)
- `results/local_microbenchmarks.json` — Corpus audit (Table 16), static/TS checks (Table 17), and local kernel microbenchmarks (Table 19).
- `results/text_to_sign_latency.csv` — Live `GET /translate` latencies (`video` & `full_skeleton`, direct `:8000` & Go Gateway `:8080`).
- `results/websocket_translate_latency.csv` — Live `WS /ws/translate` streaming latencies.
- `results/service_health_and_api_latency.json` — 5-service health, Auth/SQLite WAL concurrency (20 parallel reads), and Bcrypt cost-10 timings.
- `results/wer_sign_to_text_trials.csv` — Per-clip Sign-to-Text ground truth vs. `Qwen/Qwen2.5-VL-7B-Instruct` prediction, `S/D/I/N`, strict WER %, and E2E RTT ms (Table 20).
- `results/wer_sign_to_text_summary.json` — Aggregated Table 20 WER/latency statistics and GPU vs. Cloudflare tunnel timing probes.
- `results/ablation_lightweight_profiles.csv` & `results/ablation_lightweight_study.json` — Lightweight mobile latency/bandwidth optimization study (`3,516 ms` → `653 ms`, `-80.2%` upload size).

## How to Reproduce
```bash
# 1. Start the BISIG ecosystem (export COLAB_URL from ST.ipynb for Sign-to-Text)
COLAB_URL="https://<your-tunnel>.trycloudflare.com" VM_API_URL="http://127.0.0.1:8000" S2T_API_URL="http://127.0.0.1:8000" bash start_all.sh

# 2. Run local kernel + live Text-to-Sign + Gateway + Auth/SQLite benchmarks
.venv/bin/python labs/module-2/run_technical_benchmarks.py

# 3. Run live Sign-to-Text WER & remote vision latency evaluation (Table 20)
COLAB_URL="https://<your-tunnel>.trycloudflare.com" .venv/bin/python labs/module-2/eval_wer_latency.py

# 4. Run lightweight mobile latency/bandwidth ablation
COLAB_URL="https://<your-tunnel>.trycloudflare.com" .venv/bin/python labs/module-2/eval_ablation_latency.py
```
