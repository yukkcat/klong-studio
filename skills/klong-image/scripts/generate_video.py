#!/usr/bin/env python3
"""Generate videos through Klong's OpenAI-compatible async /v1/videos task API."""

from __future__ import annotations

import argparse
import base64
import http.client
import json
import mimetypes
import re
import secrets
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any, BinaryIO

from connection_store import DEFAULT_BASE_URL, resolve_cli_connection, resolve_output_directory, validate_base_url
from generation_manifest import now_iso, record_generation_manifest, validate_job_id
from pricing_catalog import video_model_spec

DEFAULT_VIDEO_MODEL = "seedance2.6-flash"
MAX_VIDEO_BYTES = 512 * 1024 * 1024
MAX_UPLOAD_IMAGE_BYTES = 30 * 1024 * 1024
MAX_UPLOAD_VIDEO_BYTES = 256 * 1024 * 1024
MAX_UPLOAD_AUDIO_BYTES = 30 * 1024 * 1024
MAX_UPLOAD_TOTAL_BYTES = 480 * 1024 * 1024
USER_AGENT = "klong-studio-video/1.5"
DEFAULT_OUTPUT_DIR = Path(resolve_output_directory()["path"])
TERMINAL_SUCCESS = {"completed", "succeeded", "success", "done", "finished"}
TERMINAL_FAILURE = {"failed", "error", "cancelled", "canceled", "expired", "rejected"}
TRANSIENT_HTTP_CODES = {408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524}


def _guess_media_mime(path: Path, raw: bytes, category: str) -> str:
    if category == "image":
        if raw.startswith(b"\x89PNG\r\n\x1a\n"):
            return "image/png"
        if raw.startswith(b"\xff\xd8\xff"):
            return "image/jpeg"
        if raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
            return "image/webp"
        if raw.startswith((b"GIF87a", b"GIF89a")):
            return "image/gif"
        guessed, _ = mimetypes.guess_type(path.name)
        return guessed if guessed and guessed.startswith("image/") else "image/png"
    if category == "video":
        ext = path.suffix.lower()
        if ext == ".mov":
            return "video/quicktime"
        if ext == ".webm" or raw.startswith(b"\x1a\x45\xdf\xa3"):
            return "video/webm"
        guessed, _ = mimetypes.guess_type(path.name)
        return guessed if guessed and guessed.startswith("video/") else "video/mp4"
    ext = path.suffix.lower()
    if ext == ".wav" or (raw.startswith(b"RIFF") and raw[8:12] == b"WAVE"):
        return "audio/wav"
    if ext == ".m4a":
        return "audio/mp4"
    if ext == ".aac":
        return "audio/aac"
    if ext == ".ogg":
        return "audio/ogg"
    if ext == ".flac":
        return "audio/flac"
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed if guessed and guessed.startswith("audio/") else "audio/mpeg"


def _estimate_data_url_bytes(val: str) -> int:
    idx = val.find(";base64,")
    if idx < 0:
        return 0
    b64_len = max(0, len(val) - idx - 8)
    return (b64_len * 3) // 4


def _normalize_media_ref(raw_value: str, category: str, limit_bytes: int, total_tracker: list[int]) -> str:
    val = str(raw_value or "").strip()
    if not val:
        return ""
    low = val.lower()
    if low.startswith(("https://", "http://")):
        return val
    if low.startswith(f"data:{category}/") or (category == "audio" and low.startswith("data:video/mp4;base64,")):
        approx = _estimate_data_url_bytes(val)
        if approx > limit_bytes:
            raise ValueError(f"上传的 {category} 素材超过单文件上限 ({limit_bytes // (1024 * 1024)} MiB)")
        total_tracker[0] += approx
        if total_tracker[0] > MAX_UPLOAD_TOTAL_BYTES:
            raise ValueError("单次请求上传的参考素材总大小超出安全上限")
        return val
    path = Path(val).expanduser()
    if not path.is_file():
        raise ValueError(f"无效的 {category} 参考地址或本地文件不存在: {val[:120]}")
    size = path.stat().st_size
    if size <= 0:
        raise ValueError(f"本地 {category} 参考文件为空: {path.name}")
    if size > limit_bytes:
        raise ValueError(f"本地 {category} 文件 {path.name} 超过上限 ({limit_bytes // (1024 * 1024)} MiB)")
    total_tracker[0] += size
    if total_tracker[0] > MAX_UPLOAD_TOTAL_BYTES:
        raise ValueError("单次请求上传的参考素材总大小超出安全上限")
    raw_bytes = path.read_bytes()
    mime = _guess_media_mime(path, raw_bytes, category)
    return f"data:{mime};base64,{base64.b64encode(raw_bytes).decode('ascii')}"


