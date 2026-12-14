# video_service.py - Manages sign language video retrieval and sequencing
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

import httpx
import os
import json
import asyncio
import aiofiles
import re
import hashlib
from services import skeleton_service

# Load config relative to this file
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_PATH = os.path.join(BASE_DIR, "config.json")
CACHE_PATH = os.path.join(BASE_DIR, "cache.json")
VIDEOS_DIR = os.path.join(BASE_DIR, "videos")
SKELETONS_DIR = os.path.join(BASE_DIR, "skeletons")
SKELETON_VIDEOS_DIR = os.path.join(BASE_DIR, "skeleton_videos")

# Ensure base directories exist
for d in [VIDEOS_DIR, SKELETONS_DIR, SKELETON_VIDEOS_DIR]:
    if not os.path.exists(d):
        os.makedirs(d)

if os.path.exists(CONFIG_PATH):
    with open(CONFIG_PATH, 'r') as f:
        config = json.load(f)
    ASL_BASE_URL = config.get("asl_base_url", "https://pocketsign.s3-us-west-2.amazonaws.com/")
    FSL_BASE_URL = config.get("fsl_base_url", "http://161.118.197.176:8080/")
    SEARCH_ONLINE = config.get("search_online", True)
    SAVE_SKELETON_VIDEOS = config.get("save_skeleton_videos", True)
else:
    ASL_BASE_URL = "https://pocketsign.s3-us-west-2.amazonaws.com/"
    FSL_BASE_URL = "http://161.118.197.176:8080/"
    SEARCH_ONLINE = True
    SAVE_SKELETON_VIDEOS = True

def load_cache():
    if os.path.exists(CACHE_PATH):
        try:
            with open(CACHE_PATH, 'r') as f:
                return json.load(f)
        except:
            return {}
    return {}

def save_cache(cache):
    with open(CACHE_PATH, 'w') as f:
        json.dump(cache, f, indent=2)

_cache = load_cache()
_shared_http_client = None


def _get_http_client() -> httpx.AsyncClient:
    global _shared_http_client
    if _shared_http_client is None or _shared_http_client.is_closed:
        _shared_http_client = httpx.AsyncClient(timeout=20.0, follow_redirects=True)
    return _shared_http_client

def get_lang_dir(base_dir, lang):
    d = os.path.join(base_dir, lang)
    if not os.path.exists(d):
        os.makedirs(d)
    return d

