"""Независимая проверка целостности выгрузки: то, на чём споткнётся загрузка в Конфигуратор."""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from functools import lru_cache

from .truth import FOLDER, tag

KINDS = "|".join(sorted(FOLDER, key=len, reverse=True))
REF = re.compile(rf"^({KINDS})\.([\w]+)((?:\.[A-Za-z]+\.[\w]+)*)$")
TYPE = re.compile(r"^(?:cfg|d\d+p\d+):(\w+?)(?:Ref|Object|RecordSet|Manager|List|Selection|RecordKey|RecordManager)\.(\w+)(?:\.\w+)?$")
SET = re.compile(r"^(?:cfg|d\d+p\d+):(DefinedType|Characteristic)\.(\w+)$")
GENERATED = {"StandardAttribute", "StandardCommand", "StandardTabularSection", "Method"}
CHILD = {"Attribute", "TabularSection", "Dimension", "Resource", "EnumValue", "Command", "Form", "Template", "AccountingFlag", "ExtDimensionAccountingFlag", "AddressingAttribute", "Column", "Table", "Cube", "Function", "Field",
         "URLTemplate", "Method", "Operation", "Parameter", "Recalculation", "Subsystem", "IntegrationServiceChannel", "DimensionTable"}


@lru_cache(maxsize=4000)
def facts(path: str, data: bytes) -> tuple:
    """Что файл объявляет, на что ссылается и какие uuid носит. Кешируется по содержимому."""
    names, refs, ids, errors = set(), set(), [], []
    try:
        root = ET.fromstring(data.decode("utf-8-sig"))
    except (ET.ParseError, UnicodeDecodeError) as e:
        return frozenset(), frozenset(), (), (f"XML не читается: {e}",)

    def own(e: ET.Element, base: str) -> None:
        for k in e:
            t = tag(k)
            if t == "ChildObjects":
                for c in k:
                    ct = tag(c)
                    n = next((x.text for p in c if tag(p) == "Properties" for x in p if tag(x) == "Name"), None) if len(c) else c.text
                    here = f"{base}.{ct}.{n}"
                    if here in names:
                        errors.append(f"имя повторяется: {here}")
                    names.add(here)
                    if len(c):
                        own(c, here)
    top = root[0] if tag(root) == "MetaDataObject" and len(root) else None
    if top is not None:
        n = next((x.text for p in top if tag(p) == "Properties" for x in p if tag(x) == "Name"), "")
        parts = path.split("/")
        base = f"{tag(top)}.{n}"
        if tag(top) in ("Form", "Template", "Command", "Subsystem", "Recalculation", "Table", "Cube") and len(parts) > 2:
            back = {v: k for k, v in FOLDER.items()}
            base = f"{back.get(parts[0], parts[0])}.{parts[1].removesuffix('.xml')}" + "".join(f".{s.rstrip('s')}.{x.removesuffix('.xml')}" for s, x in zip(parts[2::2], parts[3::2]))
        names.add(base)
        own(top, base)
        if parts[-1] != "Configuration.xml" and parts[-1] != f"{n}.xml":
            errors.append(f"имя файла не совпадает с именем объекта: {n}")
    for e in root.iter():
        if u := e.get("uuid"):
            ids.append(u)
        t = (e.text or "").strip()
        if len(e) or not t or len(t) > 300:
            continue
        if m := TYPE.match(t) or SET.match(t):
            k = {"Characteristic": "ChartOfCharacteristicTypes"}.get(m[1], m[1])
            if k in FOLDER:
                refs.add((f"{k}.{m[2]}", tag(e)))
        elif REF.match(t) and tag(e) not in ("content", "Comment", "query", "Name", "expression"):
            refs.add((t, tag(e)))
    return frozenset(names), frozenset(refs), tuple(ids), tuple(errors)


