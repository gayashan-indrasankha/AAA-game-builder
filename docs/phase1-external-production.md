# Phase 1 — durable plan-bound Unreal production

Registered static mesh production extends this transaction model. See [durable asset-aware production](phase1-asset-production.md) for the asset contract, shared dependency fingerprints and validation evidence.

The external production adapter extends the existing approved plan and job journal to genuine UE 5.9.0 operations in registered content-only projects. The operation surface remains the verified managed nonpartitioned maps and engine cube actors. The local canon snapshot executor, standalone editor tools and Phase 0 fixture bridge remain supported.

## Local registration and compatibility

New Unreal registrations use coordination grant schema 2. Version-1 grants remain usable for standalone editor operations in the current runtime. The owner stops older sessions and explicitly migrates an existing registered project with:

```powershell
node scripts/unreal-project.mjs enable-production --grant "<workspace>/.aaa-unreal/grant.json"
```

The migration requires an idle editor, exclusive cooperative project lock, clean live inventory and no pending operation. It preserves project identity, permissions and files, advances the grant generation and changes the grant schema. Runtime 0.1.2 rejects that schema. This prevents older supported grant-update code from bypassing the new short publication lock. The first external plan approval upgrades the production journal metadata from 1 to 2 and adds external attempt and resource-head tables. Legacy pure-local journal history is preserved. Older production journal readers reject version 2 rather than finishing an external attempt with generic local recovery. Use current host packages after enabling external coordination.

Bind the registered Unreal and Game Bible grants to the identical canonical workspace, retaining their independent project UUIDs, independently granted editor read/write/execute/rollback flags, and memory proposal/job permissions. Neither registration nor plan approval silently grants execution. For Codex the local owner generates the combined trusted project binding:

```powershell
node scripts/unreal-project.mjs codex-config --grant "<workspace>/.aaa-unreal/grant.json" --memory-grant "<workspace>/.aaa-builder/grant.json"
```

Review and merge the printed table into the trusted project's configuration, replacing a previous generated binding only when upgrading it. The Claude plugin launcher detects both preexisting grants at the exact host project root. An explicitly read-only combined session remains possible. The shared `production_capabilities` tool reports the registered UUID, canonical root, grant coordination version, editor revision, required scopes and availability. It does not expose arbitrary editor commands.

## Versioned task contract

Each external task includes `external.schemaVersion=1`, `unrealProjectId`, exact `workspace`, `expectedEditorRevision`, explicit `levelIds` and a discriminated operation. The operation is either `{kind:"apply",changes:[...]}` using the existing strict Unreal edit schemas, or `{kind:"inspect"}`. An apply batch contains only the corresponding supported edit kind and its level IDs exactly match the declared scope. Use the existing production plan requirement/task IDs, Bible references, dependency task IDs, one `unreal_receipt` artifact, acceptance criteria, bounded `maxAttempts` and `timeoutMs` (external maximum 420,000 ms). The approved plan and Bible revisions reside in the immutable approved plan record and are recorded in the attempt binding. Future editor revisions may be approved for a planned dependency sequence; execution requires the exact expected revision.

| Executor | Operation | Exact scopes in addition to `bible.read`, `evidence.write` |
|---|---|---|
| `unreal.create_level` | Apply `create_level` | `unreal.read`, `unreal.execute`, `unreal.write` |
| `unreal.place_cube` | Apply `place_cube` | Same three editor scopes |
| `unreal.set_transform` | Apply `set_transform` | Same three editor scopes |
| `unreal.inspect` | Reopen selected managed maps through the actual editor | `unreal.read`, `unreal.execute` |

The executor name is its required capability. Every task uses an exact scope set and a single `unreal_receipt` output. The payload contains the Bible and plan revisions, editor revision, editor project/operation/checkpoint IDs, independently verified level and resource receipt, and SHA-256 fingerprints of every scoped map. An inspection has a durable production operation ID but no mutating editor checkpoint. It can be repeated only after a failed attempt has reconciled and within the approved retry budget.

## Durable sequencing and publication

1. The memory transaction claims one dependency-ready queued job, validates declared task inputs and accepted dependency artifact IDs and digests, and persists a unique external attempt/operation link before any commandlet launches. The exact typed external contract, task digest, input hash, dependencies, owner attempt, deadline, project identities, approval revisions and both grant generations are bound to that link. A duplicate run request returns its original receipt, including operation ID.
2. The existing editor adapter holds the cooperative per-project lock throughout actual staging, verification, publication, and final result acceptance. Real edits happen in a private project copy. A second commandlet reopens the candidate. The synchronous final callback receives the exact prospective receipt and candidate inventory. Artifact criteria and scoped resource fingerprints are validated before live replacement.
3. Lock order at publication is editor project lock, short editor grant lock, then memory `BEGIN IMMEDIATE`. Supported independent editor permission changes use the same short grant lock, and supported memory grant changes, approval, cancellation and dependency transitions use the memory write transaction. The publication callback rechecks ownership, deadline, cancellation, immutable binding, both grants, current Bible/plan, dependency statuses and artifact digests, accepted resource heads and the actual original inventory. It rechecks the attempt fence immediately before each live replacement and the editor receipt commit. The editor's own durable publication manifest is committed before replacing bytes. The editor writes its monotonic revision and receipt, then the production transaction accepts the verified artifact and completes the active attempt.
4. The two SQLite journals and live map packages are separate durable resources. There is no filesystem-wide atomic commit. A crash after the editor commits and before the memory commit leaves the external attempt pending and the editor receipt durable. The next authorized recovery looks up the exact operation ID and matches the stored editor request, production binding, revision, receipt and actual resource digests. If approval, grants, dependency state and resource evidence remain valid it accepts the committed result exactly once. If a committed effect can no longer be accepted it retains the receipt as invalidated evidence, invalidates affected work and prohibits automatic retry. It never issues the mutation again.

