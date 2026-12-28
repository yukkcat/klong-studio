#!/usr/bin/env python3
"""Generate images through Async Image Tasks (/v1/images/tasks), OpenAI Images/Chat/Responses, or Gemini Native protocol."""

from __future__ import annotations

import argparse
import base64
import binascii
import http.client
import json
import os
import random
import re
import secrets
import socket
import ssl
import struct
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path
from typing import Any, BinaryIO

from connection_store import DEFAULT_BASE_URL, resolve_cli_connection, resolve_output_directory, validate_base_url
from generation_manifest import now_iso, record_generation_manifest, validate_job_id
from image_sizes import constrain_image_size
from pricing_catalog import classify_models_for_connection, fallback_image_protocol, resolve_model_info


MODEL_ID_PATTERN = re.compile(r"^[a-z0-9\u4e00-\u9fff][a-z0-9._\-/:()@+\u4e00-\u9fff]{0,159}$", re.IGNORECASE)
GEMINI_RATIOS = {
    "1:1", "2:3", "3:2", "3:4", "4:3", "5:4", "4:5", "9:16", "16:9", "21:9",
    "3:1", "1:3", "8:1", "4:1", "1:4", "1:8",
}
VALID_IMAGE_SIZES = ("512", "1K", "2K", "3K", "4K", "8K")
SYNC_ONLY_VENDOR_HOSTS = ("api.openai.com", "generativelanguage.googleapis.com", "api.anthropic.com", "openrouter.ai", "api.siliconflow.cn", "api.together.xyz", "api.fireworks.ai")
DEFAULT_OPENAI_MODEL = "gpt-image-1"
MAX_RESPONSE_BYTES = 64 * 1024 * 1024
MAX_INPUT_BYTES = 30 * 1024 * 1024
MAX_INPUT_IMAGES = 16
USER_AGENT = "klong-studio-skill/1.0"
DEFAULT_OUTPUT_DIR = Path(resolve_output_directory()["path"])
MARKDOWN_IMAGE_RE = re.compile(r"!\[[^\]]*\]\(\s*<?(https?://[^)\s>]+)>?\s*\)", re.IGNORECASE)
BARE_HTTPS_URL_RE = re.compile(r"(https?://[^\s<>\"')]+)", re.IGNORECASE)


def image_model_protocol(value: object, base_url: str = DEFAULT_BASE_URL) -> str | None:
    """Resolve the image transport via /api/pricing catalog first, then family rules."""
    model = str(value or "").strip()
    if not MODEL_ID_PATTERN.fullmatch(model.lower()):
        return None
    info = resolve_model_info(model, base_url)
    if info and info.get("kind") == "image":
        proto = str(info.get("protocol") or "")
        if proto in {"openai", "gemini"}:
            return proto
    return fallback_image_protocol(model)


def is_exact_image_model(value: object) -> bool:
    model = str(value or "").strip().lower().rsplit("/", 1)[-1]
    return model.startswith("gpt-image-") and model.endswith("-exact")


def is_nano_banana_model(value: object) -> bool:
    model = str(value or "").strip().lower().rsplit("/", 1)[-1]
    return "banana" in model or (model.startswith("gemini-") and "image" in model)


def api_endpoint(base_url: str, path: str) -> str:
    if not path.startswith("/"):
        raise ValueError("API endpoint path must start with /")
    return f"{validate_base_url(base_url)}{path}"


class TransientError(RuntimeError):
    """A temporary upstream failure that may succeed when retried."""


def _ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ignore_eof = getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0)
    if ignore_eof:
        ctx.options |= ignore_eof
    return ctx


def _enable_tcp_keepalive(sock: Any) -> None:
    if sock is None:
        return
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
        if hasattr(socket, "TCP_KEEPALIVE"):
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPALIVE, 15)
        elif hasattr(socket, "TCP_KEEPIDLE"):
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPIDLE, 15)
        if hasattr(socket, "TCP_KEEPINTVL"):
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPINTVL, 10)
        if hasattr(socket, "TCP_KEEPCNT"):
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPCNT, 5)
    except OSError:
        pass


class _KeepAliveHTTPConnection(http.client.HTTPConnection):
    def connect(self) -> None:
        super().connect()
        _enable_tcp_keepalive(self.sock)


class _KeepAliveHTTPSConnection(http.client.HTTPSConnection):
    def connect(self) -> None:
        super().connect()
        _enable_tcp_keepalive(self.sock)


class _KeepAliveHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req: urllib.request.Request) -> Any:
        return self.do_open(_KeepAliveHTTPConnection, req)


class _KeepAliveHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req: urllib.request.Request) -> Any:
        return self.do_open(_KeepAliveHTTPSConnection, req, context=self._context)


def _open_url(request: urllib.request.Request, timeout: int) -> Any:
    opener = urllib.request.build_opener(
        _KeepAliveHTTPHandler(),
        _KeepAliveHTTPSHandler(context=_ssl_context()),
    )
    return opener.open(request, timeout=timeout)


def _format_network_error(exc: BaseException, elapsed: float) -> str:
    reason = getattr(exc, "reason", exc)
    text = str(reason)
    if isinstance(exc, http.client.RemoteDisconnected) or "Remote end closed connection without response" in text:
        if elapsed >= 55.0:
            return (
                f"连接在 {elapsed:.0f}s 无首字节返回后被中间代理或网关断开 "
                f"(若开启了系统代理，建议将 API 域名设为 DIRECT 直连，或使用异步任务协议)"
            )
        return "远端连接未返回响应即断开，请稍后重试"
    return f"Network error: {reason}"


class ImageTaskError(RuntimeError):
    def __init__(self, message: str, attempts: int, duration_seconds: float):
        super().__init__(message)
        self.attempts = attempts
        self.duration_seconds = duration_seconds


class ProgressReporter:
    def __init__(self, enabled: bool, total: int, interval: int = 30):
        self.enabled = enabled
        self.total = total
        self.interval = interval
        self.started_at = time.monotonic()
        self.active: set[int] = set()
        self.succeeded = 0
        self.failed = 0
        self.messages: list[str] = []
        self.lock = threading.Lock()
        self.stop_event = threading.Event()
        self.thread: threading.Thread | None = None

    def emit(self, message: str) -> None:
        with self.lock:
            self.messages = (self.messages + [message])[-80:]
        if self.enabled:
            print(message, file=sys.stderr, flush=True)

    def start(self, model: str, protocol: str, mode: str, concurrency: int, timeout: int) -> None:
        self.emit(
            f"[start] model={model} protocol={protocol} mode={mode} "
            f"requests={self.total} concurrency={min(concurrency, self.total)} timeout={timeout}s"
        )
        if self.enabled:
            self.thread = threading.Thread(target=self._heartbeat, daemon=True)
            self.thread.start()

    def _heartbeat(self) -> None:
        while not self.stop_event.wait(self.interval):
            with self.lock:
                active = len(self.active)
                succeeded = self.succeeded
                failed = self.failed
                completed = succeeded + failed
            elapsed = time.monotonic() - self.started_at
            self.emit(
                f"[waiting] elapsed={elapsed:.1f}s active={active} "
                f"completed={completed}/{self.total} succeeded={succeeded} failed={failed}"
            )

    def request_started(self, index: int) -> None:
        with self.lock:
            self.active.add(index)
        self.emit(f"[request {index}/{self.total}] started")

    def retry(self, index: int, attempt: int, delay: float, error: Exception) -> None:
        self.emit(
            f"[request {index}/{self.total}] retry={attempt} delay={delay:.1f}s reason={error}"
        )

    def request_completed(self, index: int, duration: float, size: int, width: int | None, height: int | None) -> None:
        with self.lock:
            self.active.discard(index)
            self.succeeded += 1
        dimensions = f"{width}x{height}" if width and height else "unknown"
        self.emit(
            f"[request {index}/{self.total}] completed duration={duration:.1f}s "
            f"size={size / (1024 * 1024):.2f}MiB dimensions={dimensions}"
        )

    def request_failed(self, index: int, duration: float, error: Exception) -> None:
        with self.lock:
            self.active.discard(index)
            self.failed += 1
        self.emit(f"[request {index}/{self.total}] failed duration={duration:.1f}s reason={error}")

    def complete(self) -> None:
        self.stop_event.set()
        if self.thread:
            self.thread.join()
        elapsed = time.monotonic() - self.started_at
        self.emit(
            f"[complete] duration={elapsed:.1f}s requested={self.total} "
            f"succeeded={self.succeeded} failed={self.failed}"
        )


