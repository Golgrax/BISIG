# main.py - Core entry point for the BISIG Sign Language API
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
import hmac
from fastapi import Body, FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
import asyncio
from services import video_service, skeleton_service, vision_service

app = FastAPI(title="BISIG Sign Language API")

# Add GZip + CORS Middleware (compresses multi-MB skeleton responses by ~85%)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
VIDEOS_DIR = os.path.join(BASE_DIR, "videos")
SKELETON_VIDEOS_DIR = os.path.join(BASE_DIR, "skeleton_videos")

# Serve local video files
app.mount("/videos", StaticFiles(directory=VIDEOS_DIR), name="videos")
app.mount("/skeleton_videos", StaticFiles(directory=SKELETON_VIDEOS_DIR), name="skeleton_videos")

@app.get("/player.html")
async def get_player():
    return FileResponse(os.path.join(BASE_DIR, "player.html"))

@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    from fastapi import Response
    return Response(status_code=204)

@app.get("/")
async def root():
    return {
        "message": "Welcome to the BISIG Sign Language API",
        "version": "1.4.0",
        "docs": "/docs",
        "usage": {
            "endpoint": "/translate",
            "params": {
                "text": "The phrase you want to translate",
                "format": "video | skeleton | skeleton_video | full_skeleton | full_skeleton_video",
                "lang": "asl | fsl (default: asl)",
                "mode": "mixed | pure (default: mixed)"
            },
            "example": "/translate?text=hello world&format=full_skeleton&lang=asl&mode=mixed"
        },
        "player": "Open player.html in your browser to visualize the results!"
    }

@app.get("/translate")
async def translate_text(
    request: Request, 
    text: str = Query(..., description="The text to translate"),
    format: str = Query("video", description="Output format: 'video', 'skeleton', 'skeleton_video', 'full_skeleton_video', 'full_skeleton', or 'full_skeleton_data'"),
    lang: str = Query("asl", description="Language: 'asl' or 'fsl'"),
    mode: str = Query("mixed", description="Mode: 'mixed' or 'pure'")
):
    """
    Translates text to a sequence of sign language video URLs or skeleton data/videos.
    """
    if not text.strip():
        raise HTTPException(status_code=400, detail="Text cannot be empty")

    # NEW: Instant raw sequence data (No rendering delay!)
    if format in ["full_skeleton", "full_skeleton_data"]:
        data = await video_service.get_full_skeleton_data(text, lang=lang, mode=mode)
        if not data:
             raise HTTPException(status_code=404, detail="Could not generate combined skeleton data")

        return {
            "original_text": text,
            "format": format,
            "frames": data
        }

    # Handle full sequence combined video separately

    if format == "full_skeleton_video":
        video_base64 = await video_service.get_full_skeleton_video_data(text, lang=lang, mode=mode)
        if not video_base64:
             raise HTTPException(status_code=404, detail="Could not generate combined skeleton video")
        
        return {
            "original_text": text,
            "format": format,
            "video_blob": video_base64,
            "mime_type": "video/webm"
        }

    include_skeleton = (format == "skeleton")
    include_skeleton_video = (format == "skeleton_video")
    include_custom_video = (format == "video")
    
    video_results = await video_service.process_text(
        text, 
        lang=lang,
        mode=mode,
        include_skeleton=include_skeleton,
        include_skeleton_video=include_skeleton_video,
        include_custom_video=include_custom_video,
    )
    
    # Detect the actual public host and protocol
    host = request.headers.get("x-forwarded-host", request.headers.get("host", "localhost:8000"))
    proto = request.headers.get("x-forwarded-proto", "http")
    base_url = f"{proto}://{host}"
    
    # Construct response data
    response_data = []
    for item in video_results:
        result_item = {
            "word": item["word"],
            "type": item["type"]
        }
        
        # Determine the subdirectory for local URLs
        item_lang = item.get("lang", "asl")
        is_custom_skel = bool(item.get("custom_skeleton"))
        
        if format == "skeleton":
            result_item["skeleton"] = item.get("skeleton")
            if is_custom_skel:
                skel_vid_name = f"{item['word']}_skeleton.webm"
                skel_vid_path = os.path.join(SKELETON_VIDEOS_DIR, item_lang, skel_vid_name)
                result_item["url"] = f"{base_url}/skeleton_videos/{item_lang}/{skel_vid_name}" if os.path.exists(skel_vid_path) else None
                result_item["remote_url"] = None
            else:
                result_item["url"] = f"{base_url}/videos/{item_lang}/{item['filename']}"
                result_item["remote_url"] = item.get("remote_url")
        elif format == "skeleton_video" or (format == "video" and is_custom_skel):
            skeleton_res = item.get("skeleton_video")
            if skeleton_res:
                if "video_blob" in skeleton_res:
                    result_item["video_blob"] = skeleton_res["video_blob"]
                else:
                    video_filename = skeleton_res.get("filename")
                    res_lang = skeleton_res.get("lang", "asl")
                    result_item["url"] = f"{base_url}/skeleton_videos/{res_lang}/{video_filename}" if video_filename else None
                    result_item["local_url"] = result_item["url"]
            else:
                result_item["url"] = None
        else:
            result_item["url"] = f"{base_url}/videos/{item_lang}/{item['filename']}"
            result_item["local_url"] = result_item["url"]
            result_item["remote_url"] = item.get("remote_url")
            
        response_data.append(result_item)
    
    return {
        "original_text": text,
        "format": format,
        "results": response_data
    }

