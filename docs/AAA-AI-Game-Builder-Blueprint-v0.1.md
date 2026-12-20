# AAA AI Game Builder — Product Blueprint & Architecture

**Revision:** 0.1 • 20 December 2026  
**Status:** Proposed engineering specification; no implementation or AAA performance claim yet.  
**Working name:** AAA AI Game Builder (final brand to be selected).

## 1. Product vision

Create an installable, reusable extension for Codex and Claude Code that turns the user's original game concept and incremental natural-language directions into a coherent, editable, playable 3D game project. The extension acts as a production director: it plans, coordinates specialist tools, tracks project-wide creative decisions and assets, validates outputs, and iterates until defined quality gates are passed or a human decision is required.

The deliverable is the **builder**, not a particular game, demo, generated movie, prompt pack, or new foundation model. A game produced by the builder is evidence of its capabilities. The long-term aspiration is AAA-caliber production quality and large-scale production workflows; this is not a claim of guaranteed autonomous AAA games, commercial success, or equivalent staffing/budget. Scope and quality are evaluated independently.

### Core user experience

1. Install the host-specific plugin and local production bridge.
2. Start or connect an original Unreal Engine project.
3. Describe the game concept, genre, camera, visual style, and story (or supply a story and owned assets).
4. Receive an editable production plan and project bible with budgets, assumptions, dependencies, scope and approval points.
5. Approve or revise the plan. The builder plans the world and its relationships before detailed production, and then generates/assembles and tests approved work packages.
6. Give new prompts chapter by chapter. The builder updates the existing project rather than recreating it with different characters, voices or environments.
7. Play, inspect, revise and export. Every accepted update has test evidence and a rollback checkpoint. Unresolved quality issues are clearly reported.

Example: “Create an original night-time forest encounter. The protagonist moves cautiously, reacts to a sound behind them, looks over their shoulder, whispers a line, and regains player control.” The expected artifact is an editable interactive scene with coordinated character rig, motion, environment, performance, dialogue, sound and camera—not simply a render or scripted description.

## 2. Product boundaries and decisions

- **First supported engine:** Unreal Engine, pinned to a verified compatible version in each release (start evaluating 5.9); Windows-first development target, then evaluate other operating systems. Do not assume a platform or Unreal version is supported until actually tested.
- **Hosts:** Codex and Claude Code; shared production core and MCP contracts with thin host-specific packaging, skills and instructions. A third host must not require rewriting the core.
- **Execution:** local-first, with explicit opt-in for cloud asset, voice and animation providers or remote model calls. Provider integrations are adapters with capability discovery, authentication, costs, limits and licensing.
- **Model strategy:** leverage host AI capabilities, allow configurable model/provider selection where supported, and rely on tools and deterministic validations rather than model strength alone. Avoid making full automation dependent on a proprietary model version.
- **Source ownership:** editable project source, assets and manifest belong to the user's workspace. Use originals, user-owned or appropriately licensed assets and voices. Maintain provenance. No copying particular commercial games, artwork, levels, voices or proprietary UI.
- **No hard deadline:** release by evidence-based phase gates, not an arbitrary 30-day promise.
- **Non-goals for first release:** all engines, a new engine, a new foundation model, unlimited open worlds, fully autonomous publishing, or every game genre. Do not advertise any capabilities that are not verified.

## 3. Architecture

```mermaid
flowchart TD
  U[User: game idea and incremental prompts] --> H[Codex or Claude Code plugin]
  H --> M[MCP tools and capability registry]
  M --> O[Production orchestrator and planner]
  O <--> B[Versioned game bible and asset registry]
  O --> J[Dependency graph, jobs and checkpoints]
  J --> E[Unreal Editor bridge]
  J --> D[Asset, rig, animation, voice and audio adapters]
  D --> E
  E --> Q[Build, playtest, capture and quality gates]
  Q --> R{Pass?}
  R -->|Yes| C[Commit approved artifacts and evidence]
  R -->|No| F[Bounded repair or request human review]
  F --> O
  C --> H
```

### 3.1 Host plugin and MCP gateway