def build_video_submit_body(
    *,
    model: str,
    prompt: str,
    seconds: int,
    resolution: str,
    aspect_ratio: str,
    task_mode: str,
    ref_images: list[str],
    ref_videos: list[str],
    ref_audios: list[str],
    last_frame: str,
    driving_audio: str = "",
    grok_ref_mode: str = "auto",
    style: int = 0,
    seed: int | None = None,
    generate_audio: bool = True,
    mute_voice: bool = False,
    draft_task_id: str = "",
    extra_body: dict[str, Any] | None = None,
    spec: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], str, str]:
    """Construct an upstream-compliant /v1/videos JSON request body and return (body, effective_resolution, effective_mode)."""
    spec_data = spec or video_model_spec(model)
    lower_model = model.strip().lower()
    is_seedance = lower_model.startswith("seedance")
    is_kling = lower_model.startswith("kling")
    is_muse = lower_model.startswith("muse-video")
    is_happywan = lower_model.startswith("happywan")
    is_minimax = lower_model.startswith("minimax")
    supported_modes = list(spec_data.get("modes") or ["generate"])
    is_upscale = model.strip() == "视频超分" or (supported_modes and supported_modes[0] == "upscale")
    clean_draft_id = str(draft_task_id or "").strip()

    def _merge_extra(target: dict[str, Any]) -> dict[str, Any]:
        if isinstance(extra_body, dict):
            for k, v in extra_body.items():
                if k and k != "model":
                    target[k] = v
        return target

    if clean_draft_id:
        if not is_kling or not clean_draft_id.startswith("kd_"):
            raise ValueError("样片一键转 1080P 正片仅支持 kling 系列且需传入有效的 draft_task_id（以 kd_ 开头）")
        return (
            _merge_extra({
                "model": model,
                "draft_task_id": clean_draft_id,
                "resolution": "1080p",
                "return_last_frame": True,
            }),
            "1080p",
            "draft-upgrade",
        )

    if is_upscale:
        if len(ref_videos) != 1 or ref_images or ref_audios:
            raise ValueError("视频超分模式请选择或上传 1 段待超分视频（最大 200 MB）")
        return _merge_extra({"model": model}), "2x", "upscale"

    clean_prompt = str(prompt or "").strip()
    requested_mode = str(task_mode or "generate").strip().lower() or "generate"
    if requested_mode != "generate" and requested_mode not in supported_modes:
        raise ValueError(f"模型 {model} 不支持 {requested_mode} 模式（仅支持 {' / '.join(supported_modes)}）")
    eff_task_mode = requested_mode if requested_mode in supported_modes else "generate"
    last_frame_val = str(last_frame or "").strip() if spec_data.get("supports_last_frame") else ""
    driving_audio_val = str(driving_audio or "").strip() if spec_data.get("supports_driving_audio") else ""

    max_imgs = int(spec_data.get("max_reference_images", 10) or 0)
    max_vids = int(spec_data.get("max_reference_videos", 0) or 0)
    max_auds = int(spec_data.get("max_reference_audios", 0) or 0)
    max_total = int(spec_data.get("max_total_references", 20) or 20)

    if ref_videos and not spec_data.get("supports_reference_videos"):
        raise ValueError(f"模型 {model} 不支持参考视频")
    if ref_audios and not spec_data.get("supports_reference_audios"):
        raise ValueError(f"模型 {model} 不支持参考音频")
    if max_imgs and len(ref_images) > max_imgs:
        raise ValueError(f"模型 {model} 最多支持 {max_imgs} 张参考图片（当前传入 {len(ref_images)} 张）")
    if max_vids and len(ref_videos) > max_vids:
        raise ValueError(f"模型 {model} 最多支持 {max_vids} 段参考视频（当前传入 {len(ref_videos)} 段）")
    if max_auds and len(ref_audios) > max_auds:
        raise ValueError(f"模型 {model} 最多支持 {max_auds} 段参考音频（当前传入 {len(ref_audios)} 段）")
    if (len(ref_images) + len(ref_videos) + len(ref_audios)) > max_total:
        raise ValueError(f"模型 {model} 单次最多支持 {max_total} 个多模态参考素材")
    if lower_model.startswith("seedance2.5-flash") and ref_videos:
        if len(ref_images) > 10 or len(ref_videos) > 5 or len(ref_audios) > 5 or (len(ref_images) + len(ref_videos) + len(ref_audios)) > 20:
            raise ValueError("seedance2.5-flash 携带参考视频时，最多支持 10 张参考图 + 5 段参考视频 + 5 段参考音频（合计不超过 20 项）")
    if is_happywan and ref_audios and not ref_images and not ref_videos:
        raise ValueError("HappyWan 传入参考音频时，需至少同时附带 1 张参考图或 1 段参考视频")

    eff_resolution = str(resolution or "720p").lower()
    eff_aspect_ratio = str(aspect_ratio or "16:9")

    if is_seedance and eff_task_mode in {"edit", "extend"}:
        if last_frame_val:
            raise ValueError("视频编辑与续拍延长模式不支持同时设置尾帧")
        if spec_data.get("allow_multimodal_in_edit"):
            if len(ref_videos) < 1:
                raise ValueError(f"模型 {model} 视频编辑与续拍延长模式至少需要传入 1 段源视频")
        else:
            if len(ref_videos) != 1 or ref_images or ref_audios:
                raise ValueError(f"模型 {model} 视频编辑与续拍延长模式仅支持传入 1 段源视频，不可混传图片或音频")
        if spec_data.get("cap_ref_video_res_720p") and eff_resolution in {"1080p", "4k"}:
            eff_resolution = "720p"
    elif is_seedance and ref_videos and spec_data.get("cap_ref_video_res_720p") and eff_resolution in {"1080p", "4k"}:
        eff_resolution = "720p"

    if is_happywan and eff_task_mode in {"edit", "extend"} and len(ref_videos) < 1:
        raise ValueError(f"模型 {model} 视频编辑与续拍延长模式至少需要传入 1 段源视频")

    if is_muse and eff_task_mode == "extend":
        if len(ref_videos) != 1 or ref_images or ref_audios or last_frame_val:
            raise ValueError("Muse 2.0 续拍延长（extend）模式请传入 1 段续写源视频，不要混传其他素材")

    is_grok = lower_model.startswith("grok-imagine-video")
    grok_single_first = is_grok and len(ref_images) == 1 and not last_frame_val and grok_ref_mode != "reference"
    if is_grok and eff_resolution == "1080p" and (last_frame_val or len(ref_images) > 1 or (len(ref_images) == 1 and grok_ref_mode == "reference")):
        eff_resolution = "720p"

    if spec_data.get("requires_auto_ratio_for_last_frame") and last_frame_val:
        eff_aspect_ratio = "Auto"

    if not clean_prompt and not grok_single_first:
        raise ValueError("请输入视频提示词（仅 grok-imagine-video 单张首帧模式可省略提示词）")

    has_valid_seed = seed is not None and 0 <= int(seed) <= 2147483647
    body: dict[str, Any] = {
        "model": model,
        "seconds": seconds,
        "resolution": eff_resolution,
        "aspect_ratio": eff_aspect_ratio,
    }
    if clean_prompt:
        body["prompt"] = clean_prompt

    if is_kling:
        if eff_resolution == "480p":
            body["draft"] = True
        body["generate_audio"] = bool(generate_audio)
        body["return_last_frame"] = True
        if last_frame_val and len(ref_images) != 1:
            raise ValueError("Kling 使用尾帧（last_frame）过渡时，必须同时传入 1 张首帧图片")
        if len(ref_images) == 1:
            body["first_frame"] = ref_images[0]
        if last_frame_val:
            body["last_frame"] = last_frame_val
        return _merge_extra(body), eff_resolution, ("image-to-video" if (ref_images or last_frame_val) else "text-to-video")

    if is_muse:
        if mute_voice:
            body["mute_voice"] = True
        if has_valid_seed:
            body["seed"] = int(seed)  # type: ignore[arg-type]
        if eff_task_mode == "extend":
            body["previous_video"] = ref_videos[0]
            return _merge_extra(body), eff_resolution, "extend"
        if last_frame_val:
            if ref_videos or ref_audios or len(ref_images) != 1:
                raise ValueError("Muse 2.0 首尾帧过渡模式请传入 1 张首帧图片 + 1 张尾帧图片，不要混传参考视频或音频")
            body["first_frame"] = ref_images[0]
            body["last_frame"] = last_frame_val
            return _merge_extra(body), eff_resolution, "image-to-video"
        if ref_images:
            body["reference_images"] = ref_images
        if ref_videos:
            body["reference_videos"] = ref_videos
        if ref_audios:
            body["reference_audios"] = ref_audios
        eff_mode = (
            "reference-to-video"
            if (ref_videos or (ref_images and ref_audios))
            else ("audio-to-video" if ref_audios else ("image-to-video" if ref_images else "text-to-video"))
        )
        return _merge_extra(body), eff_resolution, eff_mode

    if is_minimax:
        if 1 <= int(style or 0) <= 4:
            body["style"] = int(style)
        if has_valid_seed:
            body["seed"] = int(seed)  # type: ignore[arg-type]
        if last_frame_val:
            body["last_frame"] = last_frame_val
            if ref_images:
                body["first_frame"] = ref_images[0]
                if len(ref_images) > 1:
                    body["reference_images"] = ref_images[1:]
        elif ref_images:
            body["reference_images"] = ref_images
        if ref_videos:
            body["reference_videos"] = ref_videos
        if ref_audios:
            body["reference_audios"] = ref_audios
        if driving_audio_val:
            body["driving_audio"] = driving_audio_val
        eff_mode = (
            "reference-to-video"
            if (ref_videos or ((ref_images or last_frame_val) and (ref_audios or driving_audio_val)))
            else ("audio-to-video" if (ref_audios or driving_audio_val) else ("image-to-video" if (ref_images or last_frame_val) else "text-to-video"))
        )
        return _merge_extra(body), eff_resolution, eff_mode

    if is_grok:
        if last_frame_val:
            body["last_frame"] = last_frame_val
            if len(ref_images) == 1:
                body["input_reference"] = ref_images[0]
            elif len(ref_images) > 1:
                body["input_reference"] = ref_images[0]
                body["reference_images"] = ref_images[1:]
        elif grok_single_first:
            body["input_reference"] = ref_images[0]
        elif ref_images:
            body["reference_images"] = ref_images
        eff_mode = "image-to-video" if (ref_images or last_frame_val) else "text-to-video"
        return _merge_extra(body), eff_resolution, eff_mode

    if is_seedance:
        if spec_data.get("supports_audio_toggle") and not generate_audio:
            body["generate_audio"] = False
        if spec_data.get("supports_seed") and has_valid_seed:
            body["seed"] = int(seed)  # type: ignore[arg-type]
        if eff_task_mode in {"edit", "extend"}:
            body["task_mode"] = eff_task_mode
            edit_refs: list[dict[str, str]] = []
            for src in ref_images:
                edit_refs.append({"type": "image", "role": "reference", "source": src})
            for src in ref_videos:
                edit_refs.append({"type": "video", "role": "reference", "source": src})
            for src in ref_audios:
                edit_refs.append({"type": "audio", "role": "reference", "source": src})
            body["references"] = edit_refs
            return _merge_extra(body), eff_resolution, eff_task_mode
        if last_frame_val:
            if ref_videos or ref_audios:
                raise ValueError("Seedance 首尾帧过渡控制不能同时混传参考视频或参考音频")
            if len(ref_images) != 1:
                raise ValueError("Seedance 使用尾帧（last_frame）过渡控制时，必须同时传入 1 张首帧图片")
            body["first_frame"] = ref_images[0]
            body["last_frame"] = last_frame_val
            return _merge_extra(body), eff_resolution, "image-to-video"
        if ref_videos or ref_audios:
            unified_refs: list[dict[str, str]] = []
            for src in ref_images:
                unified_refs.append({"type": "image", "role": "reference", "source": src})
            for src in ref_videos:
                unified_refs.append({"type": "video", "role": "reference", "source": src})
            for src in ref_audios:
                unified_refs.append({"type": "audio", "role": "reference", "source": src})
            body["references"] = unified_refs
            return _merge_extra(body), eff_resolution, "reference-to-video"
        if ref_images:
            body["reference_images"] = ref_images
            return _merge_extra(body), eff_resolution, "image-to-video"
        return _merge_extra(body), eff_resolution, "text-to-video"

    if is_happywan:
        if has_valid_seed:
            body["seed"] = int(seed)  # type: ignore[arg-type]
        if eff_task_mode in {"edit", "extend"}:
            body["task_mode"] = eff_task_mode
        elif last_frame_val:
            if ref_videos or ref_audios or len(ref_images) != 1:
                raise ValueError("HappyWan 首尾帧过渡控制需传入 1 张首帧图片 + 1 张尾帧图片，且不可混传参考视频或音频")
            body["first_frame"] = ref_images[0]
            body["last_frame"] = last_frame_val
            return _merge_extra(body), eff_resolution, "image-to-video"

    if spec_data.get("supports_seed") and has_valid_seed and "seed" not in body:
        body["seed"] = int(seed)  # type: ignore[arg-type]
    if spec_data.get("supports_audio_toggle") and not generate_audio and "generate_audio" not in body:
        body["generate_audio"] = False
    if last_frame_val and "last_frame" not in body:
        body["last_frame"] = last_frame_val
        if len(ref_images) == 1:
            body["first_frame"] = ref_images[0]
            return _merge_extra(body), eff_resolution, "image-to-video"

    # PixVerse V7, Veo / Gemini Omni, HappyWan, Wan, MAGI, and any OpenAI-compatible video model
    active_modalities = (1 if ref_images else 0) + (1 if ref_videos else 0) + (1 if ref_audios else 0)
    if active_modalities >= 2:
        unified_mm: list[dict[str, str]] = []
        for src in ref_images:
            unified_mm.append({"type": "image", "source": src})
        for src in ref_videos:
            unified_mm.append({"type": "video", "source": src})
        for src in ref_audios:
            unified_mm.append({"type": "audio", "source": src})
        body["references"] = unified_mm
        eff_mode = eff_task_mode if eff_task_mode in {"edit", "extend"} else "reference-to-video"
    elif ref_videos:
        body["reference_videos"] = ref_videos
        eff_mode = eff_task_mode if eff_task_mode in {"edit", "extend"} else "reference-to-video"
    elif ref_audios:
        body["reference_audios"] = ref_audios
        eff_mode = "audio-to-video"
    elif ref_images:
        body["reference_images"] = ref_images
        eff_mode = "image-to-video"
    else:
        eff_mode = "text-to-video"
    return _merge_extra(body), eff_resolution, eff_mode


