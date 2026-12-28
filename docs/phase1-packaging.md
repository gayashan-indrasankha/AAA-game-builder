# Phase 1 — local cross-agent plugin packaging

The verified local v0.1.7 development package extends the core with schema-7 owner-approved quality profiles, actual read-only asset/scene measurements, production quality gates and bounded owner-approved corrections. Both independent builds, extracted inventories, actual installed Codex 0.180.0-alpha.5.1 / Claude Code 2.1.358 quality calls, legacy compatibility and native uninstall/reinstall passed. See [quality validation and correction](phase1-quality.md) for the final archive SHA-256 checksums and [Phase 1 audit](capability-matrix.md) for the verified scope. v0.1.6 remains available for recovery.

The verified local v0.1.6 development package integrates the fixed original Blender 5.3.0 geometry adapter, plan-bound review and existing validated Unreal import through explicit schema-6 authorization. Both independent builds and actual Codex 0.180.0-alpha.5.1 / Claude Code 2.1.358 native lifecycle tests passed. See [Blender production](phase1-blender.md) for archive hashes, compatibility and exact cross-host acceptance evidence.

The verified local v0.1.5 development package adds immutable asset versions and owner-approved constrained static mesh OBJ import through an explicit schema-5 migration. Both independent builds and actual Codex 0.180.0-alpha.5.1 / Claude Code 2.1.358 native lifecycle tests passed. See [validated OBJ import](phase1-obj-import.md) for current archive hashes, exact workflow, and installed-host acceptance.

The verified local v0.1.4 development package extends the existing lifecycle with the registered static mesh workflow and explicit schema-3 journal migration. See [durable asset-aware production](phase1-asset-production.md) for final archive hashes, actual cross-host production, installed lifecycle, rollback and legacy compatibility evidence. The previous milestone evidence below remains applicable to its tested versions.

The v0.1.3 packaging and combined project binding extend this verified lifecycle with the [durable Unreal production executors](phase1-external-production.md). The relevant project migration requires stopping older sessions and explicit owner activation of the coordinated grant.

Development checkpoint 0.1.1 implements two installable local marketplaces. The packages carry the shared project memory, planning and orchestration runtime and one production workflow skill. This milestone covers the local development plugin lifecycle. The Unreal bridge retains its previously verified explicit fixture configuration.

## Build and installation

Tested on Windows with desktop-bundled `codex.exe` 0.179.0-alpha.5.1, Claude Code 2.1.346, Node 24.24.0, npm 11.21.3 and Python 3.15.3. MCP SDK 1.32.3 and Zod 4.6.7 are pinned in `package-lock.json`. Node 24 must be on PATH on the target machine. Python and npm are only required for building and repository-side validation. No Unreal, Node, host or system upgrade was performed.

From the repository:

```powershell
python scripts/build-plugins.py --output dist/0.1.1
python scripts/build-plugins.py --output dist/repro-0.1.1
Compare-Object (Get-Content dist/0.1.1/SHA256SUMS) (Get-Content dist/repro-0.1.1/SHA256SUMS)
```

Choose new empty output paths. The builder stages an allowlisted runtime once using `npm ci --ignore-scripts --no-audit --no-fund`, then copies that identical runtime into both marketplaces. It includes the pinned dependency tree, lockfile, dependency license texts and declared license inventory. It generates fixed-time, sorted ZIP entries, each marketplace's `INTEGRITY.json`, and a SHA-256 sidecar for the two archives. No project license has been chosen. Distributable packages contain no local grants, SQLite state, host credentials or game assets. The intermediate `shared-runtime` directory is build staging. The directories and archives under `dist/0.1.1` are ignored by Git.

For distribution within approved local development, copy the desired ZIP and its SHA-256 entry. Use `Get-FileHash -Algorithm SHA256 <archive>` to compare the digest, extract into a stable directory outside the checkout, then run `python scripts/build-plugins.py --verify "<extracted marketplace>"` from a copy of the repository build script. The verification is offline and compares the complete file inventory. Obtain the expected archive digest through a trusted channel. The digest is an integrity check and has no digital signature.