async def get_or_fetch_video(word: str, lang: str = "asl", is_letter: bool = False):
    word = word.lower().strip()
    # Allow spaces, parentheses and alphanumeric characters
    if not word or not re.match(r'^[a-z0-9\s\(\)]+$', word):
        return None

    lang_video_dir = get_lang_dir(VIDEOS_DIR, lang)
    
    # Check for variants if lang is fsl
    if lang == "fsl" and not is_letter:
        import glob
        import random
        
        # Check local variants first
        variant_pattern = os.path.join(lang_video_dir, f"{word} (Variant *).mp4")
        local_variants = glob.glob(variant_pattern)
        
        if local_variants:
            chosen_local = random.choice(local_variants)
            filename = os.path.basename(chosen_local)
            return {"word": word, "filename": filename, "type": "word", "lang": lang}

    # Default filename
    filename = f"{word}.mp4"
    local_path = os.path.join(lang_video_dir, filename)

    # 1. Check if we already have it locally
    if os.path.exists(local_path):
        base_url = ASL_BASE_URL if lang == "asl" else FSL_BASE_URL
        remote_url = f"{base_url}{filename}".replace(" ", "%20")
        return {"word": word, "filename": filename, "type": "letter" if is_letter else "word", "lang": lang, "remote_url": remote_url}

    # 1b. If a custom or edited skeleton JSON already exists on disk, serve it directly without fetching MP4
    custom_skel_path = os.path.join(get_lang_dir(SKELETONS_DIR, lang), f"{word}.json")
    if os.path.exists(custom_skel_path):
        base_url = ASL_BASE_URL if lang == "asl" else FSL_BASE_URL
        remote_url = f"{base_url}{filename}".replace(" ", "%20")
        return {
            "word": word,
            "filename": filename,
            "type": "letter" if is_letter else "word",
            "lang": lang,
            "remote_url": remote_url,
            "custom_skeleton": True,
        }

    # 2. Check cache to see if we've already marked it as non-existent for this lang
    cache_key = f"{lang}:{word}"
    if cache_key in _cache and _cache[cache_key] is None:
        return None

    # 3. If we don't have it and SEARCH_ONLINE is False, stop here
    if not SEARCH_ONLINE:
        return None

    # 4. Fetch from appropriate URL and save locally
    base_url = ASL_BASE_URL if lang == "asl" else FSL_BASE_URL
    
    client = _get_http_client()
    # For FSL, try exact filename first (Go gateway already resolves root variants), then explicit variants
    filenames_to_try = [filename]
    if lang == "fsl" and not is_letter:
        filenames_to_try.append(f"{word} (Variant A).mp4")
        filenames_to_try.append(f"{word} (Variant B).mp4")

    for fname in filenames_to_try:
        url = f"{base_url}{fname}"
        try:
            # Replace spaces with %20 for URL
            encoded_url = url.replace(" ", "%20")
            response = await client.get(encoded_url)
            if response.status_code == 200:
                # If we got a response, ensure we save it with a safe filename
                # but use the original fname for the local path
                save_name = fname if fname.endswith(".mp4") else f"{fname}.mp4"
                target_path = os.path.join(lang_video_dir, save_name)
                async with aiofiles.open(target_path, mode='wb') as f:
                    await f.write(response.content)

                _cache[cache_key] = save_name
                save_cache(_cache)
                return {"word": word, "filename": save_name, "type": "letter" if is_letter else "word", "lang": lang, "remote_url": encoded_url}
        except Exception as e:
            print(f"Error fetching {fname} for {lang}: {e}")
            continue

    # If none found
    _cache[cache_key] = None
    save_cache(_cache)
    return None

def _round_landmarks(lms):
    if not isinstance(lms, list):
        return None
    out = []
    for lm in lms:
        if not isinstance(lm, dict):
            continue
        item = {
            "x": round(float(lm.get("x", 0.0)), 4),
            "y": round(float(lm.get("y", 0.0)), 4),
            "z": round(float(lm.get("z", 0.0)), 4),
        }
        if "visibility" in lm and lm["visibility"] is not None:
            item["visibility"] = round(float(lm["visibility"]), 4)
        out.append(item)
    return out if out else None

def compact_skeleton_frames(frames):
    if not isinstance(frames, list) or len(frames) == 0:
        raise ValueError("Frames array must be non-empty")
    if len(frames) > 1200:
        raise ValueError("Animation exceeds 1200 frame maximum")
    cleaned = []
    for f in frames:
        if not isinstance(f, dict):
            continue
        cleaned.append({
            "pose": _round_landmarks(f.get("pose")),
            "left_hand": _round_landmarks(f.get("left_hand")),
            "right_hand": _round_landmarks(f.get("right_hand")),
            "face": [] if isinstance(f.get("face"), list) and len(f["face"]) == 0 else _round_landmarks(f.get("face")),
        })
    if not cleaned:
        raise ValueError("No valid skeleton frames provided")
    return backfill_missing_faces(cleaned)


_NEUTRAL_FACE_CACHE = None


def _load_neutral_face_template():
    global _NEUTRAL_FACE_CACHE
    if _NEUTRAL_FACE_CACHE is not None:
        return _NEUTRAL_FACE_CACHE
    tpl_path = os.path.join(BASE_DIR, "neutral_pose.json")
    try:
        with open(tpl_path, "r") as f:
            raw = json.load(f)
        node = raw[0] if isinstance(raw, list) and raw else raw
        face = node.get("face") or []
        pose = node.get("pose") or []
        if len(face) >= 468 and len(pose) >= 13:
            sh_span = max(0.18, abs(pose[11]["x"] - pose[12]["x"]))
            nose = face[1]
            offsets = [
                (pt["x"] - nose["x"], pt["y"] - nose["y"], pt.get("z", 0.0) - nose.get("z", 0.0))
                for pt in face
            ]
            _NEUTRAL_FACE_CACHE = (sh_span, offsets)
            return _NEUTRAL_FACE_CACHE
    except Exception:
        pass
    _NEUTRAL_FACE_CACHE = False
    return _NEUTRAL_FACE_CACHE


