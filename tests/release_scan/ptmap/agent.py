"""Команды глазами агента: отвечает ли каждая, верна ли строка запуска vrunner, на что влияет каждый параметр."""

from __future__ import annotations

import json
import re
from typing import Any

from .judge import judge
from .lab import Lab, show
from .mcp import Mcp
from .stand import ID, Stand, profile

# Без сети или с последствиями за пределами стенда: не запускаются.
NETWORK = {"dependencies.installOscript", "dependencies.updateOpm", "dependencies.install", "package.push", "package.install", "test.addYaxunit", "test.addVanessaMcp"}
LAST = ["dependencies.remove"]
# На стенде для них всё готово: отказ означает, что команда агенту недоступна совсем.
WORKS = {"cf.loadByList", "cfe.loadByList", "infobase.restoreDt", "epf.clearCache", "test.allure"}
# Что должно уйти в vrunner: 3.x и 2.x. None: vrunner не нужен.
CF, OUT = "src/cf", "build/out"
PLAN: dict[str, tuple[list[str], list[str]]] = {
    "infobase.create": (["infobase init"], ["init-dev"]), "infobase.updateDb": (["infobase update --target main"], ["updatedb"]),
    "infobase.initFromSrc": ([f"infobase init --src {CF}"], [f"init-dev --src {CF}"]),
    "infobase.dumpDt": (["infobase dump-dt build/out/dt/"], ["dump build/out/dt/"]),
    "session.lock": (["cluster session lock"], ["session lock"]), "session.unlock": (["cluster session unlock"], ["session unlock"]), "session.kill": (["cluster session kill"], ["session kill"]),
    "session.list": (["cluster session list"], []), "session.checkClosed": (["cluster session closed"], ["session closed"]),
    "session.lockJobs": (["cluster jobs lock"], ["scheduledjobs lock"]), "session.unlockJobs": (["cluster jobs unlock"], ["scheduledjobs unlock"]),
    "cf.load": ([f"cf load --no-update-db {CF}"], [f"designer --additional /LoadConfigFromFiles {CF} -updateConfigDumpInfo"]),
    "cf.loadFile": ([f"cf load --no-update-db {OUT}/1Cv8.cf"], [f"load --src {OUT}/1Cv8.cf"]), "cf.dump": ([f"cf decompile {CF}"], [f"decompile --current --out {CF}"]),
    "cf.unload": ([f"cf unload {OUT}/1Cv8.cf"], [f"unload {OUT}/1Cv8.cf"]), "cf.makeDist": ([f"cf make-dist {OUT}/1Cv8dist.cf"], [f"make-dist {OUT}/1Cv8dist.cf"]),
    "cf.compile": ([f"cf compile --src {CF} {OUT}/1Cv8.cf"], [f"compile --src {CF} --out {OUT}/1Cv8.cf"]), "cf.decompile": ([f"cf decompile --cf-file {OUT}/1Cv8.cf {CF}"], [f"decompile --in {OUT}/1Cv8.cf --out {CF}"]),
    "cfe.load": (["cfe load --extension-name Доработки --no-update-db src/cfe/Доработки", "cfe load --extension-name Исправления --no-update-db src/cfe/patch"], ["compileext src/cfe/Доработки Доработки", "compileext src/cfe/patch Исправления"]),
    "cfe.compile": ([f"cfe compile --src src/cfe/Доработки --extension-name Доработки {OUT}/cfe/Доработки.cfe", f"cfe compile --src src/cfe/patch --extension-name Исправления {OUT}/cfe/patch.cfe"],
                    [f"compileexttocfe --src src/cfe/Доработки --out {OUT}/cfe/Доработки.cfe", f"compileexttocfe --src src/cfe/patch --out {OUT}/cfe/patch.cfe"]),
    "cfe.dump": (["cfe decompile --extension-name Доработки src/cfe/Доработки", "cfe decompile --extension-name Исправления src/cfe/patch"], ["decompileext Доработки src/cfe/Доработки", "decompileext Исправления src/cfe/patch"]),
    "cfe.unload": ([f"cfe unload --extension-name Доработки {OUT}/cfe/Доработки.cfe", f"cfe unload --extension-name Исправления {OUT}/cfe/patch.cfe"], [f"unloadext {OUT}/cfe/Доработки.cfe Доработки", f"unloadext {OUT}/cfe/patch.cfe Исправления"]),
    "cfe.updateDb": (["infobase update --target Доработки", "infobase update --target Исправления"], ["updateext Доработки", "updateext Исправления"]),
    "cfe.decompile": ([f"cfe decompile --cfe-file {OUT}/cfe/Доработки.cfe --extension-name Доработки src/cfe/Доработки"], [f"loadext --file {OUT}/cfe/Доработки.cfe --extension Доработки", "decompileext Доработки src/cfe/Доработки"]),
    "epf.compileProcessor": ([f"epf compile --out {OUT}/epf -R src/epf"], [f"compileepf src/epf {OUT}/epf"]), "epf.decompileProcessor": ([f"epf decompile --out src/epf -R {OUT}/epf"], [f"decompileepf {OUT}/epf src/epf"]),
    "epf.compileReport": ([f"epf compile --out {OUT}/erf -R src/erf"], [f"compileepf src/erf {OUT}/erf"]), "epf.decompileReport": ([f"epf decompile --out src/erf -R {OUT}/erf"], [f"decompileepf {OUT}/erf src/erf"]),
    "run.enterprise": (["run enterprise --no-wait"], ["run --no-wait"]), "run.designer": (["run designer --no-wait"], ["designer --no-wait"]),
    "test.vanessa": (["test vanessa"], ["vanessa"]), "test.yaxunit": (["test yaxunit"], []), "syntaxCheck.run": (["validate syntax-check"], ["syntax-check"]),
    "test.loadExtensions": (["cfe load --extension-name Тесты tests/cfe/unit"], ["compileext tests/cfe/unit Тесты --updatedb"]),
    "test.compileExtensions": ([f"cfe compile --src tests/cfe/unit --extension-name Тесты {OUT}/tests/cfe/unit.cfe"], [f"compileexttocfe --src tests/cfe/unit --out {OUT}/tests/cfe/unit.cfe"]),
    "test.dumpExtensions": (["cfe decompile --extension-name Тесты tests/cfe/unit"], ["decompileext Тесты tests/cfe/unit"]),
    "test.compileEpf": ([f"epf compile --out {OUT}/tests/epf -R tests/epf"], [f"compileepf tests/epf {OUT}/tests/epf"]),
}
IB, SET = "/F./build/other", "{base}.ci.json"
# Параметр → значение и след, который он должен оставить в строке запуска: 3.x, 2.x.
TRACE: dict[str, tuple[Any, str, str]] = {
    "settingsFile": (SET, f"--settings {SET}", f"--settings {SET}"), "ibConnection": (IB, f"--ibconnection {IB}", f"--ibconnection {IB}"),
    "outputDirectory": ("build/свой каталог", "build/свой каталог", "build/свой каталог"), "outputName": ("сборка", "сборка", "сборка"), "extensions": (["Исправления"], "Исправления", "Исправления"),
    "lockMessage": ("Обновление базы", "--denied-message Обновление базы", "--lockmessage Обновление базы"), "accessCode": ("123", "--uccode 123", "--uccode 123"),
    "lockStart": ("2040-12-31T23:59:59", "2040-12-31T23:59:59", "--lockstart 2040-12-31T23:59:59"), "lockEnd": ("2041-01-01T03:00:00", "2041-01-01T03:00:00", "--lockend 2041-01-01T03:00:00"),
    "sessionFilter": ("appid=Designer|name=Админ", "--filter-app Designer --filter-name Админ", "--filter appid=Designer|name=Админ"), "sessionFilterMode": ("EXCEPT", "--filter-except", "--mode EXCEPT"),
    "keepSessionsUnlocked": (True, "--no-lock", "--with-nolock"), "sessionRetry": (5, "--retry 5", ""), "sessionTimeout": (10, "--timeout 10", ""), "sessionConnections": (True, "--connections", ""),
    "execute": ("build/out/epf/Загрузка.epf", "--execute build/out/epf/Загрузка.epf", "--execute build/out/epf/Загрузка.epf"), "command": ("Режим=1;Имя файла", "--command Режим=1;Имя файла", "--command Режим=1;Имя файла"),
}
NEEDS = {"cf.loadIncrement": {"sha": "abc1234"}, "epf.run": {"command": "Режим=1"}, "odata.query": {"resource": "Catalog_Номенклатура"}, "dependencies.upgrade": {"dependencyTarget": "minor"}, "test.configure": {"frameworks": ["vanessa"]},
         "env.selectProfile": {"profile": "default"}, "env.selectEnvironment": {"environment": ""}, "pipelines.run": {"pipeline": "нет"}}
