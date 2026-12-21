"""Assert actual tool results in a Claude Code stream-json session log."""
import argparse
import json
import pathlib


def verify(log, fixture, external=False):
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
    print("PASS: actual Claude plugin initialized, reads matching approved Bible and plan, denies foreign project")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", type=pathlib.Path)
    parser.add_argument("fixture", type=pathlib.Path)
    parser.add_argument("--external", action="store_true")
    args = parser.parse_args()
    verify(args.log, args.fixture, args.external)
