# Capability matrix and Phase 1 audit

The source of truth is the verified implementation, actual test evidence and development roadmap. Scope is deliberately staged for the full reusable AAA builder vision.

| Phase 1 core gate | Evidence/current state |
| --- | --- |
| Same registered project across native Codex and Claude Code, environment discovery, strict MCP and grants | Verified through v0.1.7 native install and quality calls, schema-7 fencing, read-only and foreign-project denial, and v0.1.6 legacy native compatibility. [Evidence](phase1-quality.md) |
| Versioned Game Bible, stable identities, owner-approved plans, job dependencies and persistent evidence | Verified real shared memory and orchestration with current regression suites. |
| Create/open managed levels, place approved original/registered assets and saved transforms | Verified UE 5.9.0 source and previous native host tests, including actual Blender 5.3.0 original OBJ generation. |
| Validate assets, transforms, scene dependencies and engine state | Actual v0.1.7 source quality measurement recorded exact profiles, independent asset and scene inspection, measured failure, explicit unavailable/human review, owner correction and revalidation. |
| Repeat without duplicate assets/actors, idempotent evidence and scoped revalidation | Actual generation/placement/review history and current quality replay, correction identity and scoped dependency invalidation. |
| Truthful failure, cancellation, interruption, retry and rollback | Actual editor/Blender and controller process tests, quality cancellation/read-only recovery and correction timeout, lost acknowledgement and correction rollback. |
| Clean install/uninstall and reproducible packages from both hosts | Verified v0.1.7 native installation, identical shared runtime, actual measurements and native uninstall/reinstall preserving exact project journals, approved source/package fingerprints and validation history. [Evidence](phase1-quality.md) |
| No unrestricted shell, arbitrary remote scripts or unrestricted files | Fixed typed allowlists, separate owner approval and editor/memory grant fencing. |

| Quality domain | Implemented and verified measurement scope | Remaining evidence |
| --- | --- | --- |
| Static mesh geometry, scale, identity and dependencies | Bounds, vertex/triangle/LOD counts, version/object, materials, source and Blender file integrity | Detailed modeling, collision, normals/UVs, textures and render/lighting quality |
| Managed levels and actors | Identity, transform, asset references, actor count, exact dependencies, actual independent reopen; bounded actor transform correction | Connected-world geometry/navigation/collision, richer environment and scene review |
| Animation/skeletal/facial, voice/audio, cinematics, story/gameplay and performance | Versioned unsupported or human-review-required outcomes | Genuine domain-specific measurements, acceptance benchmarks and correction adapters |

## Blueprint Phase 1 closeout

The original blueprint defines a bounded core fixture gate. The following cumulative evidence was reviewed against that gate and the completed Phase 1 roadmap, including the v0.1.7 source and native-host acceptance.

| Blueprint Phase 1 criterion | Result and evidence |
| --- | --- |
| 1. Same original initialized project in both hosts | Passed. Explicit local owner initialization, shared SQLite memory, exact same-root binding, native discovery, migration and cross-host persisted state. [Core](phase1-core.md), [packaging](phase1-packaging.md), [quality lifecycle](phase1-quality.md). |
| 2. Local environment discovery and approved scene plan | Passed. Verified Windows dependencies, authenticated Unreal and Blender discovery, capability-scoped structured plan proposals and local owner approval. [Feasibility](phase0-host-feasibility.md), [production](phase1-production.md), [Blender](phase1-blender.md). |
| 3. Typed level creation/reopen, known-good assets and saved placement | Passed. Actual approved managed-level and registered static mesh production, historical versions and saved transformations. [External production](phase1-external-production.md), [asset production](phase1-asset-production.md), [asset versions](phase1-asset-versions.md). |
| 4. Asset, transform, scene dependency and engine validation | Passed. Actual saved UE inspection, exact approved asset pins, persistent measured quality profiles and reports, and both native v0.1.7 asset measurements. [Quality](phase1-quality.md). |
| 5. Persistent evidence/revision and duplicate protection | Passed. Durable operation IDs, exact replay, version history, scoped invalidation and both native v0.1.7 reinstall reads of the same approved records. [Production](phase1-production.md), [quality lifecycle](phase1-quality.md). |
| 6. Truthful invalid operation, safe recovery and rollback | Passed. Actual authenticated permission/stale-revision denial, failed quality gate with measured 42 cm placement defect, approved correction/reopen/rollback, actual cancellation/interruption, retry exhaustion and recovery. [Editor recovery](phase1-unreal.md), [quality acceptance](phase1-quality.md). |
| Exit requirements | Passed. Clean local native installs/removals documented and exercised, typed schemas and tests committed, restricted operations and explicit owner boundaries, actual before/after measured correction evidence. |

The full blueprint functional requirements span all phases. Their disposition at this closeout is as follows.

