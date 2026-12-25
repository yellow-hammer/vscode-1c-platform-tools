"""Выпуски расширения и всё, на чём их прогоняют: редактор, OneScript, Java, md-sparrow. Скачивается с GitHub в папку cache."""

from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Callable

REPO = "https://github.com/yellow-hammer/vscode-1c-platform-tools"
MCP_REPO = "https://github.com/yellow-hammer/mcp-1c-platform-tools"
# Стенд одинаковый для всех версий расширения: иначе разница была бы не в нём.
EDITOR, ONESCRIPT, JAVA, SPARROW, MCP = "1.143.17232", "2.2.0", "25.0.5.1+2", "0.8.0", "0.5.3"
# Программы, которые запускает CI. Для остальных систем сумма берётся из API выпуска.
SUMS = {
    "VSCodium-linux-x64-1.143.17232.tar.gz": "ca1895aa040bd91a09c709d79eac7862d8c1aa0237fdc25b503deeb8bcd87efd",
    "OneScript-2.2.0-linux-x64.zip": "3b3b0a96e141d6758b74cbf492d5e5c11823bfd92318caff1aaa19bd500f1df7",
    "OpenJDK25U-jre_x64_linux_hotspot_25.0.5.1_2.tar.gz": "2edef9e4f81ec5ee426d023336d4cfbd7b4644e99884e7a73a6a867b70b17acf",
    "md-sparrow-0.8.0-all.jar": "3754fb41da1637de8468cc353c8e9fab9f22fe1c9144047191c555ca00a753a2",
    "mcp-1c-platform-tools-0.5.3.vsix": "6a832805e6c690d1e5c80fbe431ddd42cd483d89e7364cba9cc219d9e7776196",
}
WIN, MAC = os.name == "nt", sys.platform == "darwin"
ARM = platform.machine().lower() in ("arm64", "aarch64")


class Unavailable(Exception):
    """Не скачалось или скачалось не то: о самом расширении это ничего не говорит."""


class Missing(Unavailable):
    """Такого выпуска или файла на GitHub нет: повторять бесполезно."""


def patient(what: str, f: Callable[[], Any], pauses: tuple[int, ...] = (5, 20)) -> Any:
    """Сеть подводит чаще, чем расширение: прежде чем сдаться, пробуем ещё."""
    for pause in (*pauses, None):
        try:
            return f()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise Missing(f"{what}: нет на GitHub") from e
            error: Exception = e
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as e:
            error = e
        if pause is None:
            raise Unavailable(f"{what}: {error}") from error
        time.sleep(pause)


