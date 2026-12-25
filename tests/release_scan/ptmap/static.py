"""Объявления: команды, меню, сочетания клавиш, настройки, документация и навыки сходятся между собой и с кодом."""

from __future__ import annotations

import json
import re
from typing import Any

from .lab import Lab
from .stand import ID, Stand


def manifest(lab: Lab, s: Stand) -> None:
    c, bundle = s.kit.manifest["contributes"], (s.kit.ext / "out/extension.js").read_text(encoding="utf-8", errors="replace")
    declared = {x["command"]: x for x in c["commands"]}
    live = set(s.js("return (await vscode.commands.getCommands(true)).filter((x) => x.startsWith('1c-platform-tools.'))"))
    for i, x in declared.items():
        short = i.removeprefix(ID)
        lab.add(f"command.{short}", f"Команда {short} зарегистрирована", i in live, tool=short, area="contract", sev="crit", cause="command-dead", expected="есть обработчик", actual=f"{x['title']}: объявлена, но не зарегистрирована")
    used: dict[str, list[str]] = {}
    for menu, items in c["menus"].items():
        for m in items:
            if "command" in m:
                used.setdefault(m["command"], []).append(f"меню {menu}")
    for k in c.get("keybindings", []):
        used.setdefault(k["command"], []).append(f"клавиши {k['key']}")
    for w in c.get("viewsWelcome", []):
        for m in re.findall(r"command:([\w.-]+)", w["contents"]):
            used.setdefault(m, []).append(f"приветствие {w['view']}")
    for w in c.get("walkthroughs", []):
        for st in w["steps"]:
            for m in re.findall(r"command:([\w.-]+)", json.dumps(st, ensure_ascii=False)):
                used.setdefault(m, []).append(f"знакомство {st['id']}")
    for i, where in used.items():
        if i.startswith(ID):
            lab.add(f"used.{i.removeprefix(ID)}", f"Команда {i.removeprefix(ID)} из меню или подсказки существует", i in live, tool=i.removeprefix(ID), area="contract", sev="crit", cause="command-missing", expected="команда зарегистрирована", actual=where)
            if where[0].startswith("меню"):
                lab.add(f"titled.{i.removeprefix(ID)}", f"У команды {i.removeprefix(ID)} в меню есть подпись", i in declared, tool=i.removeprefix(ID), area="contract", cause="command-missing", expected="объявлена в contributes.commands", actual=where)
    icons = {m for x in declared.values() for m in ([x["icon"]] if isinstance(x.get("icon"), str) else list((x.get("icon") or {}).values()))}
    lost = [i for i in icons if not i.startswith("$(") and not (s.kit.ext / i).is_file()]
    lab.add("icons", "Файлы значков команд есть в пакете", not lost, tool="", area="contract", sev="minor", cause="package-files", expected="все файлы", actual=lost)
    views = {v["id"] for g in c["views"].values() for v in g}
    dead = [v for v in views if v not in set(s.js("return [...Object.keys(map.trees), ...Object.keys(map.views)]"))]
    lab.add("views", "У каждой панели есть поставщик данных", not dead, tool="", area="contract", sev="crit", cause="view-dead", expected="все панели", actual=dead)
    for group in c["configuration"]:
        for key, spec in group["properties"].items():
            short = key.removeprefix(ID)
            parts = short.split(".")
            tails = [".".join(parts[n:]) for n in range(len(parts))][:3]
            seen = any(re.search(rf"[\"'`.]{re.escape(t)}[\"'`]", bundle) for t in tails if t.count(".") or len(tails) == 1 or len(t) > 6)
            lab.add(f"setting.{short}", f"Настройка {short} используется кодом", seen, tool="", param=short, area="contract", cause="setting-dead", expected="ключ встречается в out/extension.js", actual="не встречается")
            lab.add(f"setting.{short}.about", f"У настройки {short} есть описание и значение по умолчанию", bool(spec.get("markdownDescription") or spec.get("description")) and "default" in spec, tool="", param=short, area="contract", sev="minor", cause="setting-about", expected="description и default", actual=spec)
            d, e = spec.get("default"), spec.get("enum")
            lab.add(f"setting.{short}.default", f"Значение по умолчанию {short} допустимо", (e is None or d in e) and right(d, spec.get("type")), tool="", param=short, area="contract", cause="setting-default", expected=e or spec.get("type"), actual=d)


