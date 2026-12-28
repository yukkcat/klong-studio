"""Dynamic model, group, and protocol catalog synced from gateway /api/pricing with vendor-neutral universal fallbacks."""

from __future__ import annotations

import json
import os
import re
import secrets
import time
import urllib.error
import urllib.request
from typing import Any

from connection_store import CACHE_DIR, DEFAULT_BASE_URL, validate_base_url

PRICING_CACHE_PATH = CACHE_DIR / "pricing-cache.json"
PRICING_CACHE_TTL_SECONDS = 3600
PRICING_MAX_BYTES = 8 * 1024 * 1024
MODEL_ID_PATTERN = re.compile(r"^[a-z0-9\u4e00-\u9fff][a-z0-9._\-/:()@+\u4e00-\u9fff]{0,159}$", re.IGNORECASE)

VIDEO_FAMILY_PREFIXES = (
    "seedance",
    "grok-imagine-video",
    "wan-",
    "wan2",
    "happywan",
    "magi",
    "minimax-h",
    "hailuo",
    "muse-video",
    "pixverse",
    "gemini-omni-",
    "sora",
    "veo",
    "kling",
    "vidu",
    "luma",
    "runway",
    "cogvideo",
    "hunyuan-video",
    "视频超分",
    "video-upscale",
)

IMAGE_FAMILY_KEYWORDS = (
    "gpt-image",
    "dall-e",
    "nano-banana",
    "nana-banana",
    "banana-",
    "banana2",
    "banana3",
    "seedream",
    "grok-imagine-image",
    "midjourney",
    "mj-",
    "flux",
    "imagen",
    "stable-diffusion",
    "sdxl",
    "sd3",
    "ideogram",
    "recraft",
    "kolors",
    "qwen-image",
)

PERMISSIVE_DEFAULT_VIDEO_SPEC: dict[str, Any] = {
    "label": "Video Model",
    "resolutions": ["480p", "720p", "1080p", "2k", "4k"],
    "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    "min_seconds": 1,
    "max_seconds": 60,
    "default_seconds": 5,
    "modes": ["generate", "edit", "extend"],
    "supports_reference_images": True,
    "max_reference_images": 16,
    "supports_reference_videos": True,
    "max_reference_videos": 5,
    "supports_reference_audios": True,
    "max_reference_audios": 5,
    "max_total_references": 26,
    "supports_last_frame": True,
    "supports_seed": True,
    "allow_multimodal_in_edit": True,
}

