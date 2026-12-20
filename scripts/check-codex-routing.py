"""Check project role definitions and optionally query the installed Codex app server.

Python 3.11+; no dependencies or model turns. Usage output is private.
"""

import argparse
import datetime
import json
import pathlib
import queue
import shutil
import subprocess
import threading
import time
import tomllib


ROOT = pathlib.Path(__file__).resolve().parents[1]
ROLES = {
    "setup_maintenance": ("gpt-6.2-sol", "medium"),
    "development_engineer": ("gpt-6.2-sol", "high"),
    "advanced_debugging": ("gpt-6.3-astra", "medium"),
    "principal_architecture": ("gpt-6.3-astra", "xhigh"),
}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def check_files():
    with (ROOT / ".codex/config.toml").open("rb") as file:
        config = tomllib.load(file)
    require(config["model"] == "gpt-6.2-sol", "Unexpected orchestrator model")
    require(config["model_reasoning_effort"] == "high", "Unexpected orchestrator effort")
    require(config["service_tier"] == "default", "Expected standard execution speed")
    require(config["agents"]["max_threads"] == 2, "Expected two-agent cap")
    require(config["agents"]["max_depth"] == 1, "Expected no nested delegation")
    for name, (model, effort) in ROLES.items():
        with (ROOT / ".codex/agents" / f"{name}.toml").open("rb") as file:
            role = tomllib.load(file)
        require(role["name"] == name, f"Unexpected role name: {name}")
        require(role["model"] == model, f"Unexpected model: {name}")
        require(role["model_reasoning_effort"] == effort, f"Unexpected effort: {name}")
        require(role["description"].strip() and role["developer_instructions"].strip(),
                f"Missing role instructions: {name}")
    print("PASS: project defaults and all four role files")


def show_window(label, window):
    if not window:
        print(f"{label}: unavailable")
        return
    reset = window.get("resetsAt")
    if reset is not None:
        reset = datetime.datetime.fromtimestamp(reset, datetime.timezone.utc).isoformat()
    print(f"{label}: used={window.get('usedPercent')}%, "
          f"duration={window.get('windowDurationMins')} minutes, reset={reset}")


def probe(executable):
    version = subprocess.run([executable, "--version"], check=True, capture_output=True,
                             text=True, timeout=10).stdout.strip()
    print(f"Client: {version}")
    process = subprocess.Popen(
        [executable, "app-server", "--stdio", "--strict-config"], cwd=ROOT,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        text=True, encoding="utf-8",
    )
    responses = queue.Queue()

    def read_responses():
        for line in process.stdout:
            try:
                responses.put(json.loads(line))
            except json.JSONDecodeError:
                continue
        responses.put(None)

    def send(message):
        process.stdin.write(json.dumps(message) + "\n")
        process.stdin.flush()

    def request(request_id, method, params=None):
        message = {"id": request_id, "method": method}
        if params is not None:
            message["params"] = params
        send(message)
        deadline = time.monotonic() + 20
        while True:
            reply = responses.get(timeout=max(0, deadline - time.monotonic()))
            require(reply is not None, f"App server closed during {method}")
            if reply.get("id") == request_id:
                if "error" in reply:
                    print(f"{method}: unavailable (RPC code {reply['error'].get('code')})")
                    return None
                return reply.get("result")

    threading.Thread(target=read_responses, daemon=True).start()
    try:
        initialized = request(1, "initialize", {"clientInfo": {
            "name": "aaa_game_builder_routing_check", "version": "0.1.0"}})
        require(initialized is not None, "App server initialization failed")
        send({"method": "initialized"})
        result = request(2, "config/read", {"cwd": str(ROOT), "includeLayers": True})
        require(result is not None, "Effective config unavailable")
        config = result["config"]
        agents = config.get("agents") or {}
        require(config.get("model") == "gpt-6.2-sol", "Orchestrator model differs from project")
        require(config.get("model_reasoning_effort") == "high", "Effective effort differs")
        require(config.get("service_tier") == "default", "Effective speed differs")
        require(agents.get("enabled") is not False, "Agent delegation is disabled")
        require(agents.get("max_concurrent_threads_per_session", agents.get("max_threads")) == 2,
                "Effective concurrency cap differs")
        require(agents.get("max_depth") == 1, "Effective depth limit differs")
        require(any(layer.get("name", {}).get("type") == "project"
                    for layer in result.get("layers") or []), "Trusted project layer absent")
        print("PASS: effective trusted project settings, cap=2 and depth=1")

        page = request(3, "model/list", {"limit": 100})
        if page is not None:
            for model in page.get("data", []):
                efforts = [entry.get("reasoningEffort") for entry in
                           model.get("supportedReasoningEfforts", [])]
                print(f"Selectable model: {model.get('model')}; efforts={efforts}")
            if page.get("nextCursor"):
                print("Additional catalog pages exist; check the model picker for a complete list.")
            listed = {model.get("model") for model in page.get("data", [])}
            for model in sorted({entry[0] for entry in ROLES.values()} - listed):
                print(f"Preferred model not in returned catalog page: {model}")

        result = request(4, "account/rateLimits/read")
        if result is not None:
            limits = result.get("rateLimitsByLimitId") or {"default": result.get("rateLimits") or {}}
            for limit_id, limit in limits.items():
                show_window(f"{limit_id} primary", limit.get("primary"))
                show_window(f"{limit_id} secondary", limit.get("secondary"))
    finally:
        process.stdin.close()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Read the local Codex app server")
    parser.add_argument("--codex", help="Path to the installed Codex executable")
    args = parser.parse_args()
    check_files()
    if args.live:
        executable = args.codex or shutil.which("codex.exe") or shutil.which("codex")
        require(executable, "Codex executable unavailable; use --codex")
        probe(executable)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, queue.Empty, KeyError, ValueError, subprocess.SubprocessError) as error:
        raise SystemExit(f"Routing check failed: {error}") from None
