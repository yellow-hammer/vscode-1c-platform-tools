"""Остальные панели: список дел, тесты, информационные базы, артефакты, служебные файлы."""

from __future__ import annotations

import re
import time

from .lab import Lab
from .stand import Stand, write
from .tree import nested

V8I = """\ufeff[Демо]\r\nConnect=File="C:\\Базы\\Демо база";\r\nID=11111111-1111-1111-1111-111111111111\r\nOrderInList=1\r\nFolder=/Учёт/Тест\r\nVersion=8.3.27\r\n[Учёт]\r\nID=2\r\nFolder=/\r\n[ERP]\r\nConnect=Srvr="srv1:1541";Ref="erp";\r\nFolder=/\r\n[Веб]\r\nConnect=ws="http://host/base";\r\nFolder=/\r\n"""


def todo(lab: Lab, s: Stand) -> None:
    write(s.ws / "docs/дела.md", "# Дела\n\n- TODO: первое\n- XXX второе\n")
    write(s.ws / "src/cfe/patch/CommonModules/исп_Обмен/Ext/Module.bsl", '\ufeff// TODO: повторить отправку\nПроцедура Отправить() Экспорт\n\tА = "TODO в строке"; // XXX: хвост строки\n\tБ = "FIXME";\n\t// HACK\n\t//BUG без пробела\nКонецПроцедуры\n')
    s.js("await vscode.commands.executeCommand('1c-platform-tools.todo.refresh'); await vscode.commands.executeCommand('1c-platform-tools-todo-list.focus')")
    want = {("docs/дела.md", 3), ("docs/дела.md", 4), *((("src/cfe/patch/CommonModules/исп_Обмен/Ext/Module.bsl"), n) for n in (1, 3, 5, 6))}
    got: set[tuple[str, int]] = set()
    for _ in range(20):
        got = {(m[1], int(m[2])) for r in s.tree("todo-list") if r["ctx"] == "todoEntry" and (m := re.match(r"(.+), строка (\d+)", r.get("tip") or ""))}
        if got:
            break
        time.sleep(0.3)
    files = {f for f, _ in want}
    mine = {x for x in got if x[0] in files}
    for f, n in sorted(want | mine):
        lab.add(f"todo.{f.rsplit('/', 1)[-1]}.{n}", f"Список дел: {f}, строка {n}", ((f, n) in want) == ((f, n) in mine), tool="todo.refresh", area="index", cause="todo", table="todo", expected="метка показана" if (f, n) in want else "метки в комментарии нет", actual="показана" if (f, n) in mine else "не показана")


def tests(lab: Lab, s: Stand) -> None:
    s.js("const t = map.tests; await t.resolveHandler?.(undefined); await t.refreshHandler?.(); for (let i = 0; i < 40 && ![...t.items].length; i++) await new Promise((r) => setTimeout(r, 200));"
         "const go = async (items) => { for (const [, i] of [...items]) { if (i.canResolveChildren) await t.resolveHandler?.(i); await go(i.children); } }; await new Promise((r) => setTimeout(r, 1200)); await go(t.items)")
    rows = nested([{**r, "uri": (r.get("uri") or "").replace("\\", "/")} for r in s.js("return map.testItems()")])
    f1, f2 = "features/Продажи/Заказ.feature", "features/Вход.feature"
    unit, epf = "tests/cfe/unit/CommonModules/т_Цены/Ext/Module.bsl", "tests/epf/Тест_Арифметика/Тест_Арифметика/Ext/ObjectModule.bsl"
    want = [(f1, "Создание заказа", 11), (f1, "Проверка скидки", 15), (f2, "Open", 4), (f2, "Roles", 7), (unit, "Скидка", 14), (unit, "Округление", 18), (unit, "Курс", 21), (epf, "Тест_Сложение", 12), (epf, "Тест_Деление", 16)]
    for f, name, line in want:
        r = next((x for x in rows if x["uri"].endswith(f) and x["l"] == name), None)
        lab.add(f"tests.{name}", f"Панель тестирования: {name}", bool(r) and r.get("line") == line, tool="test.configure", area="index", cause="tests-tree", table="tests", expected=f"{f}, строка {line}", actual=r and {"строка": r.get("line")} or "теста нет")
    extra = [x["l"] for x in rows if x["uri"].endswith((unit, epf, f1, f2)) and x.get("line") and x["l"] in ("Выключенный", "Помощник", "Инициализация", "ЗаполнитьНаборТестов", "ИсполняемыеСценарии")]
    lab.add("tests.extra", "Панель тестирования: служебные и закомментированные методы не показаны", not extra, tool="test.configure", area="index", cause="tests-tree", table="tests", expected="нет", actual=extra)
    r = next((x for x in rows if x["l"] == "Создание заказа"), {"tags": []})
    lab.add("tests.tags", "Панель тестирования: теги сценария и функционала", {"создание", "продажи", "smoke"} <= set(r["tags"]), tool="test.configure", area="index", cause="tests-tags", table="tests", expected=["продажи", "smoke", "создание"], actual=r["tags"])


