"""Стенд: рабочая папка с проектом 1С, редактор с расширением, подмена vrunner и связь с ними."""

from __future__ import annotations

import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Callable

from .release import WIN, Kit, prepared

HERE = Path(__file__).resolve().parent
REFERENCE = HERE.parent / "reference"
ID = "1c-platform-tools."
LIMIT = 360   # секунд на стенд, обычно хватает 130: зависшее расширение не должно съесть всё время задачи


def write(p: Path, text: str) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(text.encode("utf-8"))
    return p


def wrapper(folder: Path, name: str, ctl: Path) -> None:
    """Команда name, которая запускает tool.py."""
    folder.mkdir(parents=True, exist_ok=True)
    if WIN:
        write(folder / f"{name}.bat", f'@chcp 65001 >nul\r\n@"{sys.executable}" "{HERE / "tool.py"}" {name} "{ctl}" %*\r\n')
    else:
        write(folder / name, f'#!/bin/sh\nexec "{sys.executable}" "{HERE / "tool.py"}" {name} "{ctl}" "$@"\n').chmod(0o755)


def project(ws: Path, ctl: Path, runner: str) -> None:
    """Проект 1С в формате Конфигуратора: конфигурация, расширение, обработка, отчёт, тесты, собранные файлы."""
    shutil.copytree(REFERENCE / "cf", ws / "src/cf")
    shutil.copytree(REFERENCE / "cfe", ws / "src/cfe/Доработки")
    shutil.copytree(REFERENCE / "extra", ws, dirs_exist_ok=True)
    write(ws / "packagedef", 'Описание.Имя("proba")\n\t.Версия("1.2.3")\n\t.ЗависитОт("vanessa-runner", "3.0.0");\n')
    profile(ws, "", {"ibconnection": "/F./build/ib"})
    wrapper(ws / "oscript_modules/bin", "vrunner", ctl)
    for f in ("1Cv8.cf", "cfe/Доработки.cfe", "epf/Загрузка.epf", "erf/Продажи.erf"):
        write(ws / "build/out" / f, "собрано")
    write(ws / "build/ib/1Cv8.1CD", "база")
    write(ctl / "version", runner)


def profile(ws: Path, name: str, common: dict[str, Any], **sections: dict[str, Any]) -> None:
    """Профиль запуска в обоих форматах: autumn-properties.json для vanessa-runner 3 и env.json для 2.x."""
    dot = f".{name}" if name else ""
    three: dict[str, Any] = dict(common)
    for k, v in sections.items():
        at = three
        for part in {"xunit": "test.xunit", "vanessa": "test.vanessa", "yaxunit": "test.yaxunit", "syntax": "validate.syntax-check"}[k].split("."):
            at = at.setdefault(part, {})
        at.update(v)
    two = {"default": {f"--{k}": v for k, v in common.items()}} | {{"syntax": "syntax-check"}.get(k, k): {f"--{a}": b for a, b in v.items()} for k, v in sections.items()}
    write(ws / f"autumn-properties{dot}.json", json.dumps({"vrunner": three}, ensure_ascii=False, indent=2))
    write(ws / f"env{dot}.json", json.dumps(two, ensure_ascii=False, indent=2))


def private(home: Path) -> dict[str, str]:
    """Окружение без настроек, ключей и данных того, кто запустил сканер: у стенда свой домашний каталог."""
    secret = ("VSCODE_", "ELECTRON_", "RUNNER_", "VRUNNER_", "GIT_", "GITHUB_", "ACTIONS_", "XDG_CONFIG", "XDG_DATA", "XDG_CACHE", "XDG_STATE")
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(secret) and k != "DBUS_SESSION_BUS_ADDRESS"}
    env |= {"HOME": str(home), "USERPROFILE": str(home)}
    if WIN:
        env |= {"APPDATA": str(home / "AppData/Roaming"), "LOCALAPPDATA": str(home / "AppData/Local")}
        env |= {"ALLUSERSPROFILE": str(home / "ProgramData"), "ProgramData": str(home / "ProgramData")}
        for k in ("APPDATA", "LOCALAPPDATA", "ProgramData"):
            Path(env[k]).mkdir(parents=True, exist_ok=True)
    return env