def backfill_missing_faces(frames):
    """Populates real MediaPipe 478-point face landmarks aligned to each frame's head when missing."""
    if not isinstance(frames, list) or not frames:
        return frames
    tpl = _load_neutral_face_template()
    if not tpl:
        return frames
    tpl_sh_span, offsets = tpl
    for frame in frames:
        if not isinstance(frame, dict):
            continue
        pose = frame.get("pose") or []
        # Hide legacy Blank Rig unused leg placeholders sitting at center (0.5, 0.5)
        if isinstance(pose, list) and len(pose) >= 29:
            leg_targets = {25: (0.57, 0.96), 26: (0.43, 0.96), 27: (0.57, 1.18), 28: (0.43, 1.18)}
            for l_idx, (lx, ly) in leg_targets.items():
                pt = pose[l_idx]
                if isinstance(pt, dict) and abs(float(pt.get("x", 0)) - 0.5) < 1e-4 and abs(float(pt.get("y", 0)) - 0.5) < 1e-4:
                    pt["x"], pt["y"], pt["visibility"] = lx, ly, 0.05
        cur_face = frame.get("face")
        if isinstance(cur_face, list):
            continue
        nose = pose[0] if len(pose) > 0 and isinstance(pose[0], dict) else {"x": 0.5, "y": 0.19, "z": -0.04}
        lsh = pose[11] if len(pose) > 11 and isinstance(pose[11], dict) else None
        rsh = pose[12] if len(pose) > 12 and isinstance(pose[12], dict) else None
        sh_span = max(0.14, abs(lsh["x"] - rsh["x"])) if (lsh and rsh) else 0.22
        scale = sh_span / tpl_sh_span
        nx, ny, nz = float(nose.get("x", 0.5)), float(nose.get("y", 0.19)), float(nose.get("z", -0.04))
        frame["face"] = [
            {
                "x": round(nx + dx * scale, 4),
                "y": round(ny + dy * scale, 4),
                "z": round(nz * 0.0 + dz * scale - 0.02, 4),
            }
            for (dx, dy, dz) in offsets
        ]
    return frames

async def save_skeleton_override(word: str, lang: str, frames: list):
    clean_word = word.lower().strip()
    clean_lang = (lang or "fsl").lower().strip()
    if clean_lang not in ("fsl", "asl"):
        raise ValueError("Language must be 'fsl' or 'asl'")
    if not clean_word or not re.match(r'^[a-z0-9\s\(\)]+$', clean_word):
        raise ValueError("Invalid word format (alphanumeric, spaces, parentheses only)")

    cleaned_frames = compact_skeleton_frames(frames)
    skel_dir = get_lang_dir(SKELETONS_DIR, clean_lang)
    target_path = os.path.join(skel_dir, f"{clean_word}.json")
    tmp_path = os.path.join(skel_dir, f".tmp_{clean_word}_{os.getpid()}.json")

    async with aiofiles.open(tmp_path, mode='w') as f:
        await f.write(json.dumps(cleaned_frames))
    os.replace(tmp_path, target_path)

    # Clear negative cache entry and stale pre-rendered skeleton video
    cache_key = f"{clean_lang}:{clean_word}"
    if cache_key in _cache and _cache[cache_key] is None:
        _cache.pop(cache_key, None)
        save_cache(_cache)

    stale_vid = os.path.join(get_lang_dir(SKELETON_VIDEOS_DIR, clean_lang), f"{clean_word}_skeleton.webm")
    if os.path.exists(stale_vid):
        try:
            os.remove(stale_vid)
        except Exception:
            pass

    return {"word": clean_word, "lang": clean_lang, "frameCount": len(cleaned_frames)}