class TransientVideoError(RuntimeError):
    """Temporary network or edge gateway error safe to retry."""


def _ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ignore_eof = getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0)
    if ignore_eof:
        ctx.options |= ignore_eof
    return ctx


def api_endpoint(base_url: str, path: str) -> str:
    if not path.startswith("/"):
        raise ValueError("API endpoint path must start with /")
    return f"{validate_base_url(base_url)}{path}"


def read_limited(stream: BinaryIO, limit: int = MAX_VIDEO_BYTES) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = stream.read(min(1024 * 1024, limit + 1 - total))
        if not chunk:
            break
        chunks.append(chunk)
        total += len(chunk)
        if total > limit:
            raise RuntimeError(f"Video response exceeded {limit // (1024 * 1024)} MiB safety limit")
    return b"".join(chunks)


def request_json(
    url: str,
    api_key: str,
    payload: dict[str, Any] | None,
    timeout: int,
    *,
    retries: int = 3,
    use_gemini_auth: bool = False,
) -> dict[str, Any]:
    data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
    last_exc: Exception | None = None
    ctx = _ssl_context()
    auth_hdrs = (
        {"x-goog-api-key": api_key, **({} if "googleapis.com" in url.lower() else {"Authorization": f"Bearer {api_key}"})}
        if use_gemini_auth
        else {"Authorization": f"Bearer {api_key}"}
    )

    for attempt in range(max(1, retries)):
        req = urllib.request.Request(
            url,
            data=data,
            headers={
                **auth_hdrs,
                "Accept": "application/json",
                "Connection": "close",
                "User-Agent": USER_AGENT,
                **({"Content-Type": "application/json"} if data is not None else {}),
            },
            method="GET" if data is None else "POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                raw = resp.read(4 * 1024 * 1024)
                parsed = json.loads(raw.decode("utf-8", errors="replace"))
                if not isinstance(parsed, dict):
                    raise RuntimeError("Video API response was not a JSON object")
                return parsed
        except urllib.error.HTTPError as exc:
            detail = exc.read(4096).decode("utf-8", errors="replace")
            msg = f"HTTP {exc.code}: {detail[:1000]}"
            if exc.code in TRANSIENT_HTTP_CODES:
                last_exc = TransientVideoError(msg)
                if attempt + 1 < retries:
                    time.sleep(1.2 * (attempt + 1))
                    continue
                raise last_exc from exc
            raise RuntimeError(msg) from exc
        except (
            urllib.error.URLError,
            ssl.SSLError,
            http.client.HTTPException,
            ConnectionError,
            TimeoutError,
            OSError,
        ) as exc:
            reason = getattr(exc, "reason", exc)
            last_exc = TransientVideoError(f"Network error: {reason}")
            if attempt + 1 < retries:
                time.sleep(1.2 * (attempt + 1))
                continue
            raise last_exc from exc

    assert last_exc is not None
    raise last_exc


def _decode_data_url_bytes(val: str, prefix: str) -> tuple[str, bytes, str] | None:
    m = re.match(r"^data:([a-z0-9.+-]+/[a-z0-9.+-]+)(?:;[^,]*)?;base64,([\s\S]+)$", val.strip(), re.IGNORECASE)
    if not m:
        return None
    mime = m.group(1).lower()
    raw = base64.b64decode(re.sub(r"\s+", "", m.group(2)))
    ext = "bin"
    if "jpeg" in mime or "jpg" in mime:
        ext = "jpg"
    elif "webp" in mime:
        ext = "webp"
    elif "gif" in mime:
        ext = "gif"
    elif mime.startswith("image/"):
        ext = "png"
    elif "quicktime" in mime:
        ext = "mov"
    elif "webm" in mime:
        ext = "webm"
    elif mime.startswith("video/"):
        ext = "mp4"
    elif "wav" in mime:
        ext = "wav"
    elif "m4a" in mime or mime == "audio/mp4":
        ext = "m4a"
    elif "aac" in mime:
        ext = "aac"
    elif "ogg" in mime:
        ext = "ogg"
    elif "flac" in mime:
        ext = "flac"
    elif mime.startswith("audio/"):
        ext = "mp3"
    return f"{prefix}.{ext}", raw, mime


def build_video_multipart_body(
    *,
    model: str,
    prompt: str,
    seconds: int,
    effective_res: str,
    aspect_ratio: str,
    task_mode: str,
    ref_images: list[str],
    ref_videos: list[str],
    ref_audios: list[str],
    last_frame: str,
    driving_audio: str = "",
    grok_ref_mode: str = "auto",
    style: int = 0,
    seed: int | None = None,
    generate_audio: bool = True,
    mute_voice: bool = False,
    draft_task_id: str = "",
    extra_body: dict[str, Any] | None = None,
    spec: dict[str, Any] | None = None,
) -> tuple[bytes, str] | None:
    """Encode binary data-URL references as native multipart/form-data to bypass New API JS VM decode limits."""
    if str(draft_task_id or "").strip():
        return None
    spec_data = spec or video_model_spec(model)
    lower_model = model.strip().lower()
    supported_modes = list(spec_data.get("modes") or ["generate"])
    is_upscale = model.strip() == "视频超分" or (supported_modes and supported_modes[0] == "upscale")

    all_refs = [*ref_images, *ref_videos, *ref_audios, *([last_frame] if last_frame else []), *([driving_audio] if driving_audio else [])]
    if not is_upscale and not any(str(v or "").strip().lower().startswith("data:") for v in all_refs):
        return None

    text_parts: list[tuple[str, str]] = [("model", model)]
    file_parts: list[tuple[str, str, bytes, str]] = []

    def add_item(field: str, val: str, prefix: str, *, require_binary: bool = False) -> None:
        decoded = _decode_data_url_bytes(val, prefix)
        if decoded is not None:
            fname, raw_b, mime = decoded
            file_parts.append((field, fname, raw_b, mime))
            return
        stripped_v = val.strip()
        if require_binary and stripped_v.lower().startswith(("https://", "http://")):
            req = urllib.request.Request(stripped_v, headers={"User-Agent": USER_AGENT, "Connection": "close"})
            with urllib.request.urlopen(req, timeout=90, context=_ssl_context()) as resp:
                raw_b = read_limited(resp, limit=210 * 1024 * 1024)
                mime = validate_video_bytes(raw_b)
                ext = "webm" if "webm" in mime else "mp4"
                file_parts.append((field, f"{prefix}.{ext}", raw_b, mime))
            return
        if require_binary:
            raise ValueError("视频超分需要有效的本地视频文件或可下载的视频直链")
        if stripped_v:
            text_parts.append((field, stripped_v))

    if is_upscale:
        if len(ref_videos) != 1:
            raise ValueError("视频超分模式需要传入 1 段视频文件")
        add_item("video", ref_videos[0], "source-video", require_binary=True)
    else:
        is_seedance = lower_model.startswith("seedance")
        is_kling = lower_model.startswith("kling")
        is_muse = lower_model.startswith("muse-video")
        is_happywan = lower_model.startswith("happywan")
        is_minimax = lower_model.startswith("minimax")
        is_grok = lower_model.startswith("grok-imagine-video")
        eff_task_mode = task_mode if task_mode in supported_modes else "generate"
        safe_last_frame = str(last_frame or "").strip() if spec_data.get("supports_last_frame") else ""
        safe_driving_audio = str(driving_audio or "").strip() if spec_data.get("supports_driving_audio") else ""
        grok_single_first = is_grok and len(ref_images) == 1 and not safe_last_frame and grok_ref_mode != "reference"
        eff_aspect_ratio = "Auto" if (spec_data.get("requires_auto_ratio_for_last_frame") and safe_last_frame) else aspect_ratio
        has_valid_seed = seed is not None and 0 <= int(seed) <= 2147483647

        clean_prompt = str(prompt or "").strip()
        if clean_prompt:
            text_parts.append(("prompt", clean_prompt))
        text_parts.append(("seconds", str(seconds)))
        text_parts.append(("resolution", effective_res))
        text_parts.append(("aspect_ratio", eff_aspect_ratio))

        if (is_seedance or is_happywan) and eff_task_mode in {"edit", "extend"}:
            text_parts.append(("task_mode", eff_task_mode))
        if spec_data.get("supports_audio_toggle") and not generate_audio and not is_kling:
            text_parts.append(("generate_audio", "false"))
        if spec_data.get("supports_seed") and has_valid_seed and not is_muse and not is_minimax:
            text_parts.append(("seed", str(int(seed))))  # type: ignore[arg-type]
        if is_minimax:
            if 1 <= int(style or 0) <= 4:
                text_parts.append(("style", str(int(style))))
            if has_valid_seed:
                text_parts.append(("seed", str(int(seed))))  # type: ignore[arg-type]

        if is_kling:
            if effective_res == "480p":
                text_parts.append(("draft", "true"))
            text_parts.append(("generate_audio", "true" if generate_audio else "false"))
            text_parts.append(("return_last_frame", "true"))
            if len(ref_images) == 1:
                add_item("first_frame", ref_images[0], "first-frame")
            if safe_last_frame:
                add_item("last_frame", safe_last_frame, "last-frame")
        elif is_muse:
            if mute_voice:
                text_parts.append(("mute_voice", "true"))
            if has_valid_seed:
                text_parts.append(("seed", str(int(seed))))  # type: ignore[arg-type]
            if eff_task_mode == "extend":
                add_item("previous_video", ref_videos[0], "previous-video")
            elif safe_last_frame:
                if len(ref_images) == 1:
                    add_item("first_frame", ref_images[0], "first-frame")
                add_item("last_frame", safe_last_frame, "last-frame")
            else:
                for idx, item in enumerate(ref_images, 1):
                    add_item("reference_images", item, f"ref-image-{idx}")
                for idx, item in enumerate(ref_videos, 1):
                    add_item("reference_videos", item, f"ref-video-{idx}")
                for idx, item in enumerate(ref_audios, 1):
                    add_item("reference_audios", item, f"ref-audio-{idx}")
        elif is_minimax:
            if safe_last_frame:
                add_item("last_frame", safe_last_frame, "last-frame")
                if ref_images:
                    add_item("first_frame", ref_images[0], "first-frame")
                    for idx, item in enumerate(ref_images[1:], 1):
                        add_item("reference_images", item, f"ref-image-{idx}")
            else:
                for idx, item in enumerate(ref_images, 1):
                    add_item("reference_images", item, f"ref-image-{idx}")
            for idx, item in enumerate(ref_videos, 1):
                add_item("reference_videos", item, f"ref-video-{idx}")
            for idx, item in enumerate(ref_audios, 1):
                add_item("reference_audios", item, f"ref-audio-{idx}")
            if safe_driving_audio:
                add_item("driving_audio", safe_driving_audio, "driving-audio")
        elif is_grok:
            if safe_last_frame:
                add_item("last_frame", safe_last_frame, "last-frame")
                if len(ref_images) >= 1:
                    add_item("input_reference", ref_images[0], "first-frame")
                for idx, item in enumerate(ref_images[1:], 1):
                    add_item("reference_images", item, f"ref-image-{idx}")
            elif grok_single_first:
                add_item("input_reference", ref_images[0], "first-frame")
            else:
                for idx, item in enumerate(ref_images, 1):
                    add_item("reference_images", item, f"ref-image-{idx}")
        elif (is_seedance or is_happywan) and eff_task_mode in {"edit", "extend"}:
            for idx, item in enumerate(ref_images, 1):
                add_item("reference_images", item, f"ref-image-{idx}")
            for idx, item in enumerate(ref_videos, 1):
                add_item("reference_videos", item, f"source-video-{idx}")
            for idx, item in enumerate(ref_audios, 1):
                add_item("reference_audios", item, f"ref-audio-{idx}")
        elif (is_seedance or is_happywan) and safe_last_frame:
            add_item("last_frame", safe_last_frame, "last-frame")
            if len(ref_images) == 1:
                add_item("first_frame", ref_images[0], "first-frame")
        elif lower_model == "gemini-omni-1.2-flash" and len(ref_images) == 1 and not ref_videos and not ref_audios:
            add_item("input_reference", ref_images[0], "start-frame")
        else:
            if safe_last_frame:
                add_item("last_frame", safe_last_frame, "last-frame")
                if len(ref_images) == 1:
                    add_item("first_frame", ref_images[0], "first-frame")
                else:
                    for idx, item in enumerate(ref_images, 1):
                        add_item("reference_images", item, f"ref-image-{idx}")
            else:
                for idx, item in enumerate(ref_images, 1):
                    add_item("reference_images", item, f"ref-image-{idx}")
            for idx, item in enumerate(ref_videos, 1):
                add_item("reference_videos", item, f"ref-video-{idx}")
            for idx, item in enumerate(ref_audios, 1):
                add_item("reference_audios", item, f"ref-audio-{idx}")
        if isinstance(extra_body, dict):
            for k, v in extra_body.items():
                if k and k != "model" and isinstance(v, (str, int, float, bool)):
                    text_parts.append((k, "true" if v is True else ("false" if v is False else str(v))))

    boundary = f"klong-video-{secrets.token_hex(16)}"
    chunks: list[bytes] = []
    for name, value in text_parts:
        chunks.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode("utf-8")
        )
    for field_name, filename, content, mime_type in file_parts:
        safe_fn = filename.replace('"', "_").replace("\r", "_").replace("\n", "_")
        chunks.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{field_name}"; filename="{safe_fn}"\r\n'
            f"Content-Type: {mime_type}\r\n\r\n".encode("utf-8")
        )
        chunks.extend((content, b"\r\n"))
    chunks.append(f"--{boundary}--\r\n".encode("ascii"))
    return b"".join(chunks), boundary


