# vision_service.py - Sign-to-Text motion gating and Qwen2-VL matching bridge
# Copyright 2026 Karl Benjamin R. Bughaw
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import os
import json
import httpx
import numpy as np

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_FILE = os.path.join(BASE_DIR, "colab_config.json")


def get_persisted_vision_url():
    """Return configured remote Qwen2-VL base URL from env or colab_config.json."""
    env_url = os.environ.get("COLAB_URL") or os.environ.get("VISION_SERVER_URL")
    if env_url:
        return env_url.strip()
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                raw = json.load(f).get("colab_url")
            if raw:
                expanded = os.path.expandvars(raw)
                if "$" not in expanded and expanded != "THE url OF THE LMM Visual":
                    return expanded.strip()
        except Exception:
            return None
    return None


def save_persisted_vision_url(url: str):
    """Persist dynamically supplied Vision Server URL safely."""
    try:
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump({"colab_url": url.strip()}, f)
    except Exception:
        pass


def has_hand_activity(frames) -> bool:
    """Detect dynamic hand articulation across either wrist (coordinate spread > 4%)."""
    if len(frames) < 10:
        return False
    rw_pts = []
    lw_pts = []
    for f in frames:
        rh = f.get("right_hand")
        lh = f.get("left_hand")
        if rh and len(rh) > 0:
            rw_pts.append((rh[0]["x"], rh[0]["y"]))
        if lh and len(lh) > 0:
            lw_pts.append((lh[0]["x"], lh[0]["y"]))

    def _has_spread(pts) -> bool:
        if len(pts) < 5:
            return False
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        return (max(xs) - min(xs)) > 0.04 or (max(ys) - min(ys)) > 0.04

    return _has_spread(rw_pts) or _has_spread(lw_pts)


class QwenVisionMatcher:
    """Forwards 12 uniformly subsampled webcam frames to remote Qwen-VL API."""

    def __init__(self, colab_url: str):
        clean = (colab_url or "").strip().rstrip("/")
        self.colab_url = clean if clean.startswith(("http://", "https://")) else ""
        self.headers = {"bypass-tunnel-reminder": "true"}
        self.client = httpx.AsyncClient(timeout=60.0, headers=self.headers, follow_redirects=True)

    async def find_match(self, frame_buffer, preferred_lang=None, threshold=0.3):
        if not self.colab_url or not frame_buffer:
            return None, 0.0, None, 0.0

        images = [f.get("image") for f in frame_buffer if f.get("image")]
        if not images:
            return None, 0.0, "Blind (No Image)", 0.0

        max_frames = 12
        if len(images) > max_frames:
            indices = [int(i) for i in np.linspace(0, len(images) - 1, max_frames)]
            images = [images[i] for i in indices]

        lang_norm = str(preferred_lang or "all").strip().lower()
        if lang_norm == "fsl":
            dict_hint = "Target dictionary: Filipino Sign Language (FSL)."
        elif lang_norm == "asl":
            dict_hint = "Target dictionary: American Sign Language (ASL)."
        else:
            dict_hint = "Target dictionary: Filipino Sign Language (FSL) or American Sign Language (ASL)."

        try:
            prompt = (
                "You are an expert Sign Language Interpreter. "
                f"{dict_hint} "
                "Analyze the provided sequence of video frames.\n"
                "INSTRUCTIONS:\n"
                "1. MORPHOLOGICAL ANALYSIS: Briefly describe the hand shapes and movement. "
                "Ignore background and clothing.\n"
                "2. IDENTIFIED SIGN: Identify the sign. Output ONLY the word or short phrase. No sentences.\n"
                "Format:\n"
                "ANALYSIS: [description]\n"
                "SIGN: [word/phrase]"
            )
            content = [{"type": "text", "text": prompt}]
            for img_b64 in images:
                if not img_b64.startswith("data:"):
                    img_b64 = f"data:image/jpeg;base64,{img_b64}"
                content.append({"type": "image_url", "image_url": {"url": img_b64}})

            payload = {
                "messages": [{"role": "user", "content": content}],
                "stream": False,
                "max_tokens": 100,
                "temperature": 0.1,
            }
            response = await self.client.post(f"{self.colab_url}/v1/chat/completions", json=payload)
            if response.status_code != 200:
                return None, 0.0, f"Vision HTTP {response.status_code}", 0.0

            raw_content = response.json()["choices"][0]["message"]["content"].strip()
            prediction = None
            for line in raw_content.split("\n"):
                if "sign:" in line.lower():
                    raw_pred = line.split(":", 1)[1].strip().lower()
                    for filler in [
                        "the sign is",
                        "the gesture is",
                        "this is the sign for",
                        "appears to be",
                        "is likely",
                        "could be",
                        "sign for",
                    ]:
                        if raw_pred.startswith(filler):
                            raw_pred = raw_pred.replace(filler, "", 1).strip()
                    prediction = "".join(e for e in raw_pred if e.isalnum() or e.isspace()).strip()
                    break

            if prediction and len(prediction.split()) > 5 and "sign" in prediction:
                prediction = prediction.split()[-1]

            if prediction:
                return prediction, 0.95, prediction, 0.05
        except httpx.TimeoutException:
            return None, 0.0, "Vision Timeout", 0.0
        except httpx.RequestError as e:
            print(f"QwenVisionMatcher connection error: {e}")
            return None, 0.0, "Vision Unreachable", 0.0
        except Exception as e:
            print(f"QwenVisionMatcher error: {e}")

        return None, 0.0, None, 0.0