The external executor waits for the real process to settle. It does not use the generic pure-local `Promise.race` timeout path. The durable deadline and the controller's signal interrupt staging; surviving processes or pending editor manifests remain fenced. A cancellation before publication records `reconciling`, then the controller stops its known child and verifies idle/unchanged state. During the synchronous publication fence a concurrent supported cancellation or grant update must wait or return busy. If publication commits first the cancellation returns terminal conflict; if cancellation wins before publication the editor cannot publish. Deadline checks immediately before replacements and commit can interrupt a partially published candidate. Recovery handles the exact before/candidate mixture. This is cooperative local exclusivity, not protection from hostile same-user processes or hardware power loss.

## Recovery, dependency integrity and invalidation

Use durable `production_job_evidence` and `unreal_operation_evidence` to distinguish pending, committed, terminal and uncertain attempts. A job with an active external link cannot use generic expiry recovery or retry. Cancellation and approval supersession retain that link. When no process remains and the editor journal is pending, the local owner confirms exclusive access and invokes `unreal-project.mjs recover --grant <grant> --confirm-exclusive`. The existing editor recovery contract permits restoration only for exact known before/candidate bytes and verified backups. An unknown or externally modified resource remains fenced. Then call `production_job_recover` on the linked job. A committed receipt can be accepted without an editor rerun; a known failed or never-started operation with idle editor, matching baseline and no pending manifest can become terminal. A retry is a new attempt/operation ID under the existing approved budget. A stale editor revision invalidates the old attempt rather than launching an unsafe retry.

Accepted map digests are tracked by resource head. A successive approved writer must descend from an accepted producer of the map. Earlier writer ancestors remain historical receipts; a divergent observation or dependent branch of the replaced digest is invalidated and requires new approval. The current head is the verified newest map digest. An independent inspection records an actual observation without replacing an existing writer head. A known rollback or observed external drift invalidates affected scoped artifacts and transitive consumers across plans while preserving unrelated accepted work. A writable bound session reconciles when listing jobs/evidence, queuing and claiming work. Read-only or unbound sessions report `externalVerified:false` when current external lineage cannot be verified. An execution path with any external ancestor requires the matching registered editor and current resource validation before claim and acceptance. Artifact payload digests are independently recomputed for external dependency claims and final acceptance, and the claimed dependency digest list must remain unchanged.

External results and their transitive descendants are excluded from cross-plan artifact reuse. Approval of a new Bible revision fences external work because its explicit approved Bible revision no longer matches. The initial implementation tracks whole managed map package digests. It does not fingerprint arbitrary asset/reference graphs, adopt external edits automatically, permit cross-root jobs, support world partition or shared live editing, or offer a distributed transaction across projects. Direct standalone operations remain available under their own grant; modifying an accepted map outside approved job lineage causes reconciliation/invalidation. Pending attempts and older incompatible runtime sessions require explicit intervention.

## Reproduction and observed tests

Use an existing verified UE 5.9.0 root and disposable original projects. The integration tests create private ignored fixtures with paths containing spaces.

```powershell
npm.cmd run test:external -- --unreal-root "<verified UE root>"
npm.cmd run test:external-fencing -- --memory-grant "<printed fixture memory grant>" --unreal-grant "<printed fixture Unreal grant>"
npm.cmd run test:external-approval -- --memory-grant "<printed fixture memory grant>" --unreal-grant "<printed fixture Unreal grant>"
```

Actual results observed during development:

