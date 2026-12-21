# Phase 1 — authorized project-local static mesh registry

The continuation of this checkpoint is documented in [durable asset-aware production](phase1-asset-production.md), including the approved production task contract, dependency reconciliation and external attempt lifecycle.

This development checkpoint begins the asset pipeline after the verified v0.1.3 durable production executors. It implements the owner-local registration and direct editor placement slice. The current supported asset source is an existing project-local single-file Unreal static mesh package under `/Game/AAAAssets`, with single-file local Material dependencies and a limited allowlist of pinned native engine script module references. No source-file import, texture dependency capability, external asset loading, skeletal meshes or Blender operation is enabled.

## Owner authorization and resource identity

The local owner explicitly enables asset coordination with the current source CLI:

```powershell
node scripts/unreal-project.mjs enable-assets --grant "<workspace>/.aaa-unreal/grant.json"
node scripts/asset-registry.mjs register --memory-grant "<workspace>/.aaa-builder/grant.json" --unreal-grant "<workspace>/.aaa-unreal/grant.json" --asset "<approved Bible asset UUID>" --package "/Game/AAAAssets/LocalMesh" --expected-editor-revision 0 --expected-bible-revision 0 --approve
```

Review the actual editor/Bible revisions before registration. Migration to grant schema 3 preserves flags, identity, existing project data and revisions, and advances the grant generation while holding the cooperative editor/grant lock on a clean idle project. The previous v0.1.3 runtime cannot open the migrated grant. Existing schema 1 and 2 projects remain supported for prior editor operations. Stop older sessions before the explicit migration. Production coordination continues to recognize schema 3 for its existing bounded primitive scope.

The stable registered UUID is the existing approved Bible asset UUID. The first immutable asset version is version 1, with an owner-provided provenance/licensing record from the approved Bible, exact local package/object reference, source and dependency SHA-256 digests, verified geometry bounds in centimeters, LOD and vertex counts, material references, engine build, approval revisions and persistent inspection operation ID. The registry is a new additive table in the registered editor SQLite database. Identical requests replay their original record; a conflicting identity/package or unregistered/planned Bible identity is refused. Current provenance and registered fingerprints are revalidated before reading or placement. A changed asset or dependency is invalid for use. Future owner-authorized asset-version replacement/history, revocation beyond existing grants/Bible changes, and import lineage remain unfinished.

The fixed authenticated Unreal worker scans on-disk hard and soft package dependencies, including game and editor references, before loading the owner-selected registered project package. It requires an unambiguous StaticMesh and local Material package closure, a positive vertex/LOD count, nondegenerate bounds and resolved material slots. Unexpected mount points, package classes, script references, sidecars, linked paths, oversized files and missing package evidence fail closed. Physical local resources are hashed and matched to the staged project baseline. Native script module references are explicitly named and tied to the pinned trusted engine build. No legal ownership determination is made beyond owner-approved provenance. The controller uses the supported `StaticMesh.get_num_vertices` and bounding-box APIs, asset registry dependency queries and editor actor subsystem. Official documentation: [StaticMesh](https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/StaticMesh), [AssetRegistry](https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/AssetRegistry).

Registration inspects a private staged copy while holding the editor project lock, confirms the full live baseline and unchanged approved Bible, then writes the registry record durably under the editor grant and memory transaction fences. It creates or changes no live asset packages. If interrupted before the record commits, the next identical owner operation can stage again; committed records are immutable and replayed after verification. The local registry CLI remains separate from MCP, where `unreal_assets` and `unreal_asset_read` expose read-only status and verified metadata in the same-root combined session.

## Direct registered mesh placement

The existing strict `unreal_apply` schema now supports `place_static_mesh` with a managed level UUID, unique actor UUID, registered asset UUID/version and typed world transform. The controller resolves the actual object/material references internally, includes them in the authenticated worker request, and validates real actor tags, Unreal GUID, exact mesh, version, materials, position, rotation and scale after reopen. No arbitrary agent object paths are accepted. The original cube shape and existing transform contract remain supported.

