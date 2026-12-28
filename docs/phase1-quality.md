# Phase 1 — structured quality validation and bounded correction

The quality engine introduces immutable owner-approved profile versions, independent measured evidence and narrow correction plans. It uses the existing authenticated Blender/Unreal, project memory and production coordination contracts. Scoped source and native installed-host acceptance passed on Unreal 5.9.0 and Blender 5.3.0. v0.1.7 is the verified local development distribution.

## Contracts and supported measurements

A `qualityProfile` schema version 1 binds a stable profile UUID and monotonically increasing version to one exact registered asset version or one managed level UUID with the complete registered asset scope. Each criterion has a stable UUID, severity, required flag, validator implementation version, measurement identifier, typed expectation and units/tolerance where applicable. An explicit owner-approved version establishes thresholds before measurements. Existing profile and criterion identities retain their measurement target across revisions. Criteria can specify automated measurements, unsupported future requirements or human review rubrics. Required criteria determine acceptance. Optional failures, blocked checks and review requests remain visible individually.

| Validator `unreal.verified-inspection` version 1 | Actual observation |
| --- | --- |
| `mesh.bounds`, `mesh.vertices`, `mesh.triangles`, `mesh.lods` | Authenticated fresh-process reopened registered static mesh geometry. Bounds use centimeters, counts use integer counts. |
| `mesh.object`, `mesh.materials`, `asset.integrity` | Exact object and material references, current registered version, dependency and immutable source/Blender artifact fingerprints. |
| `level.actor_count`, `level.integrity` | Actual managed level reopen, stable actor identities, supported references and complete registered asset dependency scope. Count is managed actors. |
| `actor.position`, `actor.rotation`, `actor.scale`, `actor.identity`, `actor.asset` | Actual actor position in centimeters, Euler component angles in degrees, scale ratios, engine GUID and exact mesh version/object identity. Vector tolerance uses maximum absolute component deviation, with wrapped angle differences. |
| `unsupported`, `human_review` | Explicit blocked unsupported check or human-review-required rubric. No synthetic measurement or score. |

Levels and asset geometry use separate profiles. The worker retains a dedicated fixed `inspect_quality_assets` action for measured triangle counts while legacy asset inspection retains its previous exact registry report shape. The source/import geometry and Blender editable/export evidence are revalidated through the registry, and the measurement uses a fresh Unreal process. Missing measurements report blocked, missing expected actors report failed, and interrupted or unavailable inspections report not-run per criterion with a blocked run. The quality report is distinct from structural production artifact validation.

Project memory stores immutable approved profile proposals/versions, validation requests, terminal result digests and correction bindings. The result includes the profile and digest, exact revisions and typed criteria, authenticated inspection observations, editor operation identity, registered asset evidence, scoped map and dependency fingerprints, input digest, actual measurements and outcomes. `quality_run_read` checks evidence integrity and reports current, stale or unverified scoped validity. Different authorized map revisions can retain unrelated matching asset evidence. External inventory ambiguity prevents a current claim. Historic results are retained across invalidation and restarts.

## Migration and permissions

Owner coordination schema 7 fences prior editor and production runtimes because quality gates, immutable profiles and correction bindings must be enforced by both journals. Local owner migration uses the already registered same-root grants, requires idle editor and resolved attempts, preserves existing permission flags and the optional approved Blender installation, and advances grant generations. There is no automatic migration on startup.

```powershell
node scripts/unreal-project.mjs enable-quality --grant "<editor grant>" --memory-grant "<memory grant>"
```

`quality_profile_propose` requires the existing proposal permission. Review the exact proposed profile and digest with `quality_profile_proposals`, then explicitly approve locally using the bundled owner CLI (or choose `reject-profile` with the same exact digest):

```powershell
node scripts/quality.mjs approve-profile --memory-grant "<memory grant>" --unreal-grant "<editor grant>" --proposal "<proposal UUID>" --proposal-digest "<reviewed SHA-256>" --approve
```

`quality_preview` executes an actual read-only editor inspection with read/execute authorization and no memory result write. `quality_validate` uses independent job authorization to persist measurement evidence and the same editor read/execute scope. The existing private inspection stages and authenticated commandlet keys remain confined. The run UUID is the operation identity; cancellation and timeout abort the tracked inspection, and a controller interruption leaves a running record until `quality_recover` verifies process absence under the existing cooperative editor lock. Terminal runs replay their exact result. A blocked run has no verified measurements; retries require a new run UUID. No validator publishes live packages.