def read_limited(stream: BinaryIO, limit: int = MAX_RESPONSE_BYTES) -> bytes:
    content = stream.read(limit + 1)
    if len(content) > limit:
        raise RuntimeError(f"Response exceeded the {limit // (1024 * 1024)} MiB safety limit")
    return content


def decode_response_text(content: bytes, headers: object | None = None) -> str:
    if not content:
        return ""
    encodings: list[str] = []
    if headers is not None:
        try:
            charset = headers.get_content_charset()  # type: ignore[attr-defined]
        except (AttributeError, LookupError, TypeError):
            charset = None
        if not charset:
            try:
                content_type = str(headers.get("Content-Type", ""))  # type: ignore[attr-defined]
            except (AttributeError, TypeError):
                content_type = ""
            match = re.search(r"charset\s*=\s*[\"']?([^;\s\"']+)", content_type, flags=re.IGNORECASE)
            charset = match.group(1) if match else None
        if charset:
            encodings.append(str(charset).strip())
    encodings.extend(("utf-8-sig", "gb18030"))

    unique_encodings = list(dict.fromkeys(encoding.lower() for encoding in encodings if encoding))
    for encoding in unique_encodings:
        try:
            return content.decode(encoding)
        except (LookupError, UnicodeDecodeError):
            continue

    decoded_candidates = []
    for encoding in unique_encodings or ["utf-8"]:
        try:
            decoded = content.decode(encoding, errors="replace")
        except LookupError:
            continue
        decoded_candidates.append(decoded)
    return min(decoded_candidates, key=lambda value: value.count("\ufffd"), default=content.decode("utf-8", errors="replace"))


def _is_svg_bytes(content: bytes) -> bool:
    head = content[:2048].lstrip()
    if head.startswith(b"\xef\xbb\xbf"):
        head = head[3:].lstrip()
    low = head.lower()
    return low.startswith(b"<svg") or (low.startswith(b"<?xml") and b"<svg" in low)


def validate_image(content: bytes) -> None:
    signatures = (
        b"\x89PNG\r\n\x1a\n",
        b"\xff\xd8\xff",
        b"GIF87a",
        b"GIF89a",
    )
    is_webp = len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP"
    if not is_webp and not _is_svg_bytes(content) and not any(content.startswith(signature) for signature in signatures):
        raise RuntimeError("The API response is not a supported PNG, JPEG, GIF, WebP, or SVG image")


def output_image_mime(content: bytes, fallback: str = "") -> str:
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if content.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    if _is_svg_bytes(content):
        return "image/svg+xml"
    normalized = str(fallback or "").split(";", 1)[0].strip().lower()
    return normalized if normalized.startswith("image/") else "application/octet-stream"


def image_extension(mime_type: str) -> str:
    return {
        "image/jpeg": ".jpg",
        "image/webp": ".webp",
        "image/gif": ".gif",
        "image/svg+xml": ".svg",
    }.get(str(mime_type).split(";", 1)[0].lower(), ".png")


def input_image_mime(content: bytes) -> str:
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    raise RuntimeError("Input image must be PNG, JPEG, or WebP")


def image_dimensions(content: bytes) -> tuple[int | None, int | None]:
    if content.startswith(b"\x89PNG\r\n\x1a\n") and len(content) >= 24:
        return struct.unpack(">II", content[16:24])
    if content.startswith((b"GIF87a", b"GIF89a")) and len(content) >= 10:
        return struct.unpack("<HH", content[6:10])
    if content.startswith(b"\xff\xd8"):
        offset = 2
        start_of_frame = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}
        while offset + 9 <= len(content):
            if content[offset] != 0xFF:
                offset += 1
                continue
            marker = content[offset + 1]
            if marker in start_of_frame:
                height, width = struct.unpack(">HH", content[offset + 5:offset + 9])
                return width, height
            if marker in {0xD8, 0xD9}:
                offset += 2
                continue
            if offset + 4 > len(content):
                break
            segment_length = struct.unpack(">H", content[offset + 2:offset + 4])[0]
            if segment_length < 2:
                break
            offset += 2 + segment_length
    if len(content) >= 30 and content[:4] == b"RIFF" and content[8:16] == b"WEBPVP8X":
        width = int.from_bytes(content[24:27], "little") + 1
        height = int.from_bytes(content[27:30], "little") + 1
        return width, height
    return None, None


def multipart_body(
    fields: dict[str, str],
    images: list[tuple[str, bytes, str]],
    extra_files: list[tuple[str, str, bytes, str]] | None = None,
) -> tuple[bytes, str]:
    boundary = f"klong-{secrets.token_hex(16)}"
    chunks = []
    for name, value in fields.items():
        chunks.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode("utf-8")
        )
    for filename, content, mime_type in images:
        safe_filename = filename.replace('"', "_").replace("\r", "_").replace("\n", "_")
        chunks.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="{safe_filename}"\r\n'
            f"Content-Type: {mime_type}\r\n\r\n".encode("utf-8")
        )
        chunks.extend((content, b"\r\n"))
    for field_name, filename, content, mime_type in (extra_files or []):
        safe_filename = filename.replace('"', "_").replace("\r", "_").replace("\n", "_")
        chunks.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{field_name}"; filename="{safe_filename}"\r\n'
            f"Content-Type: {mime_type}\r\n\r\n".encode("utf-8")
        )
        chunks.extend((content, b"\r\n"))
    chunks.append(f"--{boundary}--\r\n".encode("ascii"))
    return b"".join(chunks), boundary


def request_multipart(url: str, api_key: str, body: bytes, boundary: str, timeout: int) -> dict | list:
    started = time.monotonic()
    request = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "User-Agent": USER_AGENT,
        },
        method="POST",
    )
    try:
        with _open_url(request, timeout=timeout) as response:
            return json.loads(decode_response_text(read_limited(response), response.headers))
    except urllib.error.HTTPError as exc:
        detail = decode_response_text(exc.read(4096), exc.headers)
        error = f"HTTP {exc.code}: {detail[:1000]}"
        if exc.code == 429 or 500 <= exc.code <= 599:
            raise TransientError(error) from exc
        raise RuntimeError(error) from exc
    except (urllib.error.URLError, ssl.SSLError, http.client.HTTPException, ConnectionError, TimeoutError) as exc:
        raise TransientError(_format_network_error(exc, time.monotonic() - started)) from exc


def request_json(url: str, headers: dict[str, str], payload: dict | None, timeout: int) -> dict | list:
    started = time.monotonic()
    data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=data,
        headers={"User-Agent": USER_AGENT, **headers},
        method="GET" if data is None else "POST",
    )
    try:
        with _open_url(request, timeout=timeout) as response:
            return json.loads(decode_response_text(read_limited(response), response.headers))
    except urllib.error.HTTPError as exc:
        detail = decode_response_text(exc.read(4096), exc.headers)
        error = f"HTTP {exc.code}: {detail[:1000]}"
        if exc.code == 429 or 500 <= exc.code <= 599:
            raise TransientError(error) from exc
        raise RuntimeError(error) from exc
    except (urllib.error.URLError, ssl.SSLError, http.client.HTTPException, ConnectionError, TimeoutError) as exc:
        raise TransientError(_format_network_error(exc, time.monotonic() - started)) from exc


def fetch_raw_models(base_url: str, api_key: str, timeout: int) -> list[str]:
    lower_base = base_url.lower()
    result: Any = None
    last_err: Exception | None = None
    attempts: list[tuple[str, dict[str, str]]] = []
    if "googleapis.com" in lower_base:
        attempts.append((api_endpoint(base_url, "/v1beta/models?pageSize=200"), {"x-goog-api-key": api_key, "Accept": "application/json"}))
        attempts.append((api_endpoint(base_url, "/v1/models"), {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}))
    elif "anthropic.com" in lower_base:
        attempts.append((api_endpoint(base_url, "/v1/models"), {"x-api-key": api_key, "anthropic-version": "2023-06-01", "Accept": "application/json"}))
    else:
        attempts.append((api_endpoint(base_url, "/v1/models"), {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}))
        attempts.append((api_endpoint(base_url, "/v1beta/models?pageSize=200"), {"x-goog-api-key": api_key, "Authorization": f"Bearer {api_key}", "Accept": "application/json"}))
        attempts.append((api_endpoint(base_url, "/v1/models"), {"x-api-key": api_key, "anthropic-version": "2023-06-01", "Accept": "application/json"}))

    for endpoint_url, req_headers in attempts:
        try:
            candidate = request_json(endpoint_url, req_headers, None, timeout)
            if isinstance(candidate, list) or (isinstance(candidate, dict) and (isinstance(candidate.get("data"), list) or isinstance(candidate.get("models"), list))):
                result = candidate
                break
        except Exception as exc:
            last_err = exc
            continue

    if result is None:
        if last_err:
            raise last_err
        raise RuntimeError("Model API response did not contain a model array")

    if isinstance(result, list):
        raw_models = result
    elif isinstance(result.get("data"), list):
        raw_models = result["data"]
    else:
        raw_models = result["models"]

    models: list[str] = []
    seen: set[str] = set()
    for item in raw_models:
        if isinstance(item, str):
            model = item
        elif isinstance(item, dict):
            model = str(item.get("id") or item.get("name") or "")
        else:
            model = ""
        model = str(model or "").strip()
        if model.lower().startswith("models/"):
            model = model[7:]
        if model and model not in seen:
            seen.add(model)
            models.append(model)
    return models


