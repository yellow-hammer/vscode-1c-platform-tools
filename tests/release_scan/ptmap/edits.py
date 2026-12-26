"""Правка метаданных из дерева. После каждой правки выгрузка проверяется независимо: ссылки, состав, имена файлов, uuid."""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

from .integrity import problems
from .lab import Lab
from .stand import ID, Stand
from .tree import PART, PART_RU, nested, ready
from .truth import FOLDER, RU, Dump, Node


class Files:
    """Снимок исходников: что изменилось и как вернуть."""

    def __init__(self, root: Path):
        self.root = root
        self.was = self.now()

    def now(self) -> dict[str, bytes]:
        return {p.relative_to(self.root).as_posix(): p.read_bytes() for p in self.root.rglob("*") if p.is_file()}

    def diff(self) -> tuple[dict[str, bytes], list[str], list[str], list[str]]:
        n = self.now()
        return n, sorted(set(n) - set(self.was)), sorted(set(self.was) - set(n)), sorted(k for k in n.keys() & self.was.keys() if n[k] != self.was[k])

    def restore(self) -> None:
        n, new, gone, changed = self.diff()
        for f in new:
            (self.root / f).unlink()
        for f in gone + changed:
            (self.root / f).parent.mkdir(parents=True, exist_ok=True)
            (self.root / f).write_bytes(self.was[f])
        for d in sorted((p for p in self.root.rglob("*") if p.is_dir()), key=lambda p: -len(p.parts)):
            if not any(d.iterdir()):
                d.rmdir()


def whole(files: dict[str, bytes]) -> set[str]:
    return problems({f"src/{k}": v for k, v in files.items()})


def node(rows: list[dict[str, Any]], file: str, *path: str) -> dict[str, Any] | None:
    """Узел объекта по файлу описания, дальше вниз по подписям (регулярные выражения)."""
    at = next((r for r in rows if (r.get("uri") or "").replace("\\", "/").endswith(f"/src/cf/{file}")), None)
    for p in path:
        at = at and next((r for r in rows if r["up"] and at in r["up"] and re.fullmatch(p, r["l"])), None)
    return at


class Bench:
    def __init__(self, lab: Lab, s: Stand):
        self.lab, self.s, self.files = lab, s, Files(s.ws / "src/cf")
        self.base = whole(self.files.was)
        self.rows = nested(ready(s))
        self.dirty = False

    def fresh(self) -> list[dict[str, Any]]:
        if self.dirty:
            self.s.js("await vscode.commands.executeCommand('1c-platform-tools.metadata.refresh')")
            self.rows, self.dirty = nested(ready(self.s)), False
        return self.rows

    def do(self, cmd: str, n: dict[str, Any], *answers: Any) -> dict[str, Any]:
        """Выполнить команду над узлом и описать последствия."""
        try:
            self.s.js("map.nobody = false; map.answers = arg.a; map.ui.length = 0; return await vscode.commands.executeCommand(arg.id, map.nodes[arg.n])", {"id": ID + cmd, "n": n["n"], "a": [{"value": a} for a in answers]}, 60)
        except RuntimeError as e:
            self.dirty = True
            return {"error": str(e), "ui": self.s.ui(), "broken": set(), "new": [], "gone": [], "changed": [], "now": self.files.was}
        now, new, gone, changed = self.files.diff()
        self.dirty |= bool(new or gone or changed)
        return {"ui": self.s.ui(), "now": now, "new": new, "gone": gone, "changed": changed, "broken": whole(now) - self.base}

    def undo(self) -> None:
        self.files.restore()


def told(r: dict[str, Any]) -> list[str]:
    return [u["text"][:300] for u in r["ui"] if u["kind"].startswith(("Information", "Warning", "Error", "InputError"))]


def after(r: dict[str, Any]) -> dict[str, Any]:
    return {"новые файлы": r["new"][:6], "удалены": r["gone"][:6], "изменены": r["changed"][:8], "сообщения": told(r), "нарушения": sorted(r["broken"])[:8]}


def bench(lab: Lab, s: Stand) -> Bench:
    if not getattr(s, "bench", None):
        s.bench = Bench(lab, s)
    return s.bench