def right(v: Any, t: Any) -> bool:
    kinds = {"string": str, "boolean": bool, "number": (int, float), "integer": int, "array": list, "object": dict, "null": type(None)}
    return any(isinstance(v, kinds[x]) and not (x in ("number", "integer") and isinstance(v, bool)) for x in (t if isinstance(t, list) else [t]) if x in kinds)


def docs(lab: Lab, s: Stand) -> None:
    """Документация, навыки и схемы называют только то, что есть."""
    c = s.kit.manifest["contributes"]
    live = {x.removeprefix(ID) for x in s.js("return (await vscode.commands.getCommands(true)).filter((x) => x.startsWith('1c-platform-tools.'))")}
    keys = {k.removeprefix(ID) for g in c["configuration"] for k in g["properties"]}
    groups = {k.rsplit(".", n)[0] for k in keys for n in range(1, 4)}
    src = getattr(s.kit, "source", None)
    places = [*s.kit.ext.glob("resources/skills/**/*.md*"), *s.kit.ext.glob("resources/skills/**/*.mdc"), *s.kit.ext.glob("walkthrough/*.md"), *s.kit.ext.glob("readme.md")] + ([*src.glob("docs/*.md")] if src else [])
    for f in sorted(places):
        where = f.relative_to(src if src and src in f.parents else s.kit.ext).as_posix()
        text = f.read_text(encoding="utf-8", errors="replace")
        bad = []
        for m in re.finditer(r"(?<![\w/@-])1c-platform-tools\.([a-zA-Z][\w]*(?:\.[\w]+)*)(\.\*)?", text):
            name = m[1]
            if name.startswith("is") or name in live or name in keys or name in groups or m[2] and any(k.startswith(name + ".") for k in keys | live) or any(k.startswith(name + ".") for k in live):
                continue
            bad.append(f"{text.count(chr(10), 0, m.start()) + 1}: 1c-platform-tools.{name}")
        lab.add(f"docs.{where}", f"{where}: названные команды и настройки существуют", not bad, tool="", area="contract", cause="docs-names", at=f"{where}:{bad[0].split(':')[0]}" if bad and src and src in f.parents else None, expected="команда или настройка есть в этой версии", actual=bad)
    tools = getattr(s, "tools", None)
    if tools:
        have = {t["name"] for t in tools.values()}
        stems = {n.split("_")[0] for n in have}
        for f in sorted([*s.kit.ext.glob("resources/skills/**/*.md*"), *([*src.glob("docs/*.md")] if src else [])]):
            where = f.relative_to(src if src and src in f.parents else s.kit.ext).as_posix()
            bad = sorted({m for m in re.findall(r"`([a-z][a-zA-Z]*_[a-zA-Z_]+)`", f.read_text(encoding="utf-8", errors="replace")) if m.split("_")[0] in stems and m not in have})
            lab.add(f"docs.{where}.tools", f"{where}: названные инструменты агента существуют", not bad, tool="", area="contract", cause="docs-tools", expected="инструмент есть у MCP-сервера", actual=bad)


def skills(lab: Lab, s: Stand) -> None:
    """Схемы файлов автоматизации знают те же команды, что и канал агента."""
    for name in ("hooks", "pipelines"):
        f = s.kit.ext / f"resources/schemas/{name}.schema.json"
        if not f.is_file():
            continue
        found = set(re.findall(r'"1c-platform-tools\.([\w.]+)"', f.read_text(encoding="utf-8")))
        dead = sorted(found - {x.removeprefix(ID) for x in s.js("return (await vscode.commands.getCommands(true)).filter((x) => x.startsWith('1c-platform-tools.'))")})
        lab.add(f"schema.{name}", f"{name}.schema.json: предложенные команды существуют", not dead, tool="pipelines.run" if name == "pipelines" else "", area="contract", cause="schema-commands", expected="все команды зарегистрированы", actual=dead)
