"""Проверка самих проверок: на заведомо испорченном они обязаны падать."""

from __future__ import annotations

from .integrity import problems
from .judge import judge
from .lab import Lab
from .stand import REFERENCE


def run(lab: Lab) -> None:
    files = {"src/" + p.relative_to(REFERENCE / "cf").as_posix(): p.read_bytes() for p in (REFERENCE / "cf").rglob("*") if p.is_file()}
    add = lambda i, t, ok, want="", got="": lab.add(f"scanner.{i}", t, ok, tool="", area="contract", cause="scanner", expected=want, actual=got)  # noqa: E731
    p = problems(files)
    add("clean", "Эталон цельный", not p, "нарушений нет", "\n".join(sorted(p)[:8]))
    doc = "src/Documents/ЗаказПокупателя.xml"
    for n, (title, path, old, new) in enumerate([("удалённый справочник", "src/Catalogs/Склады.xml", None, None), ("переименованный реквизит", doc, "<Name>Контрагент</Name>", "<Name>Клиент</Name>"), ("битый XML", doc, "</Document>", "</Документ>"), ("объект вне состава", "src/Configuration.xml", "<Catalog>Склады</Catalog>", "")], 1):
        bad = dict(files)
        if old is None:
            del bad[path]
        else:
            bad[path] = bad[path].replace(old.encode(), new.encode(), 1)
        add(f"integrity.{n}", f"Проверка целостности замечает: {title}", bool(problems(bad)), "нарушение найдено")
    for n, (argv, major, good) in enumerate([(["cf", "load", "--no-update-db", "src/cf"], 3, True), (["cf", "load", "src/cf", "--no-update-db"], 3, False), (["cf", "load", "--updatedb", "src/cf"], 3, False), (["cf", "compile", "--src", "src/cf"], 3, False), (["cfe", "download", "x"], 3, False),
                                             (["compile", "--src", "src/cf", "--out", "x.cf"], 2, True), (["compile", "--source", "src/cf"], 2, False), (["cf", "load", "src/cf"], 2, False)], 1):
        got = judge(argv, major)
        add(f"judge.{n}", f"Судья vrunner {major}.x: {' '.join(argv)}", (not got) == good, "принято" if good else "замечание", got)


def uncovered(lab: Lab) -> None:
    """Параметры, которых не коснулась ни одна проверка, отмечены серым."""
    have = {(c["tool"], c["param"]) for c in lab.checks}
    for unit, u in lab.schema.items():
        for p in u["fields"]:
            if (unit, p) not in have:
                lab.add(f"nocheck.{unit}.{p}", f"{unit}: {p}", None, tool=unit, param=p, area="param", cause="no-check", expected="отдельная проверка", actual="параметр есть в схеме, его действие не сверено")
