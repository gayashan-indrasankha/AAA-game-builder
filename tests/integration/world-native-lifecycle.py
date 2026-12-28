"""Exercise actual native Codex and Claude local world-layout plugin lifecycles."""
import hashlib
import json
import os
import pathlib
import shutil
import sqlite3
import subprocess
import sys
import uuid
import zipfile

root = pathlib.Path(__file__).resolve().parents[2]
validation = pathlib.Path(sys.argv[1])
workspace = pathlib.Path(sys.argv[2])
legacy = validation / "Legacy Memory Project"
codex_market = validation / "codex"
claude_market = validation / "claude-code"
codex_home = validation / "Codex Profile"
claude_home = validation / "Claude Profile"
codex_runtime = codex_market / "plugins/aaa-game-builder/runtime"
claude_runtime = claude_market / "plugins/aaa-game-builder/runtime"
previous = root / "dist/0.1.7-final/codex-marketplace/plugins/aaa-game-builder/runtime"
codex, claude, node, python = shutil.which("codex.exe"), shutil.which("claude"), shutil.which("node"), sys.executable
codex_env = dict(os.environ, CODEX_HOME=str(codex_home))
isolated_claude_env = dict(os.environ, CLAUDE_CONFIG_DIR=str(claude_home))
subscription_env = dict(os.environ, MCP_TIMEOUT="60000")
for key in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK",
            "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "ANTHROPIC_CUSTOM_HEADERS"):
    subscription_env.pop(key, None)
market_name = "aaa-game-builder-dev"
plugin_id = "aaa-game-builder@" + market_name
cfg = workspace / ".codex/config.toml"

def run(args, cwd=root, env=None, capture=False, timeout=540):
    command = [str(x) for x in args]
    result = subprocess.run(command, cwd=cwd, env=env, text=True, encoding="utf-8", errors="replace",
                            capture_output=capture, timeout=timeout)
    if result.returncode:
        if capture:
            print(result.stdout[-1000:]); print(result.stderr[-1000:])
        raise RuntimeError(f"Failed: {pathlib.Path(command[0]).name} exit {result.returncode}")
    return result.stdout if capture else None

def configuration(project, runtime, combined=False, readonly=False):
    if combined:
        args = [node, runtime / "scripts/unreal-project.mjs", "codex-config", "--grant", project / ".aaa-unreal/grant.json",
                "--memory-grant", project / ".aaa-builder/grant.json"]
        if readonly: args.append("--read-only")
    else:
        args = [node, runtime / "scripts/project-memory.mjs", "plugin-config", "--host", "codex", "--grant",
                project / ".aaa-builder/grant.json", "--read-only"]
    return run(args, capture=True).encode("utf-8")

def configure(project, runtime, combined=False):
    file = project / ".codex/config.toml"
    assert not file.exists()
    file.parent.mkdir(exist_ok=True)
    file.write_bytes(configuration(project, runtime, combined))

def project_hashes(include_memory=True):
    paths = [workspace / ".aaa-builder/grant.json", workspace / ".aaa-unreal/state.sqlite", workspace / ".aaa-unreal/grant.json"]
    if include_memory: paths.append(workspace / ".aaa-builder/memory.sqlite")
    paths.extend(p for p in (workspace / "Content").rglob("*") if p.is_file())
    paths.extend(p for p in (workspace / "SourceAssets").rglob("*") if p.is_file())
    for name in ("source.obj", "raw.obj", "mesh.blend"):
        paths.extend((workspace / ".aaa-unreal/operations").rglob(name))
    return {str(p.relative_to(workspace)): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}

def snapshot(name, include_memory=True):
    file = validation / (name + ".json")
    value = project_hashes(include_memory)
    assert not file.exists()
    file.write_text(json.dumps(value, sort_keys=True), encoding="utf-8")

def compare(name, include_memory=True):
    expected = json.loads((validation / (name + ".json")).read_text())
    assert project_hashes(include_memory) == expected, "Project fingerprint changed"

def codex_install():
    run([codex, "plugin", "marketplace", "add", codex_market, "--json"], workspace, codex_env, True)
    run([codex, "plugin", "add", plugin_id, "--json"], workspace, codex_env, True)
    listing = run([codex, "plugin", "list", "--json"], workspace, codex_env, True)
    assert "aaa-game-builder" in listing and "0.1.8" in listing

def codex_remove():
    run([codex, "plugin", "remove", plugin_id, "--json"], workspace, codex_env, True)
    run([codex, "plugin", "marketplace", "remove", market_name, "--json"], workspace, codex_env, True)
    assert plugin_id not in run([codex, "plugin", "list", "--json"], workspace, codex_env, True)

def claude_install(project, env):
    run([claude, "plugin", "marketplace", "add", claude_market, "--scope", "local", "--json"], project, env, True)
    run([claude, "plugin", "install", plugin_id, "--scope", "local", "--json"], project, env, True)
    listing = run([claude, "plugin", "list", "--json"], project, env, True)
    assert "aaa-game-builder" in listing and "0.1.8" in listing

