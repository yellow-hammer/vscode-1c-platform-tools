"""Подмена vrunner, которого на машине нет. Записывает, с чем её запустили, и отвечает по сценарию."""
import json, os, sys, time
from pathlib import Path

name, ctl, a = sys.argv[1], Path(sys.argv[2]), sys.argv[3:]
if name == "vrunner" and a in (["version"], ["--version"], ["-v"]):
    print((ctl / "version").read_text(encoding="utf-8").strip())
    sys.exit(0)
env = {k: v for k, v in os.environ.items() if k.startswith(("VRUNNER", "RUNNER", "MAPVAR"))}
with open(ctl / "calls.jsonl", "a", encoding="utf-8", newline="\n") as f:
    f.write(json.dumps({"tool": name, "argv": a, "cwd": os.getcwd(), "env": env}, ensure_ascii=False) + "\n")
plan = json.loads((ctl / "plan.json").read_text(encoding="utf-8")) if (ctl / "plan.json").exists() else {}
plan = plan.get(name) or {}
plan = next((p for k, p in plan.items() if k and k in " ".join(a)), plan.get("", {}))
for rel, text in plan.get("files", {}).items():
    p = Path.cwd() / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")
head = " ".join(a[:2])
if name == "vrunner" and not plan and any(w in head for w in ("compile", "unload", "dump", "make-dist")) and "decompile" not in head:   # собранный файл появляется там, где просили
    for x in a[-1:] + [b for k, b in zip(a, a[1:]) if k == "--out"]:
        if x.lower().endswith((".cf", ".cfe", ".dt")):
            (Path.cwd() / x).parent.mkdir(parents=True, exist_ok=True)
            (Path.cwd() / x).write_text("собрано", encoding="utf-8")
time.sleep(plan.get("sleep", 0))
sys.stdout.buffer.write(plan.get("out", "готово\n").encode("utf-8"))
sys.stderr.buffer.write(plan.get("err", "").encode("utf-8"))
sys.exit(plan.get("code", 0))