def tags(repo: str = REPO) -> list[str]:
    """Выпуски от нового к старому."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")} | {"GIT_TERMINAL_PROMPT": "0"}
    out = patient("Список выпусков не получен", lambda: subprocess.run(["git", "ls-remote", "--tags", repo], capture_output=True, timeout=120, env=env, check=True).stdout.decode())
    found = set(re.findall(r"refs/tags/v(\d+\.\d+\.\d+)$", out, re.M))
    return sorted(found, key=number, reverse=True)


def number(v: str) -> tuple[int, ...]:
    return tuple(map(int, re.findall(r"\d+", v)[:3]))


def previous(version: str) -> list[str]:
    """Выпуски старше указанного, от нового к старому."""
    return [v for v in tags() if number(v) < number(version)]


def packed(vsix: Path) -> str:
    """Версия, с которой собрано расширение."""
    if vsix.is_dir():
        return json.loads((vsix / "package.json").read_text(encoding="utf-8"))["version"]
    with zipfile.ZipFile(vsix) as z:
        return json.loads(z.read("extension/package.json"))["version"]


def expected(url: str) -> str:
    """SHA-256 файла выпуска GitHub."""
    name = url.rsplit("/", 1)[-1]
    if name in SUMS:
        return SUMS[name]
    owner, repo, tag = re.match(r"https://github\.com/([^/]+)/([^/]+)/releases/download/([^/]+)/", url).groups()
    request = urllib.request.Request(f"https://api.github.com/repos/{owner}/{repo}/releases/tags/{tag}", headers={"User-Agent": "ptmap"})
    if os.environ.get("GITHUB_TOKEN"):
        request.add_unredirected_header("Authorization", f"Bearer {os.environ['GITHUB_TOKEN']}")

    def ask() -> list[str]:
        with urllib.request.urlopen(request, timeout=60) as r:
            return [str(a.get("digest") or "") for a in json.load(r)["assets"] if a["name"] == name]
    found = patient(f"Контрольная сумма {name} не получена", ask)
    if not found or not found[0].startswith("sha256:"):
        raise Missing(f"У {name} нет файла или контрольной суммы в выпуске.")
    return found[0].removeprefix("sha256:")


def fetch(url: str, to: Path) -> Path:
    if to.is_file():
        return to
    want = expected(url)
    print(f"  скачиваю {url.rsplit('/', 1)[-1]}", flush=True)
    to.parent.mkdir(parents=True, exist_ok=True)
    tmp = to.with_name(to.name + ".part")

    def load() -> None:
        got = hashlib.sha256()
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "ptmap"}), timeout=60) as r, open(tmp, "wb") as f:
            while block := r.read(1 << 20):
                got.update(block)
                f.write(block)
        if got.hexdigest() != want:
            tmp.unlink()
            raise ValueError(f"контрольная сумма не совпала: {got.hexdigest()}, в выпуске {want}")
    patient(f"Не скачалось {url}", load)
    tmp.replace(to)
    return to


def unpack(archive: Path, to: Path) -> Path:
    """Распаковать один раз. На macOS через ditto: в архиве редактора есть ссылки и права."""
    if to.is_dir():
        return to
    tmp = to.with_name(to.name + ".part")
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    if archive.name.endswith(".tar.gz"):
        with tarfile.open(archive) as t:
            t.extractall(tmp, filter="tar") if sys.version_info >= (3, 12) else t.extractall(tmp)
    elif MAC:
        subprocess.run(["ditto", "-xk", str(archive), str(tmp)], check=True)
    else:
        with zipfile.ZipFile(archive) as z:
            z.extractall(tmp)
    tmp.replace(to)
    return to


def install(url: str, name: str, cache: Path, folder: str) -> Path:
    """Скачать и распаковать один раз; сам архив потом не нужен."""
    to = cache / folder
    if not to.is_dir():
        archive = fetch(url, cache / name)
        unpack(archive, to)
        archive.unlink()
    return to


def editor(cache: Path, own: Path | None = None) -> Path:
    if own:
        return own
    arch = "arm64" if ARM else "x64"
    name = f"VSCodium-win32-{arch}-{EDITOR}.zip" if WIN else f"VSCodium-darwin-{arch}-{EDITOR}.zip" if MAC else f"VSCodium-linux-{arch}-{EDITOR}.tar.gz"
    root = install(f"https://github.com/VSCodium/vscodium/releases/download/{EDITOR}/{name}", name, cache, f"editor-{EDITOR}")
    if MAC:
        return next((root / "VSCodium.app/Contents/MacOS").iterdir())
    return root / ("VSCodium.exe" if WIN else "codium")


def onescript(cache: Path) -> Path:
    name = f"OneScript-{ONESCRIPT}-{'win' if WIN else 'osx' if MAC else 'linux'}-x64.zip"
    root = install(f"https://github.com/EvilBeaver/OneScript/releases/download/v{ONESCRIPT}/{name}", name, cache, f"onescript-{ONESCRIPT}")
    exe = root / "bin" / ("oscript.exe" if WIN else "oscript")
    if not WIN:
        for f in (exe, exe.with_name("opm")):
            if f.is_file():
                f.chmod(0o755)
    return exe


def java(cache: Path, own: Path | None = None) -> Path:
    if own:
        return own
    os_, ext = ("windows", "zip") if WIN else ("mac", "tar.gz") if MAC else ("linux", "tar.gz")
    name = f"OpenJDK25U-jre_{'aarch64' if ARM else 'x64'}_{os_}_hotspot_{JAVA.replace('+', '_')}.{ext}"
    root = install(f"https://github.com/adoptium/temurin25-binaries/releases/download/jdk-{JAVA.replace('+', '%2B')}/{name}", name, cache, f"java-{JAVA.split('+')[0]}")
    return next(p for p in root.rglob("java.exe" if WIN else "java") if p.parent.name == "bin")


def sparrow(cache: Path, version: str = SPARROW) -> Path:
    name = f"md-sparrow-{version}-all.jar"
    return fetch(f"https://github.com/yellow-hammer/md-sparrow/releases/download/v{version}/{name}", cache / name)


def mcp_server(cache: Path) -> Path:
    name = f"mcp-1c-platform-tools-{MCP}.vsix"
    return install(f"{MCP_REPO}/releases/download/v{MCP}/{name}", name, cache, f"mcp-{MCP}") / "extension"


def extension(version: str, cache: Path, vsix: Path | None = None) -> Path:
    """Распакованное расширение, в котором точка входа заменена на прослойку js/shim.js. Код самого расширения не меняется."""
    if vsix and vsix.is_dir():
        src = vsix
    else:
        name = f"1c-platform-tools-{version}.vsix"
        if vsix:   # своя сборка под тем же именем могла измениться
            shutil.rmtree(cache / "vsix-own", ignore_errors=True)
            src = unpack(vsix, cache / "vsix-own") / "extension"
        else:
            src = install(f"{REPO}/releases/download/v{version}/{name}", name, cache, f"vsix-{version}") / "extension"
    return src


def prepared(src: Path, to: Path) -> Path:
    """Копия расширения для запуска. Каталог resources и прочее берутся как есть."""
    skip = shutil.ignore_patterns("node_modules", ".git", "src", "docs", "*.map")
    extra = {"tests", ".vscode-test", "coverage"}   # --vsix может быть папкой репозитория
    shutil.copytree(src, to, ignore=lambda d, names: skip(d, names) | (extra & set(names) if Path(d) == src else set()))
    shutil.copyfile(Path(__file__).parent / "js/shim.js", to / "map-shim.js")
    p = to / "package.json"
    m = json.loads(p.read_text(encoding="utf-8"))
    m["main"] = "./map-shim.js"
    p.write_text(json.dumps(m, ensure_ascii=False), encoding="utf-8")
    return to


class Tools:
    """Программы стенда, общие для всех версий расширения."""

    def __init__(self, cache: Path, own_editor: Path | None = None, own_java: Path | None = None):
        self.editor, self.oscript, self.java, self.jar, self.mcp = editor(cache, own_editor), onescript(cache), java(cache, own_java), sparrow(cache), mcp_server(cache)


class Kit:
    """Всё, что нужно для запуска одной версии."""

    def __init__(self, version: str, cache: Path, tools: Tools, vsix: Path | None = None):
        self.version, self.ext = version, extension(version, cache, vsix)
        self.editor, self.oscript, self.java, self.jar, self.mcp = tools.editor, tools.oscript, tools.java, tools.jar, tools.mcp
        self.manifest = json.loads((self.ext / "package.json").read_text(encoding="utf-8"))
