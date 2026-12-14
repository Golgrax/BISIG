<div align="center">

<img src="image/logo.png" alt="BISIG" width="76">

# BISIG

**Bidirectional Interface for Sign Intelligence & Gestures.**  
Two-way translation between Filipino Sign Language (FSL), American Sign Language (ASL), and spoken or written language directly in your browser.

![React 18](https://img.shields.io/badge/React-18-20232a?logo=react&logoColor=61dafb)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-5-646cff?logo=vite&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688?logo=fastapi&logoColor=white)
![Go](https://img.shields.io/badge/Go-1.25-00add8?logo=go&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![Hugging Face](https://img.shields.io/badge/Dataset-9%2C814%20FSL%20Signs-ffd21e?logo=huggingface&logoColor=000000)

</div>

![BISIG landing page showing Signs to Speech, Bridged. and dataset quick launcher](docs/screenshots/hero.png)

## Overview

Most sign language tools only work in one direction or focus solely on American Sign Language. BISIG bridges both sides of a conversation in a single web workspace: typed or spoken phrases render as interpolated 30 FPS MediaPipe skeletal animations or human reference videos, while webcam gestures are tracked locally via MediaPipe Holistic and decoded into live text transcripts.

All dataset browsing, Text-to-Sign generation, and Sign-to-Text camera recognition run without an installation step. Creating an account unlocks saved translation history, contribution points, and community verification reviews for the FSL corpus.

## Features

### Translation workspace

- **Text & voice to sign.** Type phrases, dictate via the Web Speech API (`fil-PH` or `en-US`), or accept dictionary autocomplete matches with `Tab` to generate FSL or ASL sequences.
- **Mixed or Pure lookup.** Mixed mode checks the selected language first (`fsl` or `asl`), falls back to the alternate language for missing words, and fingerspells unresolved terms; Pure mode restricts matches strictly to the chosen language.
- **Four visual renderers.** Switch between 30 FPS HTML5 canvas skeleton poses (with pose, color-coded hand fingers, and 468 face contours), an interactive Three.js **3D Avatar** (98-bone rig with 2-bone arm IK, 30-phalanx fingers, and ARKit facial expressions), original sign MP4 playlists, or combined server-rendered WebM video sequences.
- **Synchronized Human Reference overlay.** Optional picture-in-picture video follows multi-word skeleton playback word-for-word in the active language (`asl` or `fsl`) with buffered clip crossfading.
- **Live WebSocket streaming.** Press Space while typing in Live Stream mode to append animated words sequentially over `/vm-api/ws/translate` and settle smoothly into a neutral resting pose after idle timeouts.
- **Camera Sign-to-Text.** Extracts 543 MediaPipe Holistic landmarks on-device over a mirrored webcam canvas, filters out idle poses using wrist-movement spread gating, and streams active signing frames to Qwen2-VL over `/ws-match`.

### Dictionary, accounts & system tools

- **FSL Dictionary.** Filter `9,814` indexed signs across 11 categories (`Greetings`, `People`, `Food`, `Numbers`, `Places`, `Casual`, `Time`, `Family`, `Fun`, `Medical`, and `General`), bookmark favorites locally, and verify unreviewed clips.
- **Deep-linked Share panel.** Copy direct `.mp4` video URLs, `?sign=<word>` dictionary post links, pre-filled captions for social posts and reels, or editable `mailto:` email drafts.
- **User dashboard & moderation.** SQLite-backed accounts record translation history (`10 pts`), dictionary reviews (`50 pts`), and pending submissions reviewed in the Admin moderation queue.
- **Sign-Link Directory & research view.** Lists interpreter/establishment registries, trusted external sign learning resources, system architecture summaries, and the downloadable complete thesis manuscript (Chapters 1–5 & Appendices at [`Frontend/public/public.pdf`](Frontend/public/public.pdf) and [`Frontend/public/CHAPTER 1-5 BISIG.docx`](Frontend/public/CHAPTER%201-5%20BISIG.docx)).
- **Theme sync & accessibility.** Automatically follows the browser's light/dark preference (`System`, `Light`, `Dark`) and includes a persistent accessibility panel for font scaling, high contrast, underlined links, system UI font, and reduced motion.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/translator.png" alt="BISIG Text-to-Sign Translator with phrase composer and interactive 3D Avatar viewport"><br><sub><b>Text-to-Sign Translator.</b> Phrase composer, language/format controls, and 98-bone 3D Avatar signing live.</sub></td>
    <td width="50%"><img src="docs/screenshots/sign-to-text.png" alt="BISIG Camera Sign-to-Text interface with pose framing instructions and live transcript panel"><br><sub><b>Camera Sign-to-Text.</b> Local MediaPipe Holistic landmark extraction with live transcript log.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/dictionary.png" alt="BISIG FSL Dictionary showing searchable categorized sign cards"><br><sub><b>FSL Dictionary.</b> Searchable 9,814-sign library with saved bookmarks, sharing, and verification.</sub></td>
    <td width="50%"><img src="docs/screenshots/research-dark.png" alt="BISIG Research and System Architecture page in GitHub Dark mode"><br><sub><b>Research & Architecture.</b> System overview, dataset metrics, and dark theme synced to browser settings.</sub></td>
  </tr>
</table>

## How translation works

### Text-to-Sign pipeline

1. **Lookup.** Requests hit `GET /vm-api/translate` (or stream word-by-word over `WS /vm-api/ws/translate`) in [`Backend-API/main.py`](Backend-API/main.py). Whole-phrase matches are tried before splitting individual words.
2. **Variant & fallback resolution.** In [`Backend-API/services/video_service.py`](Backend-API/services/video_service.py), FSL lookups match local or remote variant files (`Variant A` / `Variant B`), falling back to ASL (or FSL for ASL queries) in `mixed` mode and then letter-by-letter fingerspelling if needed.
3. **Coordinate interpolation.** Consecutive word skeletons are bridged with linear interpolation (`15` frames in batch sequences, `20` frames in WebSocket streams) so arms and hands glide between vocabulary terms instead of snapping.
4. **Media routing.** Original video playback and the picture-in-picture Human Reference resolve language-specific paths through `/vm-api/videos/{lang}/{filename}`, keeping ASL and FSL clips separated across mixed-language phrases.

### Sign-to-Text pipeline

1. **Local extraction.** MediaPipe Holistic runs in the browser ([`Frontend/src/components/SignToText.tsx`](Frontend/src/components/SignToText.tsx)), extracting upper-body pose, both hands, and facial contours locally.
2. **Wrist-movement gating.** [`sign_to_text/backend/main.py`](sign_to_text/backend/main.py) measures normalized wrist coordinate spread (`> 4%` of frame width across recent frames) before accepting active sequences so resting poses stay unsubmitted.
3. **Vision-Language matching.** Subsampled signing frames (`12` frames per window) and candidate vocabulary filters (`fsl`, `asl`, or `all`) are evaluated by `QwenMatcher` via Ollama or a configured Colab tunnel endpoint.

### Service topology

| Service | Port | Responsibility |
| --- | --- | --- |
| Vite dev server ([`Frontend/vite.config.ts`](Frontend/vite.config.ts)) | `5173` | Frontend app and dev proxy for `/api`, `/vm-api`, `/videos`, `/skeleton_videos`, `/ws-match` |
| Express auth server ([`Frontend/server/index.js`](Frontend/server/index.js)) | `3001` | SQLite auth (`/api/login`, `/api/signup`), history, stats, directory, and verification queue |
| FastAPI translation engine ([`Backend-API/main.py`](Backend-API/main.py)) | `8000` | Text-to-Sign lookup, landmark extraction, skeleton WebSocket, and combined WebM rendering |
| Vision recognition backend ([`sign_to_text/backend/main.py`](sign_to_text/backend/main.py)) | `8005` | WebSocket matching (`/ws/match`), wrist-activity gating, and Qwen2-VL integration |
| Go unified gateway ([`FSL-Datasets/main.go`](FSL-Datasets/main.go)) | `8080` | Production static assets (`/dist`), `/videos` media server (`api.json`), and `/api` + `/vm-api` proxy |

## Tech stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 18, TypeScript 5, Vite 5, Three.js, COBE, Framer Motion, Lucide React |
| Client pose & speech | MediaPipe Holistic (`@mediapipe/holistic`), HTML5 Canvas, Web Speech API |
| Auth & persistence | Express 5, SQLite (`better-sqlite3`), `bcryptjs` |
| Translation & vision | Python, FastAPI, Uvicorn, OpenCV, MediaPipe, NumPy, HTTPX, Qwen2-VL |
| Media gateway & dataset | Go 1.25 (Gin), Hugging Face (`Golgrax/bisig-fsl-dataset`) |

## Getting started

### Prerequisites

- Node.js 18+ and npm
- Python 3.10+ (for `Backend-API` and `sign_to_text`)
- Go 1.25+ (for `FSL-Datasets` unified server)
- System OpenGL libs on Linux when running MediaPipe/OpenCV backends (`libgles2`, `libegl1`, `libgl1`, `libglib2.0-0`)

### Full ecosystem startup

Clone the repository and run the workspace launcher script, optionally pointing `COLAB_URL` at your vision model endpoint:

```sh
git clone https://github.com/Golgrax/BISIG.git
cd BISIG
chmod +x start_all.sh
COLAB_URL="https://your-tunnel-url.loca.lt/" ./start_all.sh
```

By default [`start_all.sh`](start_all.sh) checks dependencies, downloads `FSL-Datasets/metadata/api.json` from Hugging Face if missing, builds `Frontend/dist`, and starts all services (`5173`, `3001`, `8000`, `8005`, `8080`).

### Frontend-only development

To run the React interface and SQLite auth server locally while proxying translation requests to configured API endpoints:

```sh
cd Frontend
npm install
npm run dev
```

Vite opens at <http://localhost:5173> and Express listens on port `3001`.

### Downloading the FSL dataset (optional)

For hosting media locally with [`FSL-Datasets`](FSL-Datasets/README.md):

```sh
pip install -U "huggingface_hub[cli]"
huggingface-cli download Golgrax/bisig-fsl-dataset --repo-type dataset --local-dir FSL-Datasets --include "videos/*"
huggingface-cli download Golgrax/bisig-fsl-dataset --repo-type dataset --local-dir FSL-Datasets --include "metadata/api.json"
```

### Scripts

Run inside [`Frontend/`](Frontend/package.json):

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts Express (`server/index.js`) and Vite dev server together |
| `npm run server` | Starts Express auth and verification API on port `3001` |
| `npm run build` | Type-checks with `tsc` and outputs production assets to `Frontend/dist/` |
| `npm run preview` | Previews the built `dist/` bundle |
| `npm run lint` | Runs ESLint across TypeScript sources |

### Configuration

- **Vision server URL.** Pass `COLAB_URL` or `VISION_SERVER_URL` in the environment (or configure interactively inside Sign-to-Text LLM Settings) to point [`sign_to_text/backend/main.py`](sign_to_text/backend/main.py) at a remote Qwen2-VL endpoint.
- **Translation backend config.** [`Backend-API/config.json`](Backend-API/config.json) defines `asl_base_url`, `fsl_base_url`, `search_online`, and `save_skeleton_videos`.

## Project structure

```
BISIG/
├── Frontend/
│   ├── src/
│   │   ├── components/    LandingPage, TranslatorPage, DictionaryPage, DirectoryPage,
│   │   │                  ResearchPage, DashboardPage, AdminDashboard, SignToText,
│   │   │                  SkeletonPlayer, Navbar, Footer, SidePanel, Stepper,
│   │   │                  SpotlightTour, AccessibilityWidget, TiltCard, Toast
│   │   │   └── artwork/   AvatarPosePlayer, Hero3DMan, poseRetargeter (98-bone IK),
│   │   │                  CobeGlobe, AnimatedBeamFlow, ThreeWireframeTerrain
│   │   ├── styles/        theme.css (Primer Light/Dark tokens) & landing.css
│   │   ├── data/          fsl_dictionary.json (9,814 signs) & verified_signs.json
│   │   └── constants.ts   Team profiles & core capability metadata
│   ├── server/            index.js (Express + SQLite auth, history & moderation API)
│   ├── public/            Static assets, portraits & complete thesis (public.pdf, CHAPTER 1-5 BISIG.docx)
│   └── vite.config.ts     Dev server and backend reverse-proxy configuration
├── Backend-API/           FastAPI Text-to-Sign engine, WebSocket stream & skeleton extractor
├── sign_to_text/backend/  FastAPI Sign-to-Text WebSocket recognizer & QwenMatcher
├── FSL-Datasets/          Go Gin media gateway serving /videos, /api.json & reverse proxies
├── docs/screenshots/      UI screenshots referenced in this README
└── start_all.sh           Full multi-service startup script
```

## Team & Credits

### Team

- **Karl Benjamin Bughaw** — Lead Developer (Go gateway, FastAPI translation engine, Express backend & orchestration)
- **John Lennon Sanchez** — AI Researcher (MediaPipe Holistic landmark pipeline, Qwen2-VL matching & wrist-motion gating)
- **Benz Robinson Azuela** — UI/UX Designer (Interface architecture, canvas skeleton overlay & accessibility controls)
- **Suzanne Hyacinth Habitan** — UI/UX Designer (FSL dictionary taxonomy, responsive layouts & verification workflows)

### Data sources & further reading

- **FSL Dataset**: Sign video resources curated with reference to **Iglesia ni Cristo** FSL materials and hosted at [`Golgrax/bisig-fsl-dataset`](https://huggingface.co/datasets/Golgrax/bisig-fsl-dataset).
- **ASL Dataset**: Reference ASL clips sourced from **Pocket Sign ASL** ([`pocketsign.org`](https://www.pocketsign.org/)).
- **Thesis paper**: Full Chapters 1–5 and Appendices included locally at [`Frontend/public/public.pdf`](Frontend/public/public.pdf) (DOCX source at [`Frontend/public/CHAPTER 1-5 BISIG.docx`](Frontend/public/CHAPTER%201-5%20BISIG.docx)).

## License

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE) for details.
