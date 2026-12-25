#!/usr/bin/env python3
"""Сканер vscode-1c-platform-tools: что отвалилось в новом выпуске расширения.

  python scan.py                                   последний выпуск против предыдущего
  python scan.py --release 0.9.41 --baseline 0.9.40
  python scan.py --vsix путь/к/файлу.vsix          своя сборка: .vsix или папка с package.json и out/
  python scan.py --quick                           без правки метаданных и vanessa-runner 2.x

Код возврата:
  0  ничего не отвалилось
  1  что-то работало в прошлой версии и перестало, это подтвердил второй прогон
  2  редактор с расширением не запустился
  3  ничего не отвалилось, но проверено не всё: причина в сводке и вверху карты
  4  сбой сканера: ошибка в ключах, не скачалась программа, не совпала контрольная сумма
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import sys
import tempfile
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

if sys.version_info < (3, 10):
    sys.exit("Нужен Python 3.10 или новее.")

from ptmap import agent, edits, gate, layout, panels, release, report, results, runs, selftest, source, static, tree
from ptmap.lab import Lab
from ptmap.stand import ID, Stand, project

HERE = Path(__file__).resolve().parent
# Стенд: имя, vanessa-runner, проект, проверки. Порядок важен: ответы команд идут последними, они меняют проект.
JOBS = [
    ("правка объектов", "3.2.0", project, [tree.objects, tree.modules, edits.objects], False),
    ("правка состава", "3.2.0", project, [edits.children, edits.names], False),
    ("агент, vrunner 3", "3.2.0", project, [agent.contract, agent.schema, static.docs, static.skills, agent.params, results.tests, results.syntax, results.output, agent.answers], True),
    ("агент, vrunner 2", "2.6.2", project, [agent.contract, agent.schema, agent.params, results.tests, results.syntax, results.output, agent.answers], False),
    ("запуск и панели", "3.2.0", project, [static.manifest, panels.todo, panels.tests, panels.infobases, panels.artifacts, panels.service, runs.palette, runs.profiles, runs.pipelines, runs.hooks, runs.odata, layout.lists, layout.projects], True),
    ("запуск, vrunner 2", "2.6.2", project, [runs.palette, runs.profiles, runs.pipelines, runs.hooks, layout.lists], False),
    ("две выгрузки", "3.2.0", layout.with_copy, [layout.second], True),
    ("чтение дерева", "3.2.0", project, [tree.objects, tree.modules], None),
]


def listed(name: str) -> list[dict]:
    return json.loads((HERE / name).read_text(encoding="utf-8"))


def scan(kit: release.Kit, src: Path | None, name: str, keep: bool, quick: bool) -> dict:
    started = time.monotonic()
    box = Path(tempfile.mkdtemp(prefix="ptmap-")).resolve()
    print(f"1C: Platform Tools {name}", flush=True)
    kit.source = src
    lab, live, say = Lab(listed("known_issues.json")), [], threading.Lock()
    lab.safe("selftest", selftest.run, lab)

    def job(n: int, title: str, runner: str, build, checks) -> None:
        t, s = time.monotonic(), None
        try:
            s = Stand(kit, box, f"s{n}", runner, build)
            live.append(s)
            for f in checks:
                lab.safe(f"{f.__module__.rsplit('.', 1)[-1]}.{f.__name__}.v{runner[0]}", f, lab, s)
        except (SystemExit, Exception) as e:  # noqa: BLE001
            lab.add(f"scanner.stand.{title}", f"Стенд «{title}» не запустился или оборвался", False, tool="", area="contract", sev="crit", cause="scanner", expected="редактор с расширением запущен и отвечает", actual=f"{e or type(e).__name__}")
        finally:
            if s:
                s.close()
            with say:
                print(f"  {title}: {time.monotonic() - t:.0f} с", flush=True)
    pool = ThreadPoolExecutor(min(4, max(2, (os.cpu_count() or 4))))
    try:
        todo = [j[:4] for j in JOBS if (j[4] in (True, None) if quick else j[4] is not None)]
        for f in [pool.submit(job, n, *j) for n, j in enumerate(todo)]:
            f.result()
        for c in kit.manifest["contributes"]["commands"]:
            i = c["command"].removeprefix(ID)
            lab.schema.setdefault(i, {"about": ": ".join(filter(None, (c.get("category"), c["title"]))), "fields": {}, "required": []})
        selftest.uncovered(lab)
        return report.build(lab, source.run(src), name, time.monotonic() - started)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)   # прервали: незапущенные стенды не нужны
        for s in live:
            s.close()
        pool.shutdown()
        if keep:
            print(f"Временная папка сохранена: {box}")
        else:
            shutil.rmtree(box, ignore_errors=True)


def notes(old: str, broken: dict[str, str], unstable: dict[str, str], taken: dict[str, str], why: list[str]) -> list[str]:
    """Чем закончилось сравнение: для сводки и для верха карты."""
    return (gate.short([f"Работало в {old} и перестало: {w} [{i}]" for i, w in broken.items()]) + [f"Проверено не всё: {w}" for w in why]
            + [f"Только в одном прогоне из двух: {w}" for w in unstable.values()] + [f"Принято намеренно: {w} [{i}]" for i, w in taken.items()])


def save(rep: dict, diff: dict | None, folder: Path, said: list[str]) -> list[Path]:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "report.json").write_text(json.dumps(rep, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (folder / "summary.txt").write_text("\n".join([report.summary(rep, diff), "", *said]) + "\n", encoding="utf-8")
    report.html(rep, diff, folder / "map.html", said)
    return report.drafts(rep, diff, folder / "new_issues")


def options() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--release", metavar="X.Y.Z", help="выпуск; по умолчанию последний")
    ap.add_argument("--baseline", metavar="X.Y.Z|previous|report.json|no", help="с чем сравнить; по умолчанию предыдущий выпуск, для --vsix последний; previous: выпуск старше версии из package.json")
    ap.add_argument("--vsix", type=Path, help="своя сборка: файл .vsix или папка с package.json и out/extension.js")
    ap.add_argument("--name", default="local", help="имя отчёта для --vsix")
    ap.add_argument("--source", type=Path, help="исходники своей сборки: для столбца «Код» и проверки docs/")
    ap.add_argument("--editor", type=Path, help="исполняемый файл своего VS Code, Cursor или VSCodium; по умолчанию скачивается VSCodium")
    ap.add_argument("--java", type=Path, help="исполняемый файл Java 25; по умолчанию скачивается")
    ap.add_argument("--quick", action="store_true", help="без правки метаданных и без vanessa-runner 2.x")
    ap.add_argument("--out", type=Path, default=HERE / "results", help="папка отчётов")
    ap.add_argument("--cache", type=Path, default=HERE / "cache", help="папка скачанного")
    ap.add_argument("--keep", action="store_true", help="не удалять временную папку")
    ap.error = lambda text: ap.exit(gate.FAILED, f"{ap.format_usage()}{text}\n")
    return ap.parse_args()


def past(args: argparse.Namespace, version: str, run) -> dict | None:
    """Отчёт прошлой версии: готовый файл либо новый прогон."""
    if args.baseline == "no":
        return None
    if args.baseline and args.baseline.endswith(".json"):
        return json.loads(Path(args.baseline).read_text(encoding="utf-8"))
    if args.baseline and args.baseline != "previous":
        names = [args.baseline.lstrip("v")]
    elif args.vsix and not args.baseline:
        names = release.tags()
    else:   # повтор выпуска, у которого уже есть тег, нельзя сравнивать с ним самим
        names = release.previous(release.packed(args.vsix.resolve()) if args.vsix else version)
    for old in names[:5]:
        try:
            return run(old, None, source.get(old, args.cache))
        except release.Missing as e:   # тег есть, а выпуска нет: черновик или оборванная публикация
            print(f"{old} пропущена. {e}", flush=True)
    raise release.Unavailable("нет выпуска, с которым можно сравнить")


def check(args: argparse.Namespace) -> int:
    args.out, args.cache = args.out.resolve(), args.cache.resolve()
    args.cache.mkdir(parents=True, exist_ok=True)
    tools = release.Tools(args.cache, args.editor, args.java)   # раньше прошлой версии: без программ проверить нечего

    rules, why = listed("accepted_changes.json"), []

    def run(name: str, vsix: Path | None, src: Path | None) -> dict:
        kept = f"{name}: исходники не получены, документация не сверена"
        if not src and not vsix and kept not in why:
            why.append(kept)
        return scan(release.Kit(name, args.cache, tools, vsix), src, name, args.keep, args.quick)
    if args.vsix:
        version, vsix, src = args.name, args.vsix.resolve(), args.source and args.source.resolve()
    else:
        version = args.release.lstrip("v") if args.release else release.tags()[0]
        vsix, src = None, source.get(version, args.cache)
    ready = bool(args.baseline and args.baseline.endswith(".json"))

    def again(base: dict) -> dict:
        """Прошлая версия ещё раз: случайный сбой в ней скрыл бы поломку в новой."""
        print(f"Прогоняю {base['version']} ещё раз.", flush=True)
        return gate.best(base, run(base["version"], None, source.get(base["version"], args.cache)))
    try:
        base = past(args, version, run)
        why += [] if base else ["прошлая версия не задана"]
        if base and not ready and gate.gaps(base):
            base = again(base)
    except (release.Unavailable, OSError, ValueError) as e:
        base = None
        why.append(f"прошлая версия не прогнана: {e}")
    old = base["version"] if base else ""

    def finish(rep: dict, found: dict[str, str], unstable: dict[str, str], *more: str) -> dict[str, str]:
        broken = gate.accepted(found, rules, old)
        taken = {i: w for i, w in found.items() if i not in broken}
        gaps = why + [f"{r['version']}: {t}" for r in (base, rep) if r for t in gate.gaps(r)]
        said = [*more, *(f"Редактор с расширением не запустился. {w}" for w in gate.down(rep)), *notes(old, broken, unstable, taken, gaps)]
        diff = report.compare(rep, base, broken) if base and not gate.down(rep) else None
        drafts = save(rep, diff, args.out / version, said)
        if not more:
            print((args.out / version / "summary.txt").read_text(encoding="utf-8"))
            print(f"Карта: {args.out / version / 'map.html'}")
            if drafts:
                print(f"Черновики issue по новым причинам: {args.out / version / 'new_issues'}")
        return broken

    good: list[tuple[dict, dict[str, str]]] = []
    down = 0
    while True:
        rep = run(version, vsix, src)
        if base and not ready and not good and not down and gate.blame(rep, base):
            base = again(base)
        found = gate.stops(rep, base) if base and not gate.down(rep) else {}   # без редактора пропало бы всё сразу
        if gate.down(rep):
            down += 1
        else:
            good.append((rep, found))
        clean = good and not gate.accepted(good[-1][1], rules, old) and not gate.gaps(good[-1][0])
        if clean or len(good) == 2 or down == 2:
            break
        finish(rep, found, {}, "Предварительно, по одному прогону: повторный не закончен.")
        print("Редактор с расширением не запустился." if gate.down(rep) else f"Не прошло то, что проходило раньше: {len(found)}.", "Проверяю ещё раз, чтобы отсеять случайность.", flush=True)
    unstable: dict[str, str] = {}
    if down < 2:
        rep, found = good[-1]
        if len(good) == 2:
            found, unstable = gate.confirm(good[0][1], found)
    return gate.code(rep, base, finish(rep, found, unstable), why)


def main() -> int:
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8", errors="replace")
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    args = options()
    try:
        return check(args)
    except release.Unavailable as e:
        print(e)
    except Exception:  # noqa: BLE001
        traceback.print_exc()
    return gate.FAILED


if __name__ == "__main__":
    sys.exit(main())