## Dependency-aware quality gates and corrections

An approved `unreal.inspect`, `unreal.inspect_asset_level` or `unreal.inspect_registered_assets` task can specify `qualityProfile: {profileId, version, profileDigest}` matching its exact level/asset scope and Bible revision. The existing job attempt/operation identity is also the persisted quality run ID. Actual measurement evidence and the job decision commit together in memory after authenticated reopening. A passed required gate produces an accepted `unreal_receipt` with `qualityRunId`, `qualityRunDigest` and `qualityOutcome`; a failed, blocked or human-review-required gate preserves its quality report and fails the job so consumers cannot start. Accepted evidence is rechecked by the existing dependency reconciliation, including profile currency, fingerprint and scoped resource validity. Plan-bound cancellation/recovery uses the existing production job tools, with a durable not-run record if inspection cannot complete.

`quality_correction_propose` accepts the exact current failed run UUID/digest, actor UUID and stable correction UUID. The implemented correction is one actor transform update in that managed level. It changes measured failed position/rotation/scale components to the approved expected values, retains other components and binds the complete asset scope, engine GUID, before-transform, exact editor and Bible revisions, criterion IDs and source fingerprint. Actor identity/version defects or missing actors require review. The immutable correction is recorded with the generated standard production plan proposal in one memory transaction. It reserves its plan identity and binds `qualityCorrection` to the exact source run digest. Generic plan approval and the existing external attempt publication fence both recheck it. A current accepted map head can be changed only when the exact recorded producer/digest is part of the reviewed correction. Historical evidence is preserved and affected dependent work is invalidated.

The local owner reviews the correction and approves the generated production plan using the existing `project-memory.mjs plan-approve` action. Agents queue/run the approved job through the existing production tools. The normal job budget limits attempts and duration; each profile additionally limits the number of correction proposals per actor and version, and identical input/action retries are detected. The existing editor checkpoint, publication, cancellation, partial-execution reconciliation and lost-acknowledgement path handles the actual mutation. Revalidate via `quality_validate` with `correctionId` bound to the exact accepted receipt and post-edit revision. `quality_correction_read` exposes the plan/job/checkpoint and revalidation status, including unresolved outcomes and historical receipts. Owner rollback uses the committed checkpoint and preserves asset versions. The consistency model remains cooperative project/grant/memory fencing across separate SQLite journals and known filesystem publication manifests.

## Actual source acceptance

```powershell
node tests/integration/quality-contract.mjs
node tests/integration/obj-import-fixture.mjs --unreal-root "<verified UE root>"
node tests/integration/quality-engine.mjs "<printed disposable workspace>" "<verified blender.exe>"
node tests/integration/quality-failures.mjs "<same completed workspace>"
node tests/integration/quality-plan-gate.mjs "<same completed workspace>"
npm.cmd run test:memory
npm.cmd run test:production
node tests/integration/obj-source.mjs
npm.cmd run test:external -- --unreal-root "<verified UE root>" --lost-ack-only
```

- Controlled schema tests passed typed units/tolerances, invalid inputs, duplicate criteria, missing targets, unsupported, human-review and not-run statuses.
- Actual original Blender asset generation and independent Unreal import/reopen published v1. Explicit schema-7 migration retained the exact record and Blender grant. Actual extracted v0.1.6 editor and memory production runtime rejected the upgraded formats. The first asset validation blocked because the older inspection action lacked triangle counts. The dedicated allowlisted quality inspection action was added, and `quality-engine.mjs <same workspace> --resume-placement` resumed the already verified asset and placement. Actual asset measurements and shared MCP scene validation passed.
- The owner-approved production transform introduced a real 42 cm displacement. A plan-bound quality inspection independently reopened and measured that defect, failed the job and persisted the actual quality report. Premature and read-only correction execution were rejected. The exact generated owner-approved correction published through the existing real editor executor. Controlled acknowledgement loss recovered its durable committed receipt. Independent revalidation passed and history/receipt survived reopening the controller.
- Actual managed map rollback restored the defect, retained immutable asset packages and left unrelated asset quality evidence current. Controlled editable Blender source drift and validation-record corruption were detected. The bounded correction proposal budget rejected further repair. Actual inspection cancellation and controller interruption reconciled to blocked evidence without live package changes.
- `quality-failures.mjs` passed actual read-only preview with no persisted run, stale revision rejection, actual correction timeout and process reconciliation, exhausted retry budget and owner profile supersession fencing. `quality-plan-gate.mjs` passed actual asset quality-gated plan execution, ordered downstream work, controlled evidence corruption and precise transitive invalidation. Game Bible, local orchestration, strict OBJ parser and primitive external lost-acknowledgement regressions passed.

