"""Что останавливает выпуск, а что только показано на карте."""

from __future__ import annotations

import argparse
import hashlib
import io
import sys
import tempfile
import unittest
import urllib.error
import zipfile
from pathlib import Path
from unittest import mock

sys.stdout.reconfigure(errors="replace") if hasattr(sys.stdout, "reconfigure") else None   # консоль Windows не в UTF-8
sys.path.insert(0, str(Path(__file__).resolve().parent))

import scan  # noqa: E402
from ptmap import gate, release, report, stand  # noqa: E402


def made(checks: dict[str, str], version: str = "2", schema: dict | None = None) -> dict:
    return {"version": version, "version_line": version, "platform": "", "date": "2026-01-01T00:00+00:00", "seconds": 1, "calls": 1, "answers": {}, "static": {"tools": {}},
            "schema": {t: {"params": {p: {"type": k, "enum": e, "description": ""} for p, (k, e) in ps.items()}, "required": [], "description": "", "group": "Прочее", "agent": True} for t, ps in (schema or {}).items()},
            "checks": [{"id": i, "title": i, "status": s, "tool": i.split(".")[0], "param": i.split(".")[1] if "." in i else None, "area": "param", "sev": "major", "cause": "c", "table": "Панели", "expected": "", "actual": ""} for i, s in checks.items()]}