SERVER = {"server.start", "server.restart", "server.debug", "server.stop"}


def said(r: dict[str, Any]) -> str:
    return "\n".join(str(r.get(k) or "") for k in ("stdout", "stderr", "refused"))


def lines(calls: list[dict[str, Any]]) -> list[str]:
    return [" ".join(c["argv"]) for c in calls]


def contract(lab: Lab, s: Stand) -> None:
    """Что опубликовано агенту и совпадает ли это с объявленным в package.json."""
    d = s.raw("listCommands")["result"]["descriptors"]
    s.exposed = {x["id"].removeprefix(ID): x for x in d}
    lab.add("agent.list", "Список команд для агента не пуст", len(d) > 50, tool="", area="contract", expected="больше 50 команд", actual=len(d))
    for i, x in s.exposed.items():
        lab.add(f"agent.{i}.about", f"{i}: у команды есть описание для агента", bool(x.get("title")), tool=i, area="contract", sev="minor", cause="no-title", expected="title", actual=x)
    for bad, code in (({"commandId": ID + "metadata.deleteObject", "args": []}, "COMMAND_NOT_EXPOSED"), ({"commandId": "workbench.action.quit", "args": []}, "COMMAND_NOT_EXPOSED"), ({"commandId": ""}, "INVALID_COMMAND_ID"),
                      ({"commandId": ID + "cf.load", "args": [{"wait": True}], "projectPath": str(s.box)}, "WORKSPACE_MISMATCH")):
        r = s.raw("executeCommand", bad)
        lab.add(f"channel.{code}.{bad['commandId'].rsplit('.', 1)[-1] or 'пусто'}", f"Канал отказывает: {code}", (r.get("error") or {}).get("code") == code, tool="", area="contract", sev="crit", cause="channel-guard", call=bad, expected=code, actual=r)
    r = s.raw("listCommands", token="0" * 64)
    lab.add("channel.token", "Канал не отвечает без верного ключа", (r.get("error") or {}).get("code") == "UNAUTHORIZED", tool="", area="contract", sev="crit", cause="channel-guard", expected="UNAUTHORIZED", actual=r)
    r = s.raw("нет такого")
    lab.add("channel.method", "Неизвестный метод канала даёт отказ", (r.get("error") or {}).get("code") == "UNKNOWN_METHOD", tool="", area="contract", cause="channel-guard", expected="UNKNOWN_METHOD", actual=r)