def objects(lab: Lab, s: Stand) -> None:
    """Дублировать, переименовать и удалить по одному объекту каждого вида."""
    b = bench(lab, s)
    d = Dump(s.ws / "src/cf", "x")
    seen = set()
    for o in d.objects:
        if o.kind in seen:
            continue
        seen.add(o.kind)
        folder = FOLDER[o.kind]
        for op, cmd, title in (("copy", "metadata.duplicateObject", "дублировать"), ("rename", "metadata.renameObject", "переименовать"), ("delete", "metadata.deleteObject", "удалить")):
            n = node(b.fresh(), o.file)
            if not n:
                continue
            new = o.name + {"copy": "Копия", "rename": "Новое", "delete": ""}[op]
            r = b.do(cmd, n, "Удалить" if op == "delete" else new)
            cid, call = f"edit.{op}.{o.kind}", {"command": ID + cmd, "объект": f"{o.kind}.{o.name}", "ответ": "Удалить" if op == "delete" else new}
            un = any("недоступно" in t for t in told(r))
            done = f"{folder}/{new}.xml" in r["now"] if op != "delete" else f"{folder}/{o.name}.xml" not in r["now"]
            if un and not r["changed"]:
                lab.add(cid, f"{RU[o.kind]}: {title}", None, tool=cmd, area="write", table=o.kind, expected="объект", actual=told(r), note="Для этого вида действие не поддержано, расширение так и отвечает.")
                b.undo()
                continue
            lab.add(cid, f"{RU[o.kind]}: {title}: сделано", done, tool=cmd, area="write", sev="crit", cause=f"edit-{op}-failed", table=o.kind, call=call, expected=f"{folder}/{new}.xml" + (" удалён" if op == "delete" else ""), actual=r.get("error") or after(r))
            if done:
                warned = [t for t in told(r) if "ссыл" in t.lower() or "использ" in t.lower()]
                lab.add(f"{cid}.whole", f"{RU[o.kind]}: {title}: выгрузка осталась цельной или о ссылках сказано", not r["broken"] or bool(warned), tool=cmd, area="write", sev="crit", cause=f"edit-{op}-refs", table=o.kind, call=call, expected="нет ссылок в никуда либо предупреждение о них", actual=after(r))
                conf = r["now"]["Configuration.xml"].decode("utf-8-sig")
                listed = f"<{o.kind}>{new}</{o.kind}>" in conf
                lab.add(f"{cid}.conf", f"{RU[o.kind]}: {title}: состав конфигурации верный", listed == (op != "delete") and (op == "copy") == (f"<{o.kind}>{o.name}</{o.kind}>" in conf), tool=cmd, area="write", sev="crit", cause="edit-conf", table=o.kind, call=call, expected=f"Configuration.xml: {new}", actual=after(r))
                left = [f for f in r["now"] if f.startswith(f"{folder}/{o.name}/")]
                if op in ("rename", "delete"):
                    lab.add(f"{cid}.files", f"{RU[o.kind]}: {title}: модули и формы не остались под старым именем", not left, tool=cmd, area="write", cause="edit-leftover", table=o.kind, call=call, expected="каталога старого имени нет", actual=left)
                elif [f for f in b.files.was if f.startswith(f"{folder}/{o.name}/")]:
                    a, c = ([f for f in m if f.startswith(p)] for m, p in ((b.files.was, f"{folder}/{o.name}/"), (r["now"], f"{folder}/{new}/")))
                    lab.add(f"{cid}.files", f"{RU[o.kind]}: {title}: модули, формы и макеты скопированы", len(a) == len(c), tool=cmd, area="write", cause="edit-copy-files", table=o.kind, call=call, expected=len(a), actual=len(c))
            b.undo()


def own(xml: bytes, kind: str) -> list[str]:
    """Имена частей вида kind в описании объекта."""
    try:
        return [c.name for c in Node(ET.fromstring(xml.decode("utf-8-sig"))[0], "", "").children() if c.kind == kind]
    except (ET.ParseError, IndexError):
        return []


