"""Сборка отчёта, сравнение с прошлой версией, HTML-карта и черновики issue."""

from __future__ import annotations

import datetime
import json
import platform
import re
from pathlib import Path
from typing import Any

from . import gate
from .causes import cause
from .lab import AREAS, Lab
from .truth import FOLDER, RU
from .units import GROUPS, SOURCES, group_of, table_for

HERE = Path(__file__).resolve().parent
SEV = {"crit": 0, "major": 1, "minor": 2}


def build(lab: Lab, static: dict[str, Any], version: str, seconds: float) -> dict[str, Any]:
    seen: dict[str, int] = {}
    for c in lab.checks:
        n = seen[c["id"]] = seen.get(c["id"], 0) + 1
        if n > 1:
            c["id"] += f"#{n}"
        runner = re.search(r"\.v([23])(?:#\d+)?$", c["id"])
        if runner and "vrunner" not in c["title"]:    # одна проверка на двух версиях vanessa-runner
            c["title"] += f", vrunner {runner[1]}.x"
        c["table_kind"], c["table"] = c.get("table"), table_for(c)
        if not c["table_kind"]:
            del c["table_kind"]
        c["at"] = c.get("at") or default_at(c, static)
        if not c["at"]:
            del c["at"]
    schema = {n: {"agent": bool(u.get("name")), "description": u.get("about") or "", "group": group_of(n), "params": {p: {"type": kind(s), "description": s.get("description") or "", "enum": enum(s)} for p, s in u["fields"].items()}, "required": u.get("required") or []}
              for n, u in sorted(lab.schema.items())}
    return {"format": 1, "version": version, "version_line": f"1C: Platform Tools {version}", "platform": f"{platform.system()} {platform.machine()}", "date": datetime.datetime.now().astimezone().isoformat(timespec="minutes"),
            "seconds": round(seconds, 1), "calls": lab.count, "schema": schema, "static": static, "checks": sorted(lab.checks, key=lambda c: c["id"]), "answers": lab.snap}


def default_at(c: dict[str, Any], static: dict[str, Any]) -> str | None:
    t = static.get("tools", {}).get(c.get("tool") or "")
    return ((t["params"].get(c.get("param") or "") or {}).get("at") or f"{t['handler']['file']}:{t['handler']['line']}") if t else None


def kind(s: dict[str, Any]) -> str:
    t = s.get("type") or next((x.get("type") for x in s.get("anyOf", []) if x.get("type") != "null"), None) or "любой"
    if isinstance(t, list):
        t = next((x for x in t if x != "null"), "любой")
    if t == "array":
        return f"array<{kind(s.get('items') or {})}>"
    return t


def enum(s: dict[str, Any]) -> list[Any]:
    return s.get("enum") or (s.get("items") or {}).get("enum") or []


# ─────────────────────────── сравнение версий ───────────────────────────────

def compare(new: dict[str, Any], old: dict[str, Any], broken: dict[str, str]) -> dict[str, Any]:
    """Что показать на вкладке «Изменения». Что отвалилось, решает gate: карта и сводка не должны с ним спорить."""
    a, b = {c["id"]: c for c in old["checks"]}, {c["id"]: c for c in new["checks"]}
    failed = lambda c: c and c["status"] == "fail"  # noqa: E731
    out: dict[str, Any] = {"old": old["version"], "new": new["version"], "broken": broken,
                           "regressed": [i for i in broken if i in b],
                           "lost": [w for i, w in broken.items() if i not in b],
                           "appeared": [i for i, c in b.items() if failed(c) and not failed(a.get(i)) and i not in broken and not i.startswith("scanner.")],
                           "fixed": [i for i, c in a.items() if failed(c) and i in b and b[i]["status"] == "pass"]}
    answers = []
    for key in sorted(set(old["answers"]) & set(new["answers"])):
        x, y = old["answers"][key], new["answers"][key]
        if x["answer"] == y["answer"]:
            continue
        answers.append({"tool": y["tool"], "args": y["args"], "old": x["answer"][:2500], "new": y["answer"][:2500], "delta": delta(x["answer"], y["answer"])})
    out.update(schema=gate.schema(new, old), answers=answers)
    return out


def delta(old: str, new: str) -> list[str]:
    x, y = old.split("\n"), new.split("\n")
    return [f"− {i}"[:220] for i in x if i.strip() and i not in set(y)][:8] + [f"+ {i}"[:220] for i in y if i.strip() and i not in set(x)][:8]


# ─────────────────────────── группы по причинам ─────────────────────────────

def groups(rep: dict[str, Any], diff: dict[str, Any] | None) -> list[dict[str, Any]]:
    reg = set(diff["regressed"]) if diff else set()
    out: dict[str, dict[str, Any]] = {}
    for c in rep["checks"]:
        if c["status"] != "fail":
            continue
        g = out.setdefault(c["cause"], {"cause": c["cause"], **cause(c["cause"]), "checks": [], "sev": "minor", "regressed": 0, "new": 0})
        if g["title"] == c["cause"]:
            g["title"] = c["title"]
        g["checks"].append(c["id"])
        g["sev"] = min(g["sev"], c["sev"], key=SEV.get)
        g["regressed"] += c["id"] in reg
        g["new"] += not c.get("known")
    return sorted(out.values(), key=lambda g: (-g["regressed"], g["kind"] != "bug", SEV[g["sev"]], -len(g["checks"])))


