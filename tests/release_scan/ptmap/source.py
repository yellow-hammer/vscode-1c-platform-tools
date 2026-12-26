"""Где в исходниках расширения живёт каждая команда: для столбца «Код» на карте."""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

from .release import REPO
from .units import table_of


def get(version: str, cache: Path) -> Path | None:
    to = cache / f"source-{version}"
    if not (to / "package.json").is_file():
        shutil.rmtree(to, ignore_errors=True)
        try:
            subprocess.run(["git", "-c", "core.longpaths=true", "clone", "-q", "--depth", "1", "-b", f"v{version}", REPO, str(to)], capture_output=True, timeout=300, check=True)
        except (OSError, subprocess.SubprocessError):
            return None
    return to


def run(src: Path | None) -> dict[str, Any]:
    if not src or not (src / "src").is_dir():
        return {"tools": {}}
    files = {p.relative_to(src).as_posix(): p.read_text(encoding="utf-8", errors="replace") for p in (src / "src").rglob("*.ts") if "/test/" not in p.as_posix()}
    tests = "\n".join(p.read_text(encoding="utf-8", errors="replace") for p in (src / "src/test").rglob("*.ts")) if (src / "src/test").is_dir() else ""
    docs = {p.name: p.read_text(encoding="utf-8", errors="replace") for p in (src / "docs").glob("*.md")}
    methods: dict[str, tuple[str, int]] = {}
    for f, t in files.items():
        if f.startswith("src/commands/"):
            for m in re.finditer(r"^\t(?:public |private |protected )?async (\w+)\(", t, re.M):
                methods.setdefault(f"{Path(f).stem.removesuffix('Commands')}.{m[1]}", (f, t.count("\n", 0, m.start()) + 1))
    out: dict[str, Any] = {}
    for f, t in files.items():
        for m in re.finditer(r"register\w*\w*Command\w*\(\s*'1c-platform-tools\.([\w.]+)'", t):
            name, line = m[1], t.count("\n", 0, m.start()) + 1
            chain = [{"file": f, "line": line, "end": line + 3, "name": "регистрация", "depth": 0}]
            body = re.search(r"commands\.(\w+)\.(\w+)\(", t[m.end():m.end() + 260])
            at = body and next((v for k, v in methods.items() if k.split(".")[1] == body[2] and k.split(".")[0].lower().startswith(body[1][:6].lower())), None)
            if at:
                chain.append({"file": at[0], "line": at[1], "end": at[1] + 60, "name": body[2], "depth": 1})
            out.setdefault(name, {"handler": {"file": chain[-1]["file"], "line": chain[-1]["line"]}, "chain": chain, "params": {}, "tables": {table_of(name): {"at": f"{chain[-1]['file']}:{chain[-1]['line']}"}},
                                  "tests": tests.count(f"1c-platform-tools.{name}'"), "docs": [d for d, x in docs.items() if name in x]})
    return {"tools": out}