- Provide separately packaged Codex and Claude Code integrations, sharing one versioned core; include task-oriented skills, tool schemas, examples and installation diagnostics.
- Discover the current project, installed engine version, editor capabilities, available providers and user authorizations. No silent installs, uploads, destructive changes or spending.
- All mutating operations use strict typed arguments, input validation, project sandboxing and explicit job IDs. Return machine-readable evidence, warnings, artifact references and failure categories.
- Use protocol-compatible MCP tools, not a free-form remote shell. Long operations are asynchronous through job status and cancellation. Never treat imported game files, asset metadata or provider output as trusted instructions.
- Keep host-dependent model prompts and packaging separate from engine integration. Re-verify manifests and supported capabilities against official host documentation before publishing.

### 3.2 Production orchestrator

- Translate a natural-language request into a proposed structured plan: intent, scope, dependencies, existing assets, required providers, budget, completion criteria, risks and user decisions.
- Maintain a dependency DAG for production jobs with states: planned, awaiting approval, queued, running, validating, passed, failed, cancelled and blocked.
- Execute isolated, idempotent actions with bounded retries, timeouts, audit logs and checkpoints. Invalidate only dependent outputs after a revision. Failed generation never overwrites the last accepted build.
- Separate tactical tasks (impacts, footsteps, one animation) from project-level decisions (art direction, major story changes).
- Any ambiguity that changes story, creative direction, cost or safety escalates to the user. Routine reversible repairs may proceed within an approved plan.
- Limit parallel work to tasks without shared asset/project conflicts.

### 3.3 Persistent Game Bible and production graph

The bible is the authoritative, version-controlled project specification, not chat history. Recommended data: SQLite for indexed local state, JSON/schema documents and Git-friendly manifests for portable versions. It contains:

- Game identity, creative pillars, genre, mechanics, art and audio direction, ratings and target platform/performance budget.
- World geography: coordinate system, map sectors, levels/sublevels, paths, scale, environmental rules, time-of-day and lighting constraints.
- Characters: stable ID, appearance, compatible rigs, voice ID, personality, motivations, inventory and state.
- Story: chapter, scene, objective, dialogue, narrative conditions, character state, timeline dependencies, branching consequences.
- Asset registry: stable asset ID, source, license, file/hash, engine asset path, version, rig/LOD/collision, role, dependencies, approved provenance and regeneration policy.
- Job and evidence history, acceptance settings, known limitations and user-approved exceptions.

Every new prompt resolves references to stable IDs. If a user changes a character, record an explicit versioned decision and revalidate affected scenes; never silently mutate canon. Generate detailed world geometry iteratively using an approved global world plan, rather than trying to fully model an entire world before testing gameplay.

### 3.4 Production bridges

**Unreal bridge:** Editor-side integration exposing a small allowlisted set of actions. Start with supported Editor Python/commandlet automation where suitable; implement C++ Editor module and validated C++/Blueprint runtime helpers when needed. Editor scripts are production tools, not a substitute for packaged runtime gameplay. Isolate local transport, restrict to the project root, use authentication/session tokens, and return artifacts and status. Pin versions, prove headless/editor behavior separately.

**Asset bridge:** Blender and approved local or cloud providers for model creation/acquisition, UVs, textures, PBR materials, rigging, LODs, collision, import and metadata. First reuse owned/licensed known-good assets; do not rely on arbitrary generated geometry to be suitable automatically. Validate topology, scale, rig compatibility and asset licensing before approval.

**Motion bridge:** animation library, retargeting, generation providers and markerless-capture options where permitted; output actual clips/rig bindings, not flat videos. Use animation blueprints/state machines, motion blending, root motion, inverse kinematics, ground contacts, joint constraints and gameplay events as appropriate. Use face rigs for lip-sync and expression. Cinematic/body/face/audio timelines must share a common scene clock. Detect incompatible rigs or unavailable provider features and surface blockers.

**Audio bridge:** voice synthesis/recordings only with authorization and license; dialogue, phonemes/visemes, breath, foley, combat sounds, ambience, music and spatial effects. Audio events anchored to physical or animation events (e.g., foot plant, material contact, impact); support distance and environmental behavior, mixing, ducking, loudness and clipping checks. Do not generate/clone a person's voice without permission. Keep voice and acoustic identity consistent across scenes.

