"""Probe native Unreal MCP through a disposable loopback-only editor fixture.

No SDK install or model turn is needed. This measures raw experimental MCP,
which does not provide the builder's required authenticated editor boundary.
"""

import argparse
import json
import pathlib
import shutil
import socket
import subprocess
import time
import urllib.error
import urllib.request
import uuid


ROOT = pathlib.Path(__file__).resolve().parents[1]


def create_fixture():
    fixture = ROOT / ".phase0-local" / f"mcp-{uuid.uuid4().hex}"
    python_dir = fixture / "Plugins/AAAFixtureInspection/Content/Python"
    python_dir.mkdir(parents=True)
    (fixture / "Content").mkdir()
    project = fixture / "AAABuilderMcpPhase0.uproject"
    plugins = {
        "ModelContextProtocol": True,
        "ToolsetRegistry": True,
        "PythonScriptPlugin": True,
        "AAAFixtureInspection": True,
        "AllToolsets": False,
        "EditorToolset": False,
        "FileSystemToolset": False,
        "ShellToolset": False,
    }
    project.write_text(json.dumps({"FileVersion": 3, "Plugins": [
        {"Name": name, "Enabled": enabled} for name, enabled in plugins.items()
    ]}, indent=2), encoding="utf-8")
    manifest = python_dir.parents[1] / "AAAFixtureInspection.uplugin"
    manifest.write_text(json.dumps({"FileVersion": 3, "Version": 1, "VersionName": "0.1",
                                    "FriendlyName": "AAA Fixture Inspection",
                                    "CanContainContent": True}, indent=2), encoding="utf-8")
    shutil.copyfile(ROOT / "scripts/phase0-unreal-mcp-toolset.py",
                    python_dir / "aaa_fixture_inspection.py")
    (python_dir / "init_unreal.py").write_text(
        "import unreal\nfrom aaa_fixture_inspection import registration\n"
        "registration.register()\nunreal.log('AAA_PHASE0_TOOLSET_REGISTERED')\n", encoding="utf-8")
    (fixture / "Config").mkdir()
    (fixture / "Config/DefaultEngine.ini").write_text(
        "[HTTPServer.Listeners]\nDefaultBindAddress=127.0.0.1\n\n"
        "[ConsoleVariables]\nModelContextProtocol.EnableAnalytics=0\n", encoding="utf-8")
    return project


class LocalMcp:
    def __init__(self, port):
        self.url = f"http://127.0.0.1:{port}/mcp"
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self.session_id = None
        self.protocol = "2025-03-26"

    def request(self, method, request_id=None, params=None):
        message = {"jsonrpc": "2.0", "method": method}
        if request_id is not None:
            message["id"] = request_id
        if params is not None:
            message["params"] = params
        headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
        if self.session_id:
            headers["Mcp-Session-Id"] = self.session_id
            headers["MCP-Protocol-Version"] = self.protocol
        request = urllib.request.Request(self.url, json.dumps(message).encode(), headers)
        with self.opener.open(request, timeout=10) as response:
            if method == "initialize":
                self.session_id = response.headers.get("Mcp-Session-Id")
            if request_id is None:
                return None
            if response.headers.get_content_type() == "text/event-stream":
                for line in response:
                    if line.startswith(b"data:"):
                        reply = json.loads(line[5:])
                        if reply.get("id") == request_id:
                            break
                else:
                    raise RuntimeError(f"No response for {method}")
            else:
                reply = json.load(response)
        if "error" in reply:
            raise RuntimeError(f"{method} rejected with RPC code {reply['error'].get('code')}")
        if reply.get("id") != request_id:
            raise RuntimeError(f"Unexpected response ID for {method}")
        return reply["result"]


def run_probe(editor, timeout):
    project = create_fixture()
    fixture = project.parent
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    command = [str(editor), str(project), "-unattended", "-nop4", "-nullrhi", "-nosplash",
               "-NoSound", "-NoAnalytics", "-ModelContextProtocolStartServer",
               f"-ModelContextProtocolPort={port}", f"-abslog={fixture / 'editor.log'}"]
    with (fixture / "stdout.log").open("w") as stdout, (fixture / "stderr.log").open("w") as stderr:
        process = subprocess.Popen(command, stdout=stdout, stderr=stderr,
                                   creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            client = LocalMcp(port)
            deadline = time.monotonic() + timeout
            while True:
                if process.poll() is not None:
                    raise RuntimeError(f"Editor exited before MCP handshake: {process.returncode}")
                if time.monotonic() >= deadline:
                    raise RuntimeError("Editor MCP startup timed out")
                try:
                    initialized = client.request("initialize", 1, {
                        "protocolVersion": client.protocol, "capabilities": {},
                        "clientInfo": {"name": "aaa-phase0", "version": "0.1"}})
                    break
                except urllib.error.HTTPError:
                    raise
                except (urllib.error.URLError, TimeoutError):
                    time.sleep(2)
            client.protocol = initialized["protocolVersion"]
            instance = initialized.get("_meta", {}).get("com.epicgames.unrealengine/instance", {})
            if initialized.get("serverInfo", {}).get("name") != "unreal-mcp":
                raise RuntimeError("Unexpected server reached")
            if instance.get("processId") != process.pid or instance.get("projectName") != project.stem:
                raise RuntimeError("Native server did not identify the expected fixture")
            if pathlib.Path(instance.get("projectFile", "")).resolve() != project.resolve():
                raise RuntimeError("Native server reported an unexpected project file")
            client.request("notifications/initialized")
            tools = client.request("tools/list", 2)["tools"]
            if "list_toolsets" not in {tool["name"] for tool in tools}:
                raise RuntimeError("Expected native tool-search metadata")
            print("PASS: native Unreal MCP initialize and tools/list")
            log = fixture / "editor.log"
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError("Editor exited during Python toolset startup")
                if log.exists() and "AAA_PHASE0_TOOLSET_REGISTERED" in log.read_text(encoding="utf-8", errors="replace"):
                    break
                time.sleep(2)
            else:
                raise RuntimeError("Python toolset registration did not complete before timeout")
            toolsets = client.request("tools/call", 3, {"name": "list_toolsets", "arguments": {}})
            (fixture / "toolsets.json").write_text(json.dumps(toolsets, indent=2), encoding="utf-8")
            if "aaa_fixture_inspection.AAAFixtureInspection" not in json.dumps(toolsets):
                raise RuntimeError("Custom fixture toolset not discovered after registration")
            inspected = client.request("tools/call", 4, {"name": "call_tool", "arguments": {
                "toolset_name": "aaa_fixture_inspection.AAAFixtureInspection",
                "tool_name": "inspect_fixture", "arguments": {}}})
            if inspected.get("isError") or "AAABuilderMcpPhase0.uproject: 5.9.0" not in json.dumps(inspected):
                raise RuntimeError("Read-only fixture tool inspection failed")
            print("PASS: native Python Toolset Registry discovery and read-only editor tool call")
        except Exception:
            print(f"Private fixture evidence: {fixture}")
            raise
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=30)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--unreal-root", type=pathlib.Path, required=True)
    parser.add_argument("--timeout", type=int, default=180)
    args = parser.parse_args()
    editor = args.unreal_root / "Engine/Binaries/Win64/UnrealEditor.exe"
    if not editor.is_file() or args.timeout <= 0:
        parser.error("A valid Unreal Editor installation and positive timeout are required")
    run_probe(editor, args.timeout)