def claude_remove(project, env):
    run([claude, "plugin", "uninstall", plugin_id, "--scope", "local", "--json"], project, env, True)
    run([claude, "plugin", "marketplace", "remove", market_name, "--scope", "local", "--json"], project, env, True)
    assert plugin_id not in run([claude, "plugin", "list", "--json"], project, env, True)

def fixture_verify(runtime):
    run([node, root / "tests/integration/world-host-fixture.mjs", workspace, runtime, "verify"])

def setup():
    assert not cfg.exists() and not codex_home.exists() and not claude_home.exists()
    hashes = (root / "dist/0.1.8-candidate/SHA256SUMS").read_text()
    assert hashes == (root / "dist/repro-0.1.8-candidate/SHA256SUMS").read_text()
    for host, dest in (("codex", codex_market), ("claude-code", claude_market)):
        archive = root / "dist/0.1.8-candidate" / f"{host}-aaa-game-builder-0.1.8.zip"
        expected = {x.split()[1]: x.split()[0] for x in hashes.splitlines()}
        assert hashlib.sha256(archive.read_bytes()).hexdigest() == expected[archive.name]
        with zipfile.ZipFile(archive) as z:
            assert z.testzip() is None
            assert not any(pathlib.PurePosixPath(n).name in ("grant.json", "memory.sqlite", "state.sqlite", "mesh.blend", "source.obj", "raw.obj") for n in z.namelist())
            dest.mkdir()
            z.extractall(dest)
        run([python, root / "scripts/build-plugins.py", "--verify", dest])
    def inventory(path):
        return {str(p.relative_to(path)): hashlib.sha256(p.read_bytes()).hexdigest() for p in path.rglob("*") if p.is_file()}
    left = inventory(codex_runtime)
    assert left == inventory(claude_runtime)
    print(f"PASS candidate SHA-256, privacy and {len(left)} matching extracted runtime files", flush=True)
    snapshot("project-before-native")
    snapshot("immutable-before-native", False)
    old_commands = [
        [node, previous / "scripts/unreal-project.mjs", "describe", "--grant", workspace / ".aaa-unreal/grant.json"],
        [node, previous / "scripts/project-memory.mjs", "plan-show", "--grant", workspace / ".aaa-builder/grant.json", "--proposal", str(uuid.uuid4())]
    ]
    for command, expected in zip(old_commands, ("schemaVersion", "Production journal version is not supported")):
        result = subprocess.run([str(x) for x in command], cwd=workspace, text=True, encoding="utf-8", errors="replace", capture_output=True, timeout=60)
        assert result.returncode != 0 and expected in result.stderr, "Older runtime did not reject upgraded journal"
    compare("project-before-native")
    print("PASS actual extracted v0.1.7 editor and memory production runtime reject schema 8; project unchanged", flush=True)
    legacy.mkdir()
    run([node, root / "tests/integration/plugin-fixture.mjs", previous, legacy])
    configure(legacy, codex_runtime)
    configure(workspace, codex_runtime, True)
    codex_home.mkdir()
    (codex_home / "config.toml").write_text("\n".join(f"[projects.{json.dumps(str(item))}]\ntrust_level = \"trusted\"" for item in (workspace, legacy)) + "\n", encoding="utf-8")
    claude_home.mkdir()
    (validation / "startup-wait.json").write_text('{"mcpServers":{}}', encoding="utf-8")
    auth = json.loads(run([claude, "auth", "status"], workspace, subscription_env, True))
    assert auth.get("loggedIn") and auth.get("authMethod") == "claude.ai", "First-party Claude subscription required"
    run([claude, "plugin", "validate", claude_market], workspace, isolated_claude_env, True)
    claude_install(workspace, isolated_claude_env); claude_remove(workspace, isolated_claude_env)
    compare("project-before-native")
    print("PASS native isolated Claude marketplace validation and installation/removal", flush=True)
    codex_install()
    compare("project-before-native")

def test_codex():
    run([python, root / "tests/integration/plugin-codex.py", workspace, codex_home, "--world-layout", "run"])
    compare("immutable-before-native", False)
    snapshot("post-codex")
    saved = cfg.read_bytes()
    try:
        cfg.write_bytes(configuration(workspace, codex_runtime, True, True))
        run([python, root / "tests/integration/plugin-codex.py", workspace, codex_home, "--world-layout", "read-only"])
    finally:
        cfg.write_bytes(saved)
    compare("post-codex")
    legacy_before = hashlib.sha256((legacy / ".aaa-builder/memory.sqlite").read_bytes()).hexdigest()
    run([python, root / "tests/integration/plugin-codex.py", legacy, codex_home], timeout=180)
    assert hashlib.sha256((legacy / ".aaa-builder/memory.sqlite").read_bytes()).hexdigest() == legacy_before
    print("PASS native Codex legacy v0.1.7 compatibility, read-only binding and unchanged project journals", flush=True)

