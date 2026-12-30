#!/usr/bin/env python3
"""SSRF-hardened same-origin public HTTPS media relay for Klong Studio Docker runtime.

Streams public HTTPS image/video/audio responses directly to the browser so CORS-restricted
temporary upstream CDN/OSS URLs can be persisted permanently into the user's IndexedDB
without writing any user media to container disk.
"""

from __future__ import annotations

import http.client
import ipaddress
import os
import re
import socket
import ssl
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urljoin, urlparse

MAX_STREAM_BYTES = 320 * 1024 * 1024
MAX_REDIRECTS = 4
CONNECT_TIMEOUT = 25
READ_TIMEOUT = 150
SSL_CTX = ssl.create_default_context()


def _detect_media_mime(head: bytes, declared_ctype: str) -> str:
    declared = (declared_ctype or "").split(";", 1)[0].strip().lower()
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    if len(head) >= 12 and head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand in {b"avif", b"avis", b"heic", b"mif1"}:
            return "image/avif"
        if brand == b"qt  ":
            return "video/quicktime"
        return "video/mp4"
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    if head.startswith(b"OggS"):
        return "audio/ogg"
    if head.startswith(b"ID3") or (len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0):
        return "audio/mpeg"
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "audio/wav"

    stripped = head[:2048].lstrip()
    if stripped.startswith(b"\xef\xbb\xbf"):
        stripped = stripped[3:].lstrip()
    low = stripped.lower()
    if low.startswith(b"<svg") or (low.startswith(b"<?xml") and b"<svg" in low):
        return "image/svg+xml"

    # Explicitly reject HTML, JSON, XML error documents masquerading under generic headers
    if low.startswith((b"<!doctype", b"<html", b"{", b"[", b"<?xml", b"<error")):
        return ""

    if declared.startswith(("image/", "video/", "audio/")):
        return declared
    return ""


def _resolve_public_ip(hostname: str, port: int) -> str:
    infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    if not infos:
        raise ValueError("upstream host did not resolve")
    chosen_ip = ""
    for family, _, _, _, sockaddr in infos:
        ip_str = sockaddr[0]
        addr = ipaddress.ip_address(ip_str)
        if (
            not addr.is_global
            or addr.is_private
            or addr.is_loopback
            or addr.is_link_local
            or addr.is_multicast
            or addr.is_reserved
            or addr.is_unspecified
        ):
            raise ValueError("non-public upstream address blocked")
        if not chosen_ip or family == socket.AF_INET:
            chosen_ip = ip_str
    if not chosen_ip:
        raise ValueError("no public address available")
    return chosen_ip


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, pinned_ip: str, sni_host: str, port: int) -> None:
        super().__init__(sni_host, port=port, timeout=CONNECT_TIMEOUT, context=SSL_CTX)
        self._pinned_ip = pinned_ip
        self._sni_host = sni_host

    def connect(self) -> None:
        raw_sock = socket.create_connection((self._pinned_ip, self.port), self.timeout)
        raw_sock.settimeout(READ_TIMEOUT)
        self.sock = SSL_CTX.wrap_socket(raw_sock, server_hostname=self._sni_host)


def _open_public_https(target_url: str) -> tuple[_PinnedHTTPSConnection, http.client.HTTPResponse, str]:
    current = target_url.strip()
    for _ in range(MAX_REDIRECTS + 1):
        parsed = urlparse(current)
        if parsed.scheme.lower() != "https" or not parsed.hostname:
            raise ValueError("only public HTTPS media URLs are allowed")
        if parsed.username or parsed.password:
            raise ValueError("credentials in URL are not allowed")
        host = parsed.hostname
        port = parsed.port or 443
        if port not in (443, 8443):
            raise ValueError("unsupported HTTPS port")
        pinned_ip = _resolve_public_ip(host, port)
        path_q = parsed.path or "/"
        if parsed.query:
            path_q = f"{path_q}?{parsed.query}"

        conn = _PinnedHTTPSConnection(pinned_ip, host, port)
        try:
            host_hdr = host if port == 443 else f"{host}:{port}"
            conn.putrequest("GET", path_q, skip_host=True, skip_accept_encoding=True)
            conn.putheader("Host", host_hdr)
            conn.putheader("User-Agent", "KlongStudioMediaRelay/2.1")
            conn.putheader("Accept", "image/*,video/*,audio/*,*/*;q=0.5")
            conn.putheader("Accept-Encoding", "identity")
            conn.putheader("Connection", "close")
            conn.endheaders()
            resp = conn.getresponse()
        except Exception:
            conn.close()
            raise

        if resp.status in (301, 302, 303, 307, 308):
            loc = (resp.getheader("Location") or "").strip()
            resp.close()
            conn.close()
            if not loc:
                raise ValueError("redirect missing Location header")
            current = urljoin(current, loc)
            continue

        return conn, resp, current

    raise ValueError("too many redirects")


class MediaRelayHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: object) -> None:
        return

    def _reject(self, status: HTTPStatus, msg: str) -> None:
        body = f'{{"error":"{msg}"}}'.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/healthz":
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")
            return

        if parsed.path not in ("/api/media-proxy", "/api/download-remote"):
            self._reject(HTTPStatus.NOT_FOUND, "not found")
            return

        sec_site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        if sec_site == "cross-site":
            self._reject(HTTPStatus.FORBIDDEN, "cross-site media relay forbidden")
            return

        is_download = parsed.path == "/api/download-remote"
        if not is_download and (self.headers.get("X-Klong-Media-Relay") or "").strip() != "1":
            self._reject(HTTPStatus.FORBIDDEN, "missing relay header")
            return

        params = parse_qs(parsed.query)
        remote_url = (params.get("url", [""])[0] or "").strip()
        suggested_name = (params.get("name", ["klong-media"])[0] or "klong-media").strip()
        if not remote_url or len(remote_url) > 4096:
            self._reject(HTTPStatus.BAD_REQUEST, "invalid or missing url")
            return

        conn: _PinnedHTTPSConnection | None = None
        try:
            conn, upstream, _ = _open_public_https(remote_url)
            if upstream.status < 200 or upstream.status >= 300:
                code = HTTPStatus.NOT_FOUND if upstream.status in (403, 404, 410) else HTTPStatus.BAD_GATEWAY
                self._reject(code, f"upstream HTTP {upstream.status}")
                return

            raw_len = (upstream.getheader("Content-Length") or "").strip()
            if raw_len.isdigit() and int(raw_len) > MAX_STREAM_BYTES:
                self._reject(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "media exceeds size limit")
                return

            first_chunk = upstream.read(8192)
            if not first_chunk:
                self._reject(HTTPStatus.BAD_GATEWAY, "empty upstream media")
                return

            detected_mime = _detect_media_mime(first_chunk, upstream.getheader("Content-Type") or "")
            if not detected_mime:
                self._reject(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "upstream content is not valid media")
                return

            safe_name = re.sub(r"[^A-Za-z0-9._-]+", "-", suggested_name).strip("-") or "klong-media"
            if "." not in safe_name:
                ext = (
                    ".mp4" if "video" in detected_mime
                    else ".webp" if "webp" in detected_mime
                    else ".jpg" if "jpeg" in detected_mime
                    else ".gif" if "gif" in detected_mime
                    else ".svg" if "svg" in detected_mime
                    else ".png"
                )
                safe_name += ext

            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", detected_mime)
            if raw_len.isdigit():
                self.send_header("Content-Length", raw_len)
            if is_download:
                self.send_header("Content-Disposition", f'attachment; filename="{safe_name}"')
                self.send_header("Cache-Control", "no-store")
            else:
                self.send_header("Cache-Control", "private, max-age=300")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()

            streamed = len(first_chunk)
            self.wfile.write(first_chunk)
            while True:
                chunk = upstream.read(256 * 1024)
                if not chunk:
                    break
                streamed += len(chunk)
                if streamed > MAX_STREAM_BYTES:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            return
        except ValueError as exc:
            self._reject(HTTPStatus.FORBIDDEN, str(exc)[:160])
        except Exception as exc:
            self._reject(HTTPStatus.BAD_GATEWAY, str(exc)[:160])
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass


def main() -> None:
    host = os.environ.get("KLONG_MEDIA_RELAY_HOST", "127.0.0.1")
    port = int(os.environ.get("KLONG_MEDIA_RELAY_PORT", "8799"))
    server = ThreadingHTTPServer((host, port), MediaRelayHandler)
    server.daemon_threads = True
    print(f"[klong-media-relay] listening on http://{host}:{port}", file=sys.stderr, flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
