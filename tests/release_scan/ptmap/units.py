"""Что показывать на карте: группы команд и то, с чем они работают."""

from __future__ import annotations

GROUPS = [   # группа, начала имён команд, с чем работают
    ("Агент: проект и окружение", ("project.", "env.", "launch."), "Профили и окружение"),
    ("Агент: информационная база и сеансы", ("infobase.", "session."), "vanessa-runner"),
    ("Агент: конфигурация и расширения", ("cf.", "cfe.", "support."), "vanessa-runner"),
    ("Агент: внешние файлы и запуск", ("epf.", "run."), "vanessa-runner"),
    ("Агент: тесты и проверка", ("test.", "syntaxCheck."), "Отчёты тестов"),
    ("Агент: цепочки, данные, схемы", ("pipelines.", "hooks.", "odata.", "dcs."), "Файлы автоматизации"),
    ("Агент: EDT, сервер, отладка", ("edt.", "server.", "debug."), "Программы 1С"),
    ("Агент: пакеты и задачи", ("dependencies.", "package.", "tasks."), "Пакеты OneScript"),
    ("Метаданные", ("metadata.", "properties.", "editors."), "Исходники конфигурации"),
    ("Панели", ("todo.", "artifacts.", "infobaseList.", "clusters.", "projects.", "tools.", "help.", "file."), "Панели"),
    ("Файлы и компоненты", ("serviceFiles.", "mcp.", "skills.", "components.", "profile.", "config."), "Служебные файлы"),
]
SOURCES = {"vanessa-runner": "Строка запуска vrunner 3.x и 2.x", "Исходники конфигурации": "XML выгрузки: дерево и правка через md-sparrow", "Модули BSL": "Файлы .bsl", "Отчёты тестов": "jUnit, Cucumber JSON, журнал проверки", "Профили и окружение": "env.json, autumn-properties.json, .env, список проектов",
           "Файлы автоматизации": ".1cpt/pipelines.json и hooks.json, OData, схемы компоновки", "Служебные файлы": ".gitignore, шаблоны, навыки", "Панели": "Списки дел, баз, артефактов, тестов", "Пакеты OneScript": "packagedef и opm", "Программы 1С": "1cedtcli, ibsrv, отладчик",
           "Канал агента": "Канал окна и MCP-сервер", "Объявления": "package.json, документация, схемы"}
TABLES = {"todo": "Панели", "tests": "Отчёты тестов", "infobases": "Панели", "artifacts": "Панели", "service": "Служебные файлы"}


def group_of(unit: str) -> str:
    return next((g for g, p, _ in GROUPS if unit.startswith(p)), "Прочее")


def table_of(unit: str) -> str:
    return next((t for _, p, t in GROUPS if unit.startswith(p)), "Объявления")


def table_for(c: dict) -> str:
    """С чем связана проверка."""
    i = c["id"]
    if i.startswith(("channel.", "mcp.", "agent.")):
        return "Канал агента"
    if i.startswith(("launch.", "judge.", "palette.", "param.", "lists.", "output.")):
        return "vanessa-runner"
    if i.startswith(("result.", "syntax.", "tests.")):
        return "Отчёты тестов"
    if i.startswith(("open.", "menu.")):
        return "Модули BSL"
    if i.startswith(("tree.", "edit.", "part.", "name.")):
        return "Исходники конфигурации"
    if i.startswith(("profile.", "project.", "layout.")):
        return "Профили и окружение"
    if i.startswith(("pipeline.", "hook.", "odata.")):
        return "Файлы автоматизации"
    if c.get("table") in TABLES:
        return TABLES[c["table"]]
    return "Объявления" if i.startswith(("command.", "used.", "titled.", "setting.", "docs.", "schema.", "icons", "views")) else table_of(c.get("tool") or "")