class Runs(unittest.TestCase):
    """Весь сценарий: прошлая версия, первый прогон и повтор."""

    def go(self, old: dict | Exception, *new: dict, rules: list | None = None) -> tuple[int, str, int]:
        queue = [old, *new]
        done: list[str] = []

        def one(kit, src, name, keep, quick):
            rep = queue.pop(0)
            done.append(name)
            if isinstance(rep, Exception):
                raise rep
            return rep
        with tempfile.TemporaryDirectory() as d, mock.patch.object(scan, "scan", one), mock.patch.object(release, "Kit", lambda *a: a), mock.patch.object(release, "Tools", lambda *a: a), mock.patch.object(release, "tags", lambda *a: ["1"]), \
                mock.patch.object(scan.source, "get", lambda *a: Path()), mock.patch.object(scan, "listed", lambda name: (rules or []) if name.startswith("accepted") else []), \
                mock.patch.object(sys, "argv", ["scan.py", "--vsix", d, "--out", d, "--cache", d]), mock.patch.object(sys, "stdout", io.TextIOWrapper(io.BytesIO(), "utf-8")):
            code = scan.main()
            f = Path(d) / "local/summary.txt"
            text = f.read_text(encoding="utf-8") if f.is_file() else ""
            if text:
                self.assertIn('"notes"', (Path(d) / "local/map.html").read_text(encoding="utf-8"))
        return code, text, len(done)

    def test_same(self):
        both = {"a.x": "pass", "a.y": "fail"}
        self.assertEqual(self.go(made(both, "1"), made(both), made(both, "1"))[::2], (0, 3))

    def test_chance_failure_of_the_old_version_does_not_hide_a_break(self):
        old, bad = made({"a.x": "fail"}, "1"), made({"a.x": "fail"})
        self.assertEqual(self.go(old, bad, made({"a.x": "pass"}, "1"), bad)[0], 1)

    def test_map_and_summary_agree_with_the_decision(self):
        a, b = made({"a.x": "pass", "a.y": "pass", "a.z": "pass"}, "1"), made({"a.x": "fail", "a.y": "skip"})
        diff = report.compare(b, a, gate.stops(b, a))
        self.assertEqual((diff["regressed"], diff["lost"]), (["a.x", "a.y"], ["a.z: пропала"]))
        self.assertIn("отвалилось 3,", report.summary(b, diff))

    def test_lost_twice_and_once(self):
        old = made({"a.x": "pass"}, "1")
        for bad in (made({"a.x": "fail"}), made({"a.x": "skip"}), made({})):
            code, text, _ = self.go(old, bad, bad)
            self.assertEqual(code, 1)
            self.assertIn("Работало в 1 и перестало: a.x", text)
            code, text, _ = self.go(old, bad, made({"a.x": "pass"}))
            self.assertEqual(code, 0)
            self.assertIn("Только в одном прогоне из двух: a.x", text)

    def test_different_checks_lost_in_two_runs(self):
        old = made({"a.x": "pass", "a.y": "pass"}, "1")
        self.assertEqual(self.go(old, made({"a.x": "fail", "a.y": "pass"}), made({"a.x": "pass", "a.y": "fail"}))[0], 0)

    def test_schema(self):
        old = made({"a.x": "pass"}, "1", {"a": {"x": ("string", ["1", "2"])}})
        same = made({"a.x": "pass"}, "2", {"a": {"x": ("string", ["1", "2"])}})
        for bad in ({}, {"a": {}}, {"a": {"x": ("number", ["1", "2"])}}, {"a": {"x": ("string", ["1"])}}):
            rep = made({"a.x": "pass"}, "2", bad)
            self.assertEqual(self.go(old, rep, rep)[0], 1, bad)
            self.assertEqual(self.go(old, rep, same)[0], 0, bad)
        free = made({"a.x": "pass"}, "1", {"a": {"x": ("string", [])}})
        self.assertEqual(self.go(free, same, same)[0], 1)   # любая строка стала перечислением
        more = made({"a.x": "pass"}, "2", {"a": {"x": ("string", ["1", "2", "3"]), "z": ("string", [])}, "b": {}})
        self.assertEqual(self.go(old, more)[::2], (0, 2))

    def test_removed_parameter_is_named_once(self):
        found = gate.stops(made({}, "2", {"a": {}}), made({"a.x": "pass"}, "1", {"a": {"x": ("string", [])}}))
        self.assertEqual(list(found), ["schema.a.x"])

    def test_document_renamed_and_broken(self):
        old = made({"docs.a.md": "pass"}, "1")   # текст виден на карте, но выпуск не держит
        self.assertEqual(self.go(old, made({"docs.b.md": "pass"}))[::2], (0, 2))
        code, text, runs = self.go(old, made({"docs.a.md": "fail"}))
        self.assertEqual((code, runs), (0, 2))
        self.assertIn("новые сбои 1", text)

    def test_accepted_change_does_not_cover_another(self):
        old, new = (made({}, v, {"a": {"x": (k, e)}}) for v, k, e in (("1", "string", ["1", "2"]), ("2", "number", ["1"])))
        self.assertEqual(list(gate.stops(new, old)), ["schema.a.x.type", "schema.a.x.enum"])
        self.assertEqual(self.go(old, new, new, rules=[{"id": "schema.a.x.enum", "baseline": "1", "reason": "так задумано"}])[0], 1)

    def test_command_opened_to_the_agent_and_back(self):
        shut, opened = made({}, "1", {"a": {}}), made({}, "2", {"a": {"x": ("string", [])}})
        shut["schema"]["a"]["agent"], opened["schema"]["a"]["required"] = False, ["x"]
        self.assertEqual(gate.stops(opened, shut), {})
        self.assertEqual(gate.stops(shut, opened), {"schema.a": "a: больше не доступна агенту"})

    def test_broken_old_release_does_not_hold_its_fix(self):
        dead, good = made({"scanner.stand.агент": "fail"}, "1", {"a": {}}), made({"a.x": "pass"}, "2", {"a": {"x": ("string", [])}})
        dead["schema"]["a"]["agent"], good["schema"]["a"]["required"] = False, ["x"]
        self.assertEqual(self.go(dead, dead, good)[::2], (3, 3))

    def test_dead_build_has_short_summary(self):
        old = made({f"a.{n}": "pass" for n in range(500)}, "1")
        dead = made({"scanner.stand.агент": "fail"})
        dead["checks"][0]["actual"] = "Cannot find module"
        code, text, _ = self.go(old, dead, dead)
        self.assertEqual(code, 2)
        self.assertIn("Редактор с расширением не запустился. Cannot find module", text)
        self.assertLess(len(text.splitlines()), 20)
        self.assertNotIn("отвалилось 0", text)
        code, text, _ = self.go(old, made({}), made({}))
        self.assertEqual(code, 1)
        self.assertIn("и ещё 480", text)

    def test_known_chance_failure_does_not_stop(self):
        bad = made({"a.x": "fail"})
        bad["checks"][0]["known"] = {"url": "", "title": "", "random": True}
        self.assertEqual(self.go(made({"a.x": "pass"}, "1"), bad)[0], 0)

    def test_setting_removed_is_named_once(self):
        old = made({"setting.a": "pass", "setting.a.about": "pass", "setting.a.default": "pass", "used.b": "pass"}, "1")
        code, text, _ = self.go(old, made({}), made({}))
        self.assertEqual((code, text.count("и перестало")), (1, 1))

    def test_accepted(self):
        old, new = made({"a.x": "pass"}, "1"), made({"a.x": "fail"})
        code, text, runs = self.go(old, new, rules=[{"id": "a.x", "baseline": "1", "reason": "так задумано"}])
        self.assertEqual((code, runs), (0, 2))
        self.assertIn("Принято намеренно: a.x", text)
        self.assertEqual(self.go(old, new, new, rules=[{"id": "a.x", "baseline": "0", "reason": "для прошлой"}])[0], 1)

    def test_editor_did_not_start(self):
        old, dead = made({"a.x": "pass"}, "1"), made({"scanner.stand.агент": "fail"})
        self.assertEqual(self.go(old, dead, dead)[0], 2)
        self.assertEqual(self.go(old, dead, made({"a.x": "pass"}))[0], 0)
        bad = made({"a.x": "fail"})
        self.assertEqual(self.go(old, dead, bad, bad)[::2], (1, 4))
        self.assertEqual(self.go(old, dead, bad, made({"a.x": "pass"}))[0], 0)   # один прогон ничего не доказывает
        self.assertEqual(self.go(old, bad, dead, bad)[0], 1)

    def test_incomplete(self):
        old, good, blind = made({"a.x": "pass"}, "1"), made({"a.x": "pass"}), made({"a.x": "pass", "scanner.judge.1": "fail"})
        self.assertEqual(self.go(old, blind, blind)[0], 3)
        self.assertEqual(self.go(old, blind, good)[0], 0)
        code, text, _ = self.go(blind, blind, good)
        self.assertEqual(code, 3)
        self.assertIn("Проверено не всё", text)
        code, text, _ = self.go(release.Unavailable("нет сети"), good)
        self.assertEqual(code, 3)
        self.assertIn("нет сети", text)

    def test_scanner_failure_is_not_a_regression(self):
        old = made({"a.x": "pass"}, "1")
        self.assertEqual(self.go(old, release.Unavailable("нет сети"))[0], 4)
        self.assertEqual(self.go(old, RuntimeError("сбой"))[0], 4)
        with mock.patch.object(sys, "argv", ["scan.py", "--нет-такого"]), mock.patch.object(sys, "stderr", io.TextIOWrapper(io.BytesIO(), "utf-8")), self.assertRaises(SystemExit) as e:
            scan.options()
        self.assertEqual(e.exception.code, 4)