def request_multipart_json(url: str, api_key: str, body: bytes, boundary: str, timeout: int, *, retries: int = 3) -> dict[str, Any]:
    last_exc: Exception | None = None
    ctx = _ssl_context()
    for attempt in range(max(1, retries)):
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Accept": "application/json",
                "Connection": "close",
                "User-Agent": USER_AGENT,
                "Content-Type": f"multipart/form-data; boundary={boundary}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                raw = resp.read(4 * 1024 * 1024)
                parsed = json.loads(raw.decode("utf-8", errors="replace"))
                if not isinstance(parsed, dict):
                    raise RuntimeError("Video API response was not a JSON object")
                return parsed
        except urllib.error.HTTPError as exc:
            detail = exc.read(4096).decode("utf-8", errors="replace")
            msg = f"HTTP {exc.code}: {detail[:1000]}"
            if exc.code in TRANSIENT_HTTP_CODES:
                last_exc = TransientVideoError(msg)
                if attempt + 1 < retries:
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise last_exc from exc
            raise RuntimeError(msg) from exc
        except (
            urllib.error.URLError,
            ssl.SSLError,
            http.client.HTTPException,
            ConnectionError,
            TimeoutError,
            OSError,
        ) as exc:
            reason = getattr(exc, "reason", exc)
            last_exc = TransientVideoError(f"Network error: {reason}")
            if attempt + 1 < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            raise last_exc from exc
    assert last_exc is not None
    raise last_exc