**Cinematic bridge:** scene blocking, shot list, Sequencer tracks, camera positioning, lens and lighting settings, dialogue and acting tracks, transitions between controlled cinematics and playable state. Do not confuse cinematic rendering with an interactive build.

### 3.5 Quality and self-correction

Capture build logs, playtest telemetry, videos, screenshots, animation samples, timing events, audio traces and asset validation reports. A validator must report the observed result, test, threshold, evidence path, and whether human review is required.

- Deterministic gates: compile/cook/package, missing assets, crashes, asset references, collisions, reachability, route/navmesh, quest and dialogue state, canonical IDs, rig and coordinate checks, performance and memory.
- Motion gates: planted-foot sliding, terrain penetration, unnatural joint extremes, motion discontinuities, footstep timing and sync.
- Performance gates: voice/face alignment, timing and continuity; audio event alignment, clipping, missing cues; camera collisions, transitions and actor placement.
- Creative quality gate: independent structured human scoring of movement, facial acting, world coherence, composition, lighting, audio clarity, gameplay responsiveness and story continuity. Computational checks are useful proxies, not proof of artistic quality.
- Repair loop: diagnose → propose smallest scoped fix → checkpoint → apply → re-test affected dependencies. Stop on budget or retry limits, record remaining defects.
- Never fabricate logs, quality scores, videos or pass results. Report unsupported features as such.

## 4. Functional requirements and acceptance criteria

| ID | Requirement | Acceptance evidence |
|---|---|---|
| FR-01 | Install and initialize from both agent hosts | Clean install smoke test, capability report, uninstall/reinstall without damaging project |
| FR-02 | Convert original idea/story into structured game bible and production plan | Schema validity, stable IDs and editable plan; explicit ambiguity/approval checkpoints |
| FR-03 | Keep persistent canon over incremental prompts | Change one scene; unrelated approved character, voice, map, asset hashes and story facts stay consistent |
| FR-04 | Plan overall world and implement linked production packages | Map graph, correctly connected sublevels, playable route and consistent scale |
| FR-05 | Assemble owned/licensed 3D assets and rigs | Successful validated import, materials, collision, dimensions, rig compatibility and provenance report |
| FR-06 | Generate or integrate natural body movement | Walk/run/turn/idle test with correct transitions, ground contacts, no obvious clipping or joint artifacts; human review |
| FR-07 | Build expressive dialogue performance | Voice ID consistency, facial expressions, dialogue track, lip-sync evidence, consent/license record |
| FR-08 | Build contextual game audio | Surface-appropriate footsteps, contact sounds, dialogue/music mix, synchronized timing, non-clipping output |
| FR-09 | Create cinematic and playable sequences | Shot/camera track, multi-character staging, cinematic-to-player-control transition and synchronized A/V |
| FR-10 | Create interactive gameplay | Player input, state transitions, objective, NPC behavior, completion/failure and replayable tests |
| FR-11 | Validate and selectively repair | Inject a missing asset, footstep error and continuity conflict; detect, propose repair, retest with evidence and preserve unrelated assets |
| FR-12 | Resume interrupted jobs and roll back changes | Simulated interruption, recovery without duplicate assets, restore previous accepted state |
| FR-13 | Export runnable project/build | On supported target machine, compile, package, launch and complete gameplay test; editable source and license manifest |
| FR-14 | Manage provider capabilities, licenses and cost | No unapproved external transfer or purchase; provider failure/limit/dependency clearly reported |

## 5. Proposed technical contracts

These names are proposed interfaces, not existing commands.

| MCP tool | Purpose |
|---|---|
| project.inspect() | Detect project, versions, capabilities, existing assets and bible |
| project.initialize(spec) | Create new local project state after approval |
| plan.create(prompt, project_id) | Return structured plan, cost estimates where known, dependencies and quality gates |
| plan.approve(plan_id, revision) | Record explicit approval in the supported interaction flow |
| job.start(plan_id) | Start approved, scoped production jobs |
| job.status(job_id) / job.cancel(job_id) | Report progress, warnings, evidence and cancellation |
| asset.register(source, license, role) | Record and validate an asset with stable identity |
| engine.apply(operation) | Apply an allowlisted typed editor action and return artifacts |
| scene.validate(scene_id, profile) | Run quality and playability tests; identify human-review gates |
| project.checkpoint() / project.rollback(checkpoint_id) | Preserve and restore an accepted revision |
| build.package(target, profile) | Build and package approved project for supported target |
| benchmark.compare(baseline_id, candidate_id) | Report verified baseline and candidate metrics side by side |