async def get_editable_word_skeleton(word: str, lang: str = "fsl", mode: str = "mixed", refresh: bool = False):
    clean_word = word.lower().strip()
    clean_lang = (lang or "fsl").lower().strip()
    if clean_lang not in ("fsl", "asl"):
        clean_lang = "fsl"
    if not clean_word or "/" in clean_word or "\\" in clean_word or ".." in clean_word:
        return None

    is_safe_single = bool(re.match(r'^[a-z0-9\s\(\)]+$', clean_word))
    if is_safe_single and not refresh:
        direct_path = os.path.join(get_lang_dir(SKELETONS_DIR, clean_lang), f"{clean_word}.json")
        if os.path.exists(direct_path):
            try:
                async with aiofiles.open(direct_path, mode='r') as f:
                    content = await f.read()
                    if content.strip():
                        return {
                            "word": clean_word,
                            "lang": clean_lang,
                            "frames": backfill_missing_faces(json.loads(content)),
                            "filename": f"{clean_word}.mp4",
                            "source": "skeleton_file",
                        }
            except Exception:
                pass

    # Fallback: resolve single word via video lookup (supports Variant videos + ASL fallback in mixed mode)
    vid = None
    if is_safe_single:
        vid = await get_or_fetch_video(clean_word, lang=clean_lang, is_letter=(len(clean_word) == 1))
        if not vid and mode == "mixed":
            other = "asl" if clean_lang == "fsl" else "fsl"
            vid = await get_or_fetch_video(clean_word, lang=other, is_letter=(len(clean_word) == 1))

    if vid:
        skel = None
        if refresh:
            vid_path = os.path.join(VIDEOS_DIR, vid.get("lang", clean_lang), vid["filename"])
            if os.path.exists(vid_path):
                skel = await skeleton_service.extract_skeleton(vid_path)
        if not skel:
            skel = await get_skeleton_for_video(vid)
        if skel:
            return {
                "word": vid["word"],
                "lang": vid.get("lang", clean_lang),
                "frames": skel,
                "filename": vid.get("filename", f"{clean_word}.mp4"),
                "remote_url": vid.get("remote_url"),
                "source": "extracted" if refresh else "skeleton_file",
            }

    # Final fallback: resolve multi-word phrase or hyphenated/punctuated phrase into full combined frames
    phrase_frames = await get_full_skeleton_data(clean_word, lang=clean_lang, mode=mode)
    if phrase_frames:
        return {
            "word": clean_word,
            "lang": clean_lang,
            "frames": phrase_frames,
            "filename": f"{clean_word}.mp4",
            "remote_url": None,
            "source": "phrase_combined",
        }
    return None

async def get_skeleton_for_video(video_info: dict):
    if not video_info:
        return None
    
    word = video_info["word"]
    lang = video_info.get("lang", "asl")
    filename = video_info["filename"]
    
    video_path = os.path.join(VIDEOS_DIR, lang, filename)
    skeleton_filename = f"{word}.json"
    skeleton_path = os.path.join(get_lang_dir(SKELETONS_DIR, lang), skeleton_filename)

    if os.path.exists(skeleton_path):
        try:
            async with aiofiles.open(skeleton_path, mode='r') as f:
                content = await f.read()
                if content.strip():
                    return backfill_missing_faces(json.loads(content))
        except Exception as e:
            print(f"Error loading skeleton for {word}: {e}. Re-extracting...")
            try: os.remove(skeleton_path)
            except: pass

    skeleton_data = await skeleton_service.extract_skeleton(video_path)
    if skeleton_data:
        async with aiofiles.open(skeleton_path, mode='w') as f:
            await f.write(json.dumps(skeleton_data))
    
    return skeleton_data