Direct asset-scoped placement requires the coordinated grant and same-root writable memory binding. It revalidates registered object/material package digests and Bible provenance under the editor project/grant and memory publication fences. Receipts include the scoped registry record and dependency digests. Asset packages are read-only dependencies; only the designated map packages are changed. Existing per-package publication manifests, operation IDs, cancellation/idle process checks, recovery and byte-exact rollback are retained. Restoring maps with registered actors checks their approved asset references again. Rollback removes only matching newly created map packages or restores verified map bytes, preserving shared mesh and material packages.

At this direct-registry checkpoint, the existing plan-bound executors covered the primitive scope. The subsequent [asset-aware production milestone](phase1-asset-production.md) extends those contracts and records the current validation and packaging gates. Standalone registry status alone does not establish production-ready status or safe cross-plan reuse.

## Actual observed validation

The fixture script creates two distinct project-local static meshes by duplicating installed engine sphere and cone assets and assigning a locally created shared material in the disposable original project. The owner records the engine-provided source and license evidence in the synthetic approved Bible. No external downloads, purchases or personal game assets are involved. The fixture and private journals remain ignored.

```powershell
node tests/integration/asset-fixture.mjs --unreal-root "<verified UE root>"
node tests/integration/asset-registry.mjs "<printed disposable workspace>"
node tests/integration/asset-recovery.mjs "<printed disposable workspace>"
```

Observed on installed UE 5.9.0:

- Actual registration of two distinct static meshes with positive geometry and local shared Material dependency, durable persisted identity/version and record digests. Identical request replay, conflicting identity, foreign project, missing Bible asset, traversal and stale-version rejection passed. An asset-specific file drift refused verification while the other mesh remained verified; the test restored its own original bytes.
- Initial real dependency inspection found a pinned NavigationSystem script reference, and the commandlet did not expose the static mesh editor subsystem. The worker now recognizes that exact native module and uses the tested StaticMesh vertex-count API. Unsupported additional classes/mounts remain rejected.
- Genuine placement of three non-cube instances across two managed levels, stable distinct GUIDs, exact mesh/material references, saved transform update, byte-exact map rollback and independent reopen all passed. Both registered asset digests and the unrelated map remained unchanged.
- Controlled partial publication failure after the first actual map replacement left a durable editor fence. Explicit local recovery restored the full baseline, terminal replay was refused, and a subsequent real two-map placement/rollback removed only those new maps while retaining the shared mesh/material resources and original maps.
- Existing memory and pure-local production integration suites passed after the asset bridge changes. The remaining full external executor, asset-aware dependency cascade, cancellation/crash/acknowledgement recovery for production jobs, new package reproducibility and actual installed Codex/Claude asset workflow acceptance must be completed in the next session.
- Explicit schema-3 upgrade on the disposable registered fixture passed. The v0.1.3 packaged runtime refused the upgraded grant; the current runtime retained both registered identities, all four existing coordinated production capability descriptors, and successfully reopened the two maps containing three registered actors.

## Continuation from the direct registry checkpoint

Introduce the plan-bound static mesh placement and asset inspection executor contracts, binding the registered asset/version, exact record digest and file-backed dependency fingerprints to approved task inputs, accepted dependency evidence and the existing synchronous publication/recovery fence. Extend production resource heads/revalidation to asset graphs, including dependent invalidation on provenance/registration change, missing/modified asset or material and relevant map rollback, while preserving unrelated accepted work. Test actual job commit/ack loss, cancellation/revocation, conflict and partial recovery with the registered mesh fixture. Add explicit owner-authorized asset version evolution and validated texture/import support only after corresponding tests. Build and install the next versioned packages in both hosts after this gate. Blender and structured quality validation remain future milestones.