class Stand:
    def __init__(self, kit: Kit, box: Path, name: str, runner: str = "3.2.0", build: Callable[[Path, Path, str], None] = project):
        self.kit, self.runner, self.major = kit, runner, int(runner[0])
        self.box = box / name
        self.ws, self.ctl, self.home = self.box / "проект", self.box / "ctl", self.box / "home"
        for d in (self.ws, self.ctl, self.home, self.box / "user/User", self.box / "exts"):
            d.mkdir(parents=True)
        build(self.ws, self.ctl, runner)
        self.ext = prepared(kit.ext, self.box / "extension")
        settings = {f"{ID}components.path.metadataJar": str(kit.jar), f"{ID}components.path.java": str(kit.java), f"{ID}components.path.oscript": str(kit.oscript), f"{ID}notifications.sound": False,
                         f"{ID}holidayGreeting.enabled": False, "git.enabled": False, "extensions.autoUpdate": False, "extensions.autoCheckUpdates": False, "update.mode": "none", "telemetry.telemetryLevel": "off",
                         "workbench.startupEditor": "none", "security.workspace.trust.enabled": False, **{f"{ID}components.autoload.{k}": False for k in ("adapter", "metadataJar", "java", "ovm", "allure")}}
        # установленные 1С и EDT стенду не нужны: команды не должны их запускать
        settings |= {f"{ID}platform.path": str(self.box / "1cv8"), f"{ID}edt.path": str(self.box / "edt")}
        write(self.box / "user/User/settings.json", json.dumps(settings, ensure_ascii=False))
        self.key, self.n, self.sock, self.proc = secrets.token_hex(16), 0, None, None
        self.end, self.read = time.monotonic() + LIMIT, 0
        self.record: dict[str, Any] = {}
        try:
            self.start()
        except Exception as e:  # noqa: BLE001
            raise SystemExit(f"Расширение не включилось: {e}") from e
        finally:
            if not self.record:
                self.close()

    # ─────────────── редактор ───────────────

    def start(self) -> None:
        port = self.box / "port"
        port.unlink(missing_ok=True)
        tmp = self.box / "tmp"
        tmp.mkdir(exist_ok=True)
        env = private(self.home) | {"TMPDIR": str(tmp), "TEMP": str(tmp), "TMP": str(tmp), "PTMAP_PORT": str(port), "PTMAP_KEY": self.key, "VSCODE_CLI": "1", "PYTHONIOENCODING": "utf-8"}
        if sys.platform == "linux":
            env |= {"LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "PATH": f"{self.kit.oscript.parent}:/usr/local/bin:/usr/bin:/bin", "SHELL": "/bin/bash"}
        cmd = [str(self.kit.editor), "--no-sandbox", "--disable-gpu", "--user-data-dir", str(self.box / "user"), "--extensions-dir", str(self.box / "exts"), "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes",
               "--disable-updates", "--disable-telemetry", "--new-window", f"--extensionDevelopmentPath={HERE / 'js'}", f"--extensionDevelopmentPath={self.ext}", str(self.ws)]
        if sys.platform == "linux" and not os.environ.get("DISPLAY"):
            if not shutil.which("xvfb-run"):
                raise SystemExit("Нет экрана: установите xvfb или запустите сканер в графическом сеансе.")
            cmd = ["xvfb-run", "-a", *cmd]
        self.proc = subprocess.Popen(cmd, env=env, cwd=self.box, stdin=subprocess.DEVNULL, stdout=open(self.box / "editor.log", "wb"), stderr=subprocess.STDOUT, start_new_session=not WIN)
        end = time.monotonic() + 90
        while not port.is_file():
            if time.monotonic() > end or self.proc.poll() is not None:
                raise SystemExit("Редактор не запустился. Журнал: " + (self.box / "editor.log").read_text(encoding="utf-8", errors="replace")[-900:])
            time.sleep(0.1)
        self.sock = socket.create_connection(("127.0.0.1", int(port.read_text())), 15)
        self.file = self.sock.makefile("r", encoding="utf-8")
        self.record = self.js("const x = vscode.extensions.getExtension('yellow-hammer.1c-platform-tools'); const api = await x.activate(); const id = await api?.getMcpWindow?.();"
                              "const f = require('path').join(require('os').homedir(), '.1c-platform-tools', 'windows', id + '.json'); for (let i = 0; i < 50 && !require('fs').existsSync(f); i++) await new Promise((r) => setTimeout(r, 100));"
                              "return JSON.parse(require('fs').readFileSync(f, 'utf8'))", timeout=60)

    def close(self) -> None:
        if self.sock:
            self.sock.close()
        if self.proc and WIN:
            if self.proc.poll() is None:
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(self.proc.pid)], capture_output=True)
        elif self.proc:   # вся группа: у закрытого редактора могли остаться дочерние процессы
            for s in (signal.SIGTERM, signal.SIGKILL):
                try:
                    os.killpg(self.proc.pid, s)
                    self.proc.wait(4)
                except (ProcessLookupError, PermissionError, subprocess.TimeoutExpired):
                    continue
        self.sock = self.proc = None

    # ─────────────── связь ───────────────

    def js(self, code: str, arg: Any = None, timeout: float = 60) -> Any:
        """Выполнить код в редакторе."""
        if time.monotonic() > self.end:
            raise SystemExit(f"Стенд не уложился в {LIMIT} с: расширение не отвечает или отвечает слишком долго.")
        self.n += 1
        me = self.n
        self.sock.settimeout(timeout)
        self.sock.sendall((json.dumps({"id": me, "key": self.key, "code": code, "arg": arg}) + "\n").encode())
        while True:
            line = self.file.readline() if not self.sock.gettimeout() else self._line(timeout)
            m = json.loads(line)
            if m["id"] == me:
                break
        if not m["ok"]:
            raise RuntimeError(m["error"][:1500])
        return m.get("value")

    def _line(self, timeout: float) -> str:
        try:
            line = self.file.readline()
        except (TimeoutError, OSError) as e:   # после таймаута поток чтения не годится: соединяемся заново
            self.sock.close()
            self.sock = socket.create_connection(("127.0.0.1", int((self.box / "port").read_text())), 15)
            self.file = self.sock.makefile("r", encoding="utf-8")
            raise TimeoutError(f"нет ответа {timeout} с") from e
        if not line:
            raise RuntimeError("редактор закрыл соединение")
        return line

    def cmd(self, id: str, *args: Any, answers: list[dict[str, Any]] | None = None, timeout: float = 60) -> Any:
        """Команда так, как её вызывает человек: на вопросы отвечают по сценарию, остальные окна закрывают."""
        return self.js("map.nobody = false; map.answers = arg.answers; map.ui.length = 0; return await vscode.commands.executeCommand(arg.id, ...arg.args)", {"id": ID + id, "args": list(args), "answers": answers or []}, timeout)

    def raw(self, method: str, params: Any = None, timeout: float = 30, token: str | None = None) -> dict[str, Any]:
        return self.js("return await map.channel(arg.path, arg.m)", {"path": self.record["pipe"], "m": {"id": "1", "method": method, "params": params, "token": self.record["token"] if token is None else token}}, timeout)

    def agent(self, id: str, opts: dict[str, Any] | None = None, wait: bool = True, project: str | None = None, timeout: float = 60) -> dict[str, Any]:
        """Команда так, как её вызывает агент: через канал окна, у экрана никого нет. Ответ: исход команды либо отказ канала."""
        self.js("map.nobody = true; map.answers = []; map.ui.length = 0")
        p: dict[str, Any] = {"commandId": ID + id, "args": [{"wait": wait, **(opts or {})}]}
        if project is not None:
            p["projectPath"] = project
        got = self.js("return await map.ask(arg.path, arg.m, arg.limit)", {"path": self.record["pipe"], "m": {"id": "1", "method": "executeCommand", "params": p, "token": self.record["token"]}, "limit": timeout * 1000}, timeout + 20)
        if "r" not in got:
            return {"hang": True, "ui": self.ui()}
        r = got["r"]
        if "error" in r:
            return {"refused": r["error"]}
        out = r["result"].get("commandResult")
        return out if isinstance(out, dict) else {"nothing": True, "value": out}

    def ui(self) -> list[dict[str, Any]]:
        return self.js("return map.ui")

    def tree(self, id: str, depth: int = 9) -> list[dict[str, Any]]:
        return self.js("return await map.walk(arg.id, arg.depth)", {"id": f"1c-platform-tools-{id}", "depth": depth}, 90)

    # ─────────────── подмена программ ───────────────

    def plan(self, **tools: dict[str, Any]) -> None:
        """Как отвечать программам: vrunner={'': {...}}: любой команде, {'cf load': {...}}: той, где есть эти слова."""
        write(self.ctl / "plan.json", json.dumps(tools, ensure_ascii=False))

    def calls(self, tool: str = "vrunner") -> list[dict[str, Any]]:
        """Запуски с прошлого вопроса."""
        f = self.ctl / "calls.jsonl"
        if not f.is_file():
            return []
        with open(f, "rb") as r:   # не удаляем: запись могла прийти между чтением и удалением
            r.seek(self.read)
            new = r.read()
        new = new[:new.rfind(b"\n") + 1]
        self.read += len(new)
        return [c for c in map(json.loads, new.decode("utf-8").splitlines()) if c["tool"] == tool]
