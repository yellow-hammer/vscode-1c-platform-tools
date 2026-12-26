"""Дерево метаданных: всё ли, что есть в выгрузке, показано, и открывается ли то, на что щёлкают."""

from __future__ import annotations

import re
import time
from typing import Any

from .lab import Lab
from .stand import ID, Stand
from .truth import Dump

# Вид части объекта → как она отмечена в дереве.
PART = {"Attribute": "attribute", "TabularSection": "tabularSection", "Form": "form", "Command": "command", "Template": "template", "Dimension": "dimension", "Resource": "resource", "EnumValue": "value", "Column": "column",
        "AddressingAttribute": "addressingAttribute", "AccountingFlag": "accountingFlag", "ExtDimensionAccountingFlag": "extDimensionAccountingFlag", "Recalculation": "recalculation", "Operation": "operation", "URLTemplate": "urlTemplate",
        "IntegrationServiceChannel": "channel", "Table": "table", "Cube": "cube", "Function": "function"}
PART_RU = {"Attribute": "реквизит", "TabularSection": "табличная часть", "Form": "форма", "Command": "команда", "Template": "макет", "Dimension": "измерение", "Resource": "ресурс", "EnumValue": "значение перечисления", "Column": "графа",
           "AddressingAttribute": "реквизит адресации", "AccountingFlag": "признак учёта", "ExtDimensionAccountingFlag": "признак учёта субконто", "Recalculation": "перерасчёт", "Operation": "операция", "URLTemplate": "шаблон URL",
           "IntegrationServiceChannel": "канал", "Table": "таблица", "Cube": "куб", "Function": "функция", "Method": "метод", "Parameter": "параметр", "Field": "поле", "Subsystem": "вложенная подсистема"}
OPEN = {"ObjectModule": "metadata.openObjectModule", "ManagerModule": "metadata.openManagerModule", "RecordSetModule": "metadata.openRecordSetModule", "ValueManagerModule": "metadata.openValueManagerModule", "CommandModule": "metadata.openModule",
        "ManagedApplicationModule": "metadata.openApplicationModule", "OrdinaryApplicationModule": "metadata.openApplicationModule", "SessionModule": "metadata.openSessionModule", "ExternalConnectionModule": "metadata.openExternalConnectionModule"}


