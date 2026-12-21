# Phase 1 — authorized Unreal project operations

Development version 0.1.2 begins generalized editor production with a deliberately narrow real operation contract. The existing Phase 0 material bridge, Game Bible, production plans and local snapshot executor remain available. This milestone introduces an independent Unreal project registration and journal, and the shared MCP server can expose both the Unreal tools and existing memory tools for the same canonical workspace.

## Supported project and authorization

The registered root must be an absolute canonical local directory with exactly one `.uproject` descriptor, trusted content-only project configuration, no custom project modules, project plugins or Python startup directory. The project owner prepares the descriptor to enable PythonScriptPlugin and EditorScriptingUtilities and disable ModelContextProtocol, AllToolsets, EditorToolset, FileSystemToolset, ShellToolset and AndroidFileServer. Registration rejects unapproved explicit plugin enablements and unsupported startup configuration. No descriptor or project package is changed at registration. The installed engine is pinned to UE 5.9.0 build 61469031. Untrusted projects are outside the supported threat model because Unreal can execute project initialization and asset-related code.

For an explicitly reviewed project, use the local CLI from the repository or extracted plugin runtime:

```powershell
node scripts/unreal-project.mjs register --project "<project root>/<project>.uproject" --unreal-root "<existing UE root>" --read --execute
node scripts/unreal-project.mjs describe --grant "<project root>/.aaa-unreal/grant.json"
```

All four permissions are independent and default off. `read` allows descriptor/receipt discovery, `execute` allows launching the fixed editor operation, `write` allows publication of staged maps, and `rollback` allows the latest verified checkpoint restoration. The owner may locally use `permissions --grant <grant> --read --write --execute --rollback` with the complete desired flags. Changes advance the grant generation and fence existing sessions. Restart the host after any grant change. The grant, operation database, logs and checkpoints reside in ignored `.aaa-unreal` under the registered root, separate from Game Bible state. The two local project UUIDs are independent and the shared server requires matching canonical roots when both grants are supplied.

Claude Code's installed plugin launcher uses its host-provided exact root. In Codex generate the explicit trusted project TOML binding from the extracted package:

```powershell
node runtime/scripts/unreal-project.mjs codex-config --grant "<project root>/.aaa-unreal/grant.json" --read-only
```

Review and merge the printed `aaa_builder_unreal` table with any existing project configuration. The direct `node mcp-server/server.mjs --unreal-grant <grant>` entry point is also supported, optionally with `--memory-grant <same-root Bible grant>` and `--read-only`. All prior memory and fixture entry points are preserved. The plugin's local owner tools remain separate from agent-facing MCP.

## Fixed operations and identity

| MCP tool | Action |
|---|---|
| `unreal_describe` | Discover registered ID, engine build, revision, permissions and managed level IDs |
| `unreal_inspect` | Open a staging copy in the installed editor, list registered assets and inspect up to eight selected managed levels |
| `unreal_apply` | Batch one to eight typed level creations, cube placements and transform updates |
| `unreal_operation_evidence` | Read durable status, checkpoint, process lease and resource verification evidence |
| `unreal_cancel` | Request cancellation of an active staged operation in the owning server |
| `unreal_rollback` | Restore the latest committed checkpoint with exact byte-level verification |

An operation supplies the registered project UUID, stable operation UUID, expected revision and typed batch. Level UUIDs deterministically map to `/Game/AAABuilder/L_<UUID without hyphens>`. New levels are nonpartitioned and must occupy absent packages. Existing external actor/object packages, sidecars, unmanaged target packages, arbitrary asset paths, generic actor classes, sublevels and adoption of authored maps are unsupported. The only initial placed actor is a StaticMeshActor using the installed engine-provided `/Engine/BasicShapes/Cube.Cube`. A builder UUID tag, observed Unreal actor GUID, exact mesh and level bind the actor identity. Transforms are world position in centimeters, Euler roll/pitch/yaw in degrees and positive XYZ scale. Input bounds and tolerance are defined in the schema/controller. The controller verifies the count, identities, mesh references and transforms on editor reopen, including untouched managed actors within the selected maps. No artistic composition, collision or AAA quality score is established.