## Scope limitations

Quality metrics are scoped deterministic asset/managed actor measurements. Broader environments, collision, texture/render fidelity, animation, facial acting, voice/audio/cinematic timing, story, gameplay and performance measurements require their own real validators. Human-review requirements have explicit outcomes. Correction supports a single known actor transform at a time; asset redesign, material changes and artistic intervention remain owner-reviewed future capabilities.

## Candidate package evidence and native test reproduction

Source checkpoint `8682a12fc34d66e70d12b5147dd33277b015da01`. Both local development builds produced byte-identical archives. The candidate archives and SHA-256 sidecar are under `dist/0.1.7-candidate`; reproduction is under `dist/repro-0.1.7-candidate`.

| Candidate archive | SHA-256 |
| --- | --- |
| `codex-aaa-game-builder-0.1.7.zip` | `10807ffbd8271bb2e9ef84195074751af9ab0e15338ba280418808d892bee6f6` |
| `claude-code-aaa-game-builder-0.1.7.zip` | `d30b905b43b3858f95d1b5e1663bde5bf3d0cb9df1f44f121f0c302ded61bc97` |

Independent extracted marketplace verification and comparison of all 3,695 shared runtime files passed outside the checkout. The archive privacy scan excluded local grants, journals and fixture artifacts. The extracted v0.1.7 CLI explicitly migrated the earlier disposable v0.1.6 outside-checkout Blender host fixture and approved an exact geometry/integrity profile, preserving the two previously approved asset records. A separate actual SDK connection to the extracted launcher discovered the quality tools and performed a genuine read-only Unreal asset reopen with a persisted passing quality measurement. This is packaged-runtime preflight evidence.

At the candidate checkpoint, the subscription window approached exhaustion before native Codex/Claude install and reinstall measurements. The prepared disposable workspace contained `quality-host-fixture.json` with distinct requests for the two hosts. The extracted preflight used its own separate run UUID. The next session reused those archives, the prepared project and the native host harnesses.

For reproduction, extract the byte-identical verified v0.1.7 archives into stable isolated directories and install both using the native marketplace instructions in [plugin packaging](phase1-packaging.md). To prepare a new disposable fixture, use a completed outside-checkout v0.1.6 `obj-host-fixture` and run:

```powershell
node tests/integration/quality-host-fixture.mjs "<disposable workspace>" "<extracted candidate runtime>" setup
node "<extracted Codex runtime>/scripts/unreal-project.mjs" codex-config --grant "<editor grant>" --memory-grant "<memory grant>"
# Merge the generated project binding into the isolated trusted Codex fixture.
python tests/integration/plugin-codex.py "<workspace>" "<isolated Codex home>" --quality run
```

For actual Claude Code use its native local-scope plugin and first-party subscription. In a bounded print session with the documented MCP startup wait, call `quality_run_read` for `codexRequest.runId` and `quality_validate` with the exact `claudeRequest` from the private fixture metadata. Test foreign-project authorization and verify the actual stream result. Then uninstall and reinstall both native registrations, compare the project journals and accepted package/source hashes, and recover both validation runs through each host:

```powershell
python tests/integration/plugin-claude-evidence.py "<private Claude stream log>" "<workspace>/quality-host-fixture.json" --quality run
python tests/integration/plugin-codex.py "<workspace>" "<isolated Codex home>" --quality read
python tests/integration/plugin-claude-evidence.py "<private Claude read log>" "<workspace>/quality-host-fixture.json" --quality read
node tests/integration/quality-host-fixture.mjs "<workspace>" "<extracted candidate runtime>" verify
```