def nested(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Строки дерева с путём от корня."""
    path: list[dict[str, Any]] = []
    for r in rows:
        path = path[:r["d"]] + [r]
        r["path"] = [x["l"] for x in path]
        r["up"] = path[:-1]
    return rows


def ready(s: Stand, least: int = 100) -> list[dict[str, Any]]:
    """Дерево читается в фоне: ждём, пока появится."""
    rows: list[dict[str, Any]] = []
    for _ in range(60):
        rows = s.tree("metadata-tree")
        if len(rows) >= least:
            break
        time.sleep(0.5)
    return rows


def objects(lab: Lab, s: Stand) -> None:
    rows = nested(ready(s))
    s.rows = rows
    lab.add("tree.read", "Дерево метаданных прочитано", len(rows) > 300, tool="metadata.refresh", area="index", sev="crit", cause="tree-dead", expected="больше 300 узлов", actual=len(rows))
    roots = [r["l"] for r in rows if r["d"] == 0]
    want = ["Основная конфигурация", "Доработки", "Исправления", "Загрузка", "Продажи"]
    lab.add("tree.roots", "Показаны конфигурация, расширения, обработка и отчёт", set(want) <= {r["l"] for r in rows if r["d"] < 2}, tool="metadata.refresh", area="index", sev="crit", cause="tree-roots", expected=want, actual=roots)
    for root, folder in (("Основная конфигурация", "src/cf"), ("Доработки", "src/cfe/Доработки")):
        d = Dump(s.ws / folder, "x")
        mine = [r for r in rows if r["path"][0] == root]
        files = {r["uri"].replace("\\", "/").rsplit("проект/", 1)[-1]: r for r in mine if r.get("uri")}
        for o in d.objects:
            r = files.get(f"{folder}/{o.file}")
            at = o.address[2:]
            lab.add(f"tree.{folder}.{at}", f"Дерево: {at} показан", bool(r) and r["l"] == o.name, tool="metadata.refresh", area="index", sev="crit", cause="tree-object", table=o.kind, expected=o.name, actual=r and r["l"] or "узла нет")
            if not r:
                continue
            below = [x for x in mine if r in x["up"]]
            parts(lab, folder, at, o, below)


def parts(lab: Lab, folder: str, at: str, o: Any, below: list[dict[str, Any]]) -> None:
    kinds: dict[str, list[str]] = {}
    for c in o.children():
        kinds.setdefault(c.kind, []).append(c.name)
    for k, names in kinds.items():
        got = [x["l"] for x in below if x["ctx"].startswith(f"metadataChild_{PART.get(k, k)}")] if k != "Subsystem" else [x["l"] for x in below]
        lab.add(f"tree.{folder}.{at}.{k}", f"Дерево: {at}: части вида «{PART_RU.get(k, k)}»", set(names) <= set(got), tool="metadata.refresh", area="index", cause=f"tree-part-{k}", table=o.kind, expected=names, actual=got or "не показаны")
        label = next((x["l"] for x in below if re.search(r"\((\d+)\)$", x["l"]) and any(y["up"][-1] is x and y["l"] in names and y["ctx"].startswith(f"metadataChild_{PART.get(k, k)}") for y in below)), None)
        if label:
            lab.add(f"tree.{folder}.{at}.{k}.count", f"Дерево: {at}: число в заголовке раздела верное", label.endswith(f"({len(names)})"), tool="metadata.refresh", area="index", sev="minor", cause="tree-count", table=o.kind, expected=len(names), actual=label)
        for c in o.children():
            deep = [g.name for g in c.children()] if c.kind == k else []
            if deep:
                gk = c.children()[0].kind
                sub = [x["l"] for x in below if any(u["l"] == c.name for u in x["up"])]
                lab.add(f"tree.{folder}.{at}.{k}.{c.name}.{gk}", f"Дерево: {at}, {PART_RU.get(k, k)} {c.name}: части вида «{PART_RU.get(gk, gk)}»", set(deep) <= set(sub), tool="metadata.refresh", area="index", cause=f"tree-deep-{gk if k != 'TabularSection' else 'TabularAttribute'}", table=o.kind,
                        expected=deep, actual=sub or "не показаны")


def modules(lab: Lab, s: Stand) -> None:
    """Каждый модуль выгрузки открывается из дерева."""
    rows, root = s.rows, "Основная конфигурация"
    for f in sorted((s.ws / "src/cf").rglob("*.bsl")):
        rel = f.relative_to(s.ws / "src/cf").as_posix()
        p = rel.split("/")
        stem = f.stem
        if p[0] == "Ext":
            node = next(r for r in rows if r["path"] == [root])
            cmd = OPEN[stem]
        else:
            uri = f"src/cf/{p[0]}/{p[1]}.xml"
            node = next((r for r in rows if (r.get("uri") or "").replace("\\", "/").endswith(uri)), None)
            cmd = OPEN.get(stem, "metadata.openModule")
            for folder, part in (("Forms", "form"), ("Commands", "command")):
                if folder in p:
                    name = p[p.index(folder) + 1]
                    node = next((r for r in rows if node in r["up"] and r["l"] == name and r["ctx"].startswith(f"metadataChild_{part}")), None)
            if stem == "Module" and ("Forms" in p or p[0] == "CommonForms"):
                cmd = "metadata.openFormModule"
        if not node:
            lab.add(f"open.{rel}", f"Открыть модуль {rel}", None, tool=cmd, expected="узел дерева", actual="узла нет")
            continue
        s.js("map.nobody = false; map.answers = []; map.ui.length = 0; await vscode.commands.executeCommand('workbench.action.closeAllEditors'); await vscode.commands.executeCommand(arg.id, map.nodes[arg.n]);", {"id": ID + cmd, "n": node["n"]})
        got = s.js("for (let i = 0; i < 20 && !vscode.window.activeTextEditor; i++) await new Promise((r) => setTimeout(r, 50)); return vscode.window.activeTextEditor?.document.uri.fsPath") or ""
        ok = got.replace("\\", "/").endswith("src/cf/" + rel)
        shown = visible(s, cmd, node["ctx"])
        lab.add(f"open.{rel}", f"Модуль {rel} открывается из дерева", ok, tool=cmd, area="index", cause="open-module", table=p[0], call={"command": ID + cmd, "узел": " / ".join(node["path"])}, expected=rel, actual=got or [u["text"] for u in s.ui()] or "ничего не открылось")
        lab.add(f"menu.{rel}", f"У узла есть пункт, который открывает {rel}", shown, tool=cmd, area="index", cause="open-menu", table=p[0], expected=f"{cmd} в меню узла", actual=f"contextValue: {node['ctx']}")


def visible(s: Stand, cmd: str, ctx: str) -> bool:
    """Есть ли команда в меню узла с таким contextValue."""
    for m in s.kit.manifest["contributes"]["menus"].get("view/item/context", []):
        if m["command" if "command" in m else "submenu"] != ID + cmd:
            continue
        ok = True
        for t in re.split(r"\s*&&\s*", re.sub(r"\([^()]*\|\|[^()]*\)", "true", m.get("when", ""))):
            x = re.match(r"(!?)viewItem\s*(=~|==)\s*(.+)", t.strip())
            if not x:
                continue
            hit = bool(re.search(x[3].strip().strip("/").replace("\\/", "/"), ctx)) if x[2] == "=~" else ctx == x[3].strip().strip("'\"")
            ok &= hit != bool(x[1])
        if ok:
            return True
    return False
