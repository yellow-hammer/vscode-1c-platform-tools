"""Запуск: профили, окружения, цепочки, хуки, OData и те же команды из палитры."""

from __future__ import annotations

import http.server
import json
import shutil
import sys
import threading
import time
import urllib.parse
from typing import Any

from .agent import PLAN, lines, said
from .judge import judge
from .lab import Lab, show
from .stand import ID, Stand, profile, write

PY = f'"{sys.executable}"'


def profiles(lab: Lab, s: Stand) -> None:
    v, base = f"v{s.major}", "autumn-properties" if s.major == 3 else "env"
    s.plan()
    def run(i: str = "cf.load", **o: Any) -> tuple[str, dict[str, Any], dict[str, Any]]:
        s.calls()
        r = lab.agent(s, i, o)
        c = s.calls()
        return (lines(c) or [""])[0], (c or [{"env": {}}])[0]["env"], r
    def check(k: str, title: str, ok: bool, want: Any, got: Any, tool: str = "env.selectProfile", sev: str = "crit") -> None:
        lab.add(f"profile.{k}.{v}", title, ok, tool=tool, area="tool", sev=sev, cause="profile", expected=want, actual=got)
    profile(s.ws, "ci", {"ibconnection": "/F./build/ci"})
    r = lab.agent(s, "env.selectProfile", {"profile": "ci"})
    x, _, _ = run()
    check("named", "Выбранный профиль уходит в --settings", r.get("success") and f"--settings {base}.ci.json" in x, f"--settings {base}.ci.json", x or show(r))
    r = lab.agent(s, "env.selectProfile", {"profile": "нет такого"})
    x, _, _ = run()
    check("unknown", "Неизвестный профиль отклонён, прежний остался", r.get("success") is False and f"{base}.ci.json" in x, "отказ, профиль ci", [show(r), x])
    st = lab.agent(s, "env.status", {})
    data = json.loads(st.get("stdout") or "{}")
    check("status", "env.status называет активный профиль и базу", data.get("activeProfileId") == "ci" and "/F./build/ci" in json.dumps(data, ensure_ascii=False), {"activeProfileId": "ci", "база": "/F./build/ci"}, data, "env.status")
    lab.agent(s, "env.selectProfile", {"profile": "default"})
    write(s.ws / "env.local.json", json.dumps({"--ibconnection": "/F./build/личная", "--db-user": "Я"}, ensure_ascii=False))
    x, _, _ = run()
    check("local", "env.local.json перекрывает базу профиля", "--ibconnection /F./build/личная" in x and "--db-user Я" in x, "--ibconnection /F./build/личная --db-user Я", x)
    x, _, _ = run(ibConnection="/F./build/явная")
    check("explicit", "Строка подключения из вызова сильнее env.local.json", "--ibconnection /F./build/явная" in x and "личная" not in x, "--ibconnection /F./build/явная", x)
    (s.ws / "env.local.json").unlink()
    write(s.ws / ".git/HEAD", "ref: refs/heads/feature/RS-1\n")
    write(s.ws / ".git/config", "[core]\n\trepositoryformatversion = 0\n")
    (s.ws / ".git/objects").mkdir(exist_ok=True)
    (s.ws / ".git/refs/heads").mkdir(parents=True, exist_ok=True)
    profile(s.ws, "", {"ibconnection": "/F./build/${gitBranch}"})
    x, _, _ = run()
    check("branch", "${gitBranch} заменён именем ветки", "/F./build/feature-RS-1" in x, "--ibconnection /F./build/feature-RS-1", x)
    profile(s.ws, "", {"ibconnection": "/F./build/ib"})
    for f, t in {".env": "MAPVAR_A=общий\nMAPVAR_B=общий\nMAPVAR_C=общий\nMAPVAR_D=общий # хвост\nMAPVAR_E=\"в кавычках # не хвост\"\nMAPVAR_F=${MAPVAR_A}-${НЕТ:-запас}\n", ".env.local": "MAPVAR_B=личный\n", ".env.test": "MAPVAR_C=тест\n", ".env.test.local": "MAPVAR_D=тест личный\n"}.items():
        write(s.ws / f, t)
    _, e, _ = run()
    check("env", "Переменные .env и .env.local дошли до vrunner", (e.get("MAPVAR_A"), e.get("MAPVAR_B"), e.get("MAPVAR_C")) == ("общий", "личный", "общий"), {"A": "общий", "B": "личный", "C": "общий"}, e, "env.selectEnvironment")
    check("env-syntax", "Комментарий, кавычки и ссылки в .env разобраны", (e.get("MAPVAR_D"), e.get("MAPVAR_E"), e.get("MAPVAR_F")) == ("общий", "в кавычках # не хвост", "общий-запас"), {"D": "общий", "E": "в кавычках # не хвост", "F": "общий-запас"}, e, "env.selectEnvironment")
    r = lab.agent(s, "env.selectEnvironment", {"environment": "test"})
    _, e, _ = run()
    check("env-named", "Окружение test накладывается поверх общего", (e.get("MAPVAR_B"), e.get("MAPVAR_C"), e.get("MAPVAR_D")) == ("личный", "тест", "тест личный"), {"B": "личный", "C": "тест", "D": "тест личный"}, [show(r), e], "env.selectEnvironment")
    lab.agent(s, "env.selectEnvironment", {"environment": ""})
    for f in (".env", ".env.local", ".env.test", ".env.test.local"):
        (s.ws / f).unlink()
    shutil.rmtree(s.ws / ".git")