async def get_skeleton_video_for_word(video_info: dict):
    if not video_info:
        return None
    
    import base64
    import tempfile
    
    word = video_info["word"]
    lang = video_info.get("lang", "asl")
    
    # If saving is enabled, check existing or render to disk
    if SAVE_SKELETON_VIDEOS:
        skeleton_video_filename = f"{word}_skeleton.webm"
        skeleton_video_path = os.path.join(get_lang_dir(SKELETON_VIDEOS_DIR, lang), skeleton_video_filename)

        if os.path.exists(skeleton_video_path):
            return {"filename": skeleton_video_filename, "lang": lang}

        skeleton_data = await get_skeleton_for_video(video_info)
        if not skeleton_data:
            return None
        
        loop = asyncio.get_event_loop()
        await loop.run_in_executor(None, skeleton_service.render_skeleton_video, skeleton_data, skeleton_video_path)
        return {"filename": skeleton_video_filename, "lang": lang}
    
    # If saving is disabled, render to temp and return base64
    else:
        skeleton_data = await get_skeleton_for_video(video_info)
        if not skeleton_data:
            return None
            
        temp_dir = tempfile.gettempdir()
        temp_path = os.path.join(temp_dir, f"{word}_temp_skeleton.webm")
        
        loop = asyncio.get_event_loop()
        await loop.run_in_executor(None, skeleton_service.render_skeleton_video, skeleton_data, temp_path)
        
        if os.path.exists(temp_path):
            async with aiofiles.open(temp_path, mode='rb') as f:
                video_bytes = await f.read()
            
            base64_str = base64.b64encode(video_bytes).decode('utf-8')
            data_uri = f"data:video/webm;base64,{base64_str}"
            
            try:
                os.remove(temp_path)
            except:
                pass
                
            return {"video_blob": data_uri, "lang": lang}
    
    return None

async def get_full_skeleton_data(text: str, lang: str = "asl", mode: str = "mixed"):
    """
    Combines skeleton JSONs for the whole phrase and performs interpolation in memory.
    """
    video_results = await process_text(text, lang=lang, mode=mode, include_skeleton=True)
    if not video_results:
        return None

    all_frames = []
    for result in video_results:
        current_skeleton = result.get("skeleton")
        if not current_skeleton: continue
        
        if all_frames:
            last_frame = all_frames[-1]
            first_frame_new = current_skeleton[0]
            interpolation = skeleton_service.interpolate_frames(last_frame, first_frame_new, num_frames=15)
            all_frames.extend(interpolation)
        
        all_frames.extend(current_skeleton)

    all_frames = skeleton_service.stabilize_skeleton(all_frames)
    return all_frames

async def get_full_skeleton_video_data(text: str, lang: str = "asl", mode: str = "mixed"):
    """
    Generates a combined skeleton video and returns it as a base64 Data URI.
    """
    import base64
    import tempfile
    
    text_hash = hashlib.sha256(f"{lang}:{mode}:{text.lower().strip()}".encode()).hexdigest()[:16]
    temp_dir = tempfile.gettempdir()
    combined_video_path = os.path.join(temp_dir, f"combined_{text_hash}.webm")

    # Get all individual word results
    video_results = await process_text(text, lang=lang, mode=mode, include_skeleton=True)
    if not video_results:
        return None

    all_frames = []
    for result in video_results:
        current_skeleton = result.get("skeleton")
        if not current_skeleton: continue
        
        if all_frames:
            last_frame = all_frames[-1]
            first_frame_new = current_skeleton[0]
            interpolation = skeleton_service.interpolate_frames(last_frame, first_frame_new, num_frames=15)
            all_frames.extend(interpolation)
        
        all_frames.extend(current_skeleton)

    if not all_frames:
        return None

    # Stabilize
    all_frames = skeleton_service.stabilize_skeleton(all_frames)

    # Render the combined video to temporary storage
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(None, skeleton_service.render_skeleton_video, all_frames, combined_video_path)
    
    if os.path.exists(combined_video_path):
        async with aiofiles.open(combined_video_path, mode='rb') as f:
            video_bytes = await f.read()
        
        base64_str = base64.b64encode(video_bytes).decode('utf-8')
        data_uri = f"data:video/webm;base64,{base64_str}"
        
        # Cleanup
        try:
            os.remove(combined_video_path)
        except:
            pass
            
        return data_uri
    
    return None

