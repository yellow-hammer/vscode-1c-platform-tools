"""Решение по выпуску: что останавливает, что только показано, и подтверждение вторым прогоном."""

from __future__ import annotations

from typing import Any

OK, BROKEN, DOWN, PARTIAL, FAILED = 0, 1, 2, 3, 4


def rename(i: str) -> bool:
    """Пропажа такой проверки не поломка: файл документации переименован, пункт меню убран. Об убранной настройке говорит сама setting.<имя>."""
    return i.startswith(("docs.", "used.", "titled.")) or i.startswith("setting.") and i.endswith((".about", ".default"))


def own(i: str) -> bool:
    """Запись о самом сканере, а не о расширении."""
    return i.startswith("scanner.")


def down(rep: dict[str, Any]) -> list[str]:
    """Почему редактор с расширением не запустился: причины без повторов."""
    return list(dict.fromkeys(str(c["actual"]) for c in rep["checks"] if c["id"].startswith("scanner.stand.") and c["status"] == "fail"))


def short(lines: list[str], most: int = 20) -> list[str]:
    """Начало длинного списка: сводку читают целиком."""
    return lines if len(lines) <= most else [*lines[:most], f"и ещё {len(lines) - most}, все на карте"]


def gaps(rep: dict[str, Any]) -> list[str]:
    """Почему отчёт неполный: самопроверка не прошла или проверка оборвалась."""
    return [c["title"] for c in rep["checks"] if own(c["id"]) and c["status"] == "fail"]


def schema(new: dict[str, Any], old: dict[str, Any]) -> list[dict[str, Any]]:
    """Чем отличаются команды агента и их параметры; bad: прежний вызов больше не подойдёт."""
    out = []
    for t in sorted(set(old["schema"]) | set(new["schema"])):
        x, y = old["schema"].get(t), new["schema"].get(t)
        if not x or not y:
            out.append({"tool": t, "what": "новая команда" if y else "команда убрана", "bad": not y})
            continue
        if not x["agent"] or not y["agent"]:   # параметры есть только у команд, которые видит агент
            if x["agent"] != y["agent"]:
                out.append({"tool": t, "what": "открыта агенту" if y["agent"] else "больше не доступна агенту", "bad": x["agent"]})
            continue
        for p in sorted(set(x["params"]) | set(y["params"])):
            m, n = x["params"].get(p), y["params"].get(p)
            if not m or not n:
                out.append({"tool": t, "param": p, "what": "новый параметр" if n else "параметр убран", "kind": "required" if n else "", "bad": not n or p in y["required"]})
            else:
                for key, title in (("type", "тип"), ("enum", "список значений"), ("description", "описание")):
                    if m[key] != n[key]:
                        out.append({"tool": t, "param": p, "what": f"изменилось: {title}", "kind": key, "bad": key == "type" or key == "enum" and bool(n[key]) and (not m[key] or bool(set(map(str, m[key])) - set(map(str, n[key])))), "old": m[key], "new": n[key]})
        for p in sorted(set(x["required"]) ^ set(y["required"])):
            if p in x["params"] and p in y["params"]:
                out.append({"tool": t, "param": p, "what": "стал обязательным" if p in y["required"] else "больше не обязателен", "kind": "required", "bad": p in y["required"]})
        if x["description"] != y["description"]:
            out.append({"tool": t, "what": "изменилось описание", "bad": False, "old": x["description"], "new": y["description"]})
    return out


def stops(new: dict[str, Any], old: dict[str, Any]) -> dict[str, str]:
    """Что работало в прошлой версии и перестало: номер проверки или места в схеме → причина."""
    out: dict[str, str] = {}
    for s in schema(new, old):
        if s["bad"]:
            where = s["tool"] + (f".{s['param']}" if s.get("param") else "")
            out[f"schema.{where}" + (f".{s['kind']}" if s.get("kind") else "")] = f"{where}: {s['what']}"
    now = {c["id"]: c for c in new["checks"]}
    for c in old["checks"]:
        got = now.get(c["id"])
        if c["status"] != "pass" or own(c["id"]) or c["id"].startswith("docs.") or got and (got.get("known") or {}).get("random"):
            continue   # текст документации и сбои, которые зависят от случая, видны на карте, но выпуск не держат
        if got and got["status"] == "pass" or not got and rename(c["id"]):
            continue
        if got and got["status"] == "fail":
            out[c["id"]] = f"{c['title']}: не прошла"
        elif not {f"schema.{c.get('tool')}", f"schema.{c.get('tool')}.{c.get('param')}"} & set(out):   # убранный параметр уже назван
            out[c["id"]] = f"{c['title']}: " + ("пропущена" if got else "пропала")
    return out


def accepted(found: dict[str, str], rules: list[dict[str, str]], baseline: str) -> dict[str, str]:
    """Без изменений, которые приняты намеренно. Запись действует только для своей прошлой версии."""
    skip = {r["id"] for r in rules if r["baseline"] == baseline}
    return {i: why for i, why in found.items() if i not in skip}


def blame(new: dict[str, Any], old: dict[str, Any]) -> list[str]:
    """Не прошли в обеих версиях, а в известных ошибках их нет: старая могла не пройти случайно и скрыть поломку."""
    was = {c["id"] for c in old["checks"] if c["status"] == "fail"}
    return [c["id"] for c in new["checks"] if c["status"] == "fail" and c["id"] in was and not c.get("known") and not own(c["id"])]


def best(a: dict[str, Any], b: dict[str, Any]) -> dict[str, Any]:
    """Два прогона прошлой версии вместе: проверка прошла, если прошла хоть раз."""
    base, other = (a, b) if len(gaps(a)) < len(gaps(b)) else (b, a)
    passed = {c["id"]: c for c in other["checks"] if c["status"] == "pass" and not own(c["id"])}
    out = dict(base, checks=[passed.pop(c["id"], c) for c in base["checks"]])
    out["checks"] += passed.values()
    return out


def confirm(first: dict[str, str], second: dict[str, str]) -> tuple[dict[str, str], dict[str, str]]:
    """Подтверждённое двумя прогонами и случившееся только в одном."""
    return {i: w for i, w in second.items() if i in first}, {i: w for i, w in {**first, **second}.items() if (i in first) != (i in second)}


def code(new: dict[str, Any], old: dict[str, Any] | None, broken: dict[str, str], why: list[str]) -> int:
    if down(new):
        return DOWN
    if broken:
        return BROKEN
    return PARTIAL if why or not old or gaps(old) or gaps(new) else OK