@app.websocket("/ws/translate")
async def websocket_translate(websocket: WebSocket):
    await websocket.accept()
    
    neutral = skeleton_service.GET_NEUTRAL_POSE()
    last_frame = neutral
    is_idle = True
    lang = "asl"
    mode = "mixed"
    
    try:
        while True:
            # Use a task to wait for data so we don't block the keep-alive
            try:
                # 2.0 second timeout for idle detection
                receive_task = asyncio.create_task(websocket.receive_json())
                done, pending = await asyncio.wait({receive_task}, timeout=2.0)
                
                if receive_task in done:
                    data = receive_task.result()
                    word = data.get("word", "").strip()
                    lang = data.get("lang", lang)
                    mode = data.get("mode", mode)
                    
                    if word:
                        # 1. Fetch word skeleton
                        word_frames = await video_service.get_word_skeleton(word, lang=lang, mode=mode)
                        if not word_frames:
                            await websocket.send_json({"error": f"Word not found: {word}"})
                        else:
                            # 2. Interpolate & Stream
                            interp = skeleton_service.interpolate_frames(last_frame, word_frames[0], num_frames=20)
                            await websocket.send_json({"type": "frames", "word": word, "frames": interp + word_frames})
                            last_frame = word_frames[-1]
                            is_idle = False
                else:
                    # Timeout reached - handle idle
                    receive_task.cancel()
                    if not is_idle:
                        interp = skeleton_service.interpolate_frames(last_frame, neutral, num_frames=20)
                        await websocket.send_json({"type": "idle", "frames": interp + [neutral]})
                        last_frame = neutral
                        is_idle = True

            except Exception as e:
                if not isinstance(e, asyncio.CancelledError):
                    raise e

    except WebSocketDisconnect:
        print("WebSocket client disconnected")
    except Exception as e:
        print(f"WebSocket error: {e}")
        try: await websocket.close()
        except: pass

@app.get("/health")
def health_check():
    return {"status": "ok"}

@app.get("/custom-signs")
def list_custom_signs_endpoint():
    return {"success": True, "signs": video_service.list_custom_signs()}

OVERRIDE_SECRET = os.environ.get("BISIG_OVERRIDE_SECRET", "bisig-studio-internal-key-2026")

@app.get("/skeleton/{lang}/{word}")
async def get_editable_skeleton(
    request: Request,
    lang: str,
    word: str,
    mode: str = Query("mixed", description="Mode: 'mixed' or 'pure'"),
    refresh: int = Query(0, description="Set to 1 to force re-extraction from source MP4"),
):
    data = await video_service.get_editable_word_skeleton(word, lang=lang, mode=mode, refresh=bool(refresh))
    if not data:
        raise HTTPException(status_code=404, detail=f"No skeleton data found for '{word}'")

    host = request.headers.get("x-forwarded-host", request.headers.get("host", "localhost:8000"))
    proto = request.headers.get("x-forwarded-proto", "http")
    base_url = f"{proto}://{host}"
    item_lang = data.get("lang", lang)
    return {
        "word": data["word"],
        "lang": item_lang,
        "frames": data["frames"],
        "source": data.get("source", "skeleton_file"),
        "url": f"{base_url}/videos/{item_lang}/{data['filename']}",
        "remote_url": data.get("remote_url"),
    }