def list_models_bundle(base_url: str, api_key: str, timeout: int) -> dict[str, Any]:
    raw_ids = fetch_raw_models(base_url, api_key, timeout)
    classified = classify_models_for_connection(raw_ids, base_url)
    return {
        "models": classified["image_models"],
        "video_models": classified["video_models"],
        "chat_models": classified["chat_models"],
        "all_models": classified["all_models"],
        "detected_groups": classified["detected_groups"],
    }


def list_models(base_url: str, api_key: str, timeout: int) -> list[str]:
    return list_models_bundle(base_url, api_key, timeout)["models"]


def check_model(base_url: str, api_key: str, model: str, protocol: str, timeout: int) -> None:
    bundle = list_models_bundle(base_url, api_key, timeout)
    available = set(bundle["models"]) | set(bundle["all_models"])
    if model not in available:
        raise RuntimeError(f"Model is not available to this key: {model}")
    print(json.dumps({"available": True, "model": model, "protocol": protocol}, ensure_ascii=False))


def download_image_url(image_url: object, timeout: int, *, download_retries: int = 4) -> tuple[bytes, str, str]:
    """Download a generated image URL with isolated retries so upstream billing is never repeated."""
    url = str(image_url or "").strip()
    if not url.lower().startswith(("https://", "http://")):
        raise RuntimeError("The API returned an unsupported image URL")
    ctx = _ssl_context()
    last_error: Exception | None = None
    for attempt in range(max(1, download_retries)):
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Connection": "close"})
        try:
            with urllib.request.urlopen(request, timeout=timeout, context=ctx) as response:
                return read_limited(response), response.headers.get_content_type(), url
        except urllib.error.HTTPError as exc:
            last_error = exc
            if exc.code not in {408, 429} and not (500 <= exc.code <= 599):
                raise RuntimeError(f"Image download returned HTTP {exc.code}") from exc
        except (urllib.error.URLError, ssl.SSLError, http.client.HTTPException, ConnectionError, TimeoutError) as exc:
            last_error = exc
        if attempt + 1 < download_retries:
            time.sleep(1.5 * (2**attempt))
    raise RuntimeError(f"Image URL download failed after {download_retries} attempts: {last_error}")


