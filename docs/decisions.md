# Architecture decision register

Date initialized: 2026-12-20. Status vocabulary: **Agreed** = direction established in the project conversation; **Proposed** = engineering recommendation requiring verification/approval as appropriate; **Open** = not decided. Record revisions; never silently rewrite historical decisions.

| ID | Status | Decision | Rationale / evidence to obtain |
|---|---|---|---|
| ADR-001 | Agreed | The product is a reusable game-production builder plugin, not a standalone game. | Founder explicitly clarified scene outputs are tests, not the product. |
| ADR-002 | Agreed | AAA-caliber ambition includes natural movement, facial acting, story, cinemas, voice, audio, gameplay and consistency. | Keep quality as an explicit target with independently measured evidence. |
| ADR-003 | Agreed | Build for Codex and Claude Code; specialize existing agents. | No need to train a new LLM; real tools and workflows must supplement instructions. |
| ADR-004 | Agreed | Maintain shared GitHub repository as source of truth for plans, decisions, implementation and evidence. | Repo: gayashan-indrasankha/AAA-game-builder; requested Windows checkout D:\AAA-game-builder. |
| ADR-005 | Agreed | No arbitrary 30-day deadline; develop step by step. | Advance against phase gates, not calendar promises. |
| ADR-006 | Agreed | Establish global world/map and story canon before detailed scene production. | Plan first, then implement geometry and linked scenes iteratively to avoid excessive upfront work. |
| ADR-007 | Proposed | Unreal-first, adapter abstraction for future engines. | Suits target 3D runtime workflows; verify actual editor and supported engine versions before pinning. |
| ADR-008 | Proposed | One core with thin host-specific plugins, skills and MCP tools. | Reduce duplicated logic and enforce consistent typed contracts. Verify installation and tool protocol on actual hosts. |
| ADR-009 | Proposed | TypeScript/Node LTS core, JSON Schema, SQLite durable state and Git-friendly manifests. | Portable orchestration and replayable state; confirm during Phase 0. |
| ADR-010 | Proposed | Unreal Editor bridge via supported Python/commandlets and C++/Blueprint where needed; Blender and provider adapters. | Separate editor production from runtime gameplay. Pin verified dependencies. |
| ADR-011 | Proposed | Persistent game bible, typed job dependency graph and versioned checkpoints. | Prevent drift, manage idempotency, revalidate changed dependencies and support rollback. |
| ADR-012 | Proposed | Shared scene clock and event-based audio/animation pipeline. | Align body, face, dialogue, camera, foley and runtime events; test timing. |
| ADR-013 | Proposed | Natural motion integrates real clips, retargeting, blend/state systems, IK, collision checks and optional generation/capture. | Prompt wording alone cannot make arbitrary models or animations natural. |
| ADR-014 | Proposed | Evidence-based quality gates, bounded automated correction and independent artistic review. | No fake tests, no claim of guaranteed AAA quality before validation. |
| ADR-015 | Proposed | Local-first production, explicit opt-in for cloud providers and billable jobs. | Privacy, cost control, source ownership and licensing. |
| ADR-016 | Proposed | Windows-first local development and desktop build target. | Founder requested D drive. Actual hardware, operating environment, GPU, installed Unreal and tool versions still require inspection. |
| ADR-017 | Agreed | Begin with the installable core following a feasibility spike; exercise it on small fixtures. | Do not confuse benchmark output with the builder product; expand through motion, audio, world and gameplay phases. |
| ADR-018 | Open | Final name, software license, pricing, distribution, supported genre/engine/platform expansion. | Developer should not select release terms or publish binaries without owner's decision. |
| ADR-019 | Agreed | Use native project-scoped Codex development roles and a portable adaptive routing policy, with sequential delegation by default and at most two subagents. | Owner requested Sol and Astra tiers, standard speed and ChatGPT Plus optimization. Client entitlement and usage must be measured; preserve manual continuation when a role is unavailable. |
| ADR-020 | Proposed | Evaluate Unreal 5.9 native MCP and Python Toolset Registry as editor adapter mechanisms behind the builder-owned authenticated control boundary. | Existing 5.9.0 installation, fixed-script Python inspection, raw native MCP handshake, and original typed read-only Python toolset call verified. Native MCP is experimental, does not authenticate clients, and advertises additional built-in tools even with aggregate toolsets disabled. Compare a fixed-script or custom editor bridge before pinning the production integration. |
| ADR-021 | Agreed | Phase 0 uses the pinned Node MCP SDK, local SQLite journal and fixed Unreal commandlet with authenticated per-invocation IPC. | Implements approved scope, project grant, revision, bounded reversible material mutation and recovery. Both actual hosts completed the same local read-only tool call; official SDK tests exercised the write/rollback contract. Native aggregate MCP remains isolated. Generalize and test production project support in Phase 1. |
| ADR-022 | Proposed | Begin reusable Phase 1 with local project grants and versioned SQLite Game Bible, strict typed stable IDs/references, proposal-only agent mutation and explicit local approval. | Implements approved canon continuity and project ownership direction. Uses the same MCP server and SDK across both hosts. Preserve accepted history and reject stale revisions, invalid references, cycles and removals. Migration, production jobs and richer revisions remain open. |
| ADR-023 | Proposed | Store owner-approved versioned production plans and job journals in the existing project SQLite database; use explicit independent job grants, fixed executor capabilities/scopes, dependency fingerprints, leased fenced attempts and transactional validation/publication. | Reuses the approved canon and local authority boundary. Bible approval invalidates dependent work atomically, preserving verifiably unchanged artifacts for an approved rebase. First real executor is a pure local canon snapshot; controlled test executors remain outside the production registry. Externally mutating adapters require their own recovery/checkpoint contract before registration. |
| ADR-024 | Proposed | Build versioned local marketplace packages with one pinned, copied runtime and job workflow skill. Claude Code binds its native plugin MCP to its host-provided exact project directory. Codex uses a native setup MCP and a trusted project-specific configuration pointing to the packaged runtime. | The portable Codex manifest cannot express a project CWD and the installed host initialized the setup server without the game root. Explicit project binding preserves grant scope. Keep the project database and credentials outside every marketplace and plugin cache. Archive hashes and per-file inventories support offline verification. See Phase 1 packaging evidence. |
| ADR-025 | Proposed | For bounded trusted content-only Unreal projects, stage typed operations in a project copy using authenticated commandlets, independently reopen candidate maps, durably record verified before/after manifests and publish only authorized managed packages under a cooperative project lock. | Exact staged candidate hashes permit known partial-publication recovery; unknown writes and uncertain editor lifetime block all mutations. Keep owner grant and editor revision separate from the Bible/job journal. Mutating external job executors require an additional adapter-specific attempt/approval/publication fence, recovery and dependency invalidation. See Phase 1 Unreal evidence. |