Operation envelope: schema_version, project_id, job_id, operation_id, type, typed arguments, expected revision/version, dependency list, expected outputs, idempotency key and authorization scope. Results include status, created/modified artifact IDs, warnings, logs, test results, provenance and rollback reference.

### Proposed repository structure

```text
game-builder/
  README.md                    # Honest product capabilities and quick start
  docs/                        # Architecture, ADRs, requirements, threat model
  hosts/
    codex/                     # Host-specific plugin packaging and skills
    claude-code/
  core/
    schemas/                   # Shared JSON Schema and version migrations
    orchestrator/              # Plan, job DAG, retry and checkpoint management
    state/                     # Bible, assets, lineage, evidence
    validators/                # Gate profiles and results
  mcp-server/                  # Typed tools and capability discovery
  bridges/
    unreal/                    # Editor module and validated editor automation
    blender/
  adapters/
    assets/
    motion/
    voice/
    audio/
  tests/
    unit/
    contract/
    integration/
    benchmark/
  fixtures/                    # Small original or licensed test assets
  installers/                  # Install/upgrade/uninstall with consent
```

Recommended initial implementation: TypeScript/Node LTS for portable MCP and orchestration, JSON Schema for interoperable contracts, SQLite for local durable job state, Git for source/history, Python for Blender and supported Unreal editor tasks, C++/Blueprint for runtime gameplay or editor capabilities requiring them. Reassess this stack after the initial host/engine integration spike.

## 6. Development roadmap — evidence gates, no arbitrary deadline

| Phase | Builder deliverable | Gate to proceed |
|---|---|---|
| 0. Specification and feasibility | Requirements, architecture decisions, dependency/license inventory, verified versions and host/engine integration spikes | Both host packaging routes and a safe Unreal editor control path confirmed on user's actual environment |
| 1. Installable core | Shared MCP server, host wrappers, strict schemas, local state, plan → approval → action → validation → checkpoint | Both agents can initialize the same test project and use safe typed operations; evidence/rollback and automated tests pass |
| 2. World and asset pipeline | Canonical game bible, map/level graph, asset registry, import/assembly and editor bridge | Multiple connected scenes use stable world/asset IDs and validated geometry; incremental edits do not break unrelated areas |
| 3. Character and performance | Rigging/retargeting, locomotion, gestures, facial and voice adapters | A repeatable walk/turn/dialogue workflow passes measurable and human motion tests on compatible assets |
| 4. Cinematic and audio | Scene timeline, camera, speech, foley, ambience, combat effects, runtime event alignment | A playable scripted encounter has coherent performance and A/V synchronization |
| 5. Gameplay and consistency | Objectives, NPC behaviors, quest states, multiple chapters and prompt-driven revisions | Three connected scenes from original prompts preserve canon, player state and functionality across revisions |
| 6. Evaluation and release | Packaged builds, comparative benchmarks, installation docs, security and licensing review | Independent test results establish what builder can and cannot do; no misleading AAA claim |
| 7. Scale and production maturity | Large maps, better pipelines, more providers, expanded genres/engines, collaborative revisions | Project-scale performance, maintainability, production quality and robustness proved per capability |

### First implementation milestone (Phase 1)

Build the first version of the **plugin**, not a standalone story game. Implement only the shared MCP server, host-specific installation/skills, local state, typed Unreal connection and checkpoint/validation mechanism. Provide a synthetic fixture project for testing. In a controlled example:

1. Initialize the same original fixture project from each host.
2. Inspect the local environment and create an approved plan for a small scene.
3. Through typed commands, create/open a level, place known-good licensed test assets and save.
4. Validate existing assets, transforms, scene dependencies and engine status.
5. Save evidence and project revision; repeat without duplicate actors/assets.
6. Deliberately fail an invalid operation, demonstrate truthful error reporting, and roll back without harming approved content.

