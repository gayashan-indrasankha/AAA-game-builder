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
from quality_native_evidence import verify_run, verify_spatial_run


def exercise(workspace, home, absent=False, unreal=False, external=False, obj_import=None, quality=None, world=None):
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
        deadline = time.monotonic() + (450 if external or obj_import or quality or world else 90)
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

        if world:
            ids = json.loads((workspace / "world-host-fixture.json").read_text())
            assert all(name in server["tools"] for name in ("world_layout_read", "world_layout_history", "world_layout_compile", "world_layout_connections", "quality_validate"))
            assert "world_layout_approve" not in server["tools"]
            layout = call("world_layout_read", {"projectId": ids["projectId"], "layoutId": ids["layoutReference"]["layoutId"], "version": ids["layoutReference"]["version"]})
            assert layout["layoutDigest"] == ids["layoutReference"]["layoutDigest"]
            history = call("world_layout_history", {"projectId": ids["projectId"]})
            assert [item["layoutDigest"] for item in history] == ids["historyDigests"]
            request_input = ids["codexRequest"]
            if world == "run":
                proposal = call("world_layout_propose", ids["proposalRequest"])
                assert proposal["status"] == "pending" and proposal["replayed"] is False
                assert call("world_layout_propose", ids["proposalRequest"])["replayed"]
                call("world_layout_compile", {"projectId": ids["projectId"], "layout": {**ids["layoutReference"], "expectedEditorRevision": request_input["editorRevision"]}}, "WORLD_LAYOUT_RECONCILIATION_REQUIRED")
                result = call("quality_validate", request_input)
                verify_spatial_run(result, workspace, request_input, ids, fresh=True)
                assert call("quality_validate", request_input)["replayed"]
                call("world_layout_history", {"projectId": str(uuid.uuid4())}, "UNAUTHORIZED")
                call("quality_validate", {**request_input, "projectId": str(uuid.uuid4()), "runId": str(uuid.uuid4())}, "UNAUTHORIZED")
            else:
                proposals = call("world_layout_proposals", {"projectId": ids["projectId"]})
                assert any(item["id"] == ids["proposalRequest"]["proposalId"] and item["status"] == "pending" and item["digest"] for item in proposals)
                for item in ([request_input] if world == "read-only" else [request_input, ids["claudeRequest"]]):
                    result = call("quality_run_read", {"projectId": ids["projectId"], "runId": item["runId"]})
                    verify_spatial_run(result, workspace, item, ids, current=True)
                if world == "read-only":
                    call("quality_validate", {**request_input, "runId": str(uuid.uuid4())}, "UNAUTHORIZED")
                    call("world_layout_propose", ids["proposalRequest"], "UNAUTHORIZED")
            print(f"PASS actual installed Codex world layout {world}, persistent spatial measurements and authorization")
            return

        if quality:
            ids = json.loads((workspace / "quality-host-fixture.json").read_text())
            assert "quality_validate" in server["tools"] and "quality_correction_propose" in server["tools"]
            assert not any(name.startswith("quality_") and "approve" in name for name in server["tools"])
            if quality == "run":
                run_input = ids["codexRequest"]
                profile = call("quality_profile_read", {"projectId": ids["projectId"], "profileId": run_input["profileId"], "version": run_input["version"]})
                assert profile["profileDigest"] == ids["profile"]["profileDigest"]
                result = call("quality_validate", run_input)
                verify_run(result, workspace, run_input, ids["profile"]["profileDigest"], fresh=True)
                replay = call("quality_validate", run_input)
                assert replay["replayed"] and replay["runDigest"] == result["runDigest"]
                call("quality_run_read", {"projectId": str(uuid.uuid4()), "runId": run_input["runId"]}, "UNAUTHORIZED")
                call("quality_validate", {**run_input, "projectId": str(uuid.uuid4()), "runId": str(uuid.uuid4())}, "UNAUTHORIZED")
                print("PASS actual installed Codex quality measurement, exact profile, idempotent replay and foreign-project rejection")
            elif quality == "read-only":
                run_input = ids["codexRequest"]
                result = call("quality_run_read", {"projectId": ids["projectId"], "runId": run_input["runId"]})
                verify_run(result, workspace, run_input, ids["profile"]["profileDigest"], current=True)
                call("quality_validate", {**run_input, "runId": str(uuid.uuid4())}, "UNAUTHORIZED")
                call("quality_correction_propose", {"projectId": ids["projectId"], "correctionId": str(uuid.uuid4()),
                     "runId": run_input["runId"], "runDigest": result["runDigest"], "actorId": str(uuid.uuid4())}, "UNAUTHORIZED")
                print("PASS actual read-only Codex quality evidence access and validation/correction write denial")
            else:
                for key in ("codexRequest", "claudeRequest"):
                    result = call("quality_run_read", {"projectId": ids["projectId"], "runId": ids[key]["runId"]})
                    verify_run(result, workspace, ids[key], ids["profile"]["profileDigest"], current=True)
                print("PASS actual reinstalled Codex quality history across hosts")
            return

        if obj_import:
            ids = json.loads((workspace / "obj-host-fixture.json").read_text())
            editor_id = ids["unrealProjectId"]
            generated = "blender" in ids["codexRequest"]
            inspect_tool = "blender_asset_spec_inspect" if generated else "unreal_asset_source_inspect"
            propose_tool = "blender_asset_import_propose" if generated else "unreal_asset_import_propose"
            assert "unreal_asset_source_inspect" in server["tools"] and "unreal_asset_import_propose" in server["tools"]
            assert inspect_tool in server["tools"] and propose_tool in server["tools"]
            assert not any("approve_import" in name for name in server["tools"])
            if obj_import == "propose":
                proposal = ids["codexRequest"]
                inspect_args = {"projectId": editor_id, "materialPackage": proposal["materialPackage"]}
                if generated:
                    inspect_args.update(proposalId=proposal["proposalId"], spec=proposal["blender"]["spec"])
                    capabilities = call("production_capabilities", {"projectId": ids["projectId"]})
                    assert any(item["executor"] == "blender.prepare_import" and item["available"] for item in capabilities["executors"])
                else:
                    inspect_args["sourcePath"] = proposal["source"]["path"]
                source = call(inspect_tool, inspect_args)
                assert source["source"] == proposal["source"] and source["materialDigest"] == proposal["materialDigest"]
                request_args = {"projectId": editor_id, **proposal}
                review = call(propose_tool, request_args)
                assert review["status"] == "pending" and review["candidate"]["version"] == proposal["version"]
                assert review["candidate"]["source"]["digest"] == proposal["source"]["digest"]
                assert review["candidate"]["importGeometry"]["triangles"] == proposal["source"]["geometry"]["triangles"]
                if generated:
                    assert review["candidate"]["blender"]["sourceDigest"] == proposal["source"]["digest"]
                replay = call(propose_tool, request_args)
                assert replay["replayed"] and replay["proposalDigest"] == review["proposalDigest"]
                call(inspect_tool, {**inspect_args, "projectId": str(uuid.uuid4())}, "UNAUTHORIZED")
                print(f"PASS actual installed Codex staged original {'Blender asset' if generated else 'OBJ'}, verified geometry and idempotent owner-review proposal")
            else:
                history = call("unreal_asset_history", {"projectId": editor_id, "assetId": ids["assetId"]})
                assert [item["recordDigest"] for item in history] == [ids["first"]["recordDigest"], ids["second"]["recordDigest"]]
                assert [item["selection"] for item in history] == ["historical", "active"]
                for version, key in ((1, "first"), (2, "second")):
                    record = call("unreal_asset_read", {"projectId": editor_id, "assetId": ids["assetId"], "version": version})
                    assert record["recordDigest"] == ids[key]["recordDigest"] and record["source"]["digest"] == ids[key]["sourceDigest"]
                    if generated:
                        assert record["blender"]["blendDigest"] == ids[key]["blendDigest"]
                replay = call(propose_tool, {"projectId": editor_id, **ids["codexRequest"]})
                assert replay["replayed"] and replay["status"] == "approved"
                print(f"PASS actual reinstalled Codex reads both committed immutable {'Blender' if generated else 'OBJ'} versions and replays reviewed proposal")
            return

        if external:
            ids = json.loads((workspace / "external-host-fixture.json").read_text())
            capabilities = call("production_capabilities", {"projectId": ids["projectId"]})
            assert capabilities["externalProject"]["unrealProjectId"] == ids["unrealProjectId"]
            expected = {"unreal.create_level", "unreal.place_cube", "unreal.set_transform", "unreal.inspect"}
            if capabilities["externalProject"]["coordinationVersion"] >= 3:
                expected.update({"unreal.place_static_mesh", "unreal.set_asset_transform", "unreal.inspect_asset_level", "unreal.inspect_registered_assets"})
            if capabilities["externalProject"]["coordinationVersion"] >= 4:
                expected.add("unreal.upgrade_static_mesh")
            if ids.get("asset"):
                registered = call("unreal_asset_read", {"projectId": ids["unrealProjectId"], "assetId": ids["asset"]["assetId"], "version": ids["asset"]["version"]})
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
        assert not any(name.startswith("quality_") for name in server["tools"])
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
    parser.add_argument("--obj-import", choices=("propose", "read"))
    parser.add_argument("--quality", choices=("run", "read", "read-only"))
    parser.add_argument("--world-layout", choices=("run", "read", "read-only"))
    args = parser.parse_args()
    exercise(args.workspace.resolve(), args.home.resolve(), args.absent, args.unreal, args.external, args.obj_import, args.quality, args.world_layout)
