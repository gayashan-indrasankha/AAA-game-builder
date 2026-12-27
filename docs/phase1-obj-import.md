# Phase 1 — validated local OBJ import and durable publication

This gate extends the versioned registry with explicitly owner-approved, local, immutable source import. Phase 1 remains open. The local v0.1.5 development archives passed the source, reproducibility and actual native-host lifecycle gates for the supported import profile.

## Actual format feasibility and scope

Epic lists OBJ as a Static Mesh import format in its [Unreal Engine 5.9 format guidance](https://dev.epicgames.com/documentation/unreal-engine/migrating-assets-from-unity-to-unreal-engine). The first disposable original fixture imported a four-vertex/four-triangle asymmetric tetrahedron using an actual UE 5.9.0 `AssetImportTask` and legacy `FbxFactory`. Its single material slot was assigned a separately created project-local Material. The actual saved mesh had one LOD, four vertices and four triangles. The source bounds were `(10,20,30)` to `(110,70,60)` in centimeters. Unreal reported `(10,-70,30)` to `(110,-20,60)`, and the independent authenticated commandlet reopened the same object, geometry and material dependency graph. The source does not contain MTL, textures, normals, UVs, groups or external references.

The verified importer profile is `ue59-legacy-obj-v1`: synchronous, automated static-mesh import through `FbxFactory`, one new mesh, no existing replacement/settings replacement, no imported materials, textures or animations, no generated collision/lightmap UVs, imported LODs or Nanite, combine meshes enabled, conversion flags disabled, scale 1 and zero rotation/translation. The only coordinate mapping accepted by the contract is source X/Y/Z centimeters to Unreal X/-Y/Z. A fixed identity-specific destination `/Game/AAAAssets/A_<asset UUID without hyphens>_V<version>` receives one single-file `.uasset`. The existing local Material package and exact digest are separately reviewed. The material can depend only on the allowlisted native script modules, and the complete reopened file-backed graph must consist of that mesh and that one material. Geometry evidence checks exact vertex/triangle counts, one LOD, expected bounds within 0.001 cm, object identity and the exact material slot. Real import of more complex geometry, render-quality normals/UVs, material/texture networks, skeletal meshes, collision profiles, FBX or other interchange formats remains outside this gate.

The local OBJ grammar admits ASCII `v` records with three bounded decimal coordinates, positive triangle `f` indices, comments and blank lines. LF and CRLF are supported. Limits are 2 MiB source, 256 characters per line, 10,000 vertices, 20,000 triangles, coordinates within ±1,000,000 cm. Reject duplicate positions/faces, degenerate triangles, unused vertices, incomplete three-dimensional bounds, unsupported tokens, external-resource directives, links, alternate paths, loose files outside `SourceAssets`, stale versions and mismatched reviewed metadata. A file must be a confined regular single-link file. In this narrow profile, some geometries may be refused if the actual imported render vertex count differs from the source count. This is an explicit fail-closed geometry check.

## Migration and owner workflow

Stop older sessions and use an explicitly reviewed project. Ensure both journals have no unresolved external work. The local owner runs:

```powershell
node scripts/unreal-project.mjs enable-asset-imports --grant "<workspace>/.aaa-unreal/grant.json" --memory-grant "<workspace>/.aaa-builder/grant.json"
```

The command first advances the memory production schema to 5, then advances memory grant revision and the editor grant schema and generation without changing permission flags. A partially completed explicit migration is conservative and repeatable. Both v0.1.4 and schema-4-only runtimes are fenced from the upgraded formats. Legacy v1 and v2 records remain in their existing tables and retain their byte-identical JSON and digests. Restart host sessions and regenerate Codex's explicit combined binding from the intended extracted runtime. No runtime startup automatically migrates a project.

Authorized source requests use the relative `SourceAssets/<name>.obj` path (one file, no subdirectories). `unreal_asset_source_inspect` returns source size/hash, geometry, units/axes, material digest and current review revisions. `unreal_asset_import_propose` accepts the exact typed contract: proposal UUID, stable approved asset UUID, intended version, expected active version (0 for first registration), current editor and Bible revisions, the complete source metadata and material package/hash. Existing memory proposal permission and editor read/execute/write grants are required to prepare a candidate. Preparation never publishes a live package. The immutable candidate and exact review digest are available from `unreal_asset_version_proposals`. Owner decisions remain local-only:

```powershell
node scripts/asset-registry.mjs approve-import --memory-grant "<memory grant>" --unreal-grant "<editor grant>" --proposal "<reviewed proposal UUID>" --proposal-digest "<SHA-256>" --operation "<new publication UUID>" --approve
node scripts/asset-registry.mjs reject-import --memory-grant "<memory grant>" --unreal-grant "<editor grant>" --proposal "<reviewed proposal UUID>" --proposal-digest "<SHA-256>"
```

The production registry exposes exact versions through existing `unreal_asset_read` and `unreal_asset_history`. First approval selects v1. Later approved versions are initially inactive and require the separate `activate-version` action. A new placement requires the active version. Existing scene actors and accepted evidence retain their exact historical versions. The source inbox is a working copy. Its exact bytes must match the proposal through publication, and the private immutable snapshot remains the source evidence thereafter. Changes to a snapshot, imported package, material or approved canon invalidate relevant exact-version production evidence and downstream jobs. Editing the working copy after successful import does not silently replace the registered version.

## Durable transaction model

Before launching Unreal, the controller records the review request and lease using the existing editor operation journal. The exact source bytes are copied to the private operation snapshot, synced, hashed and copied into the staged project. The authenticated worker receives only the fixed import action, deterministic package destination, selected approved material and expected source SHA-256. The source path is constructed inside that staged project. The worker saves one mesh and returns geometry evidence. The new dependency graph was not available immediately in the import process during the first integration run, so only the independent fresh-process reopen establishes full on-disk dependency evidence. The controller checks one-file delta and unchanged inventory on reopen. Under lock it rechecks the source, snapshot, stage, grants, approved revisions and actual baseline. It writes the immutable version proposal and marks the operation `reviewed` together in the editor SQLite transaction. Live editor revision and assets remain unchanged.

Owner approval uses a distinct persisted publication UUID. The existing editor-project lock, short editor-grant fence and memory transaction serialize supported publication and approvals. The controller revalidates proposal/record identity, approved Bible, exact snapshot and inbox bytes, staged candidate and all material fingerprints, pending production attempts and live baseline. The existing editor `publish` writes a durable before/after manifest and publishes only the newly absent destination package. It rechecks authorization, dependency/source evidence and lease before and after replacement. A registry callback inside the same editor SQLite transaction commits the approved version, proposal decision, new editor revision and immutable receipt together. Registry records revalidate the linked committed receipt and exact resource manifest. Identical successful approval replays resolve that receipt and immutable record without mutating the project again.

A failed review with verified idle editor and unchanged baseline becomes terminal. A process interruption leaves the operation fenced until explicit local owner recovery. A failed replacement or registry transaction leaves a publishing manifest and pending fence, with the approved version absent. If observed bytes match the known before/candidate mixture, owner `recover --confirm-exclusive` restores the baseline by removing only the verified uncommitted new asset. Unknown modifications fail closed. A new publication UUID is required after terminal reconciliation, and the exact verified candidate can be approved again only if its contract remains current. A committed historical asset cannot be removed by generic checkpoint rollback. Managed-map rollback preserves shared and historical packages and actor versions. This model coordinates cooperative local locks, package replacement and an editor SQLite commit, and does not provide filesystem-wide atomicity against arbitrary external writers. Private stage and snapshot evidence is retained. No automated destructive cleanup is performed.

## Actual validation and reproduction

Run sequentially against the verified existing UE root, using only disposable fixtures:

```powershell
node tests/integration/obj-probe.mjs --unreal-root "<verified UE root>"
node tests/integration/obj-source.mjs
node tests/integration/obj-import-fixture.mjs --unreal-root "<verified UE root>"
node tests/integration/obj-import.mjs "<printed disposable workspace>"
node tests/integration/obj-import-fencing.mjs "<same completed import fixture>"
node tests/integration/obj-import-integrity.mjs "<same completed import fixture>"
```

Actual results so far: the asymmetric original probe and authenticated independent reopen passed. The strict parser rejected invalid geometry, hidden CR directives, external references, oversized inputs and unsupported topology. The full real import rerun migrated a registered legacy fixture, staged and independently reopened the exact original source via actual MCP, rejected traversal, hardlinks, stale schema/revision, changed source/snapshot/material and wrong approval digest. Controlled rejection of the first package replacement and a registry-insert trigger failure left durable publishing manifests. Local recovery removed only the known uncommitted candidate and refused unknown external modifications. A separate actual controller exited after successful publication commit and replay returned the same registered version and revision. Committed asset deletion through generic rollback was refused. Two distinct imported versions were published and inspected in actual UE, v2 required explicit activation, both exact-version placements reopened, and a real map rollback preserved registered package bytes, historical actors and independent accepted evidence.

The fencing suite passed a real controller interruption during the import commandlet, verified idle reconciliation, actual cancellation and timeout, source modification and editor-grant revocation during real staging, controlled stage tampering, lease expiry after actual package replacement, stale reviewed revision and explicit rejection. A controlled historical snapshot change invalidated exact-version accepted evidence while preserving independent work. The restored bytes did not revive invalidated jobs. Controlled committed receipt corruption refused both exact-version read and approval replay. Restoring the original receipt permitted historical replay, and an edited working-copy OBJ preserved the immutable snapshot-backed record. The actual v0.1.4 memory-only runtime refused schema 5.

The existing `test:memory`, `test:production`, fresh `asset-versions.mjs`, `asset-version-drift.mjs`, separate `asset-version-migration.mjs`, `test:unreal`, `test:unreal-recovery`, `unreal-authorization.mjs`, `test:external -- --unreal-root <verified UE root> --lost-ack-only`, and `game-memory.mjs --phase0-grant <disposable grant>` suites passed. These included genuine version evolution, mixed-version placement/upgrade/rollback, both-journal migration, generalized map creation/reopen/transform, timeout and partial publication recovery, primitive production lost acknowledgement, and actual authenticated Phase 0 material edit/restoration. All source acceptance gates passed for this constrained import profile.

## Verified v0.1.5 installed-host lifecycle

Source checkpoint `45104ece94f3e4d37ae254a4f174cf4eabf67bd2`. Two independent builds using the pinned runtime and dependency license inventory produced matching archives. Offline verification of both extracted marketplaces, identical shared runtime inventories, and exclusion of private project data passed. The archives are local development artifacts and have not been publicly released.

| Archive | SHA-256 |
| --- | --- |
| `codex-aaa-game-builder-0.1.5.zip` | `1adc2b9dc0ec392a31cdb30e68f0a6d10254daa5f5cb825fae19e05a49c53c21` |
| `claude-code-aaa-game-builder-0.1.5.zip` | `aec8908d429f695ae8631eb04b090882b7c0b2ef8a650ab3dbf397c1bc3af0d8` |

Build and independent reproduction:

```powershell
python scripts/build-plugins.py --output dist/0.1.5-final
python scripts/build-plugins.py --output dist/repro-0.1.5-final
Compare-Object (Get-Content dist/0.1.5-final/SHA256SUMS) (Get-Content dist/repro-0.1.5-final/SHA256SUMS)
```

Actual Windows host tests completed with Codex CLI 0.180.0-alpha.5.1, Claude Code 2.1.358, Node 24.24.0, npm 11.21.3, Python 3.15.3 and UE 5.9.0. Both marketplaces were extracted and installed from clean paths containing spaces outside the checkout. Codex used an isolated home and project configuration. Claude validated native installation in an isolated profile and then used a project-local plugin under the existing first-party subscription for actual MCP calls. Native registration was removed after testing.

- Actual installed Codex discovered the production skill and shared MCP tools. It inspected the original OBJ, invoked authenticated real import staging and independent saved-package verification for version 1, replayed the identical proposal, and rejected a foreign project. The extracted owner CLI published the reviewed candidate.
- Actual installed Claude read Codex's approved record, staged and independently reopened a distinct original OBJ for version 2 under the same stable asset UUID. The extracted owner CLI published v2 and activated it explicitly. Both immutable receipts and exact package/source fingerprints were verified.
- Native Claude uninstall and reinstall preserved both journals, immutable snapshots and imported files. An actual subsequent Claude session revalidated both versions and activation history. Native Codex removal made the plugin absent from discovery, and its actual reinstallation recovered both committed versions and replayed the original reviewed proposal without new side effects. Project state hashes were retained across lifecycle operations.
- Actual installed Codex also read a legacy memory-only project initialized by the v0.1.4 runtime, inspected the approved Bible and plan, and rejected cross-project access and unauthorized job mutation. Upgraded schema-5 projects require the explicit migration described above.

The checked-in host harnesses support reproduction on a fresh disposable fixture. After extracting and installing the marketplaces with the native host commands in [plugin packaging](phase1-packaging.md), prepare explicit combined bindings and use the extracted runtime for local owner decisions:

```powershell
node tests/integration/obj-import-fixture.mjs --unreal-root "<verified UE root>" --output-root "<outside checkout>"
node tests/integration/obj-host-fixture.mjs "<disposable workspace>" "<extracted runtime>" setup
python tests/integration/plugin-codex.py "<disposable workspace>" "<isolated Codex home>" --obj-import propose
node tests/integration/obj-host-fixture.mjs "<disposable workspace>" "<extracted runtime>" next
# Run Claude's project-local plugin with its native subscription and capture the private stream log.
python tests/integration/plugin-claude-evidence.py "<private Claude log>" "<disposable workspace>/obj-host-fixture.json" --obj-import propose
node tests/integration/obj-host-fixture.mjs "<disposable workspace>" "<extracted runtime>" finish
# After native uninstallation/reinstallation, run the read-mode host checks.
python tests/integration/plugin-codex.py "<disposable workspace>" "<isolated Codex home>" --obj-import read
python tests/integration/plugin-claude-evidence.py "<private Claude read log>" "<disposable workspace>/obj-host-fixture.json" --obj-import read
node tests/integration/obj-host-fixture.mjs "<disposable workspace>" "<extracted runtime>" verify
```

All scoped local v0.1.5 import and installed-host acceptance tests passed. The supported importer remains the bounded geometry-only OBJ profile; no additional asset format or importer capability is registered.

## Blender adapter continuation

The reusable interchange boundary is the strict source metadata and immutable snapshot contract in `obj-source.mjs`, the import proposal/approval schemas and fixed authenticated adapter. The future local Blender adapter must export original approved geometry to this supported profile, supply centimeter and axis conventions, geometry counts/bounds, provenance and material intent, and independently verify the actual Blender export against the same source validator. It may prepare proposals only within its existing grants. Blender capability and its quality workflow remain separate real integration gates.

The initial bounded local Blender implementation and its real generation/import evidence are recorded in [Blender production](phase1-blender.md).