Both packages include an installation README. See [bundled setup instructions](../packaging/README.md). Codex uses portable `plugin.json`, `mcp.json` and a local `.agents/plugins/marketplace.json`. Claude Code uses `.claude-plugin/plugin.json`, `.mcp.json` and `.claude-plugin/marketplace.json`. Marketplace names, versions and skill paths are shared. Node is invoked with separate arguments, so spaces in installation and project directory names are supported.

## Project binding and authorization

Initialize memory only through the local owner CLI with a locally reviewed Bible document. Existing initialized project directories and legacy grants can be reused. Both hosts operate on the same SQLite project database. Local flags explicitly authorize proposing and running jobs; job authorization remains independent of proposal permission. Approval is a separate owner CLI action. MCP exposes no grant management, approval, general shell, arbitrary Python, raw Unreal endpoint or unrestricted filesystem access.

Claude Code expands `${CLAUDE_PROJECT_DIR}` to the exact workspace. The package launcher opens only the existing grant under that root, checks canonical path confinement and uses its stored capabilities. Missing or invalid grants expose the setup-status tool alone. The launcher never searches parent directories or creates state.

Codex's portable manifest supports plugin-relative CWD and `${PLUGIN_ROOT}`, and the tested host did not launch its bundled MCP in the game project. Its plugin-native MCP therefore provides `builder_setup_status` only. The local owner generates a distinct `aaa_builder_project` server table with `plugin-config --host codex --grant "<project>/.aaa-builder/grant.json" --read-only`, using the packaged CLI. Review and merge it into the trusted project's `.codex/config.toml`. The generated command points to that stable extracted package's shared runtime. The local owner may consciously omit `--read-only` to use existing grant flags. Existing `host-config` output and explicit `--memory-grant` / `--grant` server entry points remain compatible. This explicit binding is required in Codex; native automatic per-thread workspace binding is unverified.

Use the same host marketplace removal and installation commands for an upgrade and reinstallation, switching the Codex project table to the new extracted runtime path. Stop active sessions first. Uninstalling the plugin/cache does not touch project data. Remove only the generated Codex project table and relevant marketplace registration, retaining other settings and all project memory. The installer and build have no automatic migration of existing projects. Existing core schema checks and approved local migration behavior still apply. Keep previous packages available for rollback and back up the project separately before a future schema-changing upgrade.