def validate_video_bytes(content: bytes) -> str:
    if len(content) >= 12 and content[4:8] == b"ftyp":
        return "video/mp4"
    if content.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    raise RuntimeError("Downloaded payload is not a valid MP4 or WebM video file")


def video_extension(mime_type: str) -> str:
    return ".webm" if "webm" in mime_type.lower() else ".mp4"


def extract_video_url(status_payload: dict[str, Any]) -> str:
    for key in ("video_url", "url", "jm_video_url", "download_url", "content_url"):
        val = status_payload.get(key)
        if isinstance(val, str) and val.lower().startswith(("https://", "http://")):
            return val.strip()
    output = status_payload.get("output")
    if isinstance(output, dict):
        for key in ("video_url", "url"):
            val = output.get(key)
            if isinstance(val, str) and val.lower().startswith(("https://", "http://")):
                return val.strip()
    data = status_payload.get("data")
    if isinstance(data, list) and data and isinstance(data[0], dict):
        val = data[0].get("url") or data[0].get("video_url")
        if isinstance(val, str) and val.lower().startswith(("https://", "http://")):
            return val.strip()
    elif isinstance(data, dict):
        val = data.get("url") or data.get("video_url")
        if isinstance(val, str) and val.lower().startswith(("https://", "http://")):
            return val.strip()
    steps = status_payload.get("steps")
    if isinstance(steps, list) and steps and isinstance(steps[0], dict):
        content = steps[0].get("content")
        if isinstance(content, list) and content and isinstance(content[0], dict):
            val = content[0].get("uri")
            if isinstance(val, str) and val.lower().startswith(("https://", "http://")):
                return val.strip()
    resp_obj = status_payload.get("response")
    if isinstance(resp_obj, dict):
        gvr = resp_obj.get("generateVideoResponse")
        if isinstance(gvr, dict):
            samples = gvr.get("generatedSamples")
            if isinstance(samples, list) and samples and isinstance(samples[0], dict):
                vid_obj = samples[0].get("video")
                if isinstance(vid_obj, dict):
                    val = vid_obj.get("uri")
                    if isinstance(val, str) and val.lower().startswith(("https://", "http://")):
                        return val.strip()
    return ""


