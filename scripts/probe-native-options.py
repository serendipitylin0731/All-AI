"""Opt-in metadata probe against an installed, signed-in Codex daemon. No turn is sampled."""
import json
from pathlib import Path
import socket
import subprocess
import tempfile
import urllib.parse
import urllib.request

root = Path(__file__).resolve().parent.parent
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
with tempfile.TemporaryDirectory(prefix="allai-native-options-") as data:
    proc = subprocess.Popen([str(root / "dist/allai"), "serve", "--data-dir", data,
                             "--listen", f"127.0.0.1:{port}"], stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, cwd=root)
    thread = None
    try:
        token = ""
        for _ in range(8):
            line = proc.stdout.readline()
            if "#connect=" in line:
                token = line.split("#connect=", 1)[1].strip()
                break
        if not token:
            raise RuntimeError("server did not start")
        base = f"http://127.0.0.1:{port}/api"

        def call(path, body=None, method=None):
            req = urllib.request.Request(base + path,
                data=json.dumps(body).encode() if body is not None else None,
                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                method=method)
            return json.load(urllib.request.urlopen(req, timeout=60))

        def rpc(method, params):
            return call("/devices/local/rpc", {"method": method, "params": params})["result"]

        catalog = rpc("model/list", {"limit": 100})["data"]
        model = next(m for m in catalog if any(t.get("id") == "priority" for t in m.get("serviceTiers", []) if isinstance(t, dict)))
        model_id = model.get("model", model["id"])
        thread = rpc("thread/start", {"cwd": data, "model": model_id, "sandbox": "read-only", "approvalPolicy": "on-request"})["thread"]["id"]
        cursor = call("/status")["eventCursor"]
        settings = {"model": model_id, "effort": "high", "serviceTier": "priority", "summary": "none",
                    "approvalPolicy": "on-request", "sandboxPolicy": {"type": "readOnly"},
                    "collaborationMode": {"mode": "plan", "settings": {"model": model_id, "reasoning_effort": "high", "developer_instructions": None}}}
        endpoint = f"/devices/local/threads/{thread}/settings"
        result = call(endpoint, {"settings": settings, "saveDefaults": True}, "PATCH")
        if result["settings"]["serviceTier"] != "priority":
            raise RuntimeError("Fast option did not persist")
        call(endpoint, {"settings": {"model": model_id, "effort": "ultra"}, "saveDefaults": True}, "PATCH")
        saved = call(endpoint)
        assert saved["collaborationMode"]["settings"]["reasoning_effort"] == "ultra"
        request = urllib.request.Request(base + "/events?after=" + urllib.parse.quote(cursor), headers={"Authorization": f"Bearer {token}"})
        native = []
        with urllib.request.urlopen(request, timeout=10) as events:
            for line in events:
                if not line.startswith(b"data:"):
                    continue
                event = json.loads(line[5:])
                if not isinstance(event, dict) or event.get("method") != "thread/settings/updated":
                    continue
                params = event.get("params", {})
                if params.get("threadId") != thread:
                    continue
                value = params.get("threadSettings", {})
                native.append(value)
                if any(v.get("effort", v.get("reasoningEffort")) == "ultra" for v in native):
                    break
        if not any(v.get("effort", v.get("reasoningEffort")) == "ultra" for v in native):
            raise RuntimeError("native Ultra setting was not observed")
        if not any(v.get("serviceTier") == "priority" and v.get("summary") == "none" and v.get("collaborationMode", {}).get("mode") == "plan" for v in native):
            raise RuntimeError("native speed, summary or Plan setting did not apply")
        allowed = {"model", "effort", "reasoningEffort", "serviceTier", "summary", "approvalPolicy", "approvalsReviewer", "sandboxPolicy", "collaborationMode"}
        native = [{k: v for k, v in item.items() if k in allowed} for item in native]
        for item in native:
            mode = item.get("collaborationMode")
            if mode:
                mode["settings"] = {k: v for k, v in mode.get("settings", {}).items() if k in {"model", "reasoning_effort"}}
        report = {"model": model_id, "nativeNotifications": len(native), "nativeSettings": native,
                  "sampledTurns": 0, "result": "passed"}
        (root / "docs/native-options-probe.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
        print("Native daemon options verified:", model_id, "Fast=priority, Ultra=ultra, summary=none, Plan, read-only")
    finally:
        if thread:
            try:
                rpc("thread/archive", {"threadId": thread})
            except Exception:
                pass
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