@app.post("/skeleton-override")
async def save_skeleton_override_endpoint(
    payload: dict = Body(...),
    x_override_key: str | None = Header(default=None, alias="x-override-key"),
):
    if not x_override_key or not hmac.compare_digest(x_override_key, OVERRIDE_SECRET):
        raise HTTPException(status_code=403, detail="Invalid override key")

    word = str(payload.get("word") or "").strip()
    lang = str(payload.get("lang") or "fsl").strip()
    frames = payload.get("frames")
    try:
        res = await video_service.save_skeleton_override(word, lang, frames)
        return {"success": True, **res}
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))


@app.websocket("/ws/match")
async def websocket_match(websocket: WebSocket):
    """WebSocket Sign-to-Text matcher endpoint for browser MediaPipe landmarks."""
    await websocket.accept()
    vision_url = vision_service.get_persisted_vision_url()
    matcher = vision_service.QwenVisionMatcher(vision_url) if vision_url else None

    frame_buffer = []
    max_window_size = 120
    frame_counter = 0
    cooldown_counter = 0
    preferred_lang = "all"
    threshold = 0.3

    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")

            if msg_type == "config":
                preferred_lang = data.get("lang", preferred_lang)
                threshold = data.get("threshold", threshold)
                new_url = (data.get("colab_url") or data.get("colabUrl") or "").strip().rstrip("/")
                if new_url and new_url.startswith(("http://", "https://")) and (not matcher or matcher.colab_url != new_url):
                    old_matcher = matcher
                    matcher = vision_service.QwenVisionMatcher(new_url)
                    vision_service.save_persisted_vision_url(new_url)
                    if old_matcher:
                        try:
                            await old_matcher.client.aclose()
                        except Exception:
                            pass
                await websocket.send_json({
                    "type": "config_ack",
                    "use_llm": True,
                    "vision_configured": bool(matcher and matcher.colab_url),
                    "colab_url": matcher.colab_url if matcher and matcher.colab_url else "",
                })

            elif msg_type == "reset":
                frame_buffer.clear()
                cooldown_counter = 0

            elif msg_type == "frame":
                if cooldown_counter > 0:
                    cooldown_counter -= 1
                    continue

                frame = data.get("frame")
                if frame:
                    frame_buffer.append(frame)
                    if len(frame_buffer) > max_window_size:
                        frame_buffer.pop(0)
                    frame_counter += 1

                    if frame_counter % 30 == 0 and len(frame_buffer) >= 20:
                        word, confidence, candidate = None, 0.0, None
                        if matcher and matcher.colab_url:
                            if vision_service.has_hand_activity(frame_buffer[-20:]):
                                word, confidence, candidate, _ = await matcher.find_match(
                                    frame_buffer,
                                    preferred_lang=preferred_lang,
                                    threshold=threshold,
                                )
                            else:
                                candidate = "Monitoring..."
                        else:
                            candidate = "Vision Server URL Not Configured"

                        await websocket.send_json({
                            "type": "trace",
                            "candidate": candidate,
                            "distance": 0.0,
                            "threshold": threshold,
                            "method": "vision-analysis",
                        })

                        if word:
                            await websocket.send_json({
                                "type": "match",
                                "word": word,
                                "confidence": confidence,
                                "method": "ai-vision",
                            })
                            frame_buffer.clear()
                            cooldown_counter = 45
    except WebSocketDisconnect:
        print("Sign-to-Text WebSocket client disconnected")
    except Exception as e:
        print(f"Sign-to-Text WebSocket error: {e}")
    finally:
        if matcher:
            try:
                await matcher.client.aclose()
            except Exception:
                pass