def pipelines(lab: Lab, s: Stand) -> None:
    v = f"v{s.major}"
    mark = lambda n, code=0: f'{PY} -c "import sys; open(\'шаги.txt\',\'a\',encoding=\'utf-8\').write(\'{n} \'); sys.exit({code})"'  # noqa: E731
    sh = lambda i, code=0, **o: {"id": i, "type": "shell", "script": mark(i, code), **o}  # noqa: E731
    cmd = lambda i, c, **o: {"id": i, "type": "command", "command": ID + c, **o}  # noqa: E731
    e = lambda a, b, on="success": {"from": a, "to": b, "on": on}  # noqa: E731
    cases: dict[str, tuple[str, list[dict], list[dict], dict, bool, set[str], set[str]]] = {
        "chain": ("Цепочка идёт по порядку", [sh("a"), sh("b"), sh("c")], [e("a", "b"), e("b", "c")], {}, True, {"a", "b", "c"}, set()),
        "error": ("Ветка ошибки выбирается по исходу", [sh("a", 1), sh("b"), sh("c")], [e("a", "b"), e("a", "c", "error")], {}, None, {"a", "c"}, {"b"}),
        "fail": ("Упавший шаг без ветки ошибки роняет цепочку", [sh("a", 1), sh("b")], [e("a", "b")], {}, False, {"a"}, {"b"}),
        "always": ("Связь always срабатывает после ошибки", [sh("a", 1), sh("b")], [e("a", "b", "always")], {}, None, {"a", "b"}, set()),
        "disabled": ("Выключенный шаг пропущен, цепочка идёт дальше", [sh("a"), sh("b", enabled=False), sh("c")], [e("a", "b"), e("b", "c")], {}, True, {"a", "c"}, {"b"}),
        "join": ("Шаг join: all ждёт обе ветки", [sh("a"), sh("b"), sh("c", join="all")], [e("a", "c"), e("b", "c")], {}, True, {"a", "b", "c"}, set()),
        "params": ("Параметр подставлен в шаг", [{"id": "a", "type": "shell", "script": mark("{{кто}}")}], [], {"params": {"кто": "имя"}}, True, {"имя"}, set()),
        "confirm": ("Пауза в запуске от агента: ошибка, а не ожидание", [{"id": "a", "type": "confirm", "message": "Продолжать?"}, sh("b")], [e("a", "b")], {}, False, set(), {"b"}),
        "timeout": ("Ограничение времени прерывает шаг", [{"id": "a", "type": "shell", "script": f'{PY} -c "import time; time.sleep(20)"', "timeout": 1}, sh("b")], [e("a", "b")], {}, False, set(), {"b"}),
    }
    write(s.ws / ".1cpt/pipelines.json", json.dumps({"version": 2, "pipelines": [{"id": k, "name": t, "nodes": n, "edges": g, **x} for k, (t, n, g, x, *_) in cases.items()]
          + [{"id": "cmds", "name": "Команды", "profile": "ci", "nodes": [cmd("l", "cf.load", options={"updateDb": True}), cmd("u", "cfe.updateDb")], "edges": [e("l", "u")]}]}, ensure_ascii=False))
    for k, (title, _, _, _, good, ran, skipped) in cases.items():
        (s.ws / "шаги.txt").unlink(missing_ok=True)
        t = time.monotonic()
        r = lab.agent(s, "pipelines.run", {"pipeline": k})
        done = (s.ws / "шаги.txt").read_text(encoding="utf-8").split() if (s.ws / "шаги.txt").is_file() else []
        ok = good in (None, r.get("success")) and ran <= set(done) and not skipped & set(done) and (k != "chain" or done == ["a", "b", "c"]) and time.monotonic() - t < 12
        lab.add(f"pipeline.{k}.{v}", f"Пайплайн: {title}", ok, tool="pipelines.run", area="tool", cause="pipeline-params" if k == "params" else "pipeline", call={"command": ID + "pipelines.run", "args": {"pipeline": k}}, expected={"success": good, "выполнены": sorted(ran), "пропущены": sorted(skipped)}, actual={"выполнены": done, "ответ": show(r, 900)})
    profile(s.ws, "ci", {"ibconnection": "/F./build/ci"})
    s.plan()
    s.calls()
    r = lab.agent(s, "pipelines.run", {"pipeline": "cmds"})
    got, name = lines(s.calls()), "autumn-properties.ci.json" if s.major == 3 else "env.ci.json"
    lab.add(f"pipeline.commands.{v}", "Пайплайн: шаги-команды запущены с профилем и параметрами цепочки", len(got) == 3 and all(name in x for x in got) and "--no-update-db" not in got[0] and "designer" not in got[0], tool="pipelines.run", area="tool", sev="crit", cause="pipeline", expected=f"3 запуска с --settings {name}, первый обновляет базу", actual={"запущено": got, "ответ": show(r, 500)})


