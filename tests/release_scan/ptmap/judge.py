"""Верна ли строка запуска vrunner: сверка с описанием команд, снятым с исходников vanessa-runner 3.2.0 и 2.6.2."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

DATA = Path(__file__).resolve().parent / "data"


def _options(row: dict[str, str]) -> dict[str, dict[str, str]]:
    return {name: {"kind": kind} for kind in ("value", "array", "flag") for name in row.get(kind, "").split()}


def _load(n: int) -> dict[str, Any]:
    """В файле строка на команду: имена через пробел, ? после аргумента: необязательный, *: их может быть много."""
    d = json.loads((DATA / f"vrunner-{n}.json").read_text(encoding="utf-8"))
    args = lambda row: [{"name": x.rstrip("?*"), "required": "?" not in x, "many": x.endswith("*")} for x in row.get("args", "").split()]  # noqa: E731
    return {"root": _options(d["root"]), "commands": {c: {"options": _options(row), "args": args(row)} for c, row in d["commands"].items()}}


THREE, TWO = _load(3), _load(2)


def judge(argv: list[str], major: int) -> list[str]:
    """Замечания к строке запуска; пустой список: vrunner её примет."""
    return _three(argv) if major == 3 else _two(argv)


def _three(a: list[str]) -> list[str]:
    bad, i, c, node, pos = [], 0, "", None, []
    while i < len(a) and a[i].startswith("--settings"):
        i += 1 if "=" in a[i] else 2
    while i < len(a) and f"{c} {a[i]}".strip() in THREE["commands"]:
        c, i = f"{c} {a[i]}".strip(), i + 1
        node = THREE["commands"][c]
    if not node:
        return [f"нет такой команды: {' '.join(a[:3])}"]
    while i < len(a):
        t = a[i]
        if t.startswith("-") and len(t) > 1:
            if pos:
                bad.append(f"опция {t} после позиционного аргумента")
            name, eq, _ = t.lstrip("-").partition("=")
            o = node["options"].get(name)
            if not o:
                bad.append(f"у «{c}» нет опции {t}")
            if not eq and (o["kind"] != "flag" if o else i + 1 < len(a) and not a[i + 1].startswith("-")):
                i += 1
                if i >= len(a):
                    bad.append(f"у {t} нет значения")
                elif a[i].startswith("-"):
                    bad.append(f"значение {t} начинается с дефиса: {a[i]}")
        else:
            pos.append(t)
        i += 1
    return bad + _positional(node, pos)


def _two(a: list[str]) -> list[str]:
    node = TWO["commands"].get(a[0]) if a else None
    if not node:
        return [f"нет такой команды: {' '.join(a[:1])}"]
    known, bad, pos, i = {**TWO["root"], **node["options"]}, [], [], 1
    while i < len(a):
        t = a[i]
        if t.startswith("-") and len(t) > 1:
            o = known.get(t)
            if not o:
                bad.append(f"у «{a[0]}» нет опции {t}")
            if o["kind"] != "flag" if o else i + 1 < len(a) and not a[i + 1].startswith("-"):
                i += 1
                if i >= len(a):
                    bad.append(f"у {t} нет значения")
        else:
            pos.append(t)
        i += 1
    return bad + _positional(node, pos)


def _positional(node: dict, pos: list[str]) -> list[str]:
    need = [x for x in node["args"] if x["required"]]
    if len(pos) < len(need):
        return [f"не хватает аргумента {need[len(pos)]['name']}"]
    if len(pos) > len(node["args"]) and not any(x.get("many") for x in node["args"]):
        return [f"лишние аргументы: {pos[len(node['args']):]}"]
    return []
