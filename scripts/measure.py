"""Measure the Linux core separately from browser and Codex subprocesses."""
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import urllib.request
from datetime import datetime, timezone, timedelta

root = Path(__file__).resolve().parent.parent
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
with tempfile.TemporaryDirectory(prefix="allai-measure-") as data:
    proc = subprocess.Popen([str(root / "dist/allai"), "serve", "--data-dir", data,
                             "--listen", f"127.0.0.1:{port}"], stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, cwd=root)
    try:
        token = ""
        for _ in range(8):
            line = proc.stdout.readline()
            if "#connect=" in line:
                token = line.split("#connect=", 1)[1].strip()
                break
        if not token:
            raise RuntimeError("server did not start")

        def call(path, value=None, method=None):
            req = urllib.request.Request(f"http://127.0.0.1:{port}/api{path}",
                data=json.dumps(value).encode() if value is not None else None,
                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                method=method)
            return json.load(urllib.request.urlopen(req, timeout=60))

        call("/settings", {"autoCheck": False, "checkCodex": False, "updateUrl": ""}, "PUT")
        time.sleep(1)
        before = Path(f"/proc/{proc.pid}/stat").read_text().split()
        time.sleep(3)
        after = Path(f"/proc/{proc.pid}/stat").read_text().split()
        ticks = (int(after[13])+int(after[14]))-(int(before[13])+int(before[14]))
        result = {"measuredAt": datetime.now(timezone(timedelta(hours=8))).isoformat(),
                  "platform": "WSL2 Linux amd64", "binaryBytes": (root / "dist/allai").stat().st_size,
                  "idleCPUPercentOneCore": round(ticks/os.sysconf("SC_CLK_TCK")/3*100, 3),
                  "idle": call("/status")}
        terminal = call("/terminals", {"deviceId": "local", "cwd": str(root)})
        time.sleep(1)
        result["oneTerminal"] = call("/status")
        call(f"/terminals/{terminal['id']}", method="DELETE")
        call("/devices/local/connect", {})
        result["codexConnected"] = call("/status")
        result["notes"] = "Core process only. Excludes browser, shells and shared Codex daemon. Short idle sample; no maximum-memory claim."
        for name in ["idle", "oneTerminal", "codexConnected"]:
            result[name].pop("dataDir", None)
            result[name].pop("eventCursor", None)
        (root / "docs/measurements.json").write_text(json.dumps(result, ensure_ascii=False, indent=2)+"\n")
        print(json.dumps({k: {"rssMiB": round(result[k]["rssBytes"]/1048576, 2), "heapMiB": round(result[k]["heapBytes"]/1048576, 2)} for k in ["idle", "oneTerminal", "codexConnected"]}, indent=2))
        print("idle CPU:", result["idleCPUPercentOneCore"], "%")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