def hooks(lab: Lab, s: Stand) -> None:
    v = f"v{s.major}"
    mark = lambda n, code=0: f'{PY} -c "import sys; open(\'хуки.txt\',\'a\',encoding=\'utf-8\').write(\'{n} \'); sys.exit({code})"'  # noqa: E731
    f = s.ws / "хуки.txt"
    def run(table: dict[str, Any], code: int = 0) -> tuple[list[str], int, dict[str, Any]]:
        write(s.ws / ".1cpt/hooks.json", json.dumps({"version": 1, "hooks": table}, ensure_ascii=False))
        f.unlink(missing_ok=True)
        s.plan(vrunner={"": {"code": code}})
        s.calls()
        r = lab.agent(s, "cf.load")
        return f.read_text(encoding="utf-8").split() if f.is_file() else [], len(s.calls()), r
    me = ID + "cf.load"
    for k, title, table, code, want, launched, good in (
        ("order", "pre и post выполнены вокруг команды", {me: {"pre": [mark("pre1"), mark("pre2")], "post": mark("post"), "onError": mark("err")}}, 0, ["pre1", "pre2", "post"], 1, True),
        ("error", "При ошибке команды идёт onError, а не post", {me: {"pre": mark("pre"), "post": mark("post"), "onError": mark("err")}}, 1, ["pre", "err"], 1, False),
        ("stop", "Упавший pre не пускает команду", {me: {"pre": mark("pre", 1), "post": mark("post"), "onError": mark("err")}}, 0, ["pre", "err"], 0, False),
        ("continue", "continueOnError пропускает ошибку pre", {me: {"pre": {"command": mark("pre", 1), "continueOnError": True}, "post": mark("post")}}, 0, ["pre", "post"], 1, True),
        ("star", "Хук «*» действует на любую команду", {"*": {"pre": mark("все")}}, 0, ["все"], 1, True)):
        done, n, r = run(table, code)
        lab.add(f"hook.{k}.{v}", f"Хуки: {title}", (done, n, r.get("success")) == (want, launched, good), tool="cf.load", area="tool", cause="hook", expected={"хуки": want, "запусков vrunner": launched, "success": good}, actual={"хуки": done, "запусков vrunner": n, "ответ": show(r, 600)})
    (s.ws / ".1cpt/hooks.json").unlink()
    s.plan()


