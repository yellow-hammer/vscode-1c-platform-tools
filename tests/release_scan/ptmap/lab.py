"""Учёт проверок: что вызвали, что ожидали, что получили."""

from __future__ import annotations

import fnmatch
import json
import re
import threading
from typing import Any

from .stand import Stand

AREAS = {"tool": "Команда", "param": "Параметр", "answer": "Формирование ответа", "write": "Запись", "index": "Чтение проекта", "contract": "Объявления"}


def hide(text: str) -> str:
    """Без путей этой машины: ответы попадают в карту и в тексты issue."""
    text = re.sub(r"[^\s\"'`(<>|:]*ptmap-\w+[/\\]+(?:\d+[/\\]+)?[\w-]+(?:[/\\]+проект(?=[/\\\"'\s,;)\]]|$))?", "~", text)
    return re.sub(r"[^\s\"'`(<>]*[/\\](?:onescript|java|editor|mcp)-\d[\w.]*[/\\]", "…/", text)


def norm(text: str) -> str:
    """То, что меняется от запуска к запуску: время, номера, случайные имена."""
    text = re.sub(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", "<uuid>", hide(text))
    text = re.sub(r"\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?Z?", "<время>", text)
    text = re.sub(r"20\d{6}_\d{6}", "<время>", text)
    text = re.sub(r"\b[0-9a-f]{24,}\b", "<hash>", text)
    return re.sub(r'("durationMs": ?)\d+', r"\g<1>0", text)


def show(v: Any, limit: int = 1500) -> str:
    if isinstance(v, dict):
        v = {k: x for k, x in v.items() if k not in ("startedAt", "finishedAt", "durationMs", "projectRoot") and x not in ("", None)}
    return norm(v if isinstance(v, str) else json.dumps(v, ensure_ascii=False))[:limit]


class Lab:
    def __init__(self, known: list[dict[str, Any]]):
        self.known, self.checks, self.count, self.snap, self.lock = known, [], 0, {}, threading.Lock()
        self.schema: dict[str, dict[str, Any]] = {}

    def agent(self, s: Stand, id: str, opts: dict[str, Any] | None = None, keep: str = "", **more: Any) -> dict[str, Any]:
        """Вызов агента. Ответ под именем keep сравнивается с прошлой версией."""
        r = s.agent(id, opts, **more)
        with self.lock:
            self.count += 1
            if keep:
                self.snap[keep] = {"tool": id, "args": json.loads(hide(json.dumps(opts or {}, ensure_ascii=False))), "answer": show(r, 5000)}
        return r

    def add(self, cid: str, title: str, ok: bool | None, *, tool: str, param: str | None = None, area: str = "answer", sev: str = "major", cause: str = "", call: Any = None, expected: Any = "",
            actual: Any = "", note: str = "", table: str | None = None, at: str | None = None) -> bool | None:
        rec: dict[str, Any] = {"id": cid, "title": title, "status": "skip" if ok is None else "pass" if ok else "fail", "tool": tool, "param": param, "area": area, "sev": sev, "cause": cause or cid}
        for k, v in (("table", table), ("at", at), ("note", note)):
            if v:
                rec[k] = v
        if call is not None:
            rec["call"] = json.loads(norm(json.dumps(call, ensure_ascii=False)))
        text = lambda v: v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)  # noqa: E731
        if ok is not True:
            rec["expected"], rec["actual"] = text(expected), norm(text(actual))[:1800]
            for k in self.known:
                if any(fnmatch.fnmatchcase(cid, p) for p in k["checks"]) and re.search(k.get("actual", ""), rec["actual"], re.S):
                    rec["known"] = {x: k[x] for x in ("url", "title", "random") if x in k}
                    break
        elif expected != "":
            rec["expected"] = text(expected)[:600]
        with self.lock:
            self.checks.append(rec)
        return ok

    def safe(self, title: str, f: Any, *a: Any) -> None:
        """Сбой в самой проверке не останавливает сканер, а становится записью в отчёте."""
        try:
            f(*a)
        except Exception as e:  # noqa: BLE001
            import traceback
            self.add(f"scanner.{title}", f"Проверка «{title}» не выполнена", False, tool="", area="contract", cause="scanner", expected="проверка дошла до конца", actual=hide(traceback.format_exc()[-1200:]), note=f"{type(e).__name__}: {e}")