BUILTIN_VIDEO_SPECS: dict[str, dict[str, Any]] = {
    "seedance2.6": {
        "label": "Seedance 2.6",
        "resolutions": ["720p", "1080p", "4k"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 4,
        "max_seconds": 30,
        "default_seconds": 5,
        "modes": ["generate", "edit", "extend"],
        "supports_reference_images": True,
        "max_reference_images": 30,
        "supports_reference_videos": True,
        "max_reference_videos": 10,
        "supports_reference_audios": True,
        "max_reference_audios": 10,
        "max_total_references": 50,
        "supports_last_frame": True,
        "allow_multimodal_in_edit": True,
        "cap_ref_video_res_720p": False,
        "billing": "per_second",
    },
    "seedance2.6-flash": {
        "label": "Seedance 2.6 Flash",
        "resolutions": ["480p", "720p", "1080p"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 4,
        "max_seconds": 30,
        "default_seconds": 5,
        "modes": ["generate", "edit", "extend"],
        "supports_reference_images": True,
        "max_reference_images": 10,
        "supports_reference_videos": True,
        "max_reference_videos": 5,
        "supports_reference_audios": True,
        "max_reference_audios": 5,
        "max_total_references": 20,
        "supports_last_frame": True,
        "allow_multimodal_in_edit": True,
        "cap_ref_video_res_720p": False,
        "billing": "per_second",
    },
    "seedance2.5": {
        "label": "Seedance 2.5",
        "resolutions": ["480p", "720p", "1080p", "4k"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 4,
        "max_seconds": 30,
        "default_seconds": 5,
        "modes": ["generate", "edit", "extend"],
        "supports_reference_images": True,
        "max_reference_images": 30,
        "supports_reference_videos": True,
        "max_reference_videos": 10,
        "supports_reference_audios": True,
        "max_reference_audios": 10,
        "max_total_references": 50,
        "supports_last_frame": True,
        "cap_ref_video_res_720p": True,
        "billing": "per_second",
    },
    "seedance2.5-flash": {
        "label": "Seedance 2.5 Flash",
        "resolutions": ["480p", "720p"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 4,
        "max_seconds": 30,
        "default_seconds": 5,
        "modes": ["generate", "edit", "extend"],
        "supports_reference_images": True,
        "max_reference_images": 30,
        "supports_reference_videos": True,
        "max_reference_videos": 10,
        "supports_reference_audios": True,
        "max_reference_audios": 10,
        "max_total_references": 50,
        "cap_ref_video_res_720p": True,
        "billing": "per_second",
    },
    "seedance2.0": {
        "label": "Seedance 2.0",
        "resolutions": ["480p", "720p", "1080p", "4k"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 4,
        "max_seconds": 15,
        "default_seconds": 5,
        "modes": ["generate", "edit", "extend"],
        "supports_reference_images": True,
        "max_reference_images": 9,
        "supports_reference_videos": True,
        "max_reference_videos": 3,
        "supports_reference_audios": True,
        "max_reference_audios": 3,
        "max_total_references": 12,
        "supports_last_frame": True,
        "cap_ref_video_res_720p": True,
        "requires_auto_ratio_for_last_frame": True,
        "billing": "per_second",
    },
    "kling-4.5": {
        "label": "Kling 4.5",
        "resolutions": ["1080p", "480p"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 4,
        "max_seconds": 45,
        "default_seconds": 5,
        "modes": ["generate"],
        "supports_reference_images": True,
        "max_reference_images": 1,
        "supports_reference_videos": False,
        "max_reference_videos": 0,
        "supports_reference_audios": False,
        "max_reference_audios": 0,
        "max_total_references": 1,
        "supports_last_frame": True,
        "supports_audio_toggle": True,
        "supports_draft_upgrade": True,
        "first_frame_only_for_single_image": True,
        "billing": "per_second",
    },
    "pixverse-v7": {
        "label": "PixVerse V7",
        "resolutions": ["480p", "720p", "1080p", "2k"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 4,
        "max_seconds": 60,
        "default_seconds": 5,
        "modes": ["generate"],
        "supports_reference_images": True,
        "max_reference_images": 30,
        "supports_reference_videos": True,
        "max_reference_videos": 5,
        "supports_reference_audios": True,
        "max_reference_audios": 5,
        "max_total_references": 40,
        "supports_last_frame": False,
        "billing": "per_second",
    },
    "gemini-omni-1.2-flash": {
        "label": "Gemini Omni 1.2 Flash",
        "resolutions": ["360p", "720p", "1080p", "4k"],
        "ratios": ["16:9", "9:16"],
        "min_seconds": 3,
        "max_seconds": 15,
        "default_seconds": 5,
        "modes": ["generate"],
        "supports_reference_images": True,
        "max_reference_images": 7,
        "supports_reference_videos": False,
        "max_reference_videos": 0,
        "supports_reference_audios": False,
        "max_reference_audios": 0,
        "max_total_references": 7,
        "supports_last_frame": False,
        "billing": "per_second",
    },
    "happywan": {
        "label": "HappyWan",
        "resolutions": ["480p", "720p", "1080p"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 4,
        "max_seconds": 45,
        "default_seconds": 5,
        "supports_auto_seconds": True,
        "modes": ["generate", "edit", "extend"],
        "supports_reference_images": True,
        "max_reference_images": 50,
        "supports_reference_videos": True,
        "max_reference_videos": 10,
        "supports_reference_audios": True,
        "max_reference_audios": 10,
        "max_total_references": 70,
        "supports_last_frame": True,
        "allow_multimodal_in_edit": True,
        "billing": "per_second",
    },
    "grok-imagine-video-1.5": {
        "label": "Grok Imagine Video 1.5",
        "resolutions": ["480p", "720p", "1080p"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3"],
        "min_seconds": 1,
        "max_seconds": 15,
        "default_seconds": 6,
        "modes": ["generate"],
        "supports_reference_images": True,
        "max_reference_images": 14,
        "supports_reference_videos": False,
        "max_reference_videos": 0,
        "supports_reference_audios": False,
        "max_reference_audios": 0,
        "max_total_references": 14,
        "supports_last_frame": True,
        "billing": "per_second",
    },
    "wan-3.0": {
        "label": "Wan 3.0",
        "resolutions": ["480p", "720p", "1080p"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 2,
        "max_seconds": 30,
        "default_seconds": 5,
        "modes": ["generate"],
        "supports_reference_images": True,
        "max_reference_images": 10,
        "supports_reference_videos": True,
        "max_reference_videos": 5,
        "supports_reference_audios": True,
        "max_reference_audios": 5,
        "max_total_references": 20,
        "billing": "per_second",
    },
    "magi2": {
        "label": "MAGI-2",
        "resolutions": ["1080p"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4"],
        "min_seconds": 4,
        "max_seconds": 30,
        "default_seconds": 5,
        "modes": ["generate"],
        "supports_reference_images": True,
        "max_reference_images": 10,
        "supports_reference_videos": False,
        "max_reference_videos": 0,
        "supports_reference_audios": True,
        "max_reference_audios": 5,
        "max_total_references": 15,
        "billing": "per_request",
    },
    "minimax-h3": {
        "label": "MiniMax H3",
        "resolutions": ["480p", "768p", "1088p"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4"],
        "min_seconds": 2,
        "max_seconds": 30,
        "default_seconds": 5,
        "modes": ["generate"],
        "supports_reference_images": True,
        "max_reference_images": 9,
        "supports_reference_videos": True,
        "max_reference_videos": 3,
        "supports_reference_audios": True,
        "max_reference_audios": 3,
        "max_total_references": 16,
        "supports_last_frame": True,
        "supports_driving_audio": True,
        "allow_frames_with_references": True,
        "supports_seed": True,
        "billing": "per_second",
    },
    "muse-video": {
        "label": "Muse 2.0 Video",
        "resolutions": ["720p", "1080p"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        "min_seconds": 4,
        "max_seconds": 30,
        "default_seconds": 5,
        "modes": ["generate", "extend"],
        "supports_reference_images": True,
        "max_reference_images": 16,
        "supports_reference_videos": True,
        "max_reference_videos": 3,
        "supports_reference_audios": False,
        "max_reference_audios": 0,
        "max_total_references": 19,
        "supports_last_frame": True,
        "supports_mute_voice": True,
        "supports_seed": True,
        "billing": "per_second",
    },
    "视频超分": {
        "label": "2× 视频超分",
        "resolutions": ["2x"],
        "ratios": ["16:9"],
        "min_seconds": 1,
        "max_seconds": 300,
        "default_seconds": 5,
        "modes": ["upscale"],
        "supports_reference_images": False,
        "max_reference_images": 0,
        "supports_reference_videos": True,
        "max_reference_videos": 1,
        "supports_reference_audios": False,
        "max_reference_audios": 0,
        "max_total_references": 1,
        "billing": "per_second",
    },
}


def _clean(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def _base_name(model_id: object) -> str:
    raw = _clean(model_id).lower()
    return raw.rsplit("/", 1)[-1] if "/" in raw else raw


def fallback_model_kind(model_id: object) -> str | None:
    """Classify a model ID using universal family conventions when /api/pricing is unavailable."""
    full = _clean(model_id).lower()
    if not MODEL_ID_PATTERN.fullmatch(full):
        return None
    model = _base_name(full)
    if model.startswith("gpt-") and not model.startswith("gpt-image-"):
        return "chat"
    if (
        full in BUILTIN_VIDEO_SPECS
        or model in BUILTIN_VIDEO_SPECS
        or any(model.startswith(prefix) or f"/{prefix}" in full for prefix in VIDEO_FAMILY_PREFIXES)
        or ("video" in model and "vision" not in model)
    ):
        return "video"
    if model.startswith("gpt-image-") and "-codex" not in model:
        return "image"
    if any(model.startswith(kw) or kw in model for kw in IMAGE_FAMILY_KEYWORDS):
        return "image"
    if model.startswith("gemini-") and ("image" in model or "banana" in model):
        return "image"
    return "chat"


def fallback_image_protocol(model_id: object) -> str | None:
    full = _clean(model_id).lower()
    if not MODEL_ID_PATTERN.fullmatch(full):
        return None
    model = _base_name(full)
    if model.startswith("gemini-") and ("image" in model or "banana" in model):
        return "gemini"
    if fallback_model_kind(full) == "image":
        return "openai"
    return None


def video_model_spec(model_id: object) -> dict[str, Any]:
    raw = _clean(model_id)
    full = raw.lower()
    model = _base_name(full)
    if full in BUILTIN_VIDEO_SPECS:
        return dict(BUILTIN_VIDEO_SPECS[full])
    if model in BUILTIN_VIDEO_SPECS:
        return dict(BUILTIN_VIDEO_SPECS[model])

    is_fixed = model.endswith("-fixed")
    if model == "video-upscale" or "upscale" in model or "视频超分" in model:
        return dict(BUILTIN_VIDEO_SPECS["视频超分"])
    if model.startswith("seedance"):
        base_spec = BUILTIN_VIDEO_SPECS["seedance2.0"]
        if model.startswith("seedance2.6-flash"):
            base_spec = BUILTIN_VIDEO_SPECS["seedance2.6-flash"]
        elif model.startswith("seedance2.6"):
            base_spec = BUILTIN_VIDEO_SPECS["seedance2.6"]
        elif model.startswith("seedance2.5-flash"):
            base_spec = BUILTIN_VIDEO_SPECS["seedance2.5-flash"]
        elif model.startswith("seedance2.5"):
            base_spec = BUILTIN_VIDEO_SPECS["seedance2.5"]

        if is_fixed:
            fixed_res = (
                ["720p"]
                if model.startswith("seedance2.6-flash") or model == "seedance2.5-fixed"
                else ["480p", "720p"]
                if ("fast" in model or "flash" in model)
                else ["480p", "720p", "1080p", "4k"]
            )
            return {
                **base_spec,
                "label": raw,
                "resolutions": fixed_res,
                "modes": ["generate"],
                "supports_last_frame": False,
                "billing": "per_request",
            }
        no_last_frame = "2.0-fast" in model or "2.0-mini" in model or "2.5-flash" in model
        res = ["480p", "720p"] if ("2.0-fast" in model or "2.0-mini" in model) else list(base_spec["resolutions"])
        return {
            **base_spec,
            "label": raw,
            "resolutions": res,
            "supports_last_frame": not no_last_frame,
        }
    if model.startswith("kling"):
        return {**BUILTIN_VIDEO_SPECS["kling-4.5"], "label": raw}
    if model.startswith("pixverse"):
        return {**BUILTIN_VIDEO_SPECS["pixverse-v7"], "label": raw}
    if model.startswith(("gemini-omni-", "veo")):
        return {**BUILTIN_VIDEO_SPECS["gemini-omni-1.2-flash"], "label": raw}
    if model.startswith("happywan"):
        if is_fixed:
            return {
                **BUILTIN_VIDEO_SPECS["happywan"],
                "label": raw,
                "resolutions": ["480p", "720p"],
                "min_seconds": 5,
                "supports_auto_seconds": False,
                "modes": ["generate"],
                "billing": "per_request",
            }
        return {**BUILTIN_VIDEO_SPECS["happywan"], "label": raw}
    if model.startswith(("wan-", "wan2")):
        return {**BUILTIN_VIDEO_SPECS["wan-3.0"], "label": raw}
    if model.startswith("grok-imagine-video"):
        return {**BUILTIN_VIDEO_SPECS["grok-imagine-video-1.5"], "label": raw}
    if model.startswith(("minimax", "hailuo")):
        return {**BUILTIN_VIDEO_SPECS["minimax-h3"], "label": raw}
    if model.startswith("magi"):
        return {**BUILTIN_VIDEO_SPECS["magi2"], "label": raw}
    if model.startswith("muse"):
        return {**BUILTIN_VIDEO_SPECS["muse-video"], "label": raw}

    return {
        **PERMISSIVE_DEFAULT_VIDEO_SPEC,
        "label": raw or "Video Model",
    }


def _classify_pricing_entry(raw: dict[str, Any]) -> dict[str, Any] | None:
    model_id = _clean(raw.get("model_name"))
    if not model_id or not MODEL_ID_PATTERN.fullmatch(model_id):
        return None
    lower = model_id.lower()
    base = _base_name(lower)
    tags_raw = _clean(raw.get("tags"))
    tags = [t.strip() for t in re.split(r"[,，/]+", tags_raw) if t.strip()]
    endpoints = [_clean(ep).lower() for ep in (raw.get("supported_endpoint_types") or []) if _clean(ep)]
    groups = [_clean(g) for g in (raw.get("enable_groups") or []) if _clean(g)]
    description = _clean(raw.get("description"))

    is_video = (
        any("视频" in tag or "video" in tag.lower() for tag in tags)
        or any("视频" in g or "video" in g.lower() for g in groups)
        or fallback_model_kind(lower) == "video"
    )
    text_only_model = (
        "仅支持文本" in description
        or (base.startswith("gpt-") and not base.startswith("gpt-image-") and "image-generation" not in endpoints)
    )
    is_image = not is_video and not text_only_model and (
        any("画图" in tag or "生图" in tag or "image" in tag.lower() for tag in tags)
        or "image-generation" in endpoints
        or "image-edits" in endpoints
        or fallback_model_kind(lower) == "image"
    )

    if is_video:
        kind = "video"
        protocol = "openai-video"
    elif is_image:
        kind = "image"
        force_openai = "仅支持 openai" in description.lower()
        if not force_openai and (
            base.startswith("gemini-")
            or "仅支持 gemini" in description.lower()
            or ("gemini" in endpoints and "openai" not in endpoints and "image-generation" not in endpoints)
        ):
            protocol = "gemini"
        else:
            protocol = fallback_image_protocol(lower) or "openai"
    else:
        kind = "chat"
        if "anthropic" in endpoints and "openai" not in endpoints:
            protocol = "anthropic"
        elif "openai-response" in endpoints and "openai" not in endpoints:
            protocol = "responses"
        elif "gemini" in endpoints and "openai" not in endpoints:
            protocol = "gemini"
        else:
            protocol = "openai"

    entry: dict[str, Any] = {
        "id": model_id,
        "kind": kind,
        "protocol": protocol,
        "groups": groups,
        "endpoints": endpoints,
        "tags": tags,
        "description": description[:240],
        "quota_type": int(raw.get("quota_type") or 0),
        "model_price": float(raw.get("model_price") or 0),
        "model_ratio": float(raw.get("model_ratio") or 0),
        "completion_ratio": float(raw.get("completion_ratio") or 0),
        "billing_mode": _clean(raw.get("billing_mode")),
        "billing_expr": _clean(raw.get("billing_expr")),
    }
    if kind == "video":
        entry["video_spec"] = video_model_spec(model_id)
    return entry


def _normalize_pricing_response(base_url: str, payload: dict[str, Any]) -> dict[str, Any]:
    raw_groups = payload.get("usable_group") if isinstance(payload.get("usable_group"), dict) else {}
    groups: dict[str, str] = {}
    for key, desc in raw_groups.items():
        name = _clean(key)
        if name and name.lower() != "auto":
            groups[name] = _clean(desc)[:240]

    raw_ratios = payload.get("group_ratio") if isinstance(payload.get("group_ratio"), dict) else {}
    group_ratios: dict[str, float] = {}
    for key, val in raw_ratios.items():
        name = _clean(key)
        if name and isinstance(val, (int, float)):
            group_ratios[name] = float(val)

    raw_data = payload.get("data") if isinstance(payload.get("data"), list) else []
    models: dict[str, dict[str, Any]] = {}
    for item in raw_data:
        if not isinstance(item, dict):
            continue
        parsed = _classify_pricing_entry(item)
        if parsed:
            models[parsed["id"]] = parsed
            for group_name in parsed["groups"]:
                groups.setdefault(group_name, "")

    return {
        "base_url": base_url,
        "fetched_at": time.time(),
        "groups": groups,
        "group_ratios": group_ratios,
        "models": models,
    }


def load_cached_catalog(base_url: str = DEFAULT_BASE_URL) -> dict[str, Any] | None:
    canonical = validate_base_url(base_url or DEFAULT_BASE_URL)
    try:
        raw = json.loads(PRICING_CACHE_PATH.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and isinstance(raw.get("sites"), dict):
            site = raw["sites"].get(canonical)
            if isinstance(site, dict) and isinstance(site.get("models"), dict) and "group_ratios" in site:
                for mid, minfo in site["models"].items():
                    if not isinstance(minfo, dict):
                        continue
                    if minfo.get("kind") == "video":
                        minfo["video_spec"] = video_model_spec(mid)
                return site
    except (OSError, ValueError):
        return None
    return None


def sync_pricing_catalog(base_url: str = DEFAULT_BASE_URL, *, force: bool = False, timeout: int = 12) -> dict[str, Any]:
    canonical = validate_base_url(base_url or DEFAULT_BASE_URL)
    cached = load_cached_catalog(canonical)
    if cached and not force and (time.time() - float(cached.get("fetched_at") or 0)) < PRICING_CACHE_TTL_SECONDS:
        return cached

    url = f"{canonical}/api/pricing"
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "klong-studio/2.0",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read(PRICING_MAX_BYTES + 1)
        if len(body) > PRICING_MAX_BYTES:
            raise ValueError("pricing payload exceeded safety limit")
        payload = json.loads(body.decode("utf-8", errors="replace"))
        if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
            raise ValueError("pricing endpoint did not return model list")
        normalized = _normalize_pricing_response(canonical, payload)
        _save_cached_catalog(canonical, normalized)
        return normalized
    except (OSError, ValueError, urllib.error.URLError):
        if cached:
            return cached
        return _builtin_fallback_catalog(canonical)


def _save_cached_catalog(canonical: str, site_data: dict[str, Any]) -> None:
    try:
        existing = json.loads(PRICING_CACHE_PATH.read_text(encoding="utf-8"))
        sites = existing.get("sites") if isinstance(existing, dict) and isinstance(existing.get("sites"), dict) else {}
    except (OSError, ValueError):
        sites = {}
    sites[canonical] = site_data
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    temp = PRICING_CACHE_PATH.with_name(f".{PRICING_CACHE_PATH.name}.{secrets.token_hex(4)}.tmp")
    temp.write_text(json.dumps({"sites": sites}, ensure_ascii=False), encoding="utf-8")
    try:
        os.chmod(temp, 0o600)
        temp.replace(PRICING_CACHE_PATH)
    finally:
        temp.unlink(missing_ok=True)


def _builtin_fallback_catalog(base_url: str) -> dict[str, Any]:
    """Vendor-neutral fallback catalog used only when /api/pricing does not exist on the target endpoint."""
    return {
        "base_url": base_url,
        "fetched_at": 0,
        "groups": {},
        "group_ratios": {},
        "models": {},
    }


def resolve_model_info(model_id: object, base_url: str = DEFAULT_BASE_URL) -> dict[str, Any] | None:
    model = _clean(model_id)
    if not model:
        return None
    catalog = load_cached_catalog(base_url) or _builtin_fallback_catalog(validate_base_url(base_url or DEFAULT_BASE_URL))
    models = catalog.get("models") or {}
    if model in models:
        return dict(models[model])
    lower = model.lower()
    for key, info in models.items():
        if key.lower() == lower:
            return dict(info)
    kind = fallback_model_kind(lower)
    if not kind:
        return None
    base = _base_name(lower)
    protocol = (
        fallback_image_protocol(lower) or "openai"
        if kind == "image"
        else "openai-video"
        if kind == "video"
        else "anthropic"
        if base.startswith("claude-")
        else "openai"
    )
    result: dict[str, Any] = {
        "id": model,
        "kind": kind,
        "protocol": protocol,
        "groups": [],
        "endpoints": [],
        "tags": [],
        "description": "",
    }
    if kind == "video":
        result["video_spec"] = video_model_spec(model)
    return result


def classify_models_for_connection(raw_model_ids: list[str], base_url: str = DEFAULT_BASE_URL) -> dict[str, Any]:
    """Partition /v1/models or /v1beta/models output into image, video, and chat models."""
    catalog = sync_pricing_catalog(base_url, force=False)
    catalog_models: dict[str, dict[str, Any]] = catalog.get("models") or {}
    lower_lookup = {k.lower(): v for k, v in catalog_models.items()}

    image_models: list[str] = []
    video_models: list[str] = []
    chat_models: list[str] = []
    all_models: list[str] = []
    group_votes: dict[str, int] = {}
    group_totals: dict[str, int] = {}

    for info in catalog_models.values():
        for g in info.get("groups") or []:
            group_totals[g] = group_totals.get(g, 0) + 1

    seen: set[str] = set()
    known_catalog_count = 0
    for raw in raw_model_ids:
        model = _clean(raw)
        if model.lower().startswith("models/"):
            model = model[7:]
        if not model or model in seen:
            continue
        seen.add(model)
        all_models.append(model)
        info = catalog_models.get(model) or lower_lookup.get(model.lower())
        if info:
            known_catalog_count += 1
            kind = info.get("kind")
            for g in info.get("groups") or []:
                group_votes[g] = group_votes.get(g, 0) + 1
        else:
            kind = fallback_model_kind(model)

        if kind == "image":
            image_models.append(model)
        elif kind == "video":
            video_models.append(model)
        elif kind == "chat":
            chat_models.append(model)

    exact_matches: list[tuple[float, int, str]] = []
    if known_catalog_count > 0 and group_totals:
        for group_name, hits in group_votes.items():
            g_total = group_totals.get(group_name, 0)
            if not g_total:
                continue
            union = g_total + known_catalog_count - hits
            jaccard = (hits / union) if union > 0 else 0.0
            if jaccard >= 0.88:
                exact_matches.append((jaccard, hits, group_name))

    if exact_matches:
        exact_matches.sort(reverse=True)
        detected_groups = [name for _, _, name in exact_matches[:4]]
    else:
        scored_groups: list[tuple[float, int, str]] = []
        for group_name, hits in group_votes.items():
            total_in_group = max(1, group_totals.get(group_name, 1))
            coverage = hits / total_in_group
            if coverage >= 0.45 or (hits >= 2 and hits >= len(all_models) * 0.5):
                scored_groups.append((coverage, hits, group_name))
        scored_groups.sort(reverse=True)
        detected_groups = [name for _, _, name in scored_groups[:4]]
        if not detected_groups and group_votes:
            best = max(group_votes.items(), key=lambda kv: kv[1])[0]
            detected_groups = [best]

    return {
        "all_models": all_models[:800],
        "image_models": image_models[:400],
        "video_models": video_models[:250],
        "chat_models": chat_models[:500],
        "detected_groups": detected_groups,
    }
