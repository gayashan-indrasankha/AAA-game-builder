# Phase 1 — immutable asset version evolution (source checkpoint)

The continuation of this checkpoint is [validated local OBJ import and durable publication](phase1-obj-import.md), which adds schema-5 coordination and an actual constrained source import workflow.

This milestone extends ADR-027 and ADR-028 for trusted static mesh packages already present in the registered project baseline. It prepares the registry and production contracts for future local source import. The validated import adapter and v0.1.5 distribution remain separate acceptance gates.

## Explicit coordination upgrade

Use only a disposable project or an explicitly reviewed owner-authorized project. Stop older host sessions, confirm no pending editor operation, and retain the private journals and project backup. The local owner enables the versioned project grant:

```powershell
node scripts/unreal-project.mjs enable-asset-versions --grant "<workspace>/.aaa-unreal/grant.json" --memory-grant "<workspace>/.aaa-builder/grant.json"
```

The explicit same-root owner command checks both journals for unresolved editor and production operations, advances the memory production journal to schema 4, advances the memory grant revision while preserving permissions, then advances the editor grant to schema 4 and a new generation. Restart both sessions after migration. If interrupted after the memory commit, the conservative older-runtime fence remains in place and the owner can repeat the command. Version 1 stays in the original immutable `registered_assets` table with its original JSON and SHA-256 digest. The new additive `asset_version_proposals`, `asset_versions` and `asset_activations` tables are created on the first explicit version proposal. A previous v0.1.4 runtime cannot open the schema-4 editor grant or the schema-4 production journal. Earlier v1 contracts and project history remain readable by the current runtime. No installation automatically changes project schemas.

## Version lifecycle

A version proposal chooses a distinct trusted project-local mesh package in `/Game/AAAAssets`. The ancestor is the currently activated version. The next approved version number is allocated monotonically, and an existing package identity cannot be registered for another version or logical asset. The existing authenticated UE 5.9.0 worker inspects a private staged copy of the exact registered baseline, verifying mesh geometry, object reference, material slots and supported dependency closure. The candidate includes the approved Bible identity and provenance, proposal UUID, parent version and record digest, actual inspected source and dependency fingerprints, fixed engine/settings metadata and operation evidence. The proposal digest covers the entire request and candidate.

Agent preparation requires the existing memory proposal grant and UE read/execute/write authorization. It creates a private pending record and leaves live packages unchanged. MCP `unreal_asset_version_propose`, `unreal_asset_version_proposals` and `unreal_asset_history` are available for schema-4 grants. Approval and activation are local owner commands only. The owner can also prepare a proposal using the local CLI. Review exact candidate and parent records before approval. The following commands use both same-root grants (`<both grants>` is shorthand for `--memory-grant` and `--unreal-grant` with the respective full paths):

```powershell
node scripts/asset-registry.mjs propose-version <both grants> --asset "<stable UUID>" --package "/Game/AAAAssets/DistinctMesh" --proposal "<new UUID>" --expected-active-version 1 --expected-editor-revision 0 --expected-bible-revision 0
node scripts/asset-registry.mjs proposals <both grants>
node scripts/asset-registry.mjs approve-version <both grants> --proposal "<reviewed UUID>" --proposal-digest "<reviewed SHA-256>" --approve
node scripts/asset-registry.mjs activate-version <both grants> --asset "<stable UUID>" --version 2 --record-digest "<approved SHA-256>" --expected-active-version 1 --expected-editor-revision 0 --expected-bible-revision 0 --approve
node scripts/asset-registry.mjs history <both grants> --asset "<stable UUID>"
node scripts/asset-registry.mjs read <both grants> --asset "<stable UUID>" --version 1
```

Revisions and version numbers must be the reviewed actual values. `reject-version` uses the exact proposal ID and digest. Approval revalidates the candidate digest, current Bible and editor revisions, parent digest, unique package and complete supported physical dependency fingerprints under the existing project/grant/memory locks. It writes the approved version and decision together in the editor SQLite journal. Activation is a separate explicit reviewed record and can only advance from its recorded active parent. It checks both current review revisions, exact approved record and live inventory, and blocks while an external production attempt is unresolved. Replaying a proposal is idempotent. Conflicting IDs, repeated decisions, stale approval inputs and changed candidate dependencies are refused. Activation history is append-only. A superseded approved but unactivated record is retained, and a later proposal can allocate a new higher version. The historical registry view presents immutable evidence, while `unreal_asset_read` revalidates the requested version against current Bible provenance and actual packages.

## Version-aware scenes and production