async def get_word_skeleton(word: str, lang: str = "asl", mode: str = "mixed"):
    """
    Retrieves skeleton data for a single word or its spelled letters,
    interpolating between words for smoothness.
    """
    results = await process_text(word, lang=lang, mode=mode, include_skeleton=True)
    if not results:
        return None
        
    all_frames = []
    for res in results:
        current_skeleton = res.get("skeleton")
        if not current_skeleton: continue
        
        if all_frames:
            last_frame = all_frames[-1]
            first_frame_new = current_skeleton[0]
            interpolation = skeleton_service.interpolate_frames(last_frame, first_frame_new, num_frames=15)
            all_frames.extend(interpolation)
        
        all_frames.extend(current_skeleton)
        
    all_frames = skeleton_service.stabilize_skeleton(all_frames)
    return all_frames

async def process_text(text: str, lang: str = "asl", mode: str = "mixed", include_skeleton: bool = False, include_skeleton_video: bool = False, include_custom_video: bool = False):
    other_lang = "fsl" if lang == "asl" else "asl"

    async def process_item(word_or_char, current_lang, is_letter=False):
        video = await get_or_fetch_video(word_or_char, lang=current_lang, is_letter=is_letter)
        if not video:
            return None
        if include_skeleton:
            video["skeleton"] = await get_skeleton_for_video(video)
        if include_skeleton_video or (include_custom_video and video.get("custom_skeleton")):
            video["skeleton_video"] = await get_skeleton_video_for_word(video)
        return video

    async def lookup_with_mode(phrase_or_word: str):
        res = await process_item(phrase_or_word, lang)
        if not res and mode == "mixed":
            res = await process_item(phrase_or_word, other_lang)
        return res

    results = []
    # Respect punctuation/quotes boundaries ("good morning", "thank you") while keeping parentheses for variant/custom names
    clauses = [c.strip() for c in re.split(r'[,.;:!?\n"\']+', text) if c.strip()]
    if not clauses:
        clauses = [text]

    for clause in clauses:
        clean_clause = re.sub(r'[^a-zA-Z0-9\s\(\)]', ' ', clause)
        words = clean_clause.split()
        if not words:
            continue

        # Fast path: match the complete clause first (handles arbitrarily long custom names like "67 (six and seven meme)")
        if len(words) > 1:
            exact_phrase = " ".join(words).lower()
            exact_res = await lookup_with_mode(exact_phrase)
            if exact_res:
                results.append(exact_res)
                continue

        idx = 0
        while idx < len(words):
            matched = None
            max_n = min(10, len(words) - idx)
            # Greedy longest N-gram match (e.g. "67 (six and seven meme)" or "good morning")
            for n in range(max_n, 1, -1):
                phrase = " ".join(words[idx : idx + n]).lower()
                res = await lookup_with_mode(phrase)
                if res:
                    results.append(res)
                    idx += n
                    matched = res
                    break

            if matched:
                continue

            raw_word = words[idx].lower()
            res = await lookup_with_mode(raw_word)
            if not res:
                clean_single = re.sub(r'[^a-z0-9]', '', raw_word)
                if clean_single and clean_single != raw_word:
                    res = await lookup_with_mode(clean_single)
            if res:
                results.append(res)
            else:
                char_tasks = [process_item(char, lang, is_letter=True) for char in raw_word if char.isalnum()]
                char_results = await asyncio.gather(*char_tasks)
                results.extend([r for r in char_results if r])
            idx += 1

    return results


def list_custom_signs():
    """Returns custom Studio signs (skeleton JSONs without an original MP4) across FSL & ASL."""
    out = []
    for clean_lang in ("fsl", "asl"):
        skel_dir = os.path.join(SKELETONS_DIR, clean_lang)
        vid_dir = os.path.join(VIDEOS_DIR, clean_lang)
        if not os.path.isdir(skel_dir):
            continue
        try:
            with os.scandir(skel_dir) as it:
                for entry in it:
                    if not entry.is_file() or not entry.name.endswith(".json") or entry.name.startswith("."):
                        continue
                    word = entry.name[:-5].strip().lower()
                    if not word:
                        continue
                    if not os.path.exists(os.path.join(vid_dir, f"{word}.mp4")):
                        out.append({"word": word, "lang": clean_lang, "custom": True})
        except Exception:
            pass
    return out
