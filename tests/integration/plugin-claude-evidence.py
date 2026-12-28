"""Assert actual tool results in a Claude Code stream-json session log."""
import argparse
import json
import pathlib
from quality_native_evidence import verify_run, verify_spatial_run


def verify(log, fixture, external=False, obj_import=None, quality=None, require_job_denial=False, world=None):
    ids = json.loads(fixture.read_text(encoding="utf-8"))
    messages = [json.loads(line) for line in log.read_text(encoding="utf-8-sig").splitlines() if line.strip()]
    initialized = next(m for m in messages if m["type"] == "system" and m.get("subtype") == "init")
    assert any(server["name"] == "plugin:aaa-game-builder:aaa_builder" and server["status"] == "connected"
               for server in initialized["mcp_servers"])
    prefix = "mcp__plugin_aaa-game-builder_aaa_builder__"
    calls = {}
    results = {}
    for message in messages:
        if message["type"] not in ("assistant", "user"):
            continue
        content = message.get("message", {}).get("content", [])
        if not isinstance(content, list):
            continue
        for item in content:
            if item["type"] == "tool_use" and item["name"].startswith(prefix):
                calls[item["id"]] = item
            elif item["type"] == "tool_result" and item["tool_use_id"] in calls:
                raw = item["content"]
                data = json.loads(raw if isinstance(raw, str) else raw[0]["text"])
                results.setdefault(calls[item["tool_use_id"]]["name"][len(prefix):], []).append((data, item.get("is_error", False)))
    assert any(m["type"] == "result" and m["subtype"] == "success" and not m["is_error"] for m in messages)
    if world:
        layout = next(data for data, error in results["world_layout_read"] if not error)
        assert layout["layoutDigest"] == ids["layoutReference"]["layoutDigest"]
        history = next(data for data, error in results["world_layout_history"] if not error)
        assert [item["layoutDigest"] for item in history] == ids["historyDigests"]
        proposals = next(data for data, error in results["world_layout_proposals"] if not error)
        assert any(item["id"] == ids["proposalRequest"]["proposalId"] and item["status"] == "pending" and item["digest"] for item in proposals)
        runs = results["quality_run_read"]
        for request in ([ids["codexRequest"]] if world == "run" else [ids["codexRequest"], ids["claudeRequest"]]):
            result = next(data for data, error in runs if not error and data["runId"] == request["runId"])
            verify_spatial_run(result, fixture.parent, request, ids, current=True)
        if world == "run":
            result = next(data for data, error in results["quality_validate"] if not error and data["runId"] == ids["claudeRequest"]["runId"])
            verify_spatial_run(result, fixture.parent, ids["claudeRequest"], ids, fresh=True)
            assert any(error and data["code"] == "UNAUTHORIZED" for data, error in results["world_layout_history"])
            assert any(error and data["code"] == "UNAUTHORIZED" for data, error in results["quality_validate"])
        print(f"PASS actual Claude native world layout {world}, shared persistent spatial measurements and authorization")
        return
    if quality:
        runs = results["quality_run_read"]
        expected = [ids["codexRequest"]] if quality == "run" else [ids["codexRequest"], ids["claudeRequest"]]
        for request in expected:
            result = next(data for data, error in runs if not error and data["runId"] == request["runId"])
            verify_run(result, fixture.parent, request, ids["profile"]["profileDigest"], current=True)
        if quality == "run":
            result = next(data for data, error in results["quality_validate"] if not error and data["runId"] == ids["claudeRequest"]["runId"])
            verify_run(result, fixture.parent, ids["claudeRequest"], ids["profile"]["profileDigest"], fresh=True)
            assert any(error and data["code"] == "UNAUTHORIZED" for data, error in runs)
            assert any(error and data["code"] == "UNAUTHORIZED" for data, error in results["quality_validate"])
        print(f"PASS actual Claude quality {quality} and shared persistent evidence")
        return
    if obj_import:
        generated = "blender" in ids["codexRequest"]
        inspect_tool = "blender_asset_spec_inspect" if generated else "unreal_asset_source_inspect"
        propose_tool = "blender_asset_import_propose" if generated else "unreal_asset_import_propose"
        if obj_import == "propose":
            prior, error = results["unreal_asset_read"][0]
            assert not error and prior["recordDigest"] == ids["first"]["recordDigest"]
            source, error = results[inspect_tool][0]
            assert not error and source["source"] == ids["claudeRequest"]["source"]
            review, error = results[propose_tool][0]
            assert not error and review["status"] == "pending" and review["proposalId"] == ids["claudeRequest"]["proposalId"]
            assert review["candidate"]["version"] == 2 and review["candidate"]["source"]["digest"] == source["source"]["digest"]
            assert review["candidate"]["importGeometry"]["triangles"] == source["source"]["geometry"]["triangles"]
            if generated:
                assert review["candidate"]["blender"]["sourceDigest"] == source["source"]["digest"]
                assert prior["blender"]["blendDigest"] == ids["first"]["blendDigest"]
            print(f"PASS actual installed Claude reads Codex-approved {'Blender asset' if generated else 'OBJ'} and stages the distinct version-2 candidate")
        else:
            history, error = results["unreal_asset_history"][0]
            assert not error and [item["recordDigest"] for item in history] == [ids["first"]["recordDigest"], ids["second"]["recordDigest"]]
            assert [item["selection"] for item in history] == ["historical", "active"]
            for version, key in ((1, "first"), (2, "second")):
                record = next(data for data, error in results["unreal_asset_read"] if not error and data["version"] == version)
                assert record["recordDigest"] == ids[key]["recordDigest"] and record["source"]["digest"] == ids[key]["sourceDigest"]
                if generated:
                    assert record["blender"]["blendDigest"] == ids[key]["blendDigest"]
            print("PASS actual reinstalled Claude revalidates both immutable imported versions and activation history")
        return
    if external:
        capabilities, error = results["production_capabilities"][0]
        assert not error and capabilities["externalProject"]["unrealProjectId"] == ids["unrealProjectId"]
        run, error = results["production_job_run_next"][0]
        assert not error and run["status"] == "succeeded" and run["jobId"] == ids["inspectJobId"]
        evidence, error = results["production_job_evidence"][0]
        assert not error and evidence["job"]["status"] == "succeeded"
        payload = evidence["artifacts"][0]["payload"]
        assert payload["editorRevision"] == ids["expectedRevision"] and payload["resourceDigests"]
        assert payload["receipt"]["levels"][0]["levelId"] == ids["levelId"]
        if ids.get("asset"):
            registered, error = results["unreal_asset_read"][0]
            assert not error and registered["recordDigest"] == ids["asset"]["recordDigest"]
            assert payload["assetDependencies"] == [ids["asset"]]
            actor = payload["receipt"]["levels"][0]["actors"][0]
            assert actor["actorId"] == ids["actorId"] and actor["assetId"] == ids["asset"]["assetId"]
            producer = next(data for data, error in results["production_job_evidence"]
                            if not error and data["job"]["id"] == ids["createJobId"])
            assert producer["job"]["status"] == "succeeded"
            prior = producer["artifacts"][0]["payload"]
            assert prior["assetDependencies"] == payload["assetDependencies"]
            assert prior["resourceDigests"] == payload["resourceDigests"]
            assert prior["receipt"]["levels"][0]["actors"] == payload["receipt"]["levels"][0]["actors"]
        assert evidence["externalAttempts"][0]["operation_id"] == run["operationId"]
        print("PASS: actual installed Claude plugin executed dependent Unreal reopen and accepted shared editor revision")
        return
    describe = results["project_describe"][0][0]
    assert describe["projectId"] == ids["projectId"] and describe["revision"] == 0
    assert "jobs" not in describe["capabilities"]
    assert any(not error and data["projectId"] == ids["projectId"] and data["bible"]["game"]["title"] == "Packaging coast"
               for data, error in results["game_bible_read"])
    assert any(error and data["code"] == "UNAUTHORIZED" for data, error in results["game_bible_read"])
    plan, error = results["production_plan_read"][0]
    assert not error and plan["planId"] == ids["planId"] and plan["planRevision"] == plan["bibleRevision"] == 0
    assert plan["plan"]["title"] == "Packaging plan"
    if require_job_denial:
        assert not any(name.startswith(prefix + "quality_") for name in initialized.get("tools", []))
        assert any(error and data["code"] == "UNAUTHORIZED" for data, error in results["production_job_queue"])
    print("PASS: actual Claude plugin initialized, reads matching approved Bible and plan, denies foreign project")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", type=pathlib.Path)
    parser.add_argument("fixture", type=pathlib.Path)
    parser.add_argument("--external", action="store_true")
    parser.add_argument("--obj-import", choices=("propose", "read"))
    parser.add_argument("--quality", choices=("run", "read"))
    parser.add_argument("--world-layout", choices=("run", "read"))
    parser.add_argument("--require-job-denial", action="store_true")
    args = parser.parse_args()
    verify(args.log, args.fixture, args.external, args.obj_import, args.quality, args.require_job_denial, args.world_layout)