def decode_base64_image(value: object, source: str) -> bytes:
    if not isinstance(value, str) or not value:
        raise RuntimeError(f"{source} was not a non-empty Base64 string")
    cleaned = re.sub(r"\s+", "", value)
    if cleaned.startswith("data:") and "," in cleaned:
        cleaned = cleaned.split(",", 1)[1]
    try:
        content = base64.b64decode(cleaned, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise RuntimeError(f"{source} contained invalid Base64 image data") from exc
    if not content:
        raise RuntimeError(f"{source} decoded to an empty image")
    return content


class AsyncTaskUnsupportedError(RuntimeError):
    """Raised when an endpoint does not implement POST /v1/images/tasks."""


def _merge_extra_json(payload: dict[str, Any], args: argparse.Namespace) -> None:
    extra = getattr(args, "extra_dict", None)
    if isinstance(extra, dict):
        for k, v in extra.items():
            if k not in {"model"} and v is not None:
                payload[k] = v


def _extract_openai_image_results(result: object, timeout: int) -> list[tuple[bytes, str, str]]:
    if not isinstance(result, dict):
        raise RuntimeError("OpenAI-compatible response was not a JSON object")
    items = result.get("data")
    if not isinstance(items, list) or not items:
        raise RuntimeError("OpenAI-compatible response did not contain data[0]")
    extracted: list[tuple[bytes, str, str]] = []
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        if item.get("b64_json"):
            content = decode_base64_image(item["b64_json"], f"OpenAI-compatible response data[{idx}].b64_json")
            extracted.append((content, output_image_mime(content, "image/png"), str(item.get("url") or "")))
        elif item.get("url"):
            extracted.append(download_image_url(item["url"], timeout))
    if not extracted:
        raise RuntimeError("OpenAI-compatible response contained neither b64_json nor url")
    return extracted


def generate_async_task(base_url: str, api_key: str, args: argparse.Namespace, *, batch_n: int = 1) -> list[tuple[bytes, str, str]]:
    """Submit POST /v1/images/tasks and poll GET /v1/images/tasks/{id} until completed."""
    task_val = str(getattr(args, "task", "") or "").strip().lower()
    is_upscale = task_val == "upscale"
    has_local_media = bool(args.input_image_bytes or getattr(args, "input_file_bytes", None) or getattr(args, "input_video_bytes", None) or getattr(args, "mask_bytes", None))

    submit_url = api_endpoint(base_url, "/v1/images/tasks")
    try:
        if has_local_media:
            fields: dict[str, str] = {"model": args.model, "n": str(max(1, min(10, batch_n)))}
            if not is_upscale and args.prompt:
                fields["prompt"] = args.prompt
            if task_val:
                fields["task"] = task_val
            if not is_upscale:
                if args.size:
                    fields["size"] = args.size
                if args.aspect_ratio:
                    fields["aspect_ratio"] = args.aspect_ratio
            if args.image_size:
                fields["image_size"] = args.image_size
            if args.quality and args.quality != "auto":
                fields["quality"] = args.quality
            if getattr(args, "background", "auto") not in {"", "auto"}:
                fields["background"] = str(args.background).lower()
            if args.output_format and args.output_format != "auto":
                fields["output_format"] = args.output_format
                if args.output_format == "gif":
                    if getattr(args, "frame_count", None):
                        fields["frame_count"] = str(args.frame_count)
                    if getattr(args, "frame_duration_ms", None):
                        fields["frame_duration_ms"] = str(args.frame_duration_ms)
                    if getattr(args, "gif_only", False):
                        fields["gif_only"] = "true"
            if getattr(args, "thinking_level", "") not in {"", "auto"}:
                fields["thinking_level"] = str(args.thinking_level).lower()
            if getattr(args, "google_search", False):
                fields["google_search"] = "true"
            if getattr(args, "image_search", False):
                fields["image_search"] = "true"
            if getattr(args, "youtube_url", ""):
                fields["youtube_url"] = str(args.youtube_url)
            if isinstance(getattr(args, "extra_dict", None), dict):
                for ek, ev in args.extra_dict.items():
                    if ek not in fields and ev is not None:
                        fields[ek] = json.dumps(ev, ensure_ascii=False) if isinstance(ev, (dict, list)) else str(ev).lower() if isinstance(ev, bool) else str(ev)

            images = [
                (path.name, content, mime_type)
                for path, content, mime_type in zip(args.input_image_paths, args.input_image_bytes, args.input_image_mimes, strict=True)
            ]
            extra_files: list[tuple[str, str, bytes, str]] = []
            if getattr(args, "mask_bytes", None) and args.output_format not in {"gif", "svg"}:
                extra_files.append(("mask", "mask.png", args.mask_bytes, getattr(args, "mask_mime", "image/png")))
            if getattr(args, "input_file_bytes", None):
                extra_files.append(("file", getattr(args, "input_file_name", "document.pdf"), args.input_file_bytes, "application/pdf"))
            if getattr(args, "input_video_bytes", None):
                extra_files.append(("video", getattr(args, "input_video_name", "clip.mp4"), args.input_video_bytes, getattr(args, "input_video_mime", "video/mp4")))
            body, boundary = multipart_body(fields, images, extra_files)
            created = request_multipart(submit_url, api_key, body, boundary, min(120, args.timeout))
        else:
            payload: dict[str, Any] = {"model": args.model, "n": max(1, min(10, batch_n))}
            if not is_upscale and args.prompt:
                payload["prompt"] = args.prompt
            if task_val:
                payload["task"] = task_val
            if not is_upscale:
                if args.size:
                    payload["size"] = args.size
                if args.aspect_ratio:
                    payload["aspect_ratio"] = args.aspect_ratio
            if args.image_size:
                payload["image_size"] = args.image_size
            if args.quality and args.quality != "auto":
                payload["quality"] = args.quality
            if getattr(args, "background", "auto") not in {"", "auto"}:
                payload["background"] = str(args.background).lower()
            if args.output_format and args.output_format != "auto":
                payload["output_format"] = args.output_format
                if args.output_format == "gif":
                    if getattr(args, "frame_count", None):
                        payload["frame_count"] = int(args.frame_count)
                    if getattr(args, "frame_duration_ms", None):
                        payload["frame_duration_ms"] = int(args.frame_duration_ms)
                    if getattr(args, "gif_only", False):
                        payload["gif_only"] = True
            if getattr(args, "thinking_level", "") not in {"", "auto"}:
                payload["thinking_level"] = str(args.thinking_level).lower()
            if getattr(args, "google_search", False):
                payload["google_search"] = True
            if getattr(args, "image_search", False):
                payload["image_search"] = True
            if args.input_image_urls:
                payload["image"] = args.input_image_urls[0] if len(args.input_image_urls) == 1 else list(args.input_image_urls)
            if getattr(args, "input_file_url", ""):
                payload["file_url"] = args.input_file_url
            if getattr(args, "input_video_url", ""):
                payload["video_url"] = args.input_video_url
            if getattr(args, "youtube_url", ""):
                payload["youtube_url"] = args.youtube_url
            _merge_extra_json(payload, args)
            created = request_json(
                submit_url,
                {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                payload,
                min(90, args.timeout),
            )
    except RuntimeError as exc:
        msg = str(exc)
        if any(code in msg for code in ("HTTP 404", "HTTP 405", "HTTP 501")) or "仅开放" in msg or "not found" in msg.lower() or "invalid url" in msg.lower():
            raise AsyncTaskUnsupportedError(msg) from exc
        raise

    if not isinstance(created, dict):
        raise AsyncTaskUnsupportedError("Async task submit did not return a JSON object")
    if isinstance(created.get("data"), list) and created.get("data") and not (created.get("id") or created.get("task_id")):
        return _extract_openai_image_results(created, args.timeout)

    task_id = str(created.get("id") or created.get("task_id") or (created.get("data") or {}).get("id") or "").strip()
    if not task_id:
        raise AsyncTaskUnsupportedError(f"Async task response missing id: {json.dumps(created, ensure_ascii=False)[:240]}")

    if not getattr(args, "no_progress", False):
        print(f"[async_task] id={task_id} status=queued", file=sys.stderr, flush=True)

    deadline = time.monotonic() + max(60, args.timeout)
    poll_url = api_endpoint(base_url, f"/v1/images/tasks/{task_id}")
    poll_interval = 3.5 if "midjourney" in args.model.lower() else 2.2
    while time.monotonic() < deadline:
        time.sleep(poll_interval)
        state = request_json(
            poll_url,
            {"Authorization": f"Bearer {api_key}", "Accept": "application/json"},
            None,
            min(45, args.timeout),
        )
        if not isinstance(state, dict):
            continue
        st = str(state.get("status") or state.get("state") or "").strip().lower()
        prog = str(state.get("progress") or "").strip()
        if not getattr(args, "no_progress", False) and prog:
            print(f"[polling] id={task_id} status={st} progress={prog}", file=sys.stderr, flush=True)
        if st in {"completed", "succeeded", "success"}:
            out = _extract_openai_image_results(state, args.timeout)
            grid_url = str(state.get("grid_image_url") or "").strip()
            if grid_url.lower().startswith(("https://", "http://")):
                try:
                    out.append(download_image_url(grid_url, args.timeout))
                except Exception:
                    pass
            return out
        if st in {"failed", "error", "cancelled", "canceled"}:
            err_obj = state.get("error")
            err_msg = err_obj.get("message") if isinstance(err_obj, dict) else str(err_obj or "Async image task failed")
            raise RuntimeError(str(err_msg))
    raise TimeoutError(f"Async image task {task_id} timed out after {args.timeout}s")


def generate_openai(base_url: str, api_key: str, args: argparse.Namespace) -> list[tuple[bytes, str, str]]:
    task_val = str(getattr(args, "task", "") or "").strip().lower()
    is_upscale = task_val == "upscale"
    has_local_media = bool(args.input_image_bytes or getattr(args, "input_file_bytes", None) or getattr(args, "input_video_bytes", None) or getattr(args, "mask_bytes", None))

    if has_local_media:
        fields: dict[str, str] = {"model": args.model, "n": "1"}
        if not is_upscale and args.prompt:
            fields["prompt"] = args.prompt
        if task_val:
            fields["task"] = task_val
        if not is_upscale:
            if args.size:
                fields["size"] = args.size
            else:
                if args.aspect_ratio:
                    fields["aspect_ratio"] = args.aspect_ratio
                if args.image_size:
                    fields["image_size"] = args.image_size
        elif args.image_size:
            fields["image_size"] = args.image_size
        if args.quality and args.quality != "auto":
            fields["quality"] = args.quality
        if getattr(args, "background", "auto") not in {"", "auto"}:
            fields["background"] = str(args.background).lower()
        if args.output_format and args.output_format != "auto":
            fields["output_format"] = args.output_format
            if args.output_format == "gif":
                if getattr(args, "frame_count", None):
                    fields["frame_count"] = str(args.frame_count)
                if getattr(args, "frame_duration_ms", None):
                    fields["frame_duration_ms"] = str(args.frame_duration_ms)
                if getattr(args, "gif_only", False):
                    fields["gif_only"] = "true"
        if getattr(args, "thinking_level", "") not in {"", "auto"}:
            fields["thinking_level"] = str(args.thinking_level).lower()
        if getattr(args, "google_search", False):
            fields["google_search"] = "true"
        if getattr(args, "image_search", False):
            fields["image_search"] = "true"
        if getattr(args, "youtube_url", ""):
            fields["youtube_url"] = str(args.youtube_url)
        if args.delivery == "url":
            fields["response_format"] = "url"
        elif args.delivery == "b64":
            fields["response_format"] = "b64_json"
        if isinstance(getattr(args, "extra_dict", None), dict):
            for ek, ev in args.extra_dict.items():
                if ek not in fields and ev is not None:
                    fields[ek] = json.dumps(ev, ensure_ascii=False) if isinstance(ev, (dict, list)) else str(ev).lower() if isinstance(ev, bool) else str(ev)

        images = [
            (path.name, content, mime_type)
            for path, content, mime_type in zip(
                args.input_image_paths, args.input_image_bytes, args.input_image_mimes, strict=True
            )
        ]
        extra_files: list[tuple[str, str, bytes, str]] = []
        if getattr(args, "mask_bytes", None) and args.output_format not in {"gif", "svg"}:
            extra_files.append(("mask", "mask.png", args.mask_bytes, getattr(args, "mask_mime", "image/png")))
        if getattr(args, "input_file_bytes", None):
            extra_files.append(("file", getattr(args, "input_file_name", "document.pdf"), args.input_file_bytes, "application/pdf"))
        if getattr(args, "input_video_bytes", None):
            extra_files.append(("video", getattr(args, "input_video_name", "clip.mp4"), args.input_video_bytes, getattr(args, "input_video_mime", "video/mp4")))
        body, boundary = multipart_body(fields, images, extra_files)
        result = request_multipart(api_endpoint(base_url, "/v1/images/edits"), api_key, body, boundary, args.timeout)
    else:
        has_remote_edit = bool(args.input_image_urls or is_upscale or getattr(args, "input_file_url", "") or getattr(args, "input_video_url", ""))
        endpoint = "/v1/images/edits" if has_remote_edit else "/v1/images/generations"
        payload = {"model": args.model, "n": 1}
        if not is_upscale and args.prompt:
            payload["prompt"] = args.prompt
        if task_val:
            payload["task"] = task_val
        if not is_upscale:
            if args.size:
                payload["size"] = args.size
            if args.aspect_ratio:
                payload["aspect_ratio"] = args.aspect_ratio
        if args.image_size:
            payload["image_size"] = args.image_size
        if args.quality and args.quality != "auto":
            payload["quality"] = args.quality
        if getattr(args, "background", "auto") not in {"", "auto"}:
            payload["background"] = str(args.background).lower()
        if args.output_format and args.output_format != "auto":
            payload["output_format"] = args.output_format
            if args.output_format == "gif":
                if getattr(args, "frame_count", None):
                    payload["frame_count"] = int(args.frame_count)
                if getattr(args, "frame_duration_ms", None):
                    payload["frame_duration_ms"] = int(args.frame_duration_ms)
                if getattr(args, "gif_only", False):
                    payload["gif_only"] = True
        if getattr(args, "thinking_level", "") not in {"", "auto"}:
            payload["thinking_level"] = str(args.thinking_level).lower()
        if getattr(args, "google_search", False):
            payload["google_search"] = True
        if getattr(args, "image_search", False):
            payload["image_search"] = True
        if getattr(args, "youtube_url", ""):
            payload["youtube_url"] = args.youtube_url
        if getattr(args, "input_file_url", ""):
            payload["file_url"] = args.input_file_url
        if getattr(args, "input_video_url", ""):
            payload["video_url"] = args.input_video_url
        if args.delivery == "url":
            payload["response_format"] = "url"
        elif args.delivery == "b64":
            payload["response_format"] = "b64_json"
        if args.input_image_urls:
            payload["image"] = args.input_image_urls[0] if len(args.input_image_urls) == 1 else args.input_image_urls
        _merge_extra_json(payload, args)
        result = request_json(
            api_endpoint(base_url, endpoint),
            {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            payload,
            args.timeout,
        )
    return _extract_openai_image_results(result, args.timeout)


def generate_openai_chat(base_url: str, api_key: str, args: argparse.Namespace) -> list[tuple[bytes, str, str]]:
    content_blocks: list[dict[str, Any]] = []
    if args.prompt:
        content_blocks.append({"type": "text", "text": args.prompt})
    for u in args.input_image_urls:
        content_blocks.append({"type": "image_url", "image_url": {"url": u}})
    for raw_b, mime in zip(args.input_image_bytes, args.input_image_mimes, strict=True):
        content_blocks.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{base64.b64encode(raw_b).decode('ascii')}"}})
    payload: dict[str, Any] = {
        "model": args.model,
        "messages": [{"role": "user", "content": content_blocks if len(content_blocks) > 1 or args.input_image_bytes or args.input_image_urls else (args.prompt or "")}],
        "stream": False,
    }
    if args.size:
        payload["size"] = args.size
    if args.aspect_ratio:
        payload["aspect_ratio"] = args.aspect_ratio
    if args.image_size:
        payload["image_size"] = args.image_size
    if args.output_format and args.output_format != "auto":
        payload["output_format"] = args.output_format
    _merge_extra_json(payload, args)
    res = request_json(
        api_endpoint(base_url, "/v1/chat/completions"),
        {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        payload,
        args.timeout,
    )
    if not isinstance(res, dict):
        raise RuntimeError("Chat completions image response was not a JSON object")
    msg_content = str(((res.get("choices") or [{}])[0].get("message") or {}).get("content") or "")
    out: list[tuple[bytes, str, str]] = []
    for m in re.finditer(r"!\[[^\]]*\]\(\s*<?(data:image/[^;]+;base64,[A-Za-z0-9+/=\s]+|https?://[^)\s>]+)>?\s*\)", msg_content, re.IGNORECASE):
        target = m.group(1).strip()
        if target.lower().startswith("data:"):
            b = decode_base64_image(target, "Chat markdown inline data URL")
            out.append((b, output_image_mime(b, "image/png"), ""))
        else:
            out.append(download_image_url(target, args.timeout))
    if not out:
        for m in BARE_HTTPS_URL_RE.finditer(msg_content):
            out.append(download_image_url(m.group(1).rstrip(".,;]"), args.timeout))
    if not out:
        raise RuntimeError("Chat completions response did not contain any image URL or data URL")
    return out


def generate_openai_responses(base_url: str, api_key: str, args: argparse.Namespace) -> list[tuple[bytes, str, str]]:
    blocks: list[dict[str, Any]] = []
    if args.prompt:
        blocks.append({"type": "input_text", "text": args.prompt})
    for u in args.input_image_urls:
        blocks.append({"type": "input_image", "image_url": u})
    for raw_b, mime in zip(args.input_image_bytes, args.input_image_mimes, strict=True):
        blocks.append({"type": "input_image", "image_url": f"data:{mime};base64,{base64.b64encode(raw_b).decode('ascii')}"})
    tool_cfg: dict[str, Any] = {"type": "image_generation"}
    if args.size:
        tool_cfg["size"] = args.size
    if args.output_format and args.output_format != "auto":
        tool_cfg["output_format"] = args.output_format
    if args.quality and args.quality != "auto":
        tool_cfg["quality"] = args.quality
    payload: dict[str, Any] = {
        "model": args.model,
        "input": [{"role": "user", "content": blocks}] if (args.input_image_urls or args.input_image_bytes) else (args.prompt or ""),
        "tools": [tool_cfg],
    }
    _merge_extra_json(payload, args)
    res = request_json(
        api_endpoint(base_url, "/v1/responses"),
        {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        payload,
        args.timeout,
    )
    if not isinstance(res, dict):
        raise RuntimeError("Responses API image response was not a JSON object")
    out: list[tuple[bytes, str, str]] = []
    for item in (res.get("output") or []):
        if isinstance(item, dict) and item.get("type") == "image_generation_call" and item.get("result"):
            val = str(item["result"]).strip()
            if val.lower().startswith(("https://", "http://")):
                out.append(download_image_url(val, args.timeout))
            else:
                b = decode_base64_image(val, "Responses image_generation_call.result")
                out.append((b, output_image_mime(b, "image/png"), ""))
    if not out:
        raise RuntimeError("Responses API output did not contain any image_generation_call result")
    return out


def extract_gemini_media_candidates(result: dict[str, Any]) -> list[dict[str, str]]:
    """3-tier deduplicated Gemini image parser supporting multi-image / multi-layer responses."""
    candidates = result.get("candidates")
    parts: list[dict[str, Any]] = []
    if isinstance(candidates, list):
        for candidate in candidates:
            content = candidate.get("content") if isinstance(candidate, dict) else None
            candidate_parts = content.get("parts") if isinstance(content, dict) else None
            if isinstance(candidate_parts, list):
                parts.extend(part for part in candidate_parts if isinstance(part, dict))

    structured: list[dict[str, str]] = []
    seen_urls: set[str] = set()

    for part in parts:
        file_data = part.get("fileData") or part.get("file_data")
        if isinstance(file_data, dict):
            image_url = str(file_data.get("fileUri") or file_data.get("file_uri") or "").strip()
            if image_url.lower().startswith(("https://", "http://")) and image_url not in seen_urls:
                seen_urls.add(image_url)
                structured.append({
                    "kind": "url",
                    "url": image_url,
                    "mime_type": str(file_data.get("mimeType") or file_data.get("mime_type") or ""),
                })
        inline = part.get("inlineData") or part.get("inline_data")
        if isinstance(inline, dict) and inline.get("data"):
            structured.append({
                "kind": "inline",
                "data": str(inline["data"]),
                "mime_type": str(inline.get("mimeType") or inline.get("mime_type") or "image/png"),
            })

    if structured:
        return structured

    text_urls: list[dict[str, str]] = []
    for part in parts:
        text = part.get("text")
        if not isinstance(text, str) or not text.strip():
            continue
        for match in MARKDOWN_IMAGE_RE.finditer(text):
            url = match.group(1).strip()
            if url not in seen_urls:
                seen_urls.add(url)
                text_urls.append({"kind": "url", "url": url, "mime_type": ""})
        if not text_urls:
            for match in BARE_HTTPS_URL_RE.finditer(text):
                url = match.group(1).rstrip(".,;]")
                if url not in seen_urls:
                    seen_urls.add(url)
                    text_urls.append({"kind": "url", "url": url, "mime_type": ""})
    return text_urls


def generate_gemini(base_url: str, api_key: str, args: argparse.Namespace) -> list[tuple[bytes, str, str]]:
    task_val = str(getattr(args, "task", "") or "").strip().lower()
    is_upscale = task_val == "upscale"
    has_mask = bool(getattr(args, "mask_bytes", None))

    request_parts: list[dict[str, Any]] = []
    if getattr(args, "youtube_url", ""):
        request_parts.append({"fileData": {"mimeType": "video/mp4", "fileUri": str(args.youtube_url)}})
    if getattr(args, "input_video_url", ""):
        request_parts.append({"fileData": {"mimeType": "video/mp4", "fileUri": str(args.input_video_url)}})
    if getattr(args, "input_video_bytes", None):
        request_parts.append({
            "inlineData": {
                "mimeType": getattr(args, "input_video_mime", "video/mp4"),
                "data": base64.b64encode(args.input_video_bytes).decode("ascii"),
            }
        })
    if getattr(args, "input_file_url", ""):
        request_parts.append({"fileData": {"mimeType": "application/pdf", "fileUri": str(args.input_file_url)}})
    if getattr(args, "input_file_bytes", None):
        request_parts.append({
            "inlineData": {
                "mimeType": "application/pdf",
                "data": base64.b64encode(args.input_file_bytes).decode("ascii"),
            }
        })

    for remote_ref in args.input_image_urls:
        request_parts.append({"fileData": {"fileUri": remote_ref}})
    for idx_img, (content, mime_type) in enumerate(zip(args.input_image_bytes, args.input_image_mimes, strict=True)):
        part_obj: dict[str, Any] = {
            "inlineData": {
                "mimeType": mime_type,
                "data": base64.b64encode(content).decode("ascii"),
            }
        }
        if has_mask and idx_img == 0:
            part_obj["imageMetadata"] = {"referenceType": "BASE_IMAGE"}
        request_parts.append(part_obj)

    if has_mask:
        request_parts.append({
            "inlineData": {
                "mimeType": getattr(args, "mask_mime", "image/png"),
                "data": base64.b64encode(args.mask_bytes).decode("ascii"),
            },
            "imageMetadata": {"referenceType": "MASK"},
        })

    if not is_upscale and args.prompt:
        request_parts.append({"text": args.prompt})

    generation_config: dict[str, Any] = {}
    if args.delivery == "url":
        generation_config["responseModalities"] = ["TEXT"]
    elif args.delivery == "b64" or args.output_format == "svg" or task_val == "svg_layering":
        generation_config["responseModalities"] = ["IMAGE"]

    image_config: dict[str, str] = {}
    if not is_upscale and args.aspect_ratio:
        image_config["aspectRatio"] = args.aspect_ratio
    if args.image_size:
        image_config["imageSize"] = args.image_size
    if getattr(args, "background", "auto") not in {"", "auto"}:
        image_config["background"] = str(args.background).upper()
    if is_upscale:
        image_config["task"] = "UPSCALE"
    elif task_val == "svg_layering" or args.output_format == "svg":
        image_config["task"] = "SVG_LAYERING"
    if image_config:
        generation_config["imageConfig"] = image_config

    if not is_upscale and getattr(args, "thinking_level", "") not in {"", "auto"}:
        generation_config["thinkingConfig"] = {"thinkingLevel": str(args.thinking_level).upper()}
    if args.output_format == "png":
        generation_config.setdefault("responseFormat", {"image": {"mimeType": "IMAGE_PNG"}})

    payload: dict[str, Any] = {
        "contents": [{"role": "user", "parts": request_parts}],
    }
    if generation_config:
        payload["generationConfig"] = generation_config
    if not is_upscale and (getattr(args, "google_search", False) or getattr(args, "image_search", False)):
        if getattr(args, "image_search", False):
            payload["tools"] = [{"googleSearch": {"searchTypes": {"webSearch": {}, "imageSearch": {}}}}]
        else:
            payload["tools"] = [{"googleSearch": {}}]
    if args.output_format and args.output_format != "auto":
        payload["output_format"] = "jpeg" if args.output_format == "jpg" else args.output_format
    _merge_extra_json(payload, args)

    is_google_official = "googleapis.com" in base_url.lower()
    headers = {"x-goog-api-key": api_key, "Content-Type": "application/json"}
    if not is_google_official:
        headers["Authorization"] = f"Bearer {api_key}"

    result = request_json(
        api_endpoint(base_url, f"/v1beta/models/{args.model}:generateContent"),
        headers,
        payload,
        args.timeout,
    )
    if not isinstance(result, dict):
        raise RuntimeError("Gemini response was not a JSON object")

    extracted = extract_gemini_media_candidates(result)
    if not extracted:
        raise RuntimeError("Gemini response did not contain a fileData URL, text URL, or inlineData image")

    outputs: list[tuple[bytes, str, str]] = []
    for item in extracted:
        if item["kind"] == "url":
            outputs.append(download_image_url(item["url"], args.timeout))
        else:
            content = decode_base64_image(item["data"], "Gemini inline image data")
            outputs.append((content, item["mime_type"] or "image/png", ""))
    return outputs


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", help=f"Model ID. Defaults to {DEFAULT_OPENAI_MODEL}.")
    parser.add_argument(
        "--protocol",
        choices=("auto", "async-tasks", "openai", "openai-images", "gemini", "gemini-native", "openai-chat", "openai-responses"),
        default="auto",
    )
    parser.add_argument("--delivery", choices=("auto", "url", "b64"), default="auto", help="Preferred delivery mode.")
    parser.add_argument("--output-format", choices=("auto", "png", "jpeg", "webp", "gif", "svg"), default="auto", help="Preferred image encoding.")
    parser.add_argument("--background", choices=("auto", "transparent", "opaque"), default="auto", help="Alpha background mode.")
    parser.add_argument("--task", choices=("", "upscale", "svg_layering"), default="", help="Special image task (e.g. upscale, svg_layering).")
    parser.add_argument("--thinking-level", choices=("", "auto", "minimal", "low", "medium", "high"), default="", help="Optional thinking level.")
    parser.add_argument("--google-search", action="store_true", help="Enable Google Web Search grounding.")
    parser.add_argument("--image-search", action="store_true", help="Enable Google Web + Image Search grounding.")
    parser.add_argument("--input-file", default="", help="Optional PDF file path or HTTPS URL.")
    parser.add_argument("--input-video", default="", help="Optional MP4 video file path or HTTPS URL.")
    parser.add_argument("--youtube-url", default="", help="Optional public YouTube video URL.")
    parser.add_argument("--extra-json", default="", help="Optional extra JSON object merged into request payload.")
    parser.add_argument("--frame-count", type=int, help="Optional GIF frame count (2-64) for GPT Image 2.6 GIF output.")
    parser.add_argument("--frame-duration-ms", type=int, help="Optional GIF frame duration in ms (20-2000) for GPT Image 2.6 GIF output.")
    parser.add_argument("--gif-only", action="store_true", help="Return only the GIF file without static frame images.")
    parser.add_argument("--mask", help="Optional mask PNG file path for localized inpainting.")
    parser.add_argument("--prompt", default="", help="Image prompt. Required unless --check, --list-models, or --task upscale is used.")
    parser.add_argument(
        "--output",
        help="Output image path. The suffix is adjusted to the actual response format.",
    )
    parser.add_argument("--name", help="Task name shown in local studio history. Defaults to the output filename.")
    parser.add_argument("--job-id", help="Stable task ID used by local studio history.")
    parser.add_argument(
        "--gallery-dir",
        default=str(DEFAULT_OUTPUT_DIR),
        help="Shared local gallery directory used for task history metadata.",
    )
    parser.add_argument("--no-history", action="store_true", help="Do not write local studio task history metadata.")
    parser.add_argument("--connection-id", default="", help=argparse.SUPPRESS)
    parser.add_argument("--connection-name", default="", help=argparse.SUPPRESS)
    parser.add_argument(
        "--input-image",
        action="append",
        default=[],
        metavar="PATH_OR_URL",
        help=f"PNG, JPEG, or WebP reference file or HTTPS URL; repeat up to {MAX_INPUT_IMAGES} times.",
    )
    parser.add_argument(
        "--size",
        help="OpenAI-compatible size (e.g. 1024x1024), ratio, or resolution tier (512/1K/2K/3K/4K/8K).",
    )
    parser.add_argument(
        "--quality",
        help="Quality preference (e.g. auto, low, medium, high, xhigh, max, standard, hd).",
    )
    parser.add_argument("--aspect-ratio", help="Aspect ratio (e.g. 1:1, 16:9, 9:16, 1:4, 8:1).")
    parser.add_argument("--image-size", help="Resolution tier (512, 1K, 2K, 3K, 4K, 8K).")
    parser.add_argument("--base-url", help="Override the API base URL from the active connection.")
    parser.add_argument("--timeout", type=int, help="Request timeout in seconds. Defaults to 600.")
    parser.add_argument("--count", type=int, default=1, help="Number of images to generate (1-100).")
    parser.add_argument("--concurrency", type=int, default=0, help="Parallel requests (defaults to min(--count, 8)).")
    parser.add_argument("--retries", type=int, default=0, help="Retries after a transient failure (0-5); defaults to 0 to avoid duplicate billing.")
    parser.add_argument("--retry-delay", type=float, default=3, help="Initial retry delay in seconds (0-60).")
    parser.add_argument("--check", action="store_true", help="Check model access without generating an image.")
    parser.add_argument("--list-models", action="store_true", help="List model IDs and detected groups visible to the current key.")
    parser.add_argument("--no-progress", action="store_true", help="Suppress human-readable progress on stderr.")
    args = parser.parse_args()
    if not args.output:
        filename = datetime.now().strftime("generated-%Y%m%d-%H%M%S-%f.png")
        args.output = str(DEFAULT_OUTPUT_DIR / filename)
    if args.list_models and (args.check or args.prompt):
        parser.error("--list-models cannot be combined with --check or --prompt")
    if not 1 <= args.count <= 100:
        parser.error("--count must be between 1 and 100")
    if args.concurrency == 0:
        args.concurrency = min(args.count, 8)
    if args.concurrency < 1:
        parser.error("--concurrency must be at least 1")
    if not 0 <= args.retries <= 5:
        parser.error("--retries must be between 0 and 5")
    if not 0 <= args.retry_delay <= 60:
        parser.error("--retry-delay must be between 0 and 60")
    is_upscale = str(args.task or "").strip().lower() == "upscale"
    if is_upscale:
        args.prompt = ""
    elif not args.list_models and not args.check and not str(args.prompt or "").strip():
        parser.error("--prompt is required unless --check, --list-models, or --task upscale is used")
    if args.background == "transparent" and args.output_format == "jpeg":
        args.output_format = "png"
    args.extra_dict = {}
    if str(args.extra_json or "").strip():
        try:
            parsed_extra = json.loads(args.extra_json)
            if not isinstance(parsed_extra, dict):
                raise ValueError("must be a JSON object")
            args.extra_dict = parsed_extra
        except ValueError as exc:
            parser.error(f"--extra-json invalid: {exc}")
    if args.job_id:
        try:
            args.job_id = validate_job_id(args.job_id)
        except ValueError as exc:
            parser.error(str(exc))
    if len(args.input_image) > MAX_INPUT_IMAGES:
        parser.error(f"--input-image may be repeated at most {MAX_INPUT_IMAGES} times")
    args.input_image_paths = []
    args.input_image_bytes = []
    args.input_image_mimes = []
    args.input_image_urls = []
    for input_image in args.input_image:
        raw_ref = str(input_image or "").strip()
        if raw_ref.lower().startswith(("https://", "http://")):
            args.input_image_urls.append(raw_ref)
            continue
        path = Path(raw_ref).expanduser().resolve()
        if not path.is_file():
            parser.error(f"--input-image does not exist or is not a file: {path}")
        if path.stat().st_size > MAX_INPUT_BYTES:
            parser.error(f"--input-image must not exceed {MAX_INPUT_BYTES // (1024 * 1024)} MiB")
        try:
            content = path.read_bytes()
            mime_type = input_image_mime(content)
        except (OSError, RuntimeError) as exc:
            parser.error(str(exc))
        args.input_image_paths.append(path)
        args.input_image_bytes.append(content)
        args.input_image_mimes.append(mime_type)

    args.input_file_bytes = None
    args.input_file_name = ""
    args.input_file_url = ""
    if str(args.input_file or "").strip():
        f_raw = str(args.input_file).strip()
        if f_raw.lower().startswith(("https://", "http://")):
            args.input_file_url = f_raw
        else:
            fpath = Path(f_raw).expanduser().resolve()
            if not fpath.is_file():
                parser.error(f"--input-file does not exist: {fpath}")
            if fpath.stat().st_size > MAX_INPUT_BYTES:
                parser.error("--input-file exceeds 30 MiB")
            args.input_file_bytes = fpath.read_bytes()
            args.input_file_name = fpath.name

    args.input_video_bytes = None
    args.input_video_name = ""
    args.input_video_mime = "video/mp4"
    args.input_video_url = ""
    if str(args.input_video or "").strip():
        v_raw = str(args.input_video).strip()
        if v_raw.lower().startswith(("https://", "http://")):
            args.input_video_url = v_raw
        else:
            vpath = Path(v_raw).expanduser().resolve()
            if not vpath.is_file():
                parser.error(f"--input-video does not exist: {vpath}")
            if vpath.stat().st_size > 50 * 1024 * 1024:
                parser.error("--input-video exceeds 50 MiB")
            args.input_video_bytes = vpath.read_bytes()
            args.input_video_name = vpath.name

    args.mask_bytes = None
    args.mask_mime = "image/png"
    if getattr(args, "mask", None):
        mpath = Path(str(args.mask)).expanduser().resolve()
        if not mpath.is_file():
            parser.error(f"--mask does not exist: {mpath}")
        if mpath.stat().st_size > MAX_INPUT_BYTES:
            parser.error(f"--mask must not exceed {MAX_INPUT_BYTES // (1024 * 1024)} MiB")
        try:
            mbytes = mpath.read_bytes()
            mmime = input_image_mime(mbytes)
        except (OSError, RuntimeError) as exc:
            parser.error(str(exc))
        args.mask_bytes = mbytes
        args.mask_mime = mmime
    return args


def _host_is_sync_only(base_url: str) -> bool:
    low = base_url.lower()
    return any(h in low for h in SYNC_ONLY_VENDOR_HOSTS)


def configure_runtime(args: argparse.Namespace, connection: dict[str, Any]) -> None:
    args.base_url = validate_base_url(args.base_url or connection.get("base_url"))
    args.connection_id = args.connection_id or connection.get("id") or ""
    args.connection_name = args.connection_name or connection.get("name") or ""
    if args.timeout is None:
        args.timeout = 600
    if getattr(args, "list_models", False):
        return

    args.model = args.model or connection.get("default_model") or DEFAULT_OPENAI_MODEL
    conn_proto = str(connection.get("image_protocol") or "auto").strip().lower()
    if args.protocol == "auto" and conn_proto and conn_proto != "auto":
        args.protocol = conn_proto

    if args.protocol == "openai-images":
        args.protocol = "openai"
    elif args.protocol == "gemini-native":
        args.protocol = "gemini"

    fallback_sync = image_model_protocol(args.model, args.base_url) or ("gemini" if "googleapis.com" in args.base_url.lower() else "openai")
    args.fallback_sync_protocol = fallback_sync
    args.auto_async_try = False

    if args.protocol == "auto":
        if "googleapis.com" in args.base_url.lower():
            args.protocol = "gemini"
        elif not _host_is_sync_only(args.base_url):
            args.protocol = "async-tasks"
            args.auto_async_try = True
        else:
            args.protocol = fallback_sync

    args.requested_size = args.size or ""
    if args.size:
        if is_exact_image_model(args.model):
            match = re.fullmatch(r"(\d+)\s*[xX×]\s*(\d+)", args.size)
            if not match:
                raise ValueError(f"--size must use WIDTHxHEIGHT for {args.model}")
            width, height = map(int, match.groups())
            if not (64 <= width <= 8192 and 64 <= height <= 8192):
                raise ValueError(f"{args.model} width and height must each be 64-8192")
            args.size = f"{width}x{height}"
            args.size_limited = False
        elif is_nano_banana_model(args.model) or "seedream" in args.model.lower() or "midjourney" in args.model.lower():
            args.size, args.size_limited = constrain_image_size(args.size, allow_high_res=True)
        else:
            args.size, args.size_limited = constrain_image_size(args.size)
    else:
        args.size_limited = False


def main() -> int:
    args = parse_args()
    try:
        connection = resolve_cli_connection(
            process_connection_id=args.connection_id,
            process_connection_name=args.connection_name,
            target_model=args.model or "",
        )
        configure_runtime(args, connection)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    api_key = connection["api_key"]
    base_url = args.base_url.rstrip("/")
    persist_history = None
    progress = None
    job_context = None
    try:
        if args.list_models:
            print(json.dumps(list_models_bundle(base_url, api_key, args.timeout), ensure_ascii=False))
            return 0
        if args.check:
            check_model(base_url, api_key, args.model, args.protocol, args.timeout)
            return 0
        output = Path(args.output).expanduser().resolve()
        gallery_dir = Path(args.gallery_dir).expanduser().resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        has_refs = bool(args.input_image_bytes or args.input_image_urls or args.input_file_bytes or args.input_file_url or args.input_video_bytes or args.input_video_url or args.youtube_url)
        mode = "upscale" if args.task == "upscale" else ("image-to-image" if has_refs else "text-to-image")
        job_id = args.job_id or f"codex-{datetime.now().strftime('%Y%m%d%H%M%S')}-{secrets.token_hex(3)}"
        job_name = str(args.name or output.stem).strip()[:120] or output.stem
        created_at = now_iso()
        started_at = now_iso()
        progress = ProgressReporter(not args.no_progress, args.count)
        progress.start(args.model, args.protocol, mode, args.concurrency, args.timeout)
        if args.size_limited:
            progress.emit(f"[size] adjusted requested={args.requested_size} actual={args.size} upstream_limit=true")
        history_manifest = None
        history_enabled = not args.no_history
        if history_enabled:
            try:
                output.relative_to(gallery_dir)
            except ValueError:
                history_enabled = False
                progress.emit(f"[history] skipped because output is outside gallery directory: {gallery_dir}")

        manifest_payload = {
            "media_type": "image",
            "prompt": args.prompt,
            "protocol": args.protocol,
            "mode": mode,
            "size": args.size or "",
            "aspect_ratio": args.aspect_ratio or "",
            "image_size": args.image_size or "",
        }

        job_context = {
            "id": job_id,
            "media_type": "image",
            "name": job_name,
            "created_at": created_at,
            "started_at": started_at,
            "prompt": args.prompt,
            "model": args.model,
            "connection_id": args.connection_id,
            "connection_name": args.connection_name,
            "protocol": args.protocol,
            "size": args.size or "",
            "aspect_ratio": args.aspect_ratio or "",
            "image_size": args.image_size or "",
            "count": args.count,
            "concurrency": min(args.concurrency, args.count),
        }

        def persist_history(status: str, result: dict, error: str = "", completed_at: str = "") -> None:
            nonlocal history_manifest
            if not history_enabled:
                return
            job = {
                **job_context,
                "status": status,
                "completed_at": completed_at,
                "progress": list(progress.messages),
                "error": error,
            }
            try:
                _, target = record_generation_manifest(gallery_dir, job, manifest_payload, result)
                history_manifest = str(target)
            except (OSError, TypeError, ValueError) as exc:
                progress.emit(f"[history] failed to write task metadata: {exc}")

        persist_history("running", {})

        out_lock = threading.Lock()
        global_seq = [0]

        def _save_batch_items(batch_items: list[tuple[bytes, str, str]], attempts: int, duration: float, expect_multi: bool) -> list[dict[str, Any]]:
            saved_entries: list[dict[str, Any]] = []
            multi = expect_multi or len(batch_items) > 1 or args.count > 1
            for image_bytes, mime_type, remote_url in batch_items:
                if not image_bytes:
                    raise RuntimeError("The API returned an empty image")
                validate_image(image_bytes)
                mime_type = output_image_mime(image_bytes, mime_type)
                width, height = image_dimensions(image_bytes)
                with out_lock:
                    global_seq[0] += 1
                    seq_idx = global_seq[0]
                item_base = output if not multi else output.with_name(f"{output.stem}-{seq_idx:03d}{output.suffix}")
                item_output = item_base.with_suffix(image_extension(mime_type))
                item_output.write_bytes(image_bytes)
                progress.request_completed(seq_idx, duration, len(image_bytes), width, height)
                entry: dict[str, Any] = {
                    "index": seq_idx,
                    "bytes": len(image_bytes),
                    "mime_type": mime_type,
                    "width": width,
                    "height": height,
                    "attempts": attempts,
                    "duration_seconds": round(duration, 3),
                    "output": str(item_output),
                }
                if remote_url:
                    entry["remote_url"] = remote_url
                if not args.no_progress:
                    print(f"[partial_json] {json.dumps(entry, ensure_ascii=False)}", file=sys.stderr, flush=True)
                saved_entries.append(entry)
            return saved_entries

        def _dispatch_protocol(proto: str, batch_n: int = 1) -> list[tuple[bytes, str, str]]:
            if proto == "async-tasks":
                return generate_async_task(base_url, api_key, args, batch_n=batch_n)
            if proto == "gemini":
                return generate_gemini(base_url, api_key, args)
            if proto == "openai-chat":
                return generate_openai_chat(base_url, api_key, args)
            if proto == "openai-responses":
                return generate_openai_responses(base_url, api_key, args)
            return generate_openai(base_url, api_key, args)

        results: list[dict[str, Any]] = []
        failures: list[dict[str, Any]] = []

        # Fast-path for async-tasks with n <= 10: submit a single server-side batch task (with automatic sync fallback if auto_async_try)
        run_sync_workers = True
        if args.protocol == "async-tasks" and args.count <= 10:
            req_started = time.monotonic()
            progress.request_started(1)
            try:
                mj = "midjourney" in args.model.lower()
                batch_items = _dispatch_protocol("async-tasks", batch_n=1 if mj else args.count)
                results.extend(_save_batch_items(batch_items, 1, time.monotonic() - req_started, args.count > 1))
                run_sync_workers = False
            except AsyncTaskUnsupportedError:
                if args.auto_async_try:
                    args.protocol = args.fallback_sync_protocol
                    job_context["protocol"] = args.protocol
                    manifest_payload["protocol"] = args.protocol
                    run_sync_workers = True
                else:
                    raise
            except (RuntimeError, ValueError, OSError, TimeoutError) as exc:
                dur = time.monotonic() - req_started
                progress.request_failed(1, dur, exc)
                failures.append({"index": 1, "attempts": 1, "duration_seconds": round(dur, 3), "error": str(exc)})
                run_sync_workers = False

        if run_sync_workers:
            def generate_one(index: int) -> list[dict[str, Any]]:
                request_started_at = time.monotonic()
                attempts = 0
                progress.request_started(index)
                try:
                    batch_items: list[tuple[bytes, str, str]] = []
                    for attempt in range(args.retries + 1):
                        attempts = attempt + 1
                        try:
                            try:
                                batch_items = _dispatch_protocol(args.protocol, batch_n=1)
                            except AsyncTaskUnsupportedError:
                                if args.auto_async_try:
                                    args.protocol = args.fallback_sync_protocol
                                    batch_items = _dispatch_protocol(args.protocol, batch_n=1)
                                else:
                                    raise
                            break
                        except (TransientError, TimeoutError) as exc:
                            if attempt >= args.retries:
                                raise RuntimeError(
                                    f"Image {index} failed after {attempt + 1} attempts: {exc}"
                                ) from exc
                            delay = args.retry_delay * (2**attempt)
                            progress.retry(index, attempt + 2, delay, exc)
                            time.sleep(delay + random.uniform(0, min(1, delay * 0.1)))
                    return _save_batch_items(batch_items, attempts, time.monotonic() - request_started_at, args.count > 1)
                except (RuntimeError, ValueError, OSError) as exc:
                    duration = time.monotonic() - request_started_at
                    progress.request_failed(index, duration, exc)
                    raise ImageTaskError(str(exc), attempts, duration) from exc

            worker_total = 1 if "midjourney" in args.model.lower() else args.count
            with ThreadPoolExecutor(max_workers=min(args.concurrency, worker_total)) as executor:
                futures = {executor.submit(generate_one, index): index for index in range(1, worker_total + 1)}
                for future in as_completed(futures):
                    index = futures[future]
                    try:
                        results.extend(future.result())
                    except ImageTaskError as exc:
                        failures.append({
                            "index": index,
                            "attempts": exc.attempts,
                            "duration_seconds": round(exc.duration_seconds, 3),
                            "error": str(exc),
                        })

        results.sort(key=lambda item: item["index"])
        failures.sort(key=lambda item: item["index"])
        progress.complete()
        total_duration = time.monotonic() - progress.started_at
        completed_at = now_iso()
        status = "failed" if (failures and not results) else "completed"
        result = {
            "media_type": "image",
            "model": args.model,
            "protocol": args.protocol,
            "mode": mode,
            "requested": args.count,
            "concurrency": min(args.concurrency, args.count),
            "succeeded": len(results),
            "failed": len(failures),
            "duration_seconds": round(total_duration, 3),
            "images": results,
            "failures": failures,
        }
        error = "; ".join(str(item.get("error") or "") for item in failures if item.get("error"))
        persist_history(status, result, error, completed_at)
        print(json.dumps({
            **job_context,
            "status": status,
            "completed_at": completed_at,
            "progress": list(progress.messages),
            "error": error,
            "history_manifest": history_manifest,
            "result": result,
        }, ensure_ascii=False))
        return 1 if failures else 0
    except (RuntimeError, ValueError, OSError) as exc:
        if persist_history is not None and progress is not None and job_context is not None:
            completed_at = now_iso()
            duration = round(max(0.0, time.monotonic() - progress.started_at), 3)
            result = {
                "media_type": "image",
                "model": job_context["model"],
                "protocol": job_context["protocol"],
                "mode": "image-to-image" if (args.input_image_bytes or args.input_image_urls) else "text-to-image",
                "requested": job_context["count"],
                "concurrency": job_context["concurrency"],
                "succeeded": 0,
                "failed": job_context["count"],
                "duration_seconds": duration,
                "images": [],
                "failures": [{"error": str(exc)}],
            }
            persist_history("failed", result, str(exc), completed_at)
            print(json.dumps({
                **job_context,
                "status": "failed",
                "completed_at": completed_at,
                "progress": list(progress.messages),
                "error": str(exc),
                "history_manifest": history_manifest,
                "result": result,
            }, ensure_ascii=False))
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