def download_video_content(base_url: str, api_key: str, task_id: str, direct_url: str, timeout: int, *, use_gemini_auth: bool = False) -> tuple[bytes, str, str]:
    targets: list[tuple[str, dict[str, str]]] = []
    base_host = urllib.parse.urlparse(validate_base_url(base_url)).netloc.lower()
    if direct_url:
        direct_host = urllib.parse.urlparse(direct_url).netloc.lower()
        same_gateway = bool(base_host and direct_host == base_host) or "/v1/videos/" in direct_url
        is_google_dl = "googleapis.com" in direct_host
        direct_headers = {"User-Agent": USER_AGENT, "Connection": "close"}
        if is_google_dl:
            direct_headers["x-goog-api-key"] = api_key
        elif same_gateway:
            if use_gemini_auth:
                direct_headers["x-goog-api-key"] = api_key
            direct_headers["Authorization"] = f"Bearer {api_key}"
        targets.append((direct_url, direct_headers))
    if not use_gemini_auth:
        content_endpoint = api_endpoint(base_url, f"/v1/videos/{task_id}/content")
        if not direct_url or direct_url.rstrip("/") != content_endpoint.rstrip("/"):
            targets.append((content_endpoint, {"Authorization": f"Bearer {api_key}", "User-Agent": USER_AGENT, "Connection": "close"}))

    ctx = _ssl_context()
    last_error: Exception | None = None
    for url, headers in targets:
        for attempt in range(5):
            req = urllib.request.Request(url, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                    body = read_limited(resp)
                    mime = validate_video_bytes(body)
                    return body, mime, direct_url or url
            except Exception as exc:
                last_error = exc
                if attempt < 4:
                    time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Failed to download completed video: {last_error}")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", default=DEFAULT_VIDEO_MODEL, help="Video model ID (e.g. seedance2.6-flash, seedance2.6, kling-4.5, pixverse-v7, muse-video, 视频超分).")
    parser.add_argument("--prompt", default="", help="Video generation prompt.")
    parser.add_argument("--seconds", type=int, default=5, help="Duration in seconds (1-60, or -1 for auto duration on supported models).")
    parser.add_argument("--resolution", default="720p", help="Video resolution (e.g. 480p, 720p, 768p, 1080p, 1088p, 4k, 2x).")
    parser.add_argument("--aspect-ratio", default="16:9", help="Aspect ratio, e.g. 16:9, 9:16, 1:1, 4:3, 3:4, 21:9, Auto.")
    parser.add_argument("--task-mode", default="generate", choices=("generate", "edit", "extend", "upscale"))
    parser.add_argument(
        "--protocol",
        default="auto",
        choices=("auto", "openai-videos", "gemini-predict"),
        help="Video API protocol: auto, openai-videos (/v1/videos), or gemini-predict (:predictLongRunning).",
    )
    parser.add_argument("--style", type=int, default=0, help="Optional MiniMax drama style (1-4).")
    parser.add_argument("--seed", type=int, default=None, help="Optional random seed (0-2147483647).")
    parser.add_argument("--no-audio", action="store_true", help="Disable native audio generation (supported on kling-4.5 and seedance2.5*).")
    parser.add_argument("--mute-voice", action="store_true", help="Mute character dialogue while keeping SFX/BGM (Muse 2.0).")
    parser.add_argument("--draft-task-id", default="", help="Upgrade a completed kling-4.5 480P draft (kd_...) to 1080P master.")
    parser.add_argument("--grok-ref-mode", default="auto", choices=("auto", "first_frame", "reference"), help="Grok single-image reference mode.")
    parser.add_argument("--first-frame", default="", help="Optional starting frame HTTPS URL, data URL, or local image file.")
    parser.add_argument("--reference-image", action="append", default=[], help="Reference image HTTPS URL, data URL, or local file (repeatable).")
    parser.add_argument("--reference-video", "--video-url", dest="reference_video", action="append", default=[], help="Reference video HTTPS URL, data URL, or local .mp4/.mov/.webm file (repeatable).")
    parser.add_argument("--reference-audio", action="append", default=[], help="Reference audio HTTPS URL, data URL, or local .mp3/.wav/.m4a file (repeatable).")
    parser.add_argument("--driving-audio", default="", help="Optional lip-sync driving audio HTTPS URL, data URL, or local audio file.")
    parser.add_argument("--last-frame", default="", help="Optional ending frame HTTPS URL, data URL, or local image file.")
    parser.add_argument("--extra-json", default="", help="Optional JSON object string merged into the request payload.")
    parser.add_argument("--payload-json", default="", help=argparse.SUPPRESS)
    parser.add_argument("--resume-task-id", default="", help="Resume polling/downloading an existing remote task_id.")
    parser.add_argument("--output", help="Output video path (.mp4).")
    parser.add_argument("--name", help="Task name shown in Studio history.")
    parser.add_argument("--job-id", help="Stable task ID used by Studio history.")
    parser.add_argument("--gallery-dir", default=str(DEFAULT_OUTPUT_DIR))
    parser.add_argument("--no-history", action="store_true")
    parser.add_argument("--connection-id", default="", help=argparse.SUPPRESS)
    parser.add_argument("--connection-name", default="", help=argparse.SUPPRESS)
    parser.add_argument("--base-url", help="Override API base URL.")
    parser.add_argument("--timeout", type=int, default=900, help="Max total wait seconds (default 900).")
    parser.add_argument("--poll-interval", type=float, default=4.0, help="Poll interval seconds.")
    parser.add_argument("--no-progress", action="store_true")
    args = parser.parse_args()
    if not args.output:
        filename = datetime.now().strftime("video-%Y%m%d-%H%M%S-%f.mp4")
        args.output = str(DEFAULT_OUTPUT_DIR / filename)
    if args.job_id:
        args.job_id = validate_job_id(args.job_id)
    if args.seconds != -1 and not 1 <= args.seconds <= 60:
        parser.error("--seconds must be -1 or between 1 and 60")
    return args


