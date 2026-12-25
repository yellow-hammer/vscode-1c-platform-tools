"""Формирование ответа: программа сделала известное дело, верно ли расширение о нём рассказало."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .lab import Lab, show
from .stand import ID, Stand, profile

CASE = {"ok": '<testcase name="{n}" classname="К" time="0.1"/>', "fail": '<testcase name="{n}" classname="К"><failure message="ожидали 1, получили 2">стек</failure></testcase>',
        "error": '<testcase name="{n}" classname="К"><error message="сбой"/></testcase>', "skip": '<testcase name="{n}" classname="К"><skipped/></testcase>'}
RU = {"Catalogs": "Справочник", "Documents": "Документ", "DataProcessors": "Обработка", "Reports": "Отчет", "InformationRegisters": "РегистрСведений", "AccumulationRegisters": "РегистрНакопления", "AccountingRegisters": "РегистрБухгалтерии",
      "CalculationRegisters": "РегистрРасчета", "ChartsOfCharacteristicTypes": "ПланВидовХарактеристик", "ChartsOfAccounts": "ПланСчетов", "ChartsOfCalculationTypes": "ПланВидовРасчета", "ExchangePlans": "ПланОбмена",
      "BusinessProcesses": "БизнесПроцесс", "Tasks": "Задача", "Enums": "Перечисление", "Constants": "Константа", "DocumentJournals": "ЖурналДокументов", "CommonModules": "ОбщийМодуль", "CommonForms": "ОбщаяФорма",
      "CommonCommands": "ОбщаяКоманда", "HTTPServices": "HTTPСервис", "WebServices": "WebСервис", "SettingsStorages": "ХранилищеНастроек", "FilterCriteria": "КритерийОтбора", "Sequences": "Последовательность",
      "IntegrationServices": "СервисИнтеграции", "Bots": "Бот"}
MODULE = {"ObjectModule": "МодульОбъекта", "ManagerModule": "МодульМенеджера", "RecordSetModule": "МодульНабораЗаписей", "ValueManagerModule": "МодульМенеджераЗначения", "CommandModule": "МодульКоманды"}


def junit(*cases: tuple[str, str]) -> str:
    return '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites><testsuite name="Набор">' + "".join(CASE[k].format(n=n) for n, k in cases) + "</testsuite></testsuites>"


def platform_name(rel: str) -> str | None:
    """Имя модуля так, как его пишет платформа в журнале проверки: Справочник.Контрагенты.Форма.ФормаЭлемента.Форма."""
    p = rel.split("/")
    if p[0] not in RU:
        return None
    base, stem = f"{RU[p[0]]}.{p[1]}", Path(rel).stem
    if "Forms" in p:
        return f"{base}.Форма.{p[p.index('Forms') + 1]}.Форма"
    if p[0] == "CommonForms":
        return f"{base}.Форма"
    if "Commands" in p:
        return f"{base}.Команда.{p[p.index('Commands') + 1]}.МодульКоманды"
    return f"{base}.{MODULE.get(stem, 'Модуль')}"


def tests(lab: Lab, s: Stand) -> None:
    v = f"v{s.major}"
    profile(s.ws, "", {"ibconnection": "/F./build/ib"}, xunit={"reportsxunit": "ГенераторОтчетаJUnitXML{build/reports/xunit.xml}"}, vanessa={"vanessasettings": "tools/VAParams.json"},
            yaxunit={"report-path": "build/reports/yaxunit.xml", "report-format": "jUnit"}, syntax={"junitpath": "build/reports/syntax.xml"})
    mixed, green = junit(("А", "ok"), ("Б", "fail"), ("В", "error"), ("Г", "skip")), junit(("А", "ok"))
    where = {"test.xunit": "build/reports/xunit.xml", "test.vanessa": "build/reports/vanessa/a.xml"} | ({"test.yaxunit": "build/reports/yaxunit.xml"} if s.major == 3 else {})
    for i, f in where.items():
        def run(plan: dict[str, Any], i: str = i) -> dict[str, Any]:
            s.plan(vrunner={"": plan})
            return lab.agent(s, i)
        cases: list[tuple[str, str, dict[str, Any], Any, Any]] = [
            ("mixed", "упавшие, сломанные и пропущенные посчитаны", {"files": {f: mixed}, "code": 1}, lambda r: r.get("success") is False and {k: r["tests"][k] for k in ("total", "passed", "failed", "errors", "skipped")} == {"total": 4, "passed": 1, "failed": 1, "errors": 1, "skipped": 1}, "4 теста: 1 прошёл, 1 упал, 1 с ошибкой, 1 пропущен"),
            ("names", "упавшие тесты названы", {"files": {f: mixed}, "code": 1}, lambda r: [x.split(": ")[-1] for x in r["tests"]["failedTests"]] == ["Б", "В"], "Б и В"),
            ("green", "зелёный прогон: успех", {"files": {f: green}}, lambda r: r.get("success") is True and r["tests"]["total"] == 1, "success: true"),
            ("lying-exit", "упавший тест при коде возврата 0: не успех", {"files": {f: mixed}}, lambda r: r.get("success") is False, "success: false"),
            ("stale", "отчёт прошлого прогона не выдан за новый", {}, lambda r: r.get("success") is False and "tests" not in r, "результат неизвестен"),
            ("broken", "оборванный отчёт не выдан за успех", {"files": {f: mixed[:260]}}, lambda r: r.get("success") is False, "success: false"),
            ("empty", "пустой отчёт: не успех", {"files": {f: "<testsuites tests=\"0\"/>"}}, lambda r: r.get("success") is False, "success: false"),
        ]
        if i == "test.vanessa":
            cases.append(("partly", "оборванный отчёт рядом с целым не потерян молча", {"files": {f: green, "build/reports/vanessa/b.xml": mixed[:260]}}, lambda r: r.get("success") is False or "b.xml" in json.dumps(r, ensure_ascii=False), "success: false или предупреждение о b.xml"))
        for k, title, plan, good, want in cases:
            r = run(plan)
            try:
                ok = bool(good(r))
            except (KeyError, TypeError):
                ok = False
            lab.add(f"result.{i}.{k}.{v}", f"{i}: {title}", ok, tool=i, sev="crit", cause="report-partly" if k == "partly" else "report", call={"command": ID + i, "отчёт": {n: t[:120] for n, t in plan.get("files", {}).items()}, "код возврата": plan.get("code", 0)}, expected=want, actual=show(r))


def syntax(lab: Lab, s: Stand) -> None:
    """Ошибки синтаксического контроля: адрес файла для каждого вида модуля."""
    v, root = f"v{s.major}", s.ws / "src/cf"
    mods = {n: f"src/cf/{r}" for f in sorted(root.rglob("*.bsl")) if (n := platform_name(r := f.relative_to(root).as_posix()))}
    one = (lambda n: f'<testcase name="{n} Переменная не определена (А)" classname="syntax-check"><failure message="{n} Переменная не определена (А)"/></testcase>') if s.major == 3 else \
        (lambda n: f'<testcase name="{n}" classname="CheckConfig.ThinClient.Ошибка"><failure message="Переменная не определена (А)"/></testcase>')
    s.plan(vrunner={"": {"code": 1, "files": {"build/reports/syntax.xml": '<testsuites name="CheckConfig"><testsuite name="s">' + "".join(map(one, mods)) + "</testsuite></testsuites>"}}})
    r = lab.agent(s, "syntaxCheck.run", timeout=20, keep=f"{v}.syntaxCheck.errors")
    got = {e["metadataPath"]: e for e in r.get("errors") or []}
    lab.add(f"syntax.count.{v}", "syntaxCheck.run: ни одна ошибка не потеряна", len(got) == len(mods), tool="syntaxCheck.run", cause="syntax-lost", expected=len(mods), actual=len(got))
    for n, f in mods.items():
        e = got.get(n) or {}
        lab.add(f"syntax.{n}.{v}", f"syntaxCheck.run: у ошибки в модуле {n} есть путь к файлу", e.get("filepath") == f, tool="syntaxCheck.run", param="", cause="syntax-path", call={"command": ID + "syntaxCheck.run", "в отчёте": n}, expected=f, actual=e or "ошибки нет в ответе")
        lab.add(f"syntax.{n}.text.{v}", f"syntaxCheck.run: текст ошибки в {n} не искажён", e.get("message") == "Переменная не определена (А)", tool="syntaxCheck.run", cause="syntax-text", expected="Переменная не определена (А)", actual=e)


def output(lab: Lab, s: Stand) -> None:
    """Код возврата, вывод и кириллица доходят без потерь."""
    v = f"v{s.major}"
    def run(plan: dict[str, Any], i: str = "cf.load", **o: Any) -> dict[str, Any]:
        s.plan(vrunner={"": plan})
        return lab.agent(s, i, o)
    r = run({"out": "Вывод\n", "err": "Беда\n", "code": 3})
    lab.add(f"output.code.{v}", "Код возврата и оба потока дошли до агента", r.get("exitCode") == 3 and r.get("success") is False and "Вывод" in r["stdout"] and "Беда" in r["stderr"], tool="cf.load", sev="crit", cause="output", expected="exitCode 3, stdout и stderr", actual=show(r))
    r = run({"out": "начало" + "я" * 200_001 + "КОНЕЦ"})
    lab.add(f"output.long.{v}", "Длинный вывод не обрезан и не испорчен", r.get("stdout", "").strip().endswith("КОНЕЦ") and "\ufffd" not in r["stdout"] and r["stdout"].count("я") == 200_001, tool="cf.load", cause="output", expected="200 001 буква и конец", actual=(r.get("stdout") or "")[-200:])
    r = run({"code": 1}, "cfe.load")
    lab.add(f"output.first-fails.{v}", "Сбой на первом расширении: не успех", r.get("success") is False, tool="cfe.load", sev="crit", cause="output", expected="success: false", actual=show(r))
    s.calls()
    s.plan(vrunner={"Доработки": {"code": 1, "err": "не загрузилось\n"}, "": {}})
    r = lab.agent(s, "cfe.load")
    n = len(s.calls())
    lab.add(f"output.partial.{v}", "Сбой на одном из расширений виден в ответе", r.get("success") is False and "не загрузилось" in r.get("stderr", ""), tool="cfe.load", sev="crit", cause="output", expected="success: false и текст ошибки", actual={"запусков": n, "ответ": show(r)})
    s.plan()
    r = lab.agent(s, "cf.unload")
    lab.add(f"output.artifact.{v}", "Собранный файл назван в ответе и существует", bool(r.get("artifact")) and (s.ws / r["artifact"]).is_file(), tool="cf.unload", cause="artifact", expected="путь к файлу", actual=show(r))
    s.plan(vrunner={"": {"code": 1}})
    (s.ws / "build/out/1Cv8.cf").unlink(missing_ok=True)
    r = lab.agent(s, "cf.unload")
    lab.add(f"output.no-artifact.{v}", "Неудачная выгрузка не называет файл, которого нет", not r.get("artifact") or r.get("success") is False, tool="cf.unload", cause="artifact", expected="success: false", actual=show(r))