def children(lab: Lab, s: Stand) -> None:
    """Добавить, дублировать, переименовать и удалить часть каждого вида у первого подходящего объекта."""
    b = bench(lab, s)
    d = Dump(s.ws / "src/cf", "x")
    done: set[tuple[str, str]] = set()
    for o in d.objects:
        kids = {}
        for c in o.children():
            kids.setdefault(c.kind, c)
        for k, c in kids.items():
            if (o.kind, k) in done or k not in PART or (k in ("Attribute", "Form", "Command", "Template") and o.kind not in ("Catalog", "Document", "Report", "DataProcessor", "InformationRegister", "Task", "ChartOfAccounts")):
                continue
            done.add((o.kind, k))
            for op, cmd in (("add", "metadata.addChildNode"), ("copy", "metadata.duplicateChildNode"), ("rename", "metadata.renameChildNode"), ("delete", "metadata.deleteChildNode")):
                rows = b.fresh()
                me = node(rows, o.file)
                part = next((r for r in rows if me in r["up"] and r["l"] == c.name and r["ctx"].startswith(f"metadataChild_{PART[k]}")), None)
                n = part and (part["up"][-1] if op == "add" else part)
                if not n:
                    break
                flag = {"add": "mdSectionAdd", "copy": "mdChildDuplicate", "rename": "mdChildEdit", "delete": "mdChildEdit"}[op]
                if flag not in n["ctx"]:
                    continue
                new = {"add": "НоваяЧасть", "copy": c.name + "Копия", "rename": c.name + "Новое", "delete": ""}[op]
                r = b.do(cmd, n, "Удалить" if op == "delete" else new)
                cid, call = f"part.{op}.{o.kind}.{k}", {"command": ID + cmd, "узел": f"{o.kind}.{o.name}.{k}.{c.name}", "ответ": "Удалить" if op == "delete" else new}
                title = f"{RU[o.kind]}, {PART_RU[k]}: { {'add': 'добавить', 'copy': 'дублировать', 'rename': 'переименовать', 'delete': 'удалить'}[op]}"
                names = own(r["now"].get(o.file, b""), k)
                ok = (new in names) if op != "delete" else c.name not in names
                if op == "rename":
                    ok = ok and c.name not in names
                lab.add(cid, f"{title}: сделано", ok, tool=cmd, area="write", sev="crit", cause=f"part-{op}-failed", table=o.kind, call=call, expected=new or f"без {c.name}", actual=r.get("error") or after(r))
                if ok:
                    warned = [t for t in told(r) if "ссыл" in t.lower() or "использ" in t.lower()]
                    lab.add(f"{cid}.whole", f"{title}: выгрузка осталась цельной или о ссылках сказано", not r["broken"] or bool(warned), tool=cmd, area="write", sev="crit", cause=f"part-{op}-refs", table=o.kind, call=call, expected="нет ссылок в никуда либо предупреждение о них", actual=after(r))
                b.undo()


BAD = {"space": "Имя с пробелом", "digit": "1Имя", "dot": "Имя.Точка", "empty-like": "Имя-Дефис"}


def names(lab: Lab, s: Stand) -> None:
    """Недопустимые и занятые имена отклоняются до записи."""
    b = bench(lab, s)
    cat, att = "Catalogs/Номенклатура.xml", "Артикул"
    tries: list[tuple[str, str, str, tuple[str, ...], str]] = []
    for k, bad in BAD.items():
        tries += [(f"rename.{k}", "metadata.renameObject", bad, (), "переименовать справочник"), (f"copy.{k}", "metadata.duplicateObject", bad, (), "дублировать справочник"), (f"part.{k}", "metadata.addChildNode", bad, (r"Реквизиты.*",), "добавить реквизит")]
    for k, taken in (("same", "Склады"), ("case", "СКЛАДЫ")):
        tries += [(f"rename.{k}", "metadata.renameObject", taken, (), "переименовать справочник в занятое имя"), (f"copy.{k}", "metadata.duplicateObject", taken, (), "дублировать справочник под занятым именем")]
    tries += [("part.same", "metadata.addChildNode", att, (r"Реквизиты.*",), "добавить реквизит с занятым именем"), ("part.case", "metadata.addChildNode", att.upper(), (r"Реквизиты.*",), "добавить реквизит с занятым именем в другом регистре"),
              ("part.standard", "metadata.addChildNode", "Наименование", (r"Реквизиты.*",), "добавить реквизит с именем стандартного"), ("part-rename.same", "metadata.renameChildNode", "ВидЦены", (r"Реквизиты.*", att), "переименовать реквизит в занятое имя")]
    for k, cmd, value, path, title in tries:
        n = node(b.fresh(), cat, *path)
        if not n:
            lab.add(f"name.{k}", title, None, tool=cmd, area="write", expected="узел", actual="узла нет")
            continue
        r = b.do(cmd, n, value)
        wrote = bool(r["new"] or r["gone"] or r["changed"])
        lab.add(f"name.{k}", f"Имя «{value}» отклонено: {title}", not wrote and bool(told(r)), tool=cmd, area="write", sev="crit", cause=f"name-{'taken' if k.split('.')[-1] in ('same', 'case', 'standard') else 'invalid'}", call={"command": ID + cmd, "узел": " / ".join(n["path"]), "ответ": value}, expected="отказ до записи", actual=after(r))
        b.undo()
