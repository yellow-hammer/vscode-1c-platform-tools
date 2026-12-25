"""Настоящий MCP-сервер (mcp-1c-platform-tools), подключённый к окну стенда: что видит агент."""

from __future__ import annotations

import json
import queue
import re
import subprocess
import threading
from typing import Any

from .stand import Stand, private


class Mcp:
    def __init__(self, s: Stand):
        env = private(s.home) | {"ELECTRON_RUN_AS_NODE": "1"}
        self.p = subprocess.Popen([str(s.kit.editor), str(s.kit.mcp / "out/src/index.js")], cwd=s.ws, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.n, self.q = 0, queue.Queue()
        threading.Thread(target=lambda: [self.q.put(x) for x in self.p.stdout], daemon=True).start()
        self.info = self.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "ptmap", "version": "1"}})
        self.send({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def send(self, m: dict[str, Any]) -> None:
        self.p.stdin.write((json.dumps(m, ensure_ascii=False) + "\n").encode())
        self.p.stdin.flush()

    def rpc(self, method: str, params: dict[str, Any] | None = None, timeout: float = 30) -> dict[str, Any]:
        self.n += 1
        self.send({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params or {}})
        while True:
            m = json.loads(self.q.get(timeout=timeout))
            if m.get("id") == self.n:
                return m.get("result") or {"error": m.get("error")}

    def tools(self) -> dict[str, dict[str, Any]]:
        """Команда расширения → инструмент."""
        out = {}
        for t in self.rpc("tools/list").get("tools", []):
            m = re.search(r"Команда расширения 1c-platform-tools\.([\w.]+?)\.(?:\s|$)", t.get("description", ""))
            if m:
                out[m[1]] = t
        return out

    def call(self, name: str, args: dict[str, Any], timeout: float = 30) -> str:
        r = self.rpc("tools/call", {"name": name, "arguments": args}, timeout)
        return "\n".join(c.get("text", "") for c in r.get("content", [])) or json.dumps(r, ensure_ascii=False)

    def close(self) -> None:
        self.p.stdin.close()
        try:
            self.p.wait(5)
        except subprocess.TimeoutExpired:
            self.p.kill()