class Baseline(unittest.TestCase):
    def test_repeated_release_is_not_compared_with_itself(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(release, "tags", lambda *a: ["0.9.41", "0.9.40"]), mock.patch.object(scan.source, "get", lambda *a: None):
            vsix = Path(d) / "x.vsix"
            with zipfile.ZipFile(vsix, "w") as z:
                z.writestr("extension/package.json", '{"version": "0.9.41"}')
            for baseline, want in (("previous", "0.9.40"), (None, "0.9.41"), ("v0.9.39", "0.9.39")):
                args = argparse.Namespace(baseline=baseline, vsix=vsix, cache=Path(d))
                self.assertEqual(scan.past(args, "build", lambda name, *a: made({}, name))["version"], want)


    def test_tag_without_release_is_skipped(self):
        def run(name, *a):
            if name == "0.9.41":
                raise release.Missing("нет на GitHub")
            return made({}, name)
        with mock.patch.object(release, "tags", lambda *a: ["0.9.41", "0.9.40"]), mock.patch.object(scan.source, "get", lambda *a: None):
            self.assertEqual(scan.past(argparse.Namespace(baseline=None, vsix=None, cache=Path()), "0.9.42", run)["version"], "0.9.40")


class Editor(unittest.TestCase):
    def test_failed_start_is_reported_and_closed(self):
        closed: list[str] = []

        def refuse(self):
            raise RuntimeError("activate: ошибка")
        kit = mock.Mock(jar="j", java="j", oscript="o", manifest={"contributes": {"configuration": []}})
        with tempfile.TemporaryDirectory() as d, mock.patch.object(stand, "prepared", lambda *a: a[1]), mock.patch.object(stand.Stand, "start", refuse), \
                mock.patch.object(stand.Stand, "close", lambda s: closed.append(s.box.name)), self.assertRaises(SystemExit) as e:
            stand.Stand(kit, Path(d), "s0", build=lambda *a: None)
        self.assertIn("activate: ошибка", str(e.exception))
        self.assertEqual(closed, ["s0"])

    def test_own_profile(self):
        real = {"APPDATA": "настоящий", "XDG_CONFIG_HOME": "настоящий", "HOME": "настоящий", "GITHUB_TOKEN": "ключ", "VSCODE_PID": "1", "PATH": "/bin"}
        with tempfile.TemporaryDirectory() as d, mock.patch.dict("os.environ", real, clear=True), mock.patch.object(stand, "WIN", True):
            env = stand.private(Path(d))
        self.assertFalse({"настоящий", "ключ", "1"} & set(env.values()))
        self.assertEqual(env["PATH"], "/bin")


class Download(unittest.TestCase):
    def setUp(self):
        self.pauses: list[int] = []
        p = mock.patch.object(release.time, "sleep", self.pauses.append)
        p.start()
        self.addCleanup(p.stop)

    def test_network_failure_is_retried(self):
        answers = [OSError("обрыв"), OSError("обрыв"), "готово"]

        def once():
            r = answers.pop(0)
            if isinstance(r, Exception):
                raise r
            return r
        self.assertEqual((release.patient("файл", once), len(self.pauses)), ("готово", 2))
        answers = [urllib.error.HTTPError("u", 404, "", None, None)]
        self.assertRaises(release.Missing, release.patient, "файл", once)
        self.assertEqual(len(self.pauses), 2)

    def test_checksum(self):
        url = "https://github.com/a/b/releases/download/v1/file.zip"
        for want, ok in ((hashlib.sha256(b"data").hexdigest(), True), ("0" * 64, False)):
            with tempfile.TemporaryDirectory() as d, mock.patch.dict(release.SUMS, {"file.zip": want}), mock.patch("urllib.request.urlopen", lambda *a, **k: io.BytesIO(b"data")):
                to = Path(d) / "file.zip"
                if ok:
                    self.assertEqual(release.fetch(url, to).read_bytes(), b"data")
                else:
                    with self.assertRaises(release.Unavailable):
                        release.fetch(url, to)
                    self.assertEqual(list(Path(d).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