| Acceptance | Evidence |
|---|---|
| Real approved jobs and complete dependency sequence | Created two separate original maps, placed a cube, updated its transform while retaining actor identity, independently reopened and verified the saved result. Real persisted editor resource digests and job artifacts matched. |
| Crash after editor commit, acknowledgement loss | A separate Node controller exited from the controlled post-editor-commit hook before memory commit. Editor revision and operation receipt survived. Production recovery accepted the exact linked receipt and duplicate run/recovery requests replayed without another mutation. |
| Partial publication and retry | The real verified two-map candidate was published with a controlled failure after the first actual replacement. Job remained reconciling; retry refused until owner editor recovery restored the exact baseline. New approved attempt succeeded, duplicate request replay did not advance editor revision. |
| Cancellation and contention | A separate controller was killed during a real staged commandlet; independent job claim and direct editor mutation were fenced. Recovery awaited actual idle editor inventory. A queued cancellation prevented invocation; a staging cancellation stopped the editor and preserved bytes. Concurrent separate-process cancellation and editor grant revoke during a real package replacement were blocked by the publication locks. |
| Grant and revision checks | Wrong project, scope and operation schema refused. Real Unreal grant revocation and memory job grant revocation during staging prevented publication. Stale editor revision rejected. An approved replacement plan during real staging fenced the prior attempt. |
| Artifact criteria and deadline | A real candidate with an impossible approved criterion was rejected before any live mutation. Controlled clock expiry after the first real replacement prevented the remaining replacement and editor commit; owner recovery restored the baseline. |
| Dependency invalidation and reuse | Actual map rollback invalidated the affected chain and preserved an unrelated accepted map; controlled resource drift invalidated the corresponding artifact. Actual independent inspection and local consumer were invalidated when a divergent approved writer changed their map. A memory-only session could not consume external dependencies. Reapproving the plan reused none of the external or dependent artifacts. |
| Compatibility fence | Explicit legacy Unreal grant migration preserved project identity and flags; the previous v0.1.2 packaged executable refused the upgraded grant. |
| Bible approval fence | Actual commandlet staging was interrupted after explicit local owner Bible approval. Editor revision and inventory remained unchanged, and retry of the stale approved task was rejected. |
| Final core regressions | `npm.cmd run test:memory`, `npm.cmd run test:production`, fresh v2-grant lost-acknowledgement test, `test:unreal`, `test:unreal-recovery`, `unreal-authorization.mjs` and actual `game-memory.mjs --phase0-grant <fixture>` passed on the final runtime. Generalized editor creation, transform, reopen, timeout, cancellation, controller crash, partial publication and rollback, plus authenticated Phase 0 material edit/restoration, remained working. |
| Actual installed Codex | Desktop Codex 0.179.0-alpha.5.1 installed the local marketplace from a location outside the repository with spaces. Actual app-server MCP calls discovered the combined 25-tool runtime, executed an approved real managed-level creation job, obtained its artifact and replayed the identical operation receipt. Foreign-project queue was refused. |
| Dependency receipt integrity | Controlled modification of the accepted Codex artifact payload while retaining the recorded digest was rejected before the dependent editor launch. The disposable test restored its exact original artifact payload. |
| Actual installed Claude Code | Claude Code 2.1.346 passed native marketplace validation and isolated installation. A separate first-party authenticated local-scope session discovered the same plugin and executed the queued dependent real editor reopen job. Actual tool events accepted the expected managed map, operation receipt and editor revision 13. Both hosts' production jobs succeeded with identical resource digests, one committed editor mutation and no pending edit. The normal-profile local test registration was removed and verified absent. The shell output formatter failed for a tool result with no artifact array; the actual stream-json log recorded success and the reusable Python verifier independently passed. |
| Packaging and backward compatibility | Two independent builds produced byte-identical v0.1.3 archives with 3,677 identical shared runtime files and no private state filenames. Both extracted inventories verified. The installed Codex package also read the older memory-only synthetic project, discovered its unchanged 19 tools and rejected unauthorized writes. The extracted Claude launcher passed uninitialized, invalid grant and strict setup-schema checks. |

Controlled fault injection is confined to local test code. Actual Unreal commandlet runs generate, reopen and save map packages. No mocked external executor is registered. See the project status for final regression and installed-host package evidence.

Final local development archives are in ignored `dist/0.1.3-final`. The comparison build is `dist/repro-0.1.3-final`. SHA-256:

```text
fef38b6720d21d9a6905f8640add9bd847d24b5c80e4a9e290f1c7199770b6b2  codex-aaa-game-builder-0.1.3.zip
53e94971b29b0884702a7122a5c1b9092222a342172158a2025d2b9b4934f210  claude-code-aaa-game-builder-0.1.3.zip
```

After explicit local fixture owner approval and the combined installed-host configuration, the cross-host test commands are:

```powershell
node tests/integration/external-host-fixture.mjs "<fixture memory grant>" "<fixture Unreal grant>"
python tests/integration/plugin-codex.py "<fixture workspace>" "<isolated Codex home>" --external
node tests/integration/external-host-integrity.mjs "<fixture memory grant>" "<fixture Unreal grant>"
python tests/integration/plugin-claude-evidence.py "<private Claude stream-json log>" "<fixture workspace>/external-host-fixture.json" --external
```

The Claude session uses a local-scope installed plugin and allows only `production_capabilities`, `production_job_run_next` and `production_job_evidence` for the synthetic dependency-ready inspection request from the fixture metadata. The Codex direct app-server test and Claude actual stream-json test use first-party host mechanisms; the isolated installations, grants, logs and fixtures are private. No public release, billing changes, personal game project edits or engine updates were made.

## Next gate

Extend the authorized editor operation surface and asset provenance/management with explicit resource dependency fingerprints and existing recovery contracts. Blender adapters and structured quality-validation workflows follow. Phase 1 remains open until the remaining reusable-core acceptance criteria pass.