Unreal APIs were checked against the official [Level Editor subsystem](https://dev.epicgames.com/documentation/unreal-engine/API/Editor/LevelEditor/ULevelEditorSubsystem/LoadLevel), [Editor Actor subsystem](https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/EditorActorSubsystem), [Guid conversion](https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/GuidLibrary), [Python startup behavior](https://dev.epicgames.com/documentation/en-us/unreal-engine/scripting-the-unreal-editor-using-python) and [external actor packages](https://dev.epicgames.com/documentation/en-us/unreal-engine/one-file-per-actor-in-unreal-engine). The actual installed engine was used to resolve API differences.

## Staged transaction and recovery contract

The controller holds a separate cooperative SQLite project lock across asynchronous subprocess execution, editor exit, independent verification, publication and final journal commit. It requires an idle Windows Unreal Editor process inventory before launch and resource publication. This conservative rule blocks even unrelated running Unreal editors; a failed process lookup cannot establish exclusivity. Owner-confirmed exclusive use is required because the same OS user or an unrelated tool can still modify files outside the cooperative lock.

The project descriptor, Config and Content files form the source inventory, bounded to 10,000 files and 4 GiB. Canonical-path checks reject links and unexpected resource types. Each operation journals a durable pending record, unique ID, pre-inventory, prior level identities, owner and expiry metadata. It copies verified before-bytes of affected map packages and a staged project with the exact source inventory inside the private operation directory. A fixed Python worker receives only a signed typed request through per-invocation HMAC-protected files; it does genuine Unreal changes in the staged project. The original project's live packages are not opened by the commandlet. The immutable candidate bytes are independently reopened by another actual editor process and checked against the predicted managed actor identities and transforms. Any unexpected tracked file change, including Config, blocks publication.

Before publication the controller persists the candidate inventory and verified evidence and rechecks the local grant, operation ownership, unexpired lease, cancellation and exact live baseline. It checks each resource hash and replaces only the approved map bytes. After all resource replacements the controller verifies the full live inventory and atomically commits the new revision and receipt in SQLite. The persisted receipt supports identical successful replay; conflicting IDs and stale revisions are refused. Source packages unaffected by a batch remain byte-identical.

Rollback uses the latest committed checkpoint, current revision and full inventory match. It verifies the checkpoint bytes before changing live resources, then restores original map bytes or removes only newly created matching resources. It journals the rollback as its own monotonic operation. A separately reopened inspection verifies saved state. There is no automatic destructive rollback for ambiguous state.

Cancellation and invocation timeout terminate the known child process and wait for its close and verified idle editor inventory. The lease and PID are durable diagnostics, never proof of termination. A stage-only failure with verified idle editor and unchanged live inventory can become terminal. A controller crash, publication failure or uncertain resource state leaves a durable fence. Mutation and inspection remain blocked while recovery is pending.

After independently confirming exclusive local ownership and no running editor, the owner can invoke:

```powershell
node scripts/unreal-project.mjs recover --grant "<grant>" --confirm-exclusive
```

Recovery permits unchanged live state or a known mixture of exact before/candidate hashes with intact backups. It checks all unrelated tracked resources and all necessary checkpoint bytes before restoring. Unknown content, unverified process state or mismatched baseline refuses recovery without overwriting. The reconciled operation is terminal and a new ID is required for a new attempt. The recorded PID is never used to kill an unrelated process. There is no generic automatic retry. The single-file replace step and resource-level manifest permit known partial publication restoration, but multi-package publication is not a filesystem-wide atomic transaction. Power-loss guarantees, hostile same-user processes, arbitrary external source modifications, cross-platform process supervision and coordinated live-editor collaboration remain unsupported. Private staging directories and checkpoints are retained; no automatic destructive pruning is performed.

## Observed real validation

Tested using the installed Unreal Engine 5.9.0 commandlet on disposable original project roots whose paths contain spaces. No personal game project or engine installation was changed. All fixture paths, grants, SQLite data, signed envelopes and private editor logs remain local.

| Acceptance | Actual result |
|---|---|
| Registration, authorization, scope and stale grant | Passed. Owner registration, independent read/execute/write/rollback, wrong project, read-only write, path/schema rejection and generation fence. |
| Real editor creation, stable actor placement and reopen | Passed. Created two separate nonpartitioned `.umap` packages in one batch, placed an engine cube using stable builder ID and Unreal GUID, observed two World assets and independently reopened saved maps. |
| Transform and rollback | Passed. Modified position/rotation/scale of the same actor, preserved its GUID and mesh. The other map's digest remained unchanged. Rollback restored exact original bytes and reopened actor data. |
| Checkpoints, replay and stale revision | Passed. Two-package checkpoint, identical receipt replay, stale revision rejection and later real two-map creation/rollback removing only those new packages. |
| External conflict | Passed. Changing unrelated tracked data blocked inspection; an unrelated change during interrupted publication blocked recovery until the disposable test restored its original bytes. |
| Partial publication | Passed. Real UE-generated verified packages were staged; controlled test publisher raised after the first actual live package replacement. Local recovery matched the durable before/candidate digests and restored the exact original inventory. Replaying the failed ID was refused. |
| Concurrency and cancellation | Passed. A separate process was refused while an actual commandlet was active. Cancellation stopped that process and unchanged live inventory was verified. |
| Timeout and controller crash | Passed. A deliberately short timeout stopped an actual commandlet. A separate controller process was killed while its real Unreal child was active. Pending journal survived; read/write work remained fenced. Only after actual editor process inventory became idle did local reconciliation restore the unchanged baseline. |
| UE API integration defects | Initial actual worker saved maps only in staging, then failed due to GUID property access; the engine's GuidLibrary conversion corrected it. A second actual invocation revealed default Android File Server settings generated a project Config file; the controller refused publication. Explicitly disabling that plugin in the disposable descriptor enabled the passing tests. |
| Final local packages | Both v0.1.2 final ZIPs were built twice with byte-identical SHA-256 hashes, extracted outside the checkout into paths with spaces, and passed complete integrity inventory verification. Both contain 3,675 identical runtime files; private state filenames were absent. |
| Actual Codex installed plugin | Isolated desktop Codex 0.179.0-alpha.5.1 native install, removal, reinstall, skill discovery, six Unreal tools and explicit read-only project binding passed. An initial installed invocation revealed an Unreal commandlet backslash escape in the packaged worker path. Normalizing the fixed script path to forward slashes corrected it. Actual app-server calls reopened two committed managed maps at revision 5 and rejected foreign-project access. |
| Actual Claude Code installed plugin | Claude Code 2.1.346 native manifest validation, isolated install/uninstall/reinstall and a separate first-party authenticated local-scope installation passed. The connected plugin's actual `unreal_describe` and `unreal_inspect` tool events returned revision 5, two managed maps and two registered World assets. A foreign project returned `UNAUTHORIZED`. The local-scope registration was removed afterward. |
| Existing core and Phase 0 regression | Final `test:memory`, `test:production` and actual `game-memory.mjs --phase0-grant <private fixture grant>` suites passed, including genuine Phase 0 material edit/restoration. Existing pure-local job execution remains unchanged. |

Reproduction:

```powershell
npm.cmd run test:unreal -- --unreal-root "<verified UE root>"
npm.cmd run test:unreal-recovery -- --grant "<private fixture grant printed above>"
node tests/integration/unreal-authorization.mjs "<private fixture grant>"
```

The recovery test uses the first suite's initialized original fixture, actual Unreal commandlets, a controlled publisher failure after a real replacement, separate Node processes, and explicit test-owner recovery. The authorization test leaves the disposable fixture read/execute only for installed-host tests. No controlled executor is registered as an Unreal production job.

Final local development packages are under ignored `dist/0.1.2-final`. Build with `python scripts/build-plugins.py --output <new directory>`; comparison build `dist/repro-0.1.2-final` returned matching archives. Use the bundled README and native marketplace instructions from [Phase 1 packaging](phase1-packaging.md). The Codex actual host verification is `python tests/integration/plugin-codex.py <fixture workspace> <isolated Codex home> --unreal`. Claude's authenticated test used a local-scope install and read-only synthetic project grant, allowed only the two plugin tools and removed its temporary registration after the session. Verify the following final archive digests:

```text
9c50cda85a870cba9fbb86d78d5f4635b471ef38b9b8fb6667a40336fa2c6b51  codex-aaa-game-builder-0.1.2.zip
1faf56acbe3e727186872bdea022f3a1942427567c6e6276849117ff578070f0  claude-code-aaa-game-builder-0.1.2.zip
```

## Remaining integration gate

The first plan-bound external production executor scope is implemented in version 0.1.3. See [durable Unreal production](phase1-external-production.md) for the coordinated execution, recovery and evidence. The following paragraph records the original integration requirements from v0.1.2.

Mutating external job executors cannot safely reuse the existing pure-local job journal's cancellation, timeout, lease expiry, invalidation or artifact reuse semantics without additional integration. In particular, the approved plan must bind the explicit editor project and expected editor revision, task-specific typed edit inputs and resource scope. Before publication an external job must recheck active attempt ownership, both grants, approved plan and Bible, accepted dependencies, cancellation and the editor baseline. Its durable project operation ID must survive a job process crash; expired job leases require verified editor reconciliation before retry, and rollback or external drift must invalidate affected and dependent accepted work. Disable external artifact reuse until editor resource fingerprints are part of its contract. Implement and exercise that bridge next. Generalized editing of existing authored maps, arbitrary assets, asset registry/provenance workflows and Blender integration remain pending. Phase 1 is open.