Acceptance: clean installs and uninstall paths documented; schemas and tests committed; no unrestricted tool execution; failures and cancellations handled; one genuine before/after evidence report. Do not pretend the integration passed if Unreal or either agent runtime cannot be exercised.

Only after this gate pass proceed to natural motion, audio and multi-scene abilities.

## 7. Benchmark and release policy

Use the same original benchmark prompts, starter assets, engine version, budget, machine and host model for baseline (agent without builder) and candidate (with builder). Record setup/time, number of human interventions, cost if measurable, build success, asset/rig/scene consistency, runtime frame times, automated defect counts and blind human review. Publish configuration and limitations. Compare on multiple prompts and runs, not one hand-picked clip.

Set thresholds before testing and tailor to project profile. Example targets for a benchmark (not guaranteed/validated results): all required scenes playable; zero unresolved critical build or progression errors; zero missing required assets or unapproved licensing; no unresolved canon conflicts; motion/audio timing thresholds defined against the project animation sampling rate; 60 fps target on a specified hardware/resolution profile if the user chooses that target. Evaluate average, percentile and worst cases. Human reviewers independently assess acting, natural movement, cinematics and responsiveness against a written rubric. AAA-caliber quality must be demonstrated by evidence across scenes; no marketing claim based only on image quality or an attractive screenshot.

## 8. Risks and safeguards

- **Unreliable outputs:** use known-good asset libraries and structured contracts, auto-checks, bounded recovery and honest failure reporting.
- **Tool and model changes:** pin versions; use adapters, capability probes and contract tests; no brittle UI-only automation as a core requirement.
- **Narrative drift:** persistent canon and dependency invalidation; user approves breaking changes.
- **Animation uncanny valley:** analyze rig, blend and contact evidence; independent human review; no assurance for arbitrary rigs or expressive actions.
- **IP, voices and private assets:** provenance, license and consent; keep assets local by default; never copy a commercial game's protected artwork or exact level layout; obtain consent before transfer.
- **Costs:** explicitly display provider pricing when verified, preview potentially billable jobs and implement user-defined cost/retry caps. Avoid hidden subscriptions.
- **Security:** allowlist actions; validate file paths and schemas; least-privilege bridge credentials; never expose arbitrary shell or network endpoints; sanitize imported/untrusted data; signed/pinned dependencies.
- **Hardware and scale:** separate editor and runtime performance; benchmark realistic target device; build job queue and capability limits.
- **Commercial viability:** compare workflow value and user adoption with existing tools; developer interviews and evidence before claiming market fit.

## 9. Initial decisions requiring confirmation or real environment inspection

1. Engine strategy: Unreal-first as proposed, with engine adapter abstraction.
2. First hardware/platform: Windows development and desktop build target; actual GPU/RAM, Unreal version and install status need inspection.
3. Privacy: local-first default; opt-in paid/cloud providers per project.
4. Scope of Phase 1: installable builder core with small fixture evidence only; later phases include all agreed advanced capabilities.
5. Business model, final product name and license: deferred rather than assumed.

## 10. Verified reference starting points

Official technical documentation establishes that the underlying host and editor capabilities exist, not that this proposed full builder has been built or proven. Verify details against pinned versions during development.

- OpenAI plugin architecture and skill workflows: https://developers.openai.com/plugins/concepts/plugins
- Claude Code extension overview: https://code.claude.com/docs/en/features-overview
- Unreal Editor Python automation: https://dev.epicgames.com/documentation/en-us/unreal-engine/scripting-the-unreal-editor-using-python
- Unreal automation testing: https://dev.epicgames.com/documentation/unreal-engine/automation-test-framework-in-unreal-engine
- Unreal animation notifies: https://dev.epicgames.com/documentation/en-us/unreal-engine/animation-notifies-in-unreal-engine
- Unreal sound spatialization: https://dev.epicgames.com/documentation/unreal-engine/spatialization-overview-in-unreal-engine
- MetaHuman audio-driven animation: https://dev.epicgames.com/documentation/metahuman/audio-driven-animation
- REA inspiration only (separate project, not a dependency): https://github.com/morluto/rea

**Immediate next action:** confirm the initial target assumptions and run the Phase 0 integration spike before building unrelated advanced modules. Then implement and verify the first installable core. The full architecture remains the product target.