def summary(rep: dict[str, Any], diff: dict[str, Any] | None) -> str:
    n = {s: sum(c["status"] == s for c in rep["checks"]) for s in ("pass", "fail", "skip")}
    lines = [f"{rep['version_line']}: проверок {len(rep['checks'])}, порядок {n['pass']}, сбои {n['fail']}, без проверки {n['skip']}. Вызовов {rep['calls']}, {rep['seconds']} с."]
    by = {c["id"]: c for c in rep["checks"]}
    if diff:
        lines.append(f"По сравнению с {diff['old']}: отвалилось {len(diff['broken'])}, новые сбои {len(diff['appeared'])}, исправлено {len(diff['fixed'])}, "
                     f"изменений в схеме {len(diff['schema'])}, изменившихся ответов {len(diff['answers'])}.")
        tools: dict[str, int] = {}
        for i in diff["regressed"]:
            k = by[i].get("tool") or by[i].get("table") or by[i]["title"]
            tools[k] = tools.get(k, 0) + 1
        lines += [f"  отвалилось  {w}" for w in gate.short(diff["lost"])]
        for k, v in sorted(tools.items(), key=lambda x: -x[1]):
            lines.append(f"  отвалилось  {k}: {v}")
    lines.append("")
    for g in groups(rep, diff):
        mark = "отвалилось" if g["regressed"] else {"crit": "ошибка!", "major": "ошибка", "minor": "мелочь"}[g["sev"]] if g["kind"] == "bug" else "улучшение"
        lines.append(f"  {mark:<11} {g['regressed'] or len(g['checks']):>3}  {g['title']}" + ("" if g["new"] or g["regressed"] else "  (уже описано)"))
    return "\n".join(lines)


# ─────────────────────────── черновики issue ────────────────────────────────

def drafts(rep: dict[str, Any], diff: dict[str, Any] | None, out: Path) -> list[Path]:
    """По файлу на причину, которой нет в known_issues.json."""
    by = {c["id"]: c for c in rep["checks"]}
    reg = set(diff["regressed"]) if diff else set()
    files = []
    if out.is_dir():
        for p in out.glob("*.md"):
            p.unlink()
    for g in groups(rep, diff):
        fresh = [by[i] for i in g["checks"] if not by[i].get("known")]
        if not fresh or g["cause"].startswith(("scanner", "no-check")):
            continue
        fresh.sort(key=lambda c: (c["id"] not in reg, SEV[c["sev"]]))
        body = [f"# {g['title']}", "", "## Описание", "", g["why"], ""]
        if any(c["id"] in reg for c in fresh):
            body += [f"В {diff['old']} эти же вызовы работали верно.", ""]
        for c in fresh[:6]:
            body += [f"**{c['title']}**" + (f" (`{c['tool']}`)" if c.get("tool") else ""), ""]
            if c.get("call"):
                body += ["```json", json.dumps(c["call"], ensure_ascii=False), "```", ""]
            body += [f"Ожидается: {c['expected']}", "", "Сейчас:", "", "````", c["actual"][:700], "````", ""]
            if c.get("at"):
                body += [f"Код: `{c['at']}`", ""]
        rest = fresh[6:]
        if rest:
            body += ["То же самое:", "", *[f"- `{c.get('tool') or c.get('table') or c.get('lang') or c['title']}`" + (f", `{c['param']}`" if c.get("param") else "") for c in rest], ""]
        body += ["## Окружение", "", f"- **Расширение**: {rep['version']}", ""]
        out.mkdir(parents=True, exist_ok=True)
        p = out / (re.sub(r"[^a-zA-Z0-9_.-]", "_", g["cause"]) + ".md")
        p.write_text("\n".join(body), encoding="utf-8")
        files.append(p)
    return files


# ─────────────────────────── HTML ───────────────────────────────────────────

def html(rep: dict[str, Any], diff: dict[str, Any] | None, out: Path, notes: list[str] | None = None) -> None:
    data = {k: rep[k] for k in ("version", "version_line", "platform", "date", "seconds", "calls", "schema", "checks")}
    gs: dict[str, list[str]] = {}
    for n, u in rep["schema"].items():
        gs.setdefault(u["group"], []).append(n)
    data["static"], data["sources"], data["groups_of"], data["kinds"], data["folders"] = rep["static"], SOURCES, {g: sorted(gs[g]) for g in [x[0] for x in GROUPS] + ["Прочее"] if g in gs}, [[k, v] for k, v in RU.items() if k in FOLDER], FOLDER
    data["notes"] = notes or []
    data["areas"], data["groups"], data["diff"] = AREAS, groups(rep, diff), diff
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/").replace("<!--", "<\\!--").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    page = (HERE / "template.html").read_text(encoding="utf-8")
    out.write_text(page.replace("/*DATA*/null", text), encoding="utf-8")