def schema(lab: Lab, s: Stand) -> None:
    """Параметры берутся у MCP-сервера: только их агент и может передать."""
    m = Mcp(s)
    try:
        s.tools = m.tools()
        for i, t in s.tools.items():
            p = t["inputSchema"].get("properties", {})
            lab.schema[i] = {"name": t["name"], "about": s.exposed.get(i, {}).get("title") or "", "fields": {k: v for k, v in p.items() if k not in ("wait", "projectPath")}, "required": t["inputSchema"].get("required", [])}
        lab.add("mcp.list", "MCP-сервер показывает все команды канала", set(s.tools) >= set(s.exposed), tool="", area="contract", cause="mcp-list", expected="все команды канала", actual=sorted(set(s.exposed) - set(s.tools)))
        path = "src/cf/Reports/АнализПродаж/Templates/ОсновнаяСхема/Ext/Template.xml"
        want = {"dcs.read": {"path": path}, "dcs.validate": {"path": path}, "dcs.typeDictionary": {"path": path}, "dcs.query": {"action": "parse", "path": path, "dataSet": "Продажи"}}
        for i, a in want.items():
            if i not in s.tools or s.major == 2:
                continue
            direct, text = lab.agent(s, i, a), m.call(s.tools[i]["name"], a)
            same = bool(direct.get("success")) and "Ошибка" not in text[:40]
            lab.add(f"mcp.{i}.params", f"{i}: параметры доходят через MCP-сервер", same if direct.get("success") else None, tool=i, param=next(iter(a)), area="param", sev="crit", cause="mcp-params", call={"tool": s.tools[i]["name"], "args": a}, expected=show(direct, 300), actual=text)
    finally:
        m.close()


