#!/usr/bin/env python3
"""One-shot: load unpacked Fresh Session into a Chrome started with
--enable-unsafe-extension-debugging and --remote-debugging-port.

Branded Chrome 137+ ignores --load-extension. Extensions.loadUnpacked via CDP
is the install path. Bootstrap only — then relaunch with CDP off for the live run.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import socket
import struct
import sys
import time
import urllib.request
from urllib.parse import urlparse


def get_browser_ws(port: int, timeout: float = 25.0) -> str:
    url = f"http://127.0.0.1:{port}/json/version"
    deadline = time.time() + timeout
    last_err: Exception | None = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            ws = data.get("webSocketDebuggerUrl")
            if ws:
                return ws
        except Exception as e:  # noqa: BLE001
            last_err = e
        time.sleep(0.4)
    raise RuntimeError(f"CDP not ready on :{port}: {last_err}")


class _Ws:
    def __init__(self, url: str, timeout: float = 15.0) -> None:
        u = urlparse(url)
        host = u.hostname or "127.0.0.1"
        port = u.port or (443 if u.scheme == "wss" else 80)
        path = u.path or "/"
        if u.query:
            path += "?" + u.query
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n"
            "\r\n"
        ).encode("ascii")
        self.sock = socket.create_connection((host, port), timeout=timeout)
        self.sock.settimeout(timeout)
        self.sock.sendall(req)
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("WS handshake closed")
            buf += chunk
        header, _ = buf.split(b"\r\n\r\n", 1)
        if b"101" not in header.split(b"\r\n", 1)[0]:
            raise RuntimeError(f"WS handshake failed: {header[:200]!r}")
        expect = base64.b64encode(
            hashlib.sha1(
                (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")
            ).digest()
        ).decode("ascii")
        if expect.encode("ascii") not in header:
            raise RuntimeError("WS accept mismatch")

    def send_text(self, text: str) -> None:
        data = text.encode("utf-8")
        header = bytearray([0x81])
        n = len(data)
        mask = os.urandom(4)
        if n < 126:
            header.append(0x80 | n)
        elif n < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", n))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", n))
        header.extend(mask)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        self.sock.sendall(header + masked)

    def recv_text(self) -> str:
        def read_exact(n: int) -> bytes:
            out = b""
            while len(out) < n:
                chunk = self.sock.recv(n - len(out))
                if not chunk:
                    raise RuntimeError("WS closed")
                out += chunk
            return out

        b0, b1 = read_exact(2)
        opcode = b0 & 0x0F
        masked = bool(b1 & 0x80)
        n = b1 & 0x7F
        if n == 126:
            n = struct.unpack("!H", read_exact(2))[0]
        elif n == 127:
            n = struct.unpack("!Q", read_exact(8))[0]
        mask = read_exact(4) if masked else b""
        payload = read_exact(n)
        if masked:
            payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        if opcode == 0x8:
            raise RuntimeError("WS close frame")
        if opcode != 0x1:
            return self.recv_text()
        return payload.decode("utf-8")

    def close(self) -> None:
        try:
            self.sock.close()
        except OSError:
            pass


def load_unpacked(ws_url: str, ext_path: str) -> dict:
    ws = _Ws(ws_url)
    try:
        msg_id = 1
        ws.send_text(
            json.dumps(
                {
                    "id": msg_id,
                    "method": "Extensions.loadUnpacked",
                    "params": {"path": ext_path},
                }
            )
        )
        deadline = time.time() + 25
        while time.time() < deadline:
            data = json.loads(ws.recv_text())
            if data.get("id") != msg_id:
                continue
            if "error" in data:
                raise RuntimeError(data["error"])
            return data.get("result") or {}
        raise RuntimeError("timed out waiting for Extensions.loadUnpacked")
    finally:
        ws.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=9229)
    ap.add_argument("--ext", required=True)
    args = ap.parse_args()
    ext = os.path.abspath(args.ext)
    if not os.path.isdir(ext):
        raise RuntimeError(f"extension path missing: {ext}")
    ws = get_browser_ws(args.port)
    result = load_unpacked(ws, ext)
    print(json.dumps({"ok": True, "result": result}))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(e)}), file=sys.stderr)
        raise SystemExit(1)
