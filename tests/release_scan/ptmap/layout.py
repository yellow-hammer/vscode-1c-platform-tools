"""Какую конфигурацию, какие расширения и какой проект выбирают команды."""

from __future__ import annotations

import shutil
import time
from pathlib import Path

from .agent import lines, said
from .lab import Lab, show
from .stand import ID, REFERENCE, Stand, project


def with_copy(ws: Path, ctl: Path, runner: str) -> None:
    """Проект, в котором рядом с src/cf лежит ещё одна выгрузка: пример, образец или резервная копия."""
    project(ws, ctl, runner)
    shutil.copytree(REFERENCE / "cf", ws / "examples/demo/cf")


def second(lab: Lab, s: Stand) -> None:
    s.calls()
    for i, want in {"cf.load": "cf load --no-update-db src/cf", "cf.dump": "cf decompile src/cf", "cf.compile": "cf compile --src src/cf build/out/1Cv8.cf"}.items():
        r = lab.agent(s, i, {})
        got = lines(s.calls())
        lab.add(f"layout.second.{i}", f"{i}: вторая выгрузка в проекте не подменяет src/cf", got == [want] or not got and r.get("success") is False, tool=i, area="index", sev="crit", cause="layout-second", call={"command": ID + i, "в проекте": ["src/cf", "examples/demo/cf"]}, expected=want + " либо отказ с вопросом", actual={"запущено": got, "ответ": show(r, 300)})


def lists(lab: Lab, s: Stand) -> None:
    """Списки: расширения из параметра и частичная загрузка."""
    v = f"v{s.major}"
    s.plan()
    s.calls()
    for i in ("cfe.load", "cfe.compile", "cfe.updateDb"):
        r = lab.agent(s, i, {"extensions": ["Исправления", "НетТакого"]})
        got = lines(s.calls())
        lab.add(f"lists.unknown.{i}.{v}", f"{i}: о неизвестном расширении из списка сказано", r.get("success") is False or "НетТакого" in said(r), tool=i, param="extensions", area="param", cause="extension-unknown", call={"command": ID + i, "args": {"extensions": ["Исправления", "НетТакого"]}},
                expected="отказ или предупреждение о «НетТакого»", actual={"запущено": got, "ответ": show(r, 300)})
    got = []
    r = lab.agent(s, "cfe.loadByList", {"updateDb": False}, wait=False)
    for _ in range(30):
        got += lines(s.calls())
        if len(got) > 1:
            break
        time.sleep(0.1)
    lab.add(f"lists.updatedb.{v}", "cfe.loadByList: без просьбы конфигурация базы не обновляется", bool(got) and not any("infobase update" in x or "updateext" in x or "--updatedb" in x for x in got), tool="cfe.loadByList", param="updateDb", area="param", sev="crit", cause="list-updatedb",
            call={"command": ID + "cfe.loadByList", "args": {"wait": False, "updateDb": False}}, expected="только загрузка: cf.load.updateDb = ask, updateDb: false", actual=got)


def projects(lab: Lab, s: Stand) -> None:
    r = lab.agent(s, "project.list", {})
    d = r.get("data") or {}
    p = (d.get("projects") or [{}])[0]
    lab.add("project.list", "project.list называет текущий проект и его конфигурацию", len(d.get("projects") or []) == 1 and p.get("configuration") == "ПроверочнаяКонфигурация" and p.get("kind") == "designer" and p.get("current") is True, tool="project.list", area="answer", sev="crit", cause="project-list",
            expected={"configuration": "ПроверочнаяКонфигурация", "kind": "designer"}, actual=show(r))
    r = lab.agent(s, "project.select", {"root": str(s.ws / "нет")})
    lab.add("project.select.unknown", "project.select: неизвестный корень отклонён со списком", r.get("success") is False and str(s.ws.name) in said(r), tool="project.select", param="root", area="param", cause="project-select", expected="отказ и список проектов", actual=show(r))
    sub = s.ws / "вложенный"
    sub.mkdir()
    r = lab.agent(s, "project.initialize", {}, project=str(sub))
    s.plan()
    s.calls()
    q = lab.agent(s, "cf.load", {}, project=str(sub))
    got = s.calls()
    alien = bool(got) and q.get("success") is True and Path(got[0]["cwd"]).resolve() == s.ws.resolve()
    lab.add("project.initialize.nested", "Команда с projectPath нового проекта не выполняется в родительском", not (r.get("success") and alien), tool="project.initialize", area="param", sev="crit", cause="project-parent",
            call=[{"command": ID + "project.initialize", "projectPath": "вложенный"}, {"command": ID + "cf.load", "projectPath": "вложенный"}], expected="работа в новом проекте либо отказ", actual={"project.initialize": show(r, 300), "cf.load запустил": lines(got), "каталог": "корень родителя" if alien else "вложенный"})
    shutil.rmtree(sub)
    s.js("await vscode.commands.executeCommand('1c-platform-tools.project.refresh')")
    second_ = s.ws / "второй"
    shutil.copytree(REFERENCE / "cfe", second_ / "src/cfe/Доп")
    shutil.copytree(REFERENCE / "cf", second_ / "src/cf")
    r = lab.agent(s, "project.initialize", {}, project=str(second_))
    r2 = lab.agent(s, "project.list", {})
    names = [x.get("name") for x in (r2.get("data") or {}).get("projects") or []]
    lab.add("project.initialize.config", "Каталог со своей конфигурацией становится отдельным проектом", r.get("success") is True and "второй" in names, tool="project.initialize", area="answer", cause="project-initialize", expected="второй в списке проектов", actual={"ответ": show(r, 300), "проекты": names})
    lab.agent(s, "project.select", {"root": str(s.ws)})
    shutil.rmtree(second_)