class Fake(http.server.BaseHTTPRequestHandler):
    seen: list[dict[str, Any]] = []
    answer: tuple[int, str, str] = (200, "application/json", "{}")

    def _do(self) -> None:
        n = int(self.headers.get("Content-Length") or 0)
        Fake.seen.append({"method": self.command, "path": self.path, "body": self.rfile.read(n).decode("utf-8") if n else "", "auth": self.headers.get("Authorization")})
        code, kind, body = Fake.answer
        data = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = do_PATCH = do_PUT = do_DELETE = _do

    def log_message(self, *_: Any) -> None:
        pass


def odata(lab: Lab, s: Stand) -> None:
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_port}/ib"
    profile(s.ws, "", {"ibconnection": "/F./build/ib", "db-user": "Админ", "db-pwd": "па:роль"})
    rows = json.dumps({"odata.count": "250", "value": [{"Ref_Key": "1", "Description": "Стол"}, {"Ref_Key": "2", "Description": "Стул"}]}, ensure_ascii=False)
    def ask(answer: tuple[int, str, str] = (200, "application/json", rows), **o: Any) -> tuple[dict[str, Any], dict[str, Any], dict[str, list[str]]]:
        Fake.seen.clear()
        Fake.answer = answer
        r = lab.agent(s, "odata.query", {"url": url, **o})
        q = Fake.seen[0] if Fake.seen else {"path": "", "method": "", "body": "", "auth": None}
        u = urllib.parse.urlsplit(q["path"])
        return r, q, {"path": [urllib.parse.unquote(u.path)], **urllib.parse.parse_qs(u.query, keep_blank_values=True)}
    def check(k: str, title: str, ok: bool, want: Any, got: Any, param: str | None = None) -> None:
        lab.add(f"odata.{k}", f"odata.query: {title}", bool(ok), tool="odata.query", param=param, area="param" if param else "answer", sev="crit", cause="odata", expected=want, actual=got)
    r, q, p = ask(resource="Catalog_Номенклатура", filter="Description eq 'А+Б & В' and Цена gt 10", select="Ref_Key,Description", orderby="Description desc", expand="Владелец", top=5, skip=10)
    check("path", "адрес набора", p["path"][0] == "/ib/odata/standard.odata/Catalog_Номенклатура", "/ib/odata/standard.odata/Catalog_Номенклатура", p["path"], "resource")
    for k, w in {"filter": "Description eq 'А+Б & В' and Цена gt 10", "select": "Ref_Key,Description", "orderby": "Description desc", "expand": "Владелец", "top": "5", "skip": "10"}.items():
        check(k, f"параметр ${k} дошёл без искажений", p.get(f"${k}") == [w], w, p.get(f"${k}") or "нет", k)
    import base64
    check("auth", "учётная запись взята из профиля", q["auth"] == "Basic " + base64.b64encode("Админ:па:роль".encode()).decode(), "Basic Админ:па:роль в UTF-8", q["auth"])
    check("rows", "записи и общее число в ответе", r.get("success") and "Стул" in json.dumps(r, ensure_ascii=False) and "250" in json.dumps(r, ensure_ascii=False), "2 записи, всего 250", show(r))
    r, q, p = ask(resource="Catalog_Номенклатура(guid'11111111-1111-1111-1111-111111111111')", answer=(200, "application/json", '{"Ref_Key": "1"}'))
    check("item", "адрес элемента", p["path"][0].endswith("Catalog_Номенклатура(guid'11111111-1111-1111-1111-111111111111')"), "Catalog_Номенклатура(guid'…')", p["path"])
    r, q, _ = ask(resource="Catalog_Номенклатура", method="POST", body={"Description": "Шкаф"}, answer=(201, "application/json", '{"Ref_Key": "3"}'))
    check("post", "тело POST ушло как JSON", q["method"] == "POST" and json.loads(q["body"] or "{}") == {"Description": "Шкаф"} and r.get("success"), {"Description": "Шкаф"}, [q, show(r, 200)], "body")
    r, q, _ = ask(resource="Catalog_Номенклатура", method="POST", body='{"Description": "Шкаф"}', answer=(201, "application/json", '{"Ref_Key": "3"}'))
    check("post-text", "тело POST строкой JSON", json.loads(q["body"] or "{}") == {"Description": "Шкаф"}, {"Description": "Шкаф"}, q, "body")
    for code, body in ((401, ""), (404, '{"odata.error": {"message": {"value": "Набор не найден"}}}'), (500, '{"odata.error": {"message": {"value": "Поле не найдено"}}}')):
        r, _, _ = ask(resource="Catalog_Номенклатура", answer=(code, "application/json", body))
        check(f"code-{code}", f"ответ сервера {code}: отказ с объяснением", r.get("success") is False and (str(code) in said(r) or "найден" in said(r)), f"success: false, {code}", show(r))
    r, q, _ = ask(resource="Catalog_Номенклатура", method="УДАЛИТЬ")
    check("method", "неизвестный метод отклонён без запроса", r.get("success") is False and not q["method"], "отказ", show(r), "method")
    r, q, p = ask(resource="Catalog_Номенклатура", top=0)
    check("top-zero", "top: 0 не превращается в чтение всего набора", p.get("$top") == ["0"] or r.get("success") is False, "$top=0 или отказ", p, "top")
    srv.shutdown()
    profile(s.ws, "", {"ibconnection": "/F./build/ib"})


