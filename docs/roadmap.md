# Implementation roadmap

The [master blueprint](AAA-AI-Game-Builder-Blueprint-v0.1.md) is the detailed specification. This roadmap tracks deliverables and exit gates. No capability is marked complete merely because a design exists.

| Phase | State | Deliverable | Exit gate |
|---|---|---|---|
| 0 | Passed for disposable fixture on tested Windows workstation and UE 5.9.0 | Feasibility, dependencies, threat model, test fixtures and verified technology choices | Real host integration and an authenticated allowlisted Unreal control path exercised on the intended machine |
| 1 | Passed for the supported v0.1.7 native local builder core | Installable core: host wrappers, MCP, schemas, capabilities, project initialization, local state, jobs, approvals, evidence, rollback | Both hosts operate a shared fixture; correct failure, cancellation, restart, idempotency and rollback tests |
| 2 | In progress; canonical spatial layout and managed-level realization passed in verified v0.1.8 | Game bible, world/level graph, assets, Blender and Unreal import/assembly | Connected levels preserve scale, canonical IDs, asset provenance, stable dependencies and playable routes |
| 3 | Not started | Character rigging, natural locomotion and transitions, gestures, facial and dialogue performance | Compatible rig performance shows verified contacts, joint behavior, continuity and independent naturalness review |
| 4 | Not started | Contextual audio, voices, lip sync, camera, cinematics and shared timeline | Synchronized multi-character interactive scene with believable performance and clear return to player control |
| 5 | Not started | Gameplay, quest/NPC state, multiple chapters and prompt-driven revision | Linked original scenes remain playable, consistent, editable and tested through changes |
| 6 | Not started | Test harness, comparative benchmarks, security/licensing review and packaging/install docs | Independently verified supported capabilities, reproducible install/build and honest limitations |
| 7 | Not started | Production scale, advanced providers/tools, more genres/engines, collaborative workflows | Robust performance and quality at specified project scales |

## Phase 0 next actions (in order)

- [x] Clone repository to the requested local Windows path using [windows-setup.md](windows-setup.md). Existing checkout and remote synchronization verified.
- [x] Inspect local Git, Node, Python, Codex, Claude Code, Blender, Unreal installation, GPU/RAM and available disk. Workstation inventory run; existing custom Unreal 5.9.0 installation located and verified. No installations performed.
- [x] Verify current official host plugin/skills/MCP documentation and supported version matrix. Design one minimal host-specific package for each. Both documented local STDIO host mechanisms exercised on the installed versions; distributable packages follow in Phase 1.
- [x] Establish a disposable original Unreal fixture and verify editor automation support. Headless Python commandlet performed a real read-only project and version inspection. Further MCP and level operations remain pending.
- [x] Test real local tool handshake, capability discovery and typed read-only project inspection in both hosts.
- [x] Test one allowlisted reversible editor mutation with expected revision and checkpoint; demonstrate safe failure and rollback.
- [x] Record dependency/license inventory and trust boundaries, threat model, architecture tradeoffs, command logs and remaining blockers. Pin verified versions.
- [x] Write Phase 1 task breakdown and acceptance tests; proceed only when Phase 0 gates pass or owner approves an explicit documented adjustment.

See [authenticated bridge validation](phase0-bridge-validation.md) for the actual test matrix, reproduction and scope of the gate. This evidence applies only to the tested disposable original project, versions and allowlisted material action.

## Phase 1 planned repository layout

```text
hosts/codex/       # packaging and skills
hosts/claude-code/
core/schemas/
core/orchestrator/
core/state/
core/validators/
mcp-server/
bridges/unreal/
bridges/blender/
adapters/{assets,motion,voice,audio}/
tests/{unit,contract,integration,benchmark}/
fixtures/
installers/
```

Do not add dummy modules merely to make this tree look complete. Create each implementation package when its contracts, actual code, tests and documentation are ready.

### Phase 1 current progress