def answers(lab: Lab, s: Stand) -> None:
    """Каждая команда вызывается без параметров, как её попробует агент."""
    v = f"v{s.major}"
    profile(s.ws, "", {"ibconnection": "/F./build/ib"})
    s.plan(vrunner={"extensions list": {"out": json.dumps([{"name": "Доработки"}, {"name": "Исправления"}], ensure_ascii=False)}, "": {}})
    ansi: list[str] = []
    order = [i for i in s.exposed if i not in NETWORK and i not in LAST] + [i for i in LAST if i in s.exposed]
    for i in s.exposed:
        if i in NETWORK:
            lab.add(f"agent.{i}.answer.{v}", f"{i}: ответ агенту", None, tool=i, expected="ответ", actual="не запускалась", note="Скачивает или публикует пакеты: на стенде не вызывается.")
    for i in order:
        if i == "project.select":
            args: dict[str, Any] = {"root": str(s.ws)}
        else:
            args = {k: x for k, x in NEEDS.get(i, {}).items()}
        s.calls()
        before = snapshot(s) if i.startswith("serviceFiles") else {}
        r = lab.agent(s, i, args, keep=f"{v}.{i}")
        calls, ui = s.calls(), s.ui()
        ran = lines(calls)
        asks = [u for u in ui if u["options"] or u["kind"].endswith(("Modal", "Pick", "Box", "Dialog"))]
        call = {"command": ID + i, "args": args}
        hang = bool(r.get("hang"))
        lab.add(f"agent.{i}.window.{v}", f"{i}: агенту отвечает команда, а не окно", not hang, tool=i, sev="crit", cause="agent-window", call=call, expected="ответ без вопросов: у экрана может никого не быть",
                actual=f"ответа нет, открыто окно: {asks or ui}")
        if hang:
            s.js("await vscode.commands.executeCommand('workbench.action.closeQuickOpen')")
            continue
        if s.exposed[i].get("supportsWait"):
            false = "не поддерживает wait: true" in said(r)
            made = sorted(set(snapshot(s)) - set(before)) if before else []
            lab.add(f"agent.{i}.answer.{v}", f"{i}: обещанный исход команды приходит", not false, tool=i, cause="agent-false-refusal", call=call, expected="success и вывод: в списке команд supportsWait: true", actual=show(r) + (f" При этом созданы файлы: {made}" if made else ""))
        else:
            lab.add(f"agent.{i}.answer.{v}", f"{i}: канал отвечает", "refused" not in r or bool(r["refused"].get("code")), tool=i, cause="channel", call=call, expected="ответ канала", actual=r)
        foreign = "autumn" in said(r) and s.major == 2 or "env.json" in said(r) and s.major == 3 and "env.json" not in str(args)
        lab.add(f"agent.{i}.profile.{v}", f"{i}: назван файл настроек своей версии", not foreign, tool=i, sev="minor", cause="profile-name", call=call, expected="autumn-properties.json для 3.x, env.json для 2.x", actual=r)
        if i in WORKS:
            lab.add(f"agent.{i}.usable.{v}", f"{i}: опубликованная команда доступна агенту", bool(calls) or r.get("success") is True, tool=i, cause="agent-refuses", call=call, expected=s.exposed[i].get("title"), actual=show(r))
        ansi += [i] if "\x1b[" in said(r) else []
        plan = PLAN.get(i)
        if plan:
            want = plan[0 if s.major == 3 else 1]
            if want:
                ok = len(ran) >= len(want) and all(any(re.fullmatch(re.escape(w) + (".*" if w.endswith("/") else "( .*)?"), x) for x in ran) for w in want)
                lab.add(f"launch.{i}.{v}", f"{i}: vrunner {s.runner} запущен с нужными аргументами", ok, tool=i, area="tool", sev="crit", cause="launch-args", call=call, expected=want, actual=ran or show(r))
        bad = [f"{' '.join(c['argv'])}: {'; '.join(j)}" for c in calls if (j := judge(c["argv"], s.major))]
        if calls:
            lab.add(f"judge.{i}.{v}", f"{i}: vrunner {s.runner} примет эту строку запуска", not bad, tool=i, area="tool", sev="crit", cause="launch-rejected", call=call, expected="команда и опции есть в vanessa-runner", actual=bad)
    lab.add(f"agent.ansi.{v}", "В ответах агенту нет управляющих кодов терминала", not ansi, tool=ansi[0] if ansi else "", sev="minor", cause="ansi", expected="текст без \\u001b[33m", actual=ansi)


