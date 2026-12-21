# Durable asset-aware production

This Phase 1 milestone extends ADR-026 and ADR-027 with a version-2 external task contract for version-1 registered static meshes. The same authenticated Unreal 5.9.0 commandlet, registry, job journal and owner approval workflow are used across both hosts.

## Contract and migration

- Keep the outer production plan schema at version 1. A legacy external contract with `schemaVersion: 1` remains valid for managed primitive maps. A version-2 external task includes the registered Unreal project ID, exact authorized workspace, expected editor revision, selected managed level IDs, typed operation, and `assets` array. Each array entry contains `assetId` (the stable approved Bible UUID), `version` (currently 1), `recordDigest`, `provenance` (the registry's `canon.provenance`), and the complete `dependencies` graph from `unreal_asset_read`. Every pinned asset must also be a declared task Bible input. The graph includes exact mesh and Material package fingerprints and named pinned native script references. The registry digest binds the geometry, material assignments, source evidence and registration history.
- Use `unreal.place_static_mesh` for homogeneous placement changes, `unreal.set_asset_transform` for transform changes, `unreal.inspect_asset_level` for actual map reopen, and `unreal.inspect_registered_assets` for actual mesh inspection (`operation.kind: inspect_assets`, empty level list, up to eight registered assets). All use existing exact capability and permission scopes and one `unreal_receipt` artifact. The approved task, immutable Bible/plan revision, dependency artifact digests, grants, deadline and persisted operation ID are bound at claim. The fixed worker resolves object references only from trusted registered data.
- For any asset-aware map operation, the contract's list must match the complete registered actor scope in all affected levels plus proposed placements. This is checked immediately before staging using the current journaled levels. Primitive-only contracts cannot operate on asset-bearing maps. Future levels and actors may be proposed in dependency order; their eventual actual scope must match the approved pins. An incomplete or extra pin, wrong version, conflicting registry digest, changed provenance or unsupported package fails closed.
- Schema 3 of the editor grant still requires explicit local owner activation. The first owner-approved asset-aware plan advances the production journal metadata to 3 inside the approval transaction. Versions 1 and 2 of the journal remain readable and are preserved until explicit approval requires the higher format. No automatic permission changes occur. Stop older sessions before either migration. The previous v0.1.3 packaged `UnrealProject` and `ProductionStore` refused the upgraded grant and journal in an actual local test. Older standalone Bible approval also uses journal-version validation. Historical proposals, accepted evidence, maps and checkpoints are retained.

## Coordination and recovery

The lock order is unchanged: exclusive editor project, short editor grant lock, then memory SQLite transaction. The production attempt binding is persisted before any commandlet launch. Staging reads only the exact approved inventory; actual candidate maps are saved and independently reopened with actor UUID, Unreal GUID, transform, mesh object and materials verified. Registered asset inspection runs the fixed `inspect_assets` worker on a staged copy and compares actual geometry/material/dependency reports against the immutable registry. No live asset package is modified by either executor.

Publication validates the live grant generations, active attempt, approved plan/Bible revisions, job dependencies and validated artifact digests, cancellation/deadline, complete registered dependency bindings of the task and its external ancestry. Each live replacement and the editor receipt commit are fenced. A second verified live inventory and asset lineage check precedes acceptance of the job artifact. Read-only inspections likewise validate unchanged staging/live inventory and exact pins before accepting evidence. Supported owner grant changes and cancellation serialize with the publication fence. A revocation during staging stops publication; a revoked session may leave a reconciling job that a new authorized session must settle.

When acknowledgement is lost after a map commit, recovery checks the persisted exact operation request, committed editor receipt, checkpoint, before/after resource manifests, saved level state, current inventory and original dependency pins. It compares prior map heads against the recorded baseline and only accepts the already committed result when authorization and resource evidence still match. An interrupted operation requires verified editor idleness and local reconciliation of any known partial publication before retry. Unknown live package changes remain fenced. Asset-only inspections do not create editor mutation receipts; a terminated inspection with verified unchanged inventory can fail and be retried within its approved budget. The production journal always retains attempt identity and evidence.

This is verified cooperative coordination across independent SQLite databases and package files. It cannot atomically lock all arbitrary external filesystem writers. The supported editor processes and owner grant changes use the existing locks; actual package drift is checked before and after staging, at publication and acceptance, and on later synchronization. Unknown changes require local owner reconciliation. No distributed filesystem transaction or automatic adoption of modified asset bytes is claimed.

## Dependency integrity

`production_resource_heads` remains the mutable managed map head index. The approved document stores each task's immutable read-only dependency graph. Accepted asset artifacts store the same pins in `assetDependencies`; their receipt includes the verified asset identities and package dependencies, and map receipts preserve the level/actor relationships. Synchronization checks registry record digests, approved provenance, local package fingerprints and the accepted linked receipt and artifact digest. Each distinct asset pin is checked once per reconciliation. A changed shared material reaches all tasks pinning any mesh that references it, irrespective of map writer ancestry. Affected jobs and dependents invalidate transitively. Map publication replaces only managed map heads and the existing ordered-writer lineage remains valid, except where a genuinely invalidated dependency reaches a descendant through another branch.

Historic receipt bytes remain available for diagnosis; they do not establish current validity by themselves. A rolled-back or externally modified map invalidates matching map artifacts and consumers. Unrelated accepted maps and assets remain recorded. A live inventory discrepancy can block new execution project-wide pending owner reconciliation, even while an independent accepted artifact remains unaffected. Read-only/unbound or busy sessions report `externalVerified:false` when they cannot reconcile. An owner-approved new Bible revision fences earlier external approvals; history survives. Cross-plan reuse of external artifacts and descendants remains disabled. Version evolution, imports, texture dependencies, arbitrary object paths, skeletal meshes, Blender and broader editor operations remain future gates.

## Reproducible tests

Run sequentially using a fresh disposable fixture. The fixture creates local duplicates of the engine sphere and cone sharing a locally created Material, plus a cylinder using an independent Material. The synthetic approved Bible records their source and provenance. Test-only failure hooks are never exposed through MCP or shipped as executors.

```powershell
node tests/integration/asset-fixture.mjs --unreal-root "<verified UE root>"
npm.cmd run test:asset-production -- "<printed disposable workspace>"
npm.cmd run test:asset-fencing -- "<same workspace after successful production test>"
npm.cmd run test:asset-integrity -- "<same workspace after successful fencing test>"
```

Observed genuine UE 5.9.0 evidence during development:

- Registered three distinct meshes and both material dependency chains using actual staged asset inspection. The owner approved a dependency-ordered plan that created three managed maps, placed two instances of the sphere and a cone/cylinder in their respective maps, updated a transform while preserving Unreal actor GUID, independently reopened levels and inspected registered geometry. A dependent local snapshot succeeded and receipts contained the approved bindings.
- A real separate controller exited immediately after the actual registered placement editor COMMIT. The pending production attempt recovered the exact durable receipt/operation ID at the committed revision, and the duplicate run did not mutate again.
- Invalid record digest, missing placement pin, primitive-only inspection of an asset-bearing map, incomplete multi-level asset scope and stale editor revision all failed. An unbound session reported unverified external evidence.
- Controlled shared Material drift invalidated sphere and cone evidence, both transitive chains and their consumer while the independent cylinder map and accepted artifact remained valid. Restoring the test bytes did not revive invalidated work. Actual map rollback preserved all mesh/material bytes and the independent map.
- Actual staging cancellation and abrupt controller interruption prevented mutation, with concurrent claim exclusion and verified idle/owner recovery required before retry. A controlled exception after one real map replacement left a pending operation; local owner recovery restored the exact two-map baseline. Controlled material modification during actual staging prevented publication and blocked retry until reconciliation. Actual Unreal write revocation during staging left a reconciling job; a newly authorized read-grant session settled the unchanged result as failed, then the disposable owner restored the original grant.
- Actual memory job grant revocation during staging also left a reconciling attempt. After explicit fixture-owner grant restoration, a fresh session reconciled the unchanged editor and terminal failure. The independent integrity suite exercised actual registered asset inspections, then temporarily moved one mesh package, modified an accepted artifact payload and recomputed its row digest, and approved a changed provenance record. Missing mesh and receipt integrity failures invalidated the affected work while unrelated accepted inspections survived; stale provenance refused old registration and proposals. Controlled fixture files and receipt payloads were restored. The approved provenance revision and historical invalidation were retained.
- Existing pure-local Game Bible and production suites, actual primitive external production, external fencing including Bible and memory grant revocation, external approval including writer-ancestor side consumers and joins, generalized Unreal production/recovery/permission suite, and authenticated Phase 0 material edit/restoration passed. Fresh direct asset registry and editor recovery suites passed with three fixture meshes available and two explicitly registered for the direct test. The full asset production suite was also repeated on a fresh fixture outside the repository, including actual lost-ack recovery, dependency sequence, shared-material invalidation and map rollback.
- In the out-of-checkout fixture, another actual committed asset operation lost its acknowledgement when the separate controller exited. A controlled change to its recorded expected revision caused owner recovery to invalidate the job without replaying the mutation or changing the committed live inventory. The test restored the original journal field, retained the invalidated job and preserved the committed editor evidence.

## v0.1.4 development package builds

Source checkpoint `307e047` was reviewed, committed and synchronized to GitHub after the real source acceptance and regression runs. Independent builds were performed with Node 24.24.0, npm 11.21.3, Python 3.15.3, the pinned MCP SDK 1.32.3 and Zod 4.6.7:

```powershell
python scripts/build-plugins.py --output dist/0.1.4-final
python scripts/build-plugins.py --output dist/repro-0.1.4-final
Compare-Object (Get-Content dist/0.1.4-final/SHA256SUMS) (Get-Content dist/repro-0.1.4-final/SHA256SUMS)
```

Both builds produced byte-identical archives. Both extracted marketplace inventories passed the offline SHA-256 verifier outside the repository, and the archive scan found no private grants, project databases, logs or game packages. Local archive hashes are:

```text
ad039b2d75788975746edde75b4192b0ab26ef59b530e509d4389743b5880a53  codex-aaa-game-builder-0.1.4.zip
7f72fcf67d042ea54ba930cd73259a5cfbe6b44fe1b0125c1a29b147b9cb1652  claude-code-aaa-game-builder-0.1.4.zip
```

## Installed-host acceptance

The local development v0.1.4 gate passed on desktop-bundled Codex 0.179.0-alpha.5.1 and Claude Code 2.1.346, using the extracted marketplaces and an authorized disposable project in a separate directory outside the repository, with spaces in both paths. The extracted package runtimes had identical file inventories and SHA-256 fingerprints. Both package manifests were discovered by the actual installed hosts.

- Codex native marketplace installation and app-server initialization discovered the production skill and all 27 combined project tools. `unreal_asset_read` returned the exact approved pin. `production_job_run_next` placed the registered mesh in the approved managed map in actual UE 5.9.0, and an identical request replayed the same operation ID and accepted receipt. A foreign-project job request was refused. The same installed package opened a legacy memory-only project initialized by the v0.1.3 package, discovered its 19 tools, read its approved Bible and plan, and denied unauthorized job writes.
- Claude Code's native marketplace validation and isolated install/uninstall/reinstall passed. A separate local-scope install/reinstall used the existing first-party Claude subscription for a bounded actual session, with API credentials/provider overrides removed from the child environment and built-in tools disabled. The session read the same registry pin and executed the dependency-ready asset-level inspection. Actual stream-json tool results passed the verifier, including both the existing Codex producer receipt and the Claude inspection receipt, identical map fingerprints, registered asset pins and actor records, and the correct persisted editor revision. Local uninstallation preserved the SQLite journals, grants and packages byte-for-byte.
- Actual Codex uninstall made the plugin absent from app-server discovery. Reinstallation recovered the same accepted job and replayed its original operation without advancing editor state. The shared-state verifier confirmed both distinct external attempts, accepted receipts, actor and asset identities, matching resource digests and no pending operation. Read-only evidence sessions returned `externalVerified:false`. The remaining isolated plugin registration was removed.
- A separate independent cylinder map inspection succeeded under its own approved plan before the installed-host placement. After both host lifecycle checks, the explicit disposable owner rolled back the host placement checkpoint. Both host jobs invalidated, their historical evidence remained, the independent inspection stayed succeeded, and every other resource digest, including all shared meshes and materials, remained unchanged.

Reproduce the installed workflow after creating a disposable fixture with the `--output-root` option (choose a directory outside the checkout), running the asset production suite, and extracting verified packages. Install and bind the native plugins following [packaging instructions](../packaging/README.md). Use the registered sphere UUID and independent cylinder UUID from the private fixture metadata:

```powershell
node tests/integration/external-host-fixture.mjs "<memory grant>" "<Unreal grant>" "<sphere UUID>" "<independent cylinder UUID>"
python tests/integration/plugin-codex.py "<workspace>" "<isolated Codex home>" --external
python tests/integration/plugin-claude-evidence.py "<private Claude stream-json log>" "<workspace>/external-host-fixture.json" --external
node tests/integration/asset-host-state.mjs "<workspace>"
# After lifecycle verification, explicitly test owner rollback on the disposable fixture.
node tests/integration/asset-host-state.mjs "<workspace>" --rollback
```

The Claude session invokes only `production_capabilities`, `unreal_asset_read`, `production_job_run_next`, and `production_job_evidence` for the exact fixture IDs, including inspection evidence and prior producer evidence. The native host lifecycle uses the local-scope registration for the disposable project and explicit project binding for Codex. Package archives remain in ignored `dist/0.1.4-final` and `dist/repro-0.1.4-final`. No public release was published. Private fixture state, session logs, local grants and host profiles were excluded from Git and both archives.

**Next gate:** explicit owner-authorized asset version evolution and validated import contracts, including immutable replacement/version lineage, provenance, supported dependency fingerprints and recovery evidence. Blender integration and structured quality validation follow. Phase 1 remains open.