Reference documentation checked against installed host CLI help and generated app-server schemas: [OpenAI portable packaging](https://developers.openai.com/plugins/build/plugins), [local stdio plugin deployment](https://developers.openai.com/plugins/deploy/desktop-only), [MCP schema](https://agent-plugins.org/schemas/1.0.0/mcp.schema.json), [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp), [Codex developer commands](https://learn.chatgpt.com/docs/developer-commands), [Codex app server](https://learn.chatgpt.com/docs/app-server), [Claude plugin manifest](https://code.claude.com/docs/en/plugins/manifest-reference), [marketplaces](https://code.claude.com/docs/en/plugins/create-marketplace), [Claude MCP](https://code.claude.com/docs/en/mcp).

## Observed validation

Testing started from clean `742deb6`. The first package version 0.1.0 installed in both hosts. The Codex native workspace behavior was discovered through actual app-server tool inventory. The 0.1.1 build explicitly addresses that behavior. Final packages were extracted outside the repository into disposable directories with spaces. No existing game projects were changed. The synthetic project contains a locally approved fixture Bible `Packaging coast` and plan `Packaging plan`, both revision 0.

| Check | Observed result |
|---|---|
| Build and integrity | Two independent builds with 95 locked packages produced byte-identical ZIPs. Both extracted inventories matched. Each final marketplace had 3,673 files, including 3,668 identical runtime files. Private grant, database and host-config filenames were absent. |
| Structure and installation | Codex native marketplace add, plugin add and list succeeded. Claude native marketplace validation passed without warnings for 0.1.1, then add, install and list succeeded. |
| Skill discovery | Codex app-server `skills/list` discovered `aaa-production`; Claude session init listed `aaa-game-builder:aaa-production`. |
| Actual Codex MCP | Native setup MCP initialized and returned `project_binding_required`. Explicit project MCP discovered all 19 shared tools. Direct local app-server RPC `mcpServer/tool/call` returned actual project description, Bible and plan; foreign project and ungranted job queue were rejected as `UNAUTHORIZED`. No inference required. |
| Actual Claude MCP | First-party authenticated Haiku print session with local-scope installed plugin reported the MCP connected; actual tool events returned matching approved Bible and plan, and foreign project was rejected as `UNAUTHORIZED`. Only synthetic project data was used. |
| Launcher and scope | SDK client against the extracted launcher verified setup-only, absent project, malformed grant, absent explicit workspace and extra argument rejection. No state created. |
| Removal, upgrade and reinstall | Actual native uninstall and marketplace removal for 0.1.0, then installation of 0.1.1, followed by same-version uninstall/reinstall in both hosts. Codex app-server inventory showed no plugin after removal. Claude isolated list showed no plugin after removal. Both hosts repeated genuine tool calls on the recovered project. SHA-256 of the synthetic project DB was unchanged through upgrade, reinstall and cross-host reads. The disposable local-scope Claude registration was removed from the normal signed-in profile and verified absent. |
| Game Bible and production regression | `npm.cmd run test:memory` and `npm.cmd run test:production` passed. Included local approval, stale proposals, cycle detection, dependency invalidation, retry, cancellation, interruption recovery, concurrency, grant recheck and legacy read-only compatibility. |
| Actual Unreal regression | `node tests/integration/game-memory.mjs --phase0-grant <existing private fixture grant>` passed: actual UE 5.9.0 material change, save, and restoration of baseline false using the authenticated shared entry point. |

The verified archive checksums for 0.1.1:

```text
6d352160033938e28c935a01a41d8658f3b86ec9eb2736e64d36a3768da85778  codex-aaa-game-builder-0.1.1.zip
b96fb4e039fc69a133511e1727e94626fa7ad5230313015db9927dc666f4ecc1  claude-code-aaa-game-builder-0.1.1.zip
```

### Reproduction of the host test

Use an isolated Codex profile (`CODEX_HOME`) and Claude profile (`CLAUDE_CONFIG_DIR`) and a fresh project root outside the repo. The tested Codex temporary profile emitted a warning about creating helper binary aliases under system Temp, but installation and app-server MCP worked. To avoid the warning use an isolated profile outside system Temp. Mark only the disposable project as trusted in that profile. Run from the repository, substituting the extracted plugin runtime, exact project and isolated home:

```powershell
node tests/integration/plugin-fixture.mjs "<extracted runtime>" "<empty workspace>"
node tests/integration/plugin-launcher.mjs "<extracted runtime>" "<workspace>"
python tests/integration/plugin-codex.py "<workspace>" "<isolated Codex home>"
# After removing the registration and generated project binding
python tests/integration/plugin-codex.py "<workspace>" "<isolated Codex home>" --absent
```

Only the synthetic fixture script performs a fixture owner approval. The Codex test requires installed native plugin and the generated project table with the fixture's existing proposal-only grant. Claude's isolated installer can validate, list and remove plugins without account sign-in. A separate actual session used the existing first-party Claude subscription with a local-scope install in the disposable project, no credential copying, API credentials removed from the child environment, no built-in tools, only the three plugin tools permitted, and no session persistence. The actual `stream-json` results were verified with:

```powershell
python tests/integration/plugin-claude-evidence.py "<private stream-json log>" "<workspace>/fixture-ids.json"
```

Remove only the disposable project's local-scope plugin and marketplace registration when finished. No credentials, session logs, machine paths, local grants or private databases are committed.

## Remaining work at the v0.1.1 packaging checkpoint (historical)

Generalize the authenticated allowlisted Unreal bridge to approved real project roots. Implement real level, fixture actor and transform operations, per-project mutation scopes, multi-asset checkpoints, reconciliation and cancellation. Register genuine external production executors through adapter-specific contracts and verify their validation and recovery. Asset registry and Blender integration follow. The local packages neither provide generalized Unreal editing nor verify cross-platform compatibility, distribution-store acceptance, actual packaged game runtime, provider billing, or AAA-quality output.

## Current verified development distribution

Local v0.1.8 is certified for the tested native Codex and Claude Code hosts. The same shared runtime extends the verified v0.1.7 core with explicit owner schema-8 world layout coordination, managed-level realization and genuine spatial quality measurement. See [Phase 2 package lifecycle evidence](phase2-world-layout.md) for the actual install/reinstall tests, migration, final archive hashes and use instructions. Retain v0.1.7 for older projects and recovery.