def params(lab: Lab, s: Stand) -> None:
    """Каждый параметр из схемы меняет строку запуска или вызывает внятный отказ. Молча отброшенный параметр: ошибка."""
    v, base = f"v{s.major}", "autumn-properties" if s.major == 3 else "env"
    profile(s.ws, "ci", {"ibconnection": "/F./build/ci"})
    if s.major == 3:
        r = lab.agent(s, "cf.loadIncrement", {})
        lab.add("increment.sha", "cf.loadIncrement: на vanessa-runner 3 sha не нужен", bool(s.calls()) and r.get("success") is True, tool="cf.loadIncrement", param="sha", area="param", sev="minor", cause="increment-sha", call={"command": ID + "cf.loadIncrement"}, expected="cf load --increment src/cf", actual=show(r))
    for i, d in list(lab.schema.items()):
        if i in NETWORK or i in SERVER or not PLAN.get(i, ([], []))[0 if s.major == 3 else 1] and i not in ("epf.run", "cf.loadIncrement"):
            continue
        for p, spec in d["fields"].items():
            title = f"{i}: параметр {p} действует, vrunner {s.major}.x"
            if p == "updateDb":
                got = {}
                for x in (True, False):
                    s.calls()
                    lab.agent(s, i, {**NEEDS.get(i, {}), p: x})
                    got[x] = lines(s.calls())
                lab.add(f"param.{i}.{p}.{v}", title, got[True] != got[False], tool=i, param=p, area="param", cause="param-ignored", expected="разные строки запуска для true и false", actual=got[True])
                continue
            if p not in TRACE:
                continue
            value, *trace = TRACE[p]
            mark = trace[0 if s.major == 3 else 1].replace("{base}", base)
            value = value.replace("{base}", base) if isinstance(value, str) else value
            args = {**NEEDS.get(i, {}), p: value}
            s.calls()
            r = lab.agent(s, i, args)
            calls = s.calls()
            ran, call = lines(calls), {"command": ID + i, "args": args}
            if p in ("outputDirectory", "outputName") and i.startswith("epf."):    # сборка идёт во временный каталог, файлы переносятся после
                ok = value in json.dumps(r, ensure_ascii=False)
            else:
                ok = bool(ran) and bool(mark) and all(mark in x for x in ran) if p != "extensions" else bool(ran) and not any("Доработки" in x for x in ran)
            why, sev = "param-ignored", "major"
            if i.startswith("session."):
                why, sev = ("session-base", "crit") if p == "ibConnection" else ("session-time", "crit") if i == "session.lock" and p in ("lockStart", "lockEnd") else ("session-spare", "minor")
            told = not r.get("success") and bool(said(r).strip()) or p in said(r) or "не примен" in said(r)
            lab.add(f"param.{i}.{p}.{v}", title, ok or told, tool=i, param=p, area="param", sev=sev, cause=why, call=call,
                    expected=f"«{mark or value}» в строке запуска либо отказ с объяснением", actual={"запущено": ran, "ответ": show(r, 300)})
            bad = [f"{' '.join(c['argv'])}: {'; '.join(j)}" for c in calls if (j := judge(c["argv"], s.major))]
            if calls:
                lab.add(f"judge.{i}.{p}.{v}", f"{i}: vrunner примет строку запуска с {p}", not bad, tool=i, param=p, area="param", sev="crit", cause="launch-rejected", call=call, expected="команда и опции есть в vanessa-runner", actual=bad)


def snapshot(s: Stand) -> dict[str, int]:
    return {p.relative_to(s.ws).as_posix(): p.stat().st_size for p in s.ws.rglob("*") if p.is_file() and "/build/" not in p.as_posix()}