| Requirement | Phase 1 evidence and later scope |
| --- | --- |
| FR-01 Installation and initialization | Core passed for the two verified native hosts with explicit owner setup and shared project recovery. |
| FR-02 Structured Bible and production plan | Core passed for original structured requirements, stable identities, typed plans and explicit review. Full game construction remains later-phase evidence. |
| FR-03 Persistent canon | Core passed for approved revision history, stable records, dependency invalidation and preserved unrelated work. End-to-end character/voice/story performance continuity follows later gates. |
| FR-04 World and linked packages | Bible location/connection graph and managed maps exist. Spatial layout, actual connected levels and playable routes are Phase 2. |
| FR-05 Asset assembly and rigs | Registered static mesh/geometry material scope, provenance, versions, Blender creation and OBJ import verified. Rich geometry, collision, textures and rig compatibility follow Phase 2/3. |
| FR-06 Natural body movement | Phase 3 rigging, locomotion, transitions, contacts and human naturalness review. |
| FR-07 Expressive dialogue performance | Phase 3–4 facial acting, authorized consistent voice and lip-sync/acting evidence. |
| FR-08 Contextual game audio | Phase 4 surface/event timing, spatial audio and mixing evidence. |
| FR-09 Cinematic and playable sequences | Phase 4 camera/timeline and player-control transition evidence. |
| FR-10 Interactive gameplay | Phase 5 linked objectives, NPC behavior, input, state progression and replayable runtime tests. |
| FR-11 Selective validation/repair | Core passed for measured static mesh and managed actor/scene checks, failed quality gate, scoped transform correction, revalidation and unaffected evidence. Additional domain-specific defect tests follow their respective phases. |
| FR-12 Interruption and rollback | Core passed with actual process interruption, cancellation, durable receipts, recovery and rollback. |
| FR-13 Runnable game project/build | Future playable runtime, packaging and launch gates. v0.1.7 is a local builder plugin package. |
| FR-14 Capabilities, provenance and cost control | Core local discovery, approved provenance, explicit permission and owner authorization boundaries passed. External provider contracts and measured cost/limit behavior follow approved provider-specific gates. |

**Phase 1 passed** for the defined bounded reusable installable core. The v0.1.7 native package gate passed and the Phase 1 roadmap checklist is complete. The broader world, naturalness, artistic, playable runtime and scaling requirements remain evidence gates in Phases 2–7. The [proposed first Phase 2 milestone](phase2-world-layout.md) defines the next scope; no Phase 2 implementation was started during this audit.

## Phase 2 canonical layout and native package evidence

| Capability | Observed state |
| --- | --- |
| Canonical world layout and graph | Source passed. Versioned owner review, exact Bible references, translation-only centimeters, endpoints, geographic loops, invalid routes and older-runtime fencing. |
| Managed level realization | Source passed. Real dependency-ordered UE 5.9.0 creation, original imported asset and endpoint marker placement, independent reopen and replay. |
| Actual spatial quality | Source passed. Reopened actor GUIDs, coordinate/scale and AABB measurements, paired endpoint evidence, 20 cm defect detection, dependent job block and exact owner correction. |
| Durability and scoped preservation | Source passed. Actual editor rollback, operation/job interruption, cancellation, retry, layout supersession and unaffected independent map/asset evidence. |
| Native package acceptance | Passed for local v0.1.8. Actual Codex and Claude Code discovery, approved layout reads, pending proposal persistence, independent current spatial inspection, permission denial, legacy v0.1.7 memory compatibility and uninstall/reinstall continuity. v0.1.7 retained for recovery. |
| Runtime travel, collision/navigation, incremental map realization | Subsequent gates. First verify a genuine linked playable route using the canonical layout and approved scoped resources. |

## Phase 2 runtime link source checkpoint

| Capability | Observed state |
| --- | --- |
| Native level linking and actual automated movement | Actual UE 5.9.0 PIE persistent route with two translated always-loaded levels. Real forward and reverse native Character movement passed within 14 cm of both targets; original source/asset identities retained. |
| Runtime collision and navigation | Actual complete paths, floor hits, 34/88 cm capsule and clear-route measurement passed. Real controlled obstruction failed the runtime quality gate and blocked its dependent job. Owner-approved minimal transform correction and independent passing runtime revalidation succeeded. Rollback invalidated affected runtime evidence; rollback reversal preserved independent map and asset evidence. |
| Runtime authorization and recovery | Schema-9 migration, old-runtime rejection, route approval and publication, actual launch timeout, idle reconciliation and successful exact-job retry passed. Actual correction and rollback passed. Full runtime interruption/cancellation gates remain pending. |
| Native v0.1.9 package | Pending source gate and native install/reinstall acceptance. v0.1.8 remains verified. |
| Standalone/package execution and human playtesting | Not run. Dynamic streaming, full gameplay and broader asset and incremental map realization remain subsequent work. |