`unreal_assets` reports the selected active version. New placements require that exact activated version, while an existing actor remains bound to its recorded version, mesh reference and material dependencies. A map may contain two versions of the same logical asset. Inspection and transform contracts pin all exact UUID/version pairs in affected map scopes. For version 2 and higher, the immutable binding includes the exact expected Unreal object reference. Legacy v1 binding bytes are preserved, and their immutable registry digest already binds the object. There is no automatic scene redirection on activation. Pending or queued stale placement tasks invalidate on reconciliation and cannot publish. Existing accepted historical actor evidence remains valid when its packages and approved canon remain valid. A Bible provenance change still fences stale canon and previous external approvals under the existing Bible revision rules. Immutable history survives that invalidation.

`unreal.upgrade_static_mesh` requires an explicitly approved production task with typed `upgrade_static_mesh` changes, including the actor UUID, asset UUID, exact `fromAssetVersion`, and exact current target `assetVersion`. The complete scope includes both old and new versions and any other registered actors in the affected maps. Direct unapproved editor upgrades are refused. The fixed staged worker changes the mesh association for the designated actor only, preserving its stable actor UUID, Unreal GUID and world transform, then saves and independently reopens the affected map. Both versions and package fingerprints are retained in the receipt. Existing staged map publication, cancellation, receipt recovery and checkpoint rollback apply. Rollback restores map bytes and exact actor version tags without replacing historical mesh or material packages. External artifact reuse remains disabled.

The version-only proposal/approval/activation workflow creates no new live UE package bytes. Its registry decisions have local SQLite transaction durability. This is a different operation from future source-file import, which will require durable before/after package manifests and coordination of package publication with registry decisions. It does not establish distributed atomicity across independent journals or the filesystem.

## Proposed next local source format probe and Blender handoff

Epic's current 5.9 documentation lists OBJ and FBX mesh import support. Start the next acceptance gate by probing a constrained single-file Wavefront OBJ containing original geometry, without MTL or linked files, textures, embedded resources, or arbitrary importer parameters. Select only this format for the initial experiment because its text structure permits explicit geometry and dependency validation. Assign a separately authorized project-local material during staging, verify actual editor import and reopen, then pin the exact supported import settings and engine behavior before registering any capability. The documentation reference is [Epic static mesh formats](https://dev.epicgames.com/documentation/unreal-engine/migrating-assets-from-unity-to-unreal-engine). Actual local OBJ import support in this builder is pending.

The future Blender adapter should submit the same proposed source artifact contract as any other trusted exporter. The reviewed input must specify stable project/asset/proposal identity, exact intended version, confined canonical regular source path, size and SHA-256, source format, provenance and author/license declarations, immutable source snapshot, triangulated geometry counts and expected bounds, explicit unit scale and axis convention, material slot intent and approved material dependency digest, exporter version and fixed export settings. Expected bounds and orientation must be validated by an actual UE commandlet after import. The importer must choose a unique version-specific package destination, limit resource creation to that package, and produce durable operation/registry evidence. Source-path confinement, format grammar and resource bounds, dependency allowlist, exact snapshot validation, importer settings, crash-safe publication, recovery and owner activation must pass tests before any MCP import executor is exposed. Blender integration is pending actual verification.

## Validation

Run the fresh fixture from the repository using the verified installed UE root and the locally retained v0.1.4 package for the older-runtime fence:

```powershell
node tests/integration/asset-fixture.mjs --unreal-root "<verified UE root>"
node tests/integration/asset-versions.mjs "<printed disposable workspace>"
node tests/integration/asset-version-drift.mjs "<same completed version fixture>"
# Use a separate previously registered disposable schema-3 fixture.
node tests/integration/asset-version-migration.mjs "<schema-3 disposable workspace>"
npm.cmd run test:memory
npm.cmd run test:production
```

The fixture creates trusted project-local sphere, cone and cylinder mesh packages. The sphere and cone are distinct immutable versions of one logical asset and the cylinder is independent. The fresh rerun passed actual staged version review, rejection, owner approval, activation, original v1 row and actor preservation, conflict/replay protection, changed candidate rejection, stale placement invalidation, and genuine version-2 production and mixed-version inspection. An initial test comparison normalized JSON's negative-zero representation before the passing rerun. Actual approved actor upgrade preserved the stable GUID and transform. Rollback restored the old actor version and later rolled back a version-2 placement without altering registered package bytes or independent accepted evidence. The final both-journal migration command was strengthened during the run and separately tested via the local CLI on a previously registered schema-3 disposable fixture. The old runtime was refused by both journals before new proposals, open memory authorization was fenced, and permissions, v1 records, Bible and editor inventory were preserved. Controlled version-2 mesh drift invalidated the mixed-version job, preserved the v1 fingerprint and independent accepted evidence, and byte restoration did not revive invalidated work. `test:memory` and `test:production` passed. The actual UE and MCP tests used original disposable fixtures only. Installed-host v0.1.5 testing, the validated source import transaction and its failure-injection gates remain pending. The strongest verified distributable remains v0.1.4.