- [x] Shared MCP entry point with typed phase-scoped tools and existing authenticated editor fixture compatibility.
- [x] Initial reusable project memory, locally authorized identity, strict Game Bible schema, stable IDs and references, durable proposals, local approval and immutable revision history. SDK test and real Codex/Claude generated host config read checks passed.
- [x] Implement versioned production planning and a durable dependency-aware job state layer with approval, cancellation/restart, idempotency and evidence, verified for pure local snapshot execution and controlled failure executors.
- [x] Package local development plugins for Codex and Claude Code, with pinned shared runtime, installation, explicit project binding, upgrade, uninstall/reinstall and cross-host fixture checks. See the host-specific limitation and evidence in the packaging document.
- [x] First generalized editor slice for explicitly authorized content-only projects, managed nonpartitioned maps and engine cubes. Verified real creation, edit/reopen, byte-exact multi-package checkpoints, local recovery, cancellation and rollback.
- [x] First durable plan-bound Unreal production scope: managed level creation, cube placement, transform update and actual inspection. Verified external attempt identity, publication fencing, cancellation, stale approval and grant refusal, real interruption and lost-ack recovery, scoped dependency invalidation, and cross-host installed plugin execution.
- [x] First authorized local asset registry and direct static mesh placement slice with stable owner-approved Bible identity, local material dependencies and real map placement/rollback evidence.
- [x] Implement plan-bound registered asset placement, transformation and inspection with immutable dependency pins, live fingerprint invalidation and durable recovery. Actual asset-aware job, material drift and interruption tests exercised the initial scope.
- [x] Complete reproducible v0.1.4 builds and actual installed Codex/Claude asset production, evidence continuity, rollback, reinstall and legacy compatibility acceptance. Final source regressions passed.
- [x] Implement owner-approved immutable asset version evolution for distinct trusted existing static mesh packages, exact-version production and explicit approved actor upgrade/rollback. Source acceptance evidence tracked in [asset evolution](phase1-asset-versions.md).
- [x] Establish and verify the narrow local OBJ source contract, original actual fixture, durable import/publication recovery and exact-version production at the source gate.
- [x] Complete reproducible v0.1.5 builds and actual installed-host package acceptance, including two genuine imported versions across both hosts, explicit owner decisions, legacy compatibility and persistent recovery after reinstall. See [validated OBJ import](phase1-obj-import.md).
- [x] Verify actual Blender installation and implement the first owner-authorized, bounded original static mesh generator, immutable local export and genuine reviewed Unreal import, including plan-bound preparation, interruption and recovery. See [Blender production](phase1-blender.md).
- [x] Complete reproducible v0.1.6 development packages and actual installed-host Blender production lifecycle acceptance, including native Codex/Claude generation, owner publication, two immutable versions, legacy compatibility and reinstall recovery.
- [x] Implement and verify scoped structured quality validation, actual geometry/scene measurements, plan-bound quality gates, bounded owner-approved transform correction, recovery, rollback and downstream invalidation at the source gate. See [quality validation and correction](phase1-quality.md).
- [x] Build reproducible v0.1.7 candidate archives, validate extracted integrity and run actual packaged-runtime MCP quality preflight on an original migrated asset.
- [x] Verify native v0.1.7 cross-host quality validation, authorization and reinstall lifecycle. Final [Phase 1 audit](capability-matrix.md) passed and verified local development packages are certified.

See [initial Phase 1 core](phase1-core.md), [production planning](phase1-production.md), [plugin packaging](phase1-packaging.md), [authorized Unreal operations](phase1-unreal.md) and [durable external production](phase1-external-production.md) for actual evidence, commands and scope.

### Phase 2 first implementation milestone

- [x] Establish an owner-reviewed versioned canonical world layout, stable location-to-level bindings, spatial connection contracts and scoped real level realization/measurement. Actual source acceptance passed, including quality gate, correction, interruption, rollback and scoped preservation. See [world layout architecture and acceptance tests](phase2-world-layout.md).
- [x] Certify reproducible v0.1.8 development packages after actual native Codex and Claude installation, discovery, current layout measurement, authorization and reinstall persistence.
- [x] Verify content-only persistent route feasibility and baseline plan-bound actual bidirectional runtime traversal, navigation and collision measurement. See [runtime link evidence](phase2-runtime-links.md).
- [x] Demonstrate real obstruction, owner-approved scoped correction, passing runtime revalidation, rollback and independent comparison area preservation.
- [ ] Complete runtime interruption/recovery and remaining native v0.1.9 lifecycle acceptance.
- [ ] Expand supported asset geometry and material/collision contracts and incremental existing-map realization with explicit provenance and real acceptance tests. Keep character and audiovisual work in their subsequent phases.

## Progress discipline

For each task record starting state, changes, relevant ADRs, commands actually run, observed results, failures, dependencies, and the next action. Commit coherent changes; keep work reversible. No fabricated evidence or optimistic completion labels. If an environment/provider is unavailable, record the blocker rather than pretending success.
