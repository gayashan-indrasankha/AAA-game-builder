"""Build two local marketplace archives from one pinned, allowlisted runtime."""
import argparse
import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
NAME = "aaa-game-builder"
MARKET = "aaa-game-builder-dev"
DESCRIPTION = "Project-scoped Game Bible and dependency-aware game production workflows."


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")


def files(root):
    return sorted((p for p in root.rglob("*") if p.is_file()), key=lambda p: p.relative_to(root).as_posix())


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inventory(root):
    return {p.relative_to(root).as_posix(): digest(p) for p in files(root)
            if p != root / "INTEGRITY.json"}


def verify(root):
    index = json.loads((root / "INTEGRITY.json").read_text(encoding="utf-8"))
    if inventory(root) != index:
        raise ValueError("Package file inventory or SHA-256 mismatch")


def archive(root, destination):
    with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as output:
        for path in files(root):
            info = zipfile.ZipInfo(path.relative_to(root).as_posix(), (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            output.writestr(info, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)


def stage_runtime(runtime, version):
    for directory, suffix in (("core", ".mjs"), ("mcp-server", ".mjs"), ("bridges/unreal", ".mjs"), ("bridges/blender", ".mjs"),
                              ("hosts", ".mjs")):
        for source in (ROOT / directory).rglob("*" + suffix):
            destination = runtime / source.relative_to(ROOT)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, destination)
    for name in ("scripts/project-memory.mjs", "scripts/unreal-project.mjs", "scripts/asset-registry.mjs", "scripts/quality.mjs", "scripts/world-layout.mjs", "scripts/runtime-link.mjs", "scripts/blender-discover.ps1", "bridges/unreal/phase0_worker.py",
                 "bridges/unreal/production_worker.py", "bridges/unreal/runtime_link_common.py", "bridges/unreal/runtime-link-worker.py", "bridges/unreal/runtime-link-play.py", "bridges/blender/geometry_worker.py"):
        destination = runtime / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / name, destination)
    shutil.copyfile(ROOT / "packaging/launch.mjs", runtime / "launch.mjs")
    metadata = json.loads((ROOT / "package.json").read_text())
    metadata["version"] = version
    metadata.pop("scripts", None)
    lock = json.loads((ROOT / "package-lock.json").read_text())
    lock["version"] = lock["packages"][""]["version"] = version
    write_json(runtime / "package.json", metadata)
    write_json(runtime / "package-lock.json", lock)
    npm = shutil.which("npm.cmd") or shutil.which("npm")
    if not npm:
        raise RuntimeError("Node.js 24 and npm are required to build")
    subprocess.run([npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=runtime, check=True)
    notices = ["# Dependency notices", "", "Declared licenses from the pinned npm lockfile.",
               "Dependency license texts are retained in node_modules.", ""]
    for path, details in sorted(lock["packages"].items()):
        if path:
            notices.append(f"- {path}: {details['version']} — {details.get('license', 'See dependency files')}")
    (runtime / "DEPENDENCY-NOTICES.md").write_text("\n".join(notices) + "\n", encoding="utf-8", newline="\n")


def marketplace(output, runtime, host, version):
    root = output / (host + "-marketplace")
    plugin = root / "plugins" / NAME
    shutil.copytree(runtime, plugin / "runtime", ignore=shutil.ignore_patterns(".bin"))
    shutil.copytree(ROOT / "packaging/skills", plugin / "skills")
    shutil.copyfile(ROOT / "packaging/README.md", plugin / "README.md")
    manifest = {"name": NAME, "version": version, "description": DESCRIPTION, "author": {"name": "AAA Game Builder project"}}
    if host == "codex":
        write_json(plugin / "plugin.json", {
            "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", **manifest})
        write_json(plugin / "mcp.json", {
            "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
            "mcpServers": {"aaa_builder": {"type": "stdio", "command": "node",
                                           "args": ["${PLUGIN_ROOT}/runtime/launch.mjs", "--setup-only"]}}})
        write_json(root / ".agents/plugins/marketplace.json", {"name": MARKET,
            "interface": {"displayName": "AAA Game Builder Development"},
            "plugins": [{"name": NAME, "source": {"source": "local", "path": "./plugins/" + NAME}}]})
    else:
        write_json(plugin / ".claude-plugin/plugin.json", manifest)
        write_json(plugin / ".mcp.json", {"mcpServers": {"aaa_builder": {"type": "stdio", "command": "node",
            "args": ["${CLAUDE_PLUGIN_ROOT}/runtime/launch.mjs", "--workspace", "${CLAUDE_PROJECT_DIR}"]}}})
        write_json(root / ".claude-plugin/marketplace.json", {"name": MARKET, "metadata": {"description": DESCRIPTION},
            "owner": {"name": "AAA Game Builder project"}, "plugins": [{"name": NAME,
            "source": "./plugins/" + NAME, "version": version, "description": DESCRIPTION}]})
    write_json(root / "INTEGRITY.json", inventory(root))
    verify(root)
    zip_path = output / f"{host}-{NAME}-{version}.zip"
    archive(root, zip_path)
    return zip_path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=pathlib.Path)
    parser.add_argument("--version", default=json.loads((ROOT / "package.json").read_text())["version"])
    parser.add_argument("--verify", type=pathlib.Path, help="Verify an extracted marketplace directory")
    args = parser.parse_args()
    if args.verify:
        verify(args.verify.resolve())
        print("PASS: package integrity")
        return
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?", args.version):
        raise ValueError("Expected a package semantic version")
    output = (args.output or ROOT / "dist" / args.version).resolve()
    output.mkdir(parents=True, exist_ok=False)
    runtime = output / "shared-runtime"
    runtime.mkdir()
    stage_runtime(runtime, args.version)
    archives = [marketplace(output, runtime, host, args.version) for host in ("codex", "claude-code")]
    (output / "SHA256SUMS").write_text("".join(f"{digest(path)}  {path.name}\n" for path in archives),
                                       encoding="utf-8", newline="\n")
    print(f"Built {args.version} in {output}")


if __name__ == "__main__":
    main()