def main() -> int:
    args = parse_args()
    messages: list[str] = []

    def emit(line: str) -> None:
        messages.append(line)
        del messages[:-80]
        if not args.no_progress:
            print(line, file=sys.stderr, flush=True)

    try:
        connection = resolve_cli_connection(
            process_connection_id=args.connection_id,
            process_connection_name=args.connection_name,
            target_model=args.model,
        )
        base_url = validate_base_url(args.base_url or connection.get("base_url")).rstrip("/")
        api_key = connection["api_key"]
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2

    output = Path(args.output).expanduser().resolve()
    gallery_dir = Path(args.gallery_dir).expanduser().resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    spec = video_model_spec(args.model)
    if int(args.seconds) == -1 and spec.get("supports_auto_seconds"):
        seconds = -1
    else:
        seconds = max(int(spec.get("min_seconds", 1)), min(int(spec.get("max_seconds", 30)), int(args.seconds if args.seconds > 0 else spec.get("default_seconds", 5))))

    extra_payload: dict[str, Any] = {}
    if args.payload_json:
        try:
            loaded = json.loads(Path(args.payload_json).read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                extra_payload = loaded
        except (OSError, ValueError) as exc:
            print(f"Failed to read payload JSON: {exc}", file=sys.stderr)
            return 2

    extra_body: dict[str, Any] = {}
    raw_extra = args.extra_json or extra_payload.get("extra_body")
    if isinstance(raw_extra, dict):
        extra_body = dict(raw_extra)
    elif isinstance(raw_extra, str) and raw_extra.strip():
        try:
            parsed_extra = json.loads(raw_extra)
            if isinstance(parsed_extra, dict):
                extra_body = parsed_extra
            else:
                raise ValueError("--extra-json must be a JSON object")
        except ValueError as exc:
            print(f"Invalid --extra-json: {exc}", file=sys.stderr)
            return 2

    req_protocol = str(args.protocol or connection.get("video_protocol") or "auto").strip().lower()
    use_gemini_predict = req_protocol == "gemini-predict" or (req_protocol == "auto" and "googleapis.com" in base_url.lower())
    protocol_label = "gemini-predict" if use_gemini_predict else "openai-video"

    raw_first = str(extra_payload.get("first_frame") or args.first_frame or "").strip()
    raw_images = ([raw_first] if raw_first else []) + list(args.reference_image or []) + list(extra_payload.get("reference_images") or [])
    raw_videos = list(args.reference_video or []) + list(extra_payload.get("reference_videos") or [])
    raw_audios = list(args.reference_audio or []) + list(extra_payload.get("reference_audios") or [])
    raw_driving_audio = str(extra_payload.get("driving_audio") or args.driving_audio or "").strip()
    raw_last = str(extra_payload.get("last_frame") or args.last_frame or "").strip()
    grok_ref_mode = str(extra_payload.get("grok_ref_mode") or args.grok_ref_mode or "auto").strip().lower()
    draft_task_id = str(extra_payload.get("draft_task_id") or args.draft_task_id or "").strip()
    generate_audio = bool(extra_payload.get("generate_audio", not args.no_audio))
    mute_voice = bool(extra_payload.get("mute_voice", args.mute_voice))
    seed_val = extra_payload.get("seed") if extra_payload.get("seed") is not None else args.seed
    if seed_val is not None:
        try:
            seed_val = int(seed_val)
        except (TypeError, ValueError):
            seed_val = None

    total_upload_tracker = [0]
    try:
        refs = [
            _normalize_media_ref(u, "image", MAX_UPLOAD_IMAGE_BYTES, total_upload_tracker)
            for u in raw_images
            if str(u or "").strip()
        ]
        ref_videos = [
            _normalize_media_ref(u, "video", MAX_UPLOAD_VIDEO_BYTES, total_upload_tracker)
            for u in raw_videos
            if str(u or "").strip()
        ]
        ref_audios = [
            _normalize_media_ref(u, "audio", MAX_UPLOAD_AUDIO_BYTES, total_upload_tracker)
            for u in raw_audios
            if str(u or "").strip()
        ]
        driving_audio_norm = (
            _normalize_media_ref(raw_driving_audio, "audio", MAX_UPLOAD_AUDIO_BYTES, total_upload_tracker)
            if raw_driving_audio
            else ""
        )
        last_frame_norm = (
            _normalize_media_ref(raw_last, "image", MAX_UPLOAD_IMAGE_BYTES, total_upload_tracker)
            if raw_last
            else ""
        )
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2

    mode = (
        args.task_mode
        if args.task_mode in {"edit", "extend"}
        else ("reference-to-video" if (ref_videos or (refs and ref_audios)) else ("audio-to-video" if ref_audios else ("image-to-video" if (refs or last_frame_norm) else "text-to-video")))
    )
    job_id = args.job_id or f"video-{datetime.now().strftime('%Y%m%d%H%M%S')}-{secrets.token_hex(3)}"
    job_name = str(args.name or output.stem).strip()[:120] or output.stem
    created_at = now_iso()
    started_mono = time.monotonic()

    history_enabled = not args.no_history
    if history_enabled:
        try:
            output.relative_to(gallery_dir)
        except ValueError:
            history_enabled = False

    manifest_payload = {
        "media_type": "video",
        "prompt": args.prompt,
        "protocol": protocol_label,
        "mode": mode,
        "aspect_ratio": args.aspect_ratio,
        "resolution": args.resolution,
        "seconds": seconds,
    }
    job_context = {
        "id": job_id,
        "media_type": "video",
        "name": job_name,
        "created_at": created_at,
        "started_at": created_at,
        "prompt": args.prompt,
        "model": args.model,
        "connection_id": connection["id"],
        "connection_name": connection["name"],
        "protocol": protocol_label,
        "aspect_ratio": args.aspect_ratio,
        "resolution": args.resolution,
        "seconds": seconds,
        "count": 1,
        "concurrency": 1,
    }

    history_manifest = None

    def persist(status: str, result: dict[str, Any], error: str = "", completed_at: str = "") -> None:
        nonlocal history_manifest
        if not history_enabled:
            return
        job_doc = {
            **job_context,
            "status": status,
            "completed_at": completed_at,
            "progress": list(messages),
            "error": error,
        }
        try:
            _, target = record_generation_manifest(gallery_dir, job_doc, manifest_payload, result)
            history_manifest = str(target)
        except (OSError, TypeError, ValueError):
            pass

    emit(f"[start] model={args.model} mode={mode} seconds={seconds}s resolution={args.resolution} ratio={args.aspect_ratio}")
    persist("running", {"media_type": "video", "model": args.model, "mode": mode})

    try:
        resume_id = str(args.resume_task_id or "").strip()
        if use_gemini_predict:
            if resume_id:
                remote_task_id = resume_id.lstrip("/")
                job_context["remote_task_id"] = remote_task_id
                emit(f"[resumed] task_id={remote_task_id}")
                status_payload = request_json(
                    api_endpoint(base_url, f"/v1beta/{remote_task_id}"),
                    api_key,
                    None,
                    timeout=35,
                    retries=4,
                    use_gemini_auth=True,
                )
            else:
                instance: dict[str, Any] = {"prompt": str(args.prompt or "").strip()}
                if refs:
                    dec_first = _decode_data_url_bytes(refs[0], "first")
                    if dec_first is not None:
                        _, fb_raw, fb_mime = dec_first
                        instance["image"] = {
                            "bytesBase64Encoded": base64.b64encode(fb_raw).decode("ascii"),
                            "mimeType": fb_mime,
                        }
                if last_frame_norm:
                    dec_last = _decode_data_url_bytes(last_frame_norm, "last")
                    if dec_last is not None:
                        _, lb_raw, lb_mime = dec_last
                        instance["lastFrame"] = {
                            "bytesBase64Encoded": base64.b64encode(lb_raw).decode("ascii"),
                            "mimeType": lb_mime,
                        }
                params: dict[str, Any] = {
                    "aspectRatio": args.aspect_ratio,
                    "resolution": args.resolution,
                }
                if seconds > 0:
                    params["durationSeconds"] = seconds
                if extra_body:
                    params.update(extra_body)
                encoded_model = urllib.parse.quote(args.model, safe="-_.")
                created = request_json(
                    api_endpoint(base_url, f"/v1beta/models/{encoded_model}:predictLongRunning"),
                    api_key,
                    {"instances": [instance], "parameters": params},
                    timeout=120,
                    retries=3,
                    use_gemini_auth=True,
                )
                remote_task_id = str(created.get("name") or created.get("id") or "").strip().lstrip("/")
                if not remote_task_id:
                    raise RuntimeError(f"Gemini video submit response did not include an operation name: {json.dumps(created, ensure_ascii=False)[:300]}")
                job_context["remote_task_id"] = remote_task_id
                emit(f"[submitted] task_id={remote_task_id}")
                persist("running", {"media_type": "video", "model": args.model, "mode": mode, "remote_task_id": remote_task_id})
                status_payload = created
        elif resume_id:
            remote_task_id = resume_id
            job_context["remote_task_id"] = remote_task_id
            emit(f"[resumed] task_id={remote_task_id}")
            status_payload = request_json(
                api_endpoint(base_url, f"/v1/videos/{remote_task_id}"),
                api_key,
                None,
                timeout=35,
                retries=4,
            )
            elapsed = time.monotonic() - started_mono
            cur = str(status_payload.get("status") or status_payload.get("state") or "processing").lower()
            pct = status_payload.get("progress")
            pct_str = f" progress={pct}%" if isinstance(pct, (int, float)) else ""
            emit(f"[polling] task_id={remote_task_id} status={cur}{pct_str} elapsed={elapsed:.1f}s")
        else:
            submit_body, eff_resolution, eff_mode = build_video_submit_body(
                model=args.model,
                prompt=args.prompt,
                seconds=seconds,
                resolution=args.resolution,
                aspect_ratio=args.aspect_ratio,
                task_mode=args.task_mode,
                ref_images=refs,
                ref_videos=ref_videos,
                ref_audios=ref_audios,
                last_frame=last_frame_norm,
                driving_audio=driving_audio_norm,
                grok_ref_mode=grok_ref_mode,
                style=int(getattr(args, "style", 0) or 0),
                seed=seed_val,
                generate_audio=generate_audio,
                mute_voice=mute_voice,
                draft_task_id=draft_task_id,
                extra_body=extra_body,
                spec=spec,
            )
            mode = eff_mode
            eff_aspect_ratio = str(submit_body.get("aspect_ratio") or args.aspect_ratio)
            manifest_payload["mode"] = eff_mode
            manifest_payload["resolution"] = eff_resolution
            manifest_payload["aspect_ratio"] = eff_aspect_ratio
            job_context["resolution"] = eff_resolution
            job_context["aspect_ratio"] = eff_aspect_ratio

            multipart_payload = build_video_multipart_body(
                model=args.model,
                prompt=args.prompt,
                seconds=seconds,
                effective_res=eff_resolution,
                aspect_ratio=eff_aspect_ratio,
                task_mode=args.task_mode,
                ref_images=refs,
                ref_videos=ref_videos,
                ref_audios=ref_audios,
                last_frame=last_frame_norm,
                driving_audio=driving_audio_norm,
                grok_ref_mode=grok_ref_mode,
                style=int(getattr(args, "style", 0) or 0),
                seed=seed_val,
                generate_audio=generate_audio,
                mute_voice=mute_voice,
                draft_task_id=draft_task_id,
                extra_body=extra_body,
                spec=spec,
            )
            if multipart_payload is not None:
                mp_bytes, mp_boundary = multipart_payload
                created = request_multipart_json(api_endpoint(base_url, "/v1/videos"), api_key, mp_bytes, mp_boundary, timeout=180, retries=3)
            else:
                created = request_json(api_endpoint(base_url, "/v1/videos"), api_key, submit_body, timeout=120, retries=3)
            remote_task_id = str(created.get("id") or created.get("task_id") or (created.get("data") or {}).get("id") or "").strip()
            if not remote_task_id:
                raise RuntimeError(f"Video submit response did not include a task id: {json.dumps(created, ensure_ascii=False)[:300]}")
            job_context["remote_task_id"] = remote_task_id
            emit(f"[submitted] task_id={remote_task_id}")
            persist("running", {"media_type": "video", "model": args.model, "mode": mode, "remote_task_id": remote_task_id})
            status_payload = created

        deadline = started_mono + max(60, args.timeout)
        consecutive_poll_errors = 0
        while True:
            if use_gemini_predict:
                if status_payload.get("error"):
                    err_obj = status_payload["error"]
                    err_msg = err_obj.get("message") if isinstance(err_obj, dict) else str(err_obj)
                    raise RuntimeError(str(err_msg))
                if status_payload.get("done") is True:
                    break
            else:
                muse_st = str(status_payload.get("muse_status") or "").strip().lower()
                if muse_st in {"unknown", "needs_review"}:
                    raise RuntimeError(
                        f"Muse 视频任务状态待确认 (muse_status={muse_st}, task_id={remote_task_id})，上游仍在核实或审核中，请勿盲目重复提交以免重复扣费"
                    )
                raw_status = str(status_payload.get("status") or status_payload.get("state") or "").strip().lower()
                if raw_status in TERMINAL_SUCCESS:
                    break
                if raw_status in TERMINAL_FAILURE:
                    err_detail = (
                        status_payload.get("error")
                        or status_payload.get("fail_reason")
                        or status_payload.get("message")
                        or f"Upstream video task ended with status={raw_status}"
                    )
                    if isinstance(err_detail, dict):
                        err_detail = err_detail.get("message") or json.dumps(err_detail, ensure_ascii=False)
                    raise RuntimeError(str(err_detail))

            if time.monotonic() >= deadline:
                raise RuntimeError(f"Video task {remote_task_id} timed out after {args.timeout}s")

            time.sleep(max(1.5, args.poll_interval))
            try:
                poll_path = f"/v1beta/{remote_task_id}" if use_gemini_predict else f"/v1/videos/{remote_task_id}"
                status_payload = request_json(
                    api_endpoint(base_url, poll_path),
                    api_key,
                    None,
                    timeout=35,
                    retries=3,
                    use_gemini_auth=use_gemini_predict,
                )
                consecutive_poll_errors = 0
            except TransientVideoError as poll_exc:
                consecutive_poll_errors += 1
                elapsed = time.monotonic() - started_mono
                emit(f"[polling-retry] task_id={remote_task_id} retry={consecutive_poll_errors}/12 elapsed={elapsed:.1f}s")
                if consecutive_poll_errors >= 12:
                    raise poll_exc
                continue

            elapsed = time.monotonic() - started_mono
            cur = ("done" if status_payload.get("done") else "running") if use_gemini_predict else str(status_payload.get("status") or status_payload.get("state") or "processing").lower()
            pct = status_payload.get("progress")
            pct_str = f" progress={pct}%" if isinstance(pct, (int, float)) else ""
            emit(f"[polling] task_id={remote_task_id} status={cur}{pct_str} elapsed={elapsed:.1f}s")

        direct_url = extract_video_url(status_payload)
        emit(f"[downloading] task_id={remote_task_id}")
        video_bytes, mime_type, remote_url = download_video_content(
            base_url, api_key, remote_task_id, direct_url, timeout=180, use_gemini_auth=use_gemini_predict
        )
        final_output = output.with_suffix(video_extension(mime_type))
        final_output.write_bytes(video_bytes)
        total_duration = round(time.monotonic() - started_mono, 3)
        emit(f"[complete] duration={total_duration:.1f}s size={len(video_bytes) / (1024 * 1024):.2f}MiB output={final_output.name}")

        out_draft_info = status_payload.get("draft") if isinstance(status_payload.get("draft"), dict) else {}
        out_draft_task_id = str(status_payload.get("draft_task_id") or out_draft_info.get("draft_task_id") or "").strip()
        out_draft_expires = str(out_draft_info.get("upgrade_expires_at") or "").strip()
        out_last_frame_url = str(status_payload.get("last_frame_url") or "").strip()
        actual_seconds = seconds
        raw_out_secs = status_payload.get("duration_seconds") or ((status_payload.get("usage") or {}).get("seconds") if isinstance(status_payload.get("usage"), dict) else None) or status_payload.get("seconds")
        if raw_out_secs is not None:
            try:
                parsed_out_secs = round(float(raw_out_secs))
                if parsed_out_secs > 0:
                    actual_seconds = parsed_out_secs
            except (TypeError, ValueError):
                pass

        video_entry: dict[str, Any] = {
            "index": 1,
            "bytes": len(video_bytes),
            "mime_type": mime_type,
            "seconds": actual_seconds,
            "resolution": job_context["resolution"],
            "aspect_ratio": job_context["aspect_ratio"],
            "duration_seconds": total_duration,
            "remote_task_id": remote_task_id,
            "output": str(final_output),
        }
        if remote_url:
            video_entry["remote_url"] = remote_url
        if out_draft_task_id:
            video_entry["draft_task_id"] = out_draft_task_id
            job_context["draft_task_id"] = out_draft_task_id
        if out_draft_expires:
            job_context["draft_upgrade_expires_at"] = out_draft_expires
        if out_last_frame_url:
            video_entry["last_frame_url"] = out_last_frame_url
            job_context["last_frame_url"] = out_last_frame_url

        completed_at = now_iso()
        result = {
            "media_type": "video",
            "model": args.model,
            "protocol": protocol_label,
            "mode": mode,
            "remote_task_id": remote_task_id,
            "requested": 1,
            "concurrency": 1,
            "succeeded": 1,
            "failed": 0,
            "duration_seconds": total_duration,
            **({"draft_task_id": out_draft_task_id} if out_draft_task_id else {}),
            **({"draft_upgrade_expires_at": out_draft_expires} if out_draft_expires else {}),
            **({"last_frame_url": out_last_frame_url} if out_last_frame_url else {}),
            "videos": [video_entry],
            "images": [],
            "failures": [],
        }
        persist("completed", result, "", completed_at)
        print(json.dumps({
            **job_context,
            "status": "completed",
            "completed_at": completed_at,
            "progress": list(messages),
            "error": "",
            "history_manifest": history_manifest,
            "result": result,
        }, ensure_ascii=False))
        return 0
    except (RuntimeError, ValueError, OSError) as exc:
        completed_at = now_iso()
        total_duration = round(max(0.0, time.monotonic() - started_mono), 3)
        err_text = str(exc)
        recoverable = (
            isinstance(exc, TransientVideoError)
            or "timed out" in err_text.lower()
            or "failed to download completed video" in err_text.lower()
            or "muse_status=" in err_text.lower()
        )
        saved_task_id = job_context.get("remote_task_id", "") if recoverable else ""
        if not recoverable:
            job_context.pop("remote_task_id", None)
        emit(f"[failed] duration={total_duration:.1f}s reason={exc}")
        result = {
            "media_type": "video",
            "model": args.model,
            "protocol": protocol_label,
            "mode": mode,
            "remote_task_id": saved_task_id,
            "requested": 1,
            "concurrency": 1,
            "succeeded": 0,
            "failed": 1,
            "duration_seconds": total_duration,
            "videos": [],
            "images": [],
            "failures": [{"index": 1, "error": err_text, "duration_seconds": total_duration}],
        }
        persist("failed", result, err_text, completed_at)
        print(json.dumps({
            **job_context,
            "status": "failed",
            "completed_at": completed_at,
            "progress": list(messages),
            "error": str(exc),
            "history_manifest": history_manifest,
            "result": result,
        }, ensure_ascii=False))
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