### ADR-019 implementation, 2026-12-21

The development infrastructure uses trusted project TOML and repository instructions. Native roles hold preferred model, effort and scope, and the orchestrator decides when to use them. An external autonomous router, separate API account, background service, or usage estimator would add cost, credentials and state, so the current implementation uses the existing host. The configuration has a session concurrency cap and a depth limit; the team policy enforces sequential work and file ownership. These settings affect engineering sessions only. The builder's host/editor feasibility and runtime architecture continue to follow ADR-007 through ADR-017. Dependencies, validation evidence, availability differences, and fallback are recorded in [agent architecture](multi-agent-architecture.md) and [status](status.md).

## Change procedure

For any material decision create or amend a record with ID, date, status, context, choice, alternatives, consequences, dependencies, evidence, and owner confirmation if needed. Keep changes in version control. Update affected requirements, architecture and tests, and record the change in status.md.

Do not copy protected assets, proprietary UI or exact existing games. Reference third-party capabilities and use compatible licensed tools; verify current documentation and provider terms at implementation time.

## Current unresolved decisions

- Exact Unreal, Node, plugin/MCP SDK versions and support matrix.
- Real workstation hardware, editor automation permissions, packaging and runtime prerequisites.
- Which animation, face, voice, model and audio providers meet quality, cost, privacy, and licensing needs.
- Quantified quality thresholds and benchmark hardware/resolution, plus independent reviewer process.
- Project name, licensing and distribution/commercial terms.