def claude_turn(project, mode):
    prefix = "mcp__plugin_aaa-game-builder_aaa_builder__"
    if mode == "legacy":
        ids = json.loads((project / "fixture-ids.json").read_text())
        with sqlite3.connect((project / ".aaa-builder/memory.sqlite").as_uri() + "?mode=ro", uri=True) as db:
            job, = db.execute("SELECT id FROM production_jobs").fetchone()
        calls = [
            ("project_describe", {}),
            ("game_bible_read", {"projectId": ids["projectId"]}),
            ("production_plan_read", {"projectId": ids["projectId"], "planId": ids["planId"]}),
            ("game_bible_read", {"projectId": str(uuid.uuid4())}),
            ("production_job_queue", {"projectId": ids["projectId"], "jobId": job, "requestId": str(uuid.uuid4())})
        ]
        metadata = project / "fixture-ids.json"
        verify_args = ["--require-job-denial"]
    else:
        metadata = project / "world-host-fixture.json"
        ids = json.loads(metadata.read_text())
        request = ids["claudeRequest"]
        calls = [
            ("world_layout_read", {"projectId": ids["projectId"], "layoutId": ids["layoutReference"]["layoutId"], "version": ids["layoutReference"]["version"]}),
            ("world_layout_history", {"projectId": ids["projectId"]}),
            ("world_layout_proposals", {"projectId": ids["projectId"]}),
            ("quality_run_read", {"projectId": ids["projectId"], "runId": ids["codexRequest"]["runId"]})]
        if mode == "run":
            calls.extend([
                ("quality_validate", request),
                ("world_layout_history", {"projectId": str(uuid.uuid4())}),
                ("quality_validate", {**request, "projectId": str(uuid.uuid4()), "runId": str(uuid.uuid4())})
            ])
        else:
            calls.append(("quality_run_read", {"projectId": ids["projectId"], "runId": request["runId"]}))
        verify_args = ["--world-layout", mode]
    names = sorted(set(name for name, _ in calls))
    prompt = ("Synthetic original disposable AAA Game Builder installed-host acceptance. The owner authorizes these exact world layout read and quality calls only on the fixture. "
              "Call the following native plugin tools sequentially in exact order with exact arguments. Wait for each result, including real editor process if needed. "
              "Authorization-denial cases are intentional tests; call those tools exactly once and report actual results.\n" +
              "\n".join(prefix + name + " " + json.dumps(args) for name, args in calls))
    log, stderr = validation / f"claude-world-{mode}.jsonl", validation / f"claude-world-{mode}-stderr.log"
    assert not log.exists()
    with log.open("w", encoding="utf-8") as stdout, stderr.open("w", encoding="utf-8") as errors:
        result = subprocess.run([claude, "--print", "--verbose", "--output-format", "stream-json", "--no-session-persistence",
                                 "--model", "haiku", "--setting-sources", "local", "--mcp-config", str(validation / "startup-wait.json"), "--tools", "",
                                 "--allowedTools", *[prefix + name for name in names], "--permission-mode", "dontAsk", prompt],
                                cwd=project, env=subscription_env, stdout=stdout, stderr=errors, text=True, encoding="utf-8", timeout=540)
    assert result.returncode == 0, "Actual Claude session failed"
    run([python, root / "tests/integration/plugin-claude-evidence.py", log, metadata, *verify_args])

def test_claude():
    claude_install(workspace, subscription_env)
    try:
        claude_turn(workspace, "run")
        compare("immutable-before-native", False)
        fixture_verify(claude_runtime)
        snapshot("post-both")
    finally:
        persistent = project_hashes()
        claude_remove(workspace, subscription_env)
        assert project_hashes() == persistent
    compare("post-both")
    claude_install(workspace, subscription_env)
    try:
        compare("post-both")
        claude_turn(workspace, "read")
        fixture_verify(claude_runtime)
    finally:
        claude_remove(workspace, subscription_env)
        compare("post-both")
    print("PASS native Claude reinstall preserves exact journals, packages, immutable source and both validation runs", flush=True)
    legacy_before = hashlib.sha256((legacy / ".aaa-builder/memory.sqlite").read_bytes()).hexdigest()
    claude_install(legacy, subscription_env)
    try:
        claude_turn(legacy, "legacy")
    finally:
        claude_remove(legacy, subscription_env)
        assert hashlib.sha256((legacy / ".aaa-builder/memory.sqlite").read_bytes()).hexdigest() == legacy_before
    print("PASS native Claude legacy v0.1.7 project, authorized reads and denied job write", flush=True)

def reinstall():
    compare("post-both")
    saved = cfg.read_bytes()
    cfg.unlink()
    codex_remove()
    run([python, root / "tests/integration/plugin-codex.py", workspace, codex_home, "--absent"])
    codex_install()
    cfg.write_bytes(saved)
    try:
        compare("post-both")
        run([python, root / "tests/integration/plugin-codex.py", workspace, codex_home, "--world-layout", "read"])
        fixture_verify(codex_runtime)
    finally:
        codex_remove()
        cfg.unlink()
        compare("post-both")
    print("PASS native Codex reinstall preserves exact journals, packages, immutable source and both validation runs", flush=True)

{"setup": setup, "codex": test_codex, "claude": test_claude, "reinstall": reinstall}[sys.argv[3]]()