def paths(form: bytes) -> tuple[set[str], set[str], set[str]]:
    """Форма: пути данных, команды кнопок и объявленные реквизиты с командами."""
    try:
        root = ET.fromstring(form.decode("utf-8-sig"))
    except (ET.ParseError, UnicodeDecodeError):
        return set(), set(), set()
    data = {(e.text or "").strip() for e in root.iter() if tag(e) in ("DataPath", "TitleDataPath", "FooterDataPath")}
    cmds = {(e.text or "").strip() for e in root.iter() if tag(e) == "CommandName"}
    have = {f"{tag(e)}.{e.get('name')}" for g in root if tag(g) in ("Attributes", "Commands") for e in g}
    return data, cmds, have


def problems(files: dict[str, bytes], root: str = "src/") -> set[str]:
    """Все нарушения. Сравнивайте с тем, что было до правки: важны новые."""
    names, refs, ids, out = set(), [], {}, set()
    for p, b in files.items():
        if not p.startswith(root) or not p.endswith(".xml"):
            continue
        rel = p[len(root):]
        n, r, i, e = facts(rel, b)
        names |= n
        refs += [(rel, *x) for x in r]
        out |= {f"{rel}: {x}" for x in e}
        for u in i:
            if u in ids and ids[u] != rel or i.count(u) > 1:
                out.add(f"uuid повторяется: {rel} и {ids.get(u, rel)}")
            ids[u] = rel
    subs = {n.split(".")[-1] for n in names if n.startswith("Subsystem.")}
    for rel, ref, where in refs:
        m = REF.match(ref)
        parts = ref.split(".")
        if ref in names or any(x in GENERATED for x in parts[2::2]) or parts[0] == "Subsystem" and parts[-1] in subs:
            continue
        if where in ("Handler", "MethodName") or parts[0] == "Configuration" or not m or any(x not in CHILD for x in parts[2::2]):
            continue
        out.add(f"{rel}: <{where}> ссылается на {ref}, которого нет")
    conf = files.get(f"{root}Configuration.xml", b"")
    listed = {f"{FOLDER[k]}/{n}" for k, n in re.findall(r"<(\w+)>([\w]+)</\w+>", conf.decode("utf-8", "replace").split("<ChildObjects>")[-1]) if k in FOLDER}
    have = {p[len(root):-4] for p in files if p.startswith(root) and p.endswith(".xml") and p[len(root):].count("/") == 1 and not p.startswith(f"{root}Ext/")}
    out |= {f"в составе конфигурации нет объекта {x}" for x in have - listed} | {f"файла объекта {x} нет" for x in listed - have}
    for x in names:
        parts = x.split(".")
        if len(parts) == 4 and parts[2] in ("Form", "Template") and parts[0] in FOLDER:
            f = f"{root}{FOLDER[parts[0]]}/{parts[1]}/{parts[2]}s/{parts[3]}.xml"
            if f not in files:
                out.add(f"нет описателя {f[len(root):]}")
    for p, b in files.items():
        if p.startswith(root) and p.endswith("/Ext/Form.xml"):
            data, cmds, own = paths(b)
            for d in data:
                if d and not d.startswith(("Items.", "Элементы.")) and f"Attribute.{d.split('.')[0]}" not in own:
                    out.add(f"{p[len(root):]}: путь данных {d} без реквизита формы")
            parts = p[len(root):].split("/")
            back = {v: k for k, v in FOLDER.items()}
            if len(parts) > 4 and parts[0] in ("Catalogs", "Documents"):
                base = f"{back[parts[0]]}.{parts[1]}"
                for d in data:
                    q = d.split(".")
                    if q[0] == "Объект" and len(q) > 1 and re.search("[А-Яа-я]", q[1]) and not any(f"{base}.{k}.{q[1]}" in names for k in ("Attribute", "TabularSection")):
                        out.add(f"{p[len(root):]}: путь данных {d} ведёт к удалённому реквизиту")
            for c in cmds:
                if c.startswith("Form.Command.") and f"Command.{c[13:]}" not in own:
                    out.add(f"{p[len(root):]}: кнопка вызывает команду {c}, которой нет")
    return out