def palette(lab: Lab, s: Stand) -> None:
    """Та же команда из палитры запускает vrunner с теми же аргументами, что и у агента."""
    v = f"v{s.major}"
    s.plan(vrunner={"extensions list": {"out": json.dumps([{"name": "Доработки"}, {"name": "Исправления"}], ensure_ascii=False)}, "": {}})
    answers = [{"kind": "QuickPick", "text": "Загрузка", "value": "Только загрузить"}] + [{"kind": "QuickPick", "value": ".*"}] * 3 + [{"kind": "Information", "value": "Нет"}, {"kind": "InformationModal", "value": "Нет"}]
    extra = {"cf.loadByList": (["cf load --no-update-db --list"], ["designer --additional"]), "cfe.loadByList": ([], [])}
    for i, plan in {**PLAN, **extra}.items():
        want = plan[0 if s.major == 3 else 1]
        if not want or i.startswith(("session.", "test.")) or i in ("infobase.dumpDt", "infobase.create"):
            continue
        got: list[dict[str, Any]] = []
        bare = lambda x: x.replace(" --no-update-db", "").replace(" --no-wait", "")  # noqa: E731
        ok, broke = False, ""
        for _ in range(2):    # команда идёт задачей редактора: на загруженной машине запуск может потеряться, тогда пробуем ещё раз
            got.clear()
            s.calls()
            try:
                s.cmd(i, answers=[dict(a) for a in answers])
            except (RuntimeError, TimeoutError) as e:
                broke = str(e)[:400]
                break
            for _ in range(80):
                got += s.calls()
                if ok := all(any(bare(w) in bare(x) for x in lines(got)) for w in want):
                    break
                time.sleep(0.1)
            if ok:
                break
        if broke:
            lab.add(f"palette.{i}.{v}", f"{i} из палитры", False, tool=i, area="tool", sev="crit", cause="palette", expected=want, actual=broke)
            continue
        ran, ui = lines(got), s.ui()
        lab.add(f"palette.{i}.{v}", f"{i} из палитры запускает то же, что у агента", ok, tool=i, area="tool", sev="crit", cause="palette", call={"command": ID + i}, expected=want, actual={"запущено": ran, "окна": [[u["text"][:120], u["options"][:4]] for u in ui]})
        bad = [f"{' '.join(c['argv'])}: {'; '.join(j)}" for c in got if (j := judge(c["argv"], s.major))]
        if got:
            lab.add(f"judge.palette.{i}.{v}", f"{i} из палитры: vrunner примет строку запуска", not bad, tool=i, area="tool", sev="crit", cause="launch-rejected", expected="команда и опции есть", actual=bad)