def infobases(lab: Lab, s: Stand) -> None:
    write((s.home / "AppData/Roaming/1C/1CEStart" if __import__("os").name == "nt" else s.home / ".1C/1cestart") / "ibases.v8i", V8I)
    s.cmd("infobaseList.refresh")
    rows = nested(s.tree("admin-infobases"))
    paths = {" / ".join(r["path"]): r.get("desc") for r in rows}
    for p, d in {"Учёт / Тест / Демо": '/F"C:\\Базы\\Демо база"', "ERP": "/Ssrv1:1541\\erp"}.items():
        lab.add(f"infobases.{p.rsplit(' ', 1)[-1]}", f"Список баз: {p}", paths.get(p) == d, tool="infobaseList.refresh", area="index", cause="infobases", table="infobases", expected={p: d}, actual=paths)
    lab.add("infobases.web", "Список баз: веб-база показана", "Веб" in paths, tool="infobaseList.refresh", area="index", cause="infobases", table="infobases", expected="Веб", actual=paths)


def artifacts(lab: Lab, s: Stand) -> None:
    s.cmd("artifacts.refresh")
    rows = nested(s.tree("artifacts"))
    have = {(r["up"][0]["l"], r["l"]) for r in rows if r["d"]}
    for x in (("Конфигурации", "1Cv8.cf"), ("Расширения", "Доработки.cfe"), ("Расширения", "Исправления"), ("Расширения", "Доработки"), ("Расширения", "Тесты"), ("Внешние обработки", "Загрузка.epf"), ("Внешние обработки", "Загрузка"), ("Внешние обработки", "Тест_Арифметика"), ("Внешние отчёты", "Продажи.erf"), ("Внешние отчёты", "Продажи")):
        lab.add(f"artifacts.{x[0]}.{x[1]}", f"Артефакты: {x[1]}", x in have, tool="artifacts.refresh", area="index", cause="artifacts", table="artifacts", expected=x, actual=sorted(have))


def service(lab: Lab, s: Stand) -> None:
    """Служебные файлы создаются, читаются как JSON и не затирают существующие."""
    import json
    made = {"serviceFiles.createGitignore": ".gitignore", "serviceFiles.createGitattributes": ".gitattributes"}
    for i, f in made.items():
        (s.ws / f).unlink(missing_ok=True)
        s.cmd(i)
        lab.add(f"service.{f}", f"Создан {f}", (s.ws / f).is_file() and (s.ws / f).stat().st_size > 20, tool=i, area="write", cause="service-file", table="service", expected=f, actual=[u["text"] for u in s.ui()])
    for spec in ("hooks", "pipelines", "vrunnerInit", "yaxunit", "xunit", "bslLanguageServer"):
        before = {p for p in s.ws.rglob("*.json") if "oscript_modules" not in p.parts}
        try:
            s.js("map.nobody = false; map.answers = [{value: '.*'}, {value: '.*'}]; map.ui.length = 0; return await vscode.commands.executeCommand('1c-platform-tools.serviceFiles.ensure', arg)", spec)
        except RuntimeError as e:
            lab.add(f"service.ensure.{spec}", f"Служебный файл {spec}", False, tool="serviceFiles.ensure", area="write", cause="service-file", table="service", expected="создан или отказ", actual=str(e)[:300])
            continue
        for p in {p for p in s.ws.rglob("*.json") if "oscript_modules" not in p.parts} - before:
            try:
                json.loads(re.sub(r"^\s*//.*$", "", p.read_text(encoding="utf-8-sig"), flags=re.M))
                ok, why = True, ""
            except ValueError as e:
                ok, why = False, str(e)
            lab.add(f"service.json.{p.name}", f"Созданный {p.name}: правильный JSON", ok, tool="serviceFiles.ensure", area="write", cause="service-json", table="service", expected="JSON читается", actual=why)