## Verified native v0.1.7 acceptance

Resumed clean synchronized `f40cb37`. The installed Windows hosts were Codex CLI 0.180.0-alpha.5.1 and Claude Code 2.1.358, with Node 24.24.0, npm 11.21.3 and Python 3.15.3. Candidate archive checksums, the independent reproduction and 3,695 matching extracted runtime files passed again. Prior v0.1.6 archives were separately checksum verified. The test used the already migrated synthetic outside-checkout Blender asset fixture. Both quality run UUIDs were unused at start.

- Native Claude marketplace validation and isolated local installation/removal passed. Native Codex marketplace add/install and actual app-server skill and MCP discovery passed. A test-only variable in the first Codex harness invocation shadowed its RPC function; the error occurred before any quality call. The harness was corrected and the intact project baseline and unused run UUIDs were verified before retry. The candidate runtime bytes were unchanged.
- Actual installed Codex independently reopened the registered asset, measured and persisted its passing quality run, replayed the original UUID and exact run digest, and denied foreign-project read and validation requests. An actual read-only explicit project binding recovered evidence while rejecting both persistent validation and a correction proposal with `UNAUTHORIZED`. The journal and live resources remained byte-identical through these rejected requests.
- The actual installed Claude plugin connected under the existing first-party subscription and reported its native production skill. It read the exact Codex run, executed the distinct prepared quality run via a real Unreal commandlet, and rejected foreign-project read and validation requests. Both runs reported 4 vertices, 4 triangles, 1 LOD and bounds from `(10,-105,30)` to `(85,-20,125)` cm on UE `5.9.0-61469031`, Bible revision 0 and editor revision 2. Required bounds, triangle and asset-integrity criteria passed. Distinct run identities bound identical approved profile, input and scope digests, actual reopened mesh reports, asset version evidence and resource fingerprints. Actual host results were checked against the exact read-only journal records and run digests.
- Actual extracted v0.1.6 editor and memory production runtimes rejected the schema-7 project; project hashes remained unchanged. A distinct v0.1.6-created memory-only fixture was read by both actual native v0.1.7 hosts. Both recovered the approved Bible and plan and denied the foreign-project access and ungranted production job write. Quality capabilities remained absent on that unupgraded fixture. Its database hash was retained.
- Claude local native removal/reinstall and actual subsequent reads returned both current validation runs. Codex native removal made its plugin absent from MCP inventory; native reinstallation restored skill and quality tool discovery and successfully read the same two current runs. Exact project grant, journals, approved asset package and native/editable/generated source hashes matched through the lifecycle. `quality-host-fixture.mjs ... verify` checked both immutable asset versions and the identical measured input scope after reinstall. All disposable native marketplace registrations and the temporary Codex project binding were removed after validation.

The native tests used `plugin-codex.py --quality run`, `--quality read-only`, `--quality read` and `--absent`, with the read-only mode using a locally generated explicit `codex-config --read-only`. Both legacy native tests used a disposable `plugin-fixture.mjs` initialized from the extracted v0.1.6 runtime and owner-approved plan. For Claude use documented local-scope native plugin registration, the previously verified empty `--mcp-config` startup wait, first-party print mode, exact fixture tool allowlist and private stream log. The quality run session executes the required Codex run read, separate `quality_validate`, and foreign-project `quality_run_read` and `quality_validate` requests. The legacy session executes `project_describe`, `game_bible_read`, `production_plan_read`, foreign-project Bible read and ungranted `production_job_queue`; verify with `plugin-claude-evidence.py ... --require-job-denial`. The test-only `quality_native_evidence.py` checks the actual host receipts against the disposable journal, including engine measurements and input fingerprints. No private logs or project databases are distributed.

The final archives under `dist/0.1.7-final` are byte-identical copies of the verified candidate and independent build archives listed above. Final extraction and SHA-256 inventory verification passed, with no runtime rebuild required. v0.1.6 remains available for recovery. No public release has been published. The mandatory Phase 1 core gates are satisfied for the supported scope. See the [final audit and capability matrix](capability-matrix.md) and [proposed Phase 2 first milestone](phase2-world-layout.md).
