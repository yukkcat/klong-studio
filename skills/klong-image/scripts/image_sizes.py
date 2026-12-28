from __future__ import annotations

import math
import re


MAX_IMAGE_EDGE = 8192
MAX_IMAGE_PIXELS = 8192 * 8192
STANDARD_OPENAI_MAX_EDGE = 3840
STANDARD_OPENAI_MAX_PIXELS = 8_294_400
SIZE_PATTERN = re.compile(r"^(\d+)\s*[xX\u00d7]\s*(\d+)$")
VALID_TIER_TOKENS = {"512", "512PX", "0.5K", "1K", "2K", "3K", "4K", "8K", "AUTO", "DEFAULT"}


def constrain_image_dimensions(
    width: int,
    height: int,
    max_edge: int = STANDARD_OPENAI_MAX_EDGE,
    max_pixels: int = STANDARD_OPENAI_MAX_PIXELS,
) -> tuple[int, int, bool]:
    if width <= 0 or height <= 0:
        raise ValueError("image dimensions must be positive integers")
    scale = min(
        1.0,
        max_edge / max(width, height),
        math.sqrt(max_pixels / (width * height)),
    )
    constrained_width = max(1, math.floor(width * scale))
    constrained_height = max(1, math.floor(height * scale))
    return constrained_width, constrained_height, scale < 1.0


def constrain_image_size(
    value: str,
    *,
    allow_high_res: bool = False,
) -> tuple[str, bool]:
    normalized = str(value or "").strip()
    if not normalized:
        return "", False
    match = SIZE_PATTERN.fullmatch(normalized)
    if not match:
        if normalized.upper() in VALID_TIER_TOKENS or re.fullmatch(r"\d+:\d+", normalized):
            return normalized, False
        raise ValueError("--size must use WIDTHxHEIGHT, ratio, or 512/1K/2K/3K/4K/8K")
    max_e = MAX_IMAGE_EDGE if allow_high_res else STANDARD_OPENAI_MAX_EDGE
    max_p = MAX_IMAGE_PIXELS if allow_high_res else STANDARD_OPENAI_MAX_PIXELS
    width, height, limited = constrain_image_dimensions(
        int(match.group(1)),
        int(match.group(2)),
        max_edge=max_e,
        max_pixels=max_p,
    )
    return f"{width}x{height}", limited
