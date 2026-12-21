"""Call the installed plugin through Codex's actual local app-server protocol."""
import argparse
import json
import os
import pathlib
import queue
import subprocess
import threading
import time
import uuid


def exercise(workspace, home, absent=False, unreal=False, external=False):
    env = dict(os.environ, CODEX_HOME=str(home))
    process = subprocess.Popen(["codex.exe", "app-server", "--stdio", "--strict-config"],
                               cwd=workspace, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, encoding="utf-8", text=True)
    messages = queue.Queue()

    def read():
        for line in process.stdout:
            try:
                messages.put(json.loads(line))
            except ValueError:
                continue
        messages.put(None)

    threading.Thread(target=read, daemon=True).start()
    counter = 0

    def send(message):
        process.stdin.write(json.dumps(message) + "\n")
        process.stdin.flush()

    def request(method, params):
        nonlocal counter
        counter += 1
        send({"id": counter, "method": method, "params": params})
        deadline = time.monotonic() + (450 if external else 90)
        while True:
            msg = messages.get(timeout=max(0, deadline - time.monotonic()))
            if msg is None:
                raise RuntimeError(f"App server closed during {method}")
            if msg.get("id") == counter:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg["result"]

    try:
        request("initialize", {"clientInfo": {"name": "aaa_plugin_verifier", "version": "1.0.0"},
                               "capabilities": {"experimentalApi": True}})
        send({"method": "initialized"})
        thread = request("thread/start", {"cwd": str(workspace), "ephemeral": True,
                                          "approvalPolicy": "never"})["thread"]["id"]
        results = request("mcpServerStatus/list", {"threadId": thread, "detail": "full"})
        our_servers = [item for item in results["data"] if "aaa" in item["name"]]
        if absent:
            assert not our_servers, our_servers
            print("PASS: uninstalled plugin absent from Codex MCP inventory")
            return
        assert len(our_servers) == 2, [(item["name"], list(item.get("tools", {}))) for item in our_servers]
        setup = next(item for item in our_servers if item["name"] == "aaa_builder")
        server = next(item for item in our_servers if item["name"] == ("aaa_builder_unreal" if unreal else "aaa_builder_project"))
        setup_reply = request("mcpServer/tool/call", {"threadId": thread, "server": setup["name"],
                                                     "tool": "builder_setup_status", "arguments": {}})
        assert json.loads(setup_reply["content"][0]["text"])["status"] == "project_binding_required"
        skills = request("skills/list", {"cwds": [str(workspace)], "forceReload": True})
        assert any(skill["name"].endswith("aaa-production") for entry in skills["data"] for skill in entry["skills"]), skills
        print("PASS: Codex discovers packaged production skill")
        print("Codex plugin MCP:", server["name"], "tools:", sorted(server["tools"]))
        def call(tool, arguments, error=None):
            reply = request("mcpServer/tool/call", {"threadId": thread, "server": server["name"],
                                                    "tool": tool, "arguments": arguments})
            data = json.loads(reply["content"][0]["text"])
            if error:
                assert reply["isError"] and data["code"] == error, reply
            else:
                assert not reply.get("isError"), reply
            return data

        if external:
            ids = json.loads((workspace / "external-host-fixture.json").read_text())
            capabilities = call("production_capabilities", {"projectId": ids["projectId"]})
            assert capabilities["externalProject"]["unrealProjectId"] == ids["unrealProjectId"]
            expected = {"unreal.create_level", "unreal.place_cube", "unreal.set_transform", "unreal.inspect"}
            if capabilities["externalProject"]["coordinationVersion"] >= 3:
                expected.update({"unreal.place_static_mesh", "unreal.set_asset_transform", "unreal.inspect_asset_level", "unreal.inspect_registered_assets"})
            if ids.get("asset"):
                registered = call("unreal_asset_read", {"projectId": ids["unrealProjectId"], "assetId": ids["asset"]["assetId"], "version": 1})
                assert registered["recordDigest"] == ids["asset"]["recordDigest"]
            assert {item["executor"] for item in capabilities["executors"] if item.get("available")} == expected
            request_args = {"projectId": ids["projectId"], "planId": ids["planId"], "planRevision": 0,
                            "requestId": ids["createRequestId"]}
            result = call("production_job_run_next", request_args)
            assert result["jobId"] == ids["createJobId"] and result["status"] == "succeeded", result
            replay = call("production_job_run_next", request_args)
            assert replay["replayed"] and replay["operationId"] == result["operationId"]
            evidence = call("production_job_evidence", {"projectId": ids["projectId"], "jobId": ids["createJobId"]})
            payload = evidence["artifacts"][0]["payload"]
            assert payload["editorRevision"] == ids["expectedRevision"] and payload["resourceDigests"]
            if ids.get("asset"):
                assert payload["assetDependencies"] == [ids["asset"]]
                assert payload["receipt"]["levels"][0]["actors"][0]["actorId"] == ids["actorId"]
            call("production_job_queue", {"projectId": str(uuid.uuid4()), "jobId": ids["inspectJobId"],
                                          "requestId": str(uuid.uuid4())}, "UNAUTHORIZED")
            print("PASS: installed Codex combined plugin executed actual approved Unreal production and replayed the same receipt")
            return

        if unreal:
            grant = json.loads((workspace / ".aaa-unreal/grant.json").read_text())
            described = call("unreal_describe", {})
            assert described["projectId"] == grant["projectId"] and "write" not in described["capabilities"], described
            inspected = call("unreal_inspect", {"projectId": grant["projectId"], "levelIds": described["levels"]})
            assert inspected["revision"] == described["revision"] and len(inspected["levels"]) == len(described["levels"]) == 2
            assert any(level["actors"] for level in inspected["levels"])
            call("unreal_inspect", {"projectId": str(uuid.uuid4()), "levelIds": []}, "UNAUTHORIZED")
            print("PASS: actual installed Codex Unreal tools reopen saved managed levels and reject a foreign project")
            return

        ids = json.loads((workspace / "fixture-ids.json").read_text())
        described = call("project_describe", {})
        assert described["projectId"] == ids["projectId"] and described["revision"] == 0, described
        bible = call("game_bible_read", {"projectId": ids["projectId"]})
        assert bible["bible"]["game"]["title"] == "Packaging coast", bible
        plan = call("production_plan_read", {"projectId": ids["projectId"], "planId": ids["planId"]})
        assert plan["plan"]["title"] == "Packaging plan", plan
        call("game_bible_read", {"projectId": str(uuid.uuid4())}, "UNAUTHORIZED")
        assert "jobs" not in described["capabilities"]
        jobs = call("production_jobs", {"projectId": ids["projectId"], "planId": ids["planId"]})
        job_id = jobs["jobs"][0]["id"]
        call("production_job_queue", {"projectId": ids["projectId"], "jobId": job_id,
                                      "requestId": str(uuid.uuid4())}, "UNAUTHORIZED")
        print("PASS: actual Codex plugin reads approved Bible and plan, rejects wrong project and job write")
    finally:
        process.stdin.close()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=pathlib.Path)
    parser.add_argument("home", type=pathlib.Path)
    parser.add_argument("--absent", action="store_true")
    parser.add_argument("--unreal", action="store_true")
    parser.add_argument("--external", action="store_true")
    args = parser.parse_args()
    exercise(args.workspace.resolve(), args.home.resolve(), args.absent, args.unreal, args.external)
