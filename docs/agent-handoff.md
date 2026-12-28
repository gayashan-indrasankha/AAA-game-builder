# Start or resume AAA Game Builder with any coding agent

## Source of truth

This repository is the persistent project context. No previous chat transcript or particular model is required. The objective is an installable reusable game-production builder for Codex and Claude Code, not a standalone game. Preserve the entire approved AAA ambition; enforce phase gates and evidence.

## First-time Windows setup

1. Install Git for Windows from https://git-scm.com/download/win and configure Git authentication using the supported credential flow. Never paste credentials into repository files.
2. In PowerShell, confirm `D:\` exists and the intended destination does not already contain unrelated files. Clone:

```powershell
git clone https://github.com/gayashan-indrasankha/AAA-game-builder.git "D:\AAA-game-builder"
Set-Location "D:\AAA-game-builder"
git remote -v
git status
```

3. Install or open the host you intend to use using the current official instructions: [Codex CLI](https://learn.chatgpt.com/docs/codex/cli), [Codex Windows](https://learn.chatgpt.com/docs/windows/windows-sandbox), [Claude Code](https://code.claude.com/docs/en/setup). Sign in in its own supported flow. Both hosts are required for the Phase 0 integration gate, but only one is needed for an individual development session.
4. Inspect existing dependencies before installing more. Review and run the read-only inventory script in PowerShell:

```powershell
.\scripts\phase0-doctor.ps1
```

If the shell blocks scripts, follow your organization's execution policy; do not bypass managed restrictions. The doctor checks Epic launcher installation records and item manifests, Unreal registry entries, standard installation locations, and a bounded directory scan on mounted drives. The default search finds standard `UE_*` installation folders within two directory levels. For deeper or custom-named installations, pass `-UnrealRoot` with the engine installation root or increase `-UnrealScanDepth` (maximum five). The JSON report contains machine specifications and detected executable paths; review/share it privately. Inventory establishes the installed version from real files. Editor integration requires the separate disposable fixture tests.

5. Assess missing tools; install only approved dependencies using official distributions: [Node.js](https://nodejs.org/en/download), [Python](https://www.python.org/downloads/windows/), [Unreal Engine](https://dev.epicgames.com/documentation/en-us/unreal-engine/install-unreal-engine), [Blender](https://www.blender.org/download/). Visual Studio/C++ workload requirements depend on the chosen Unreal version and bridge implementation. Do not pin versions or declare compatibility until tested. Do not install paid or cloud providers without consent.
6. Open the local checkout in the selected coding agent. Alternatively, open PowerShell in the checkout and start `codex` or `claude` when that CLI is installed. Paste the resume prompt below.

## Switch hosts or models

Before switching, finish a coherent checkpoint or preserve unfinished work on a named branch. Review changes, run relevant tests, update `docs/status.md` with the actual outcomes, blockers, next task and reason for decisions; commit and push only reviewed, in-scope files to the agreed branch. Keep unpublished private settings and evidence out of public Git.

On the next host, use the *same* checkout (or clone/check out the correct branch elsewhere). Inspect `git status --short --branch`, `git log -5 --oneline`, and remote configuration. If clean and tracking the correct upstream, sync with `git pull --ff-only`; do not reset, force push, overwrite an existing checkout, or silently switch a dirty branch. Re-read the docs and resume prompt. The Git repository, not host-specific conversation memory, carries project decisions.

For development model or role changes, apply [model routing](model-routing-policy.md) and record the following continuation state before switching:

- Branch, checkpoint commit (or an exact description of preserved uncommitted paths), and current phase criterion.
- Assigned scope, acceptance tests, completed actions, test results and remaining defect or blocker.
- Why the current tier was insufficient, selected next role/model/effort, and the one next action.
- Outstanding owner approvals and dependency or file ownership constraints.

In the same Codex client, resume the exact thread or session where possible. Session IDs and usage data remain local. If moving hosts, open the recorded checkout and use the resume prompt with the checkpoint information. Do not assume another host can read a Codex session. Close or stop prior writers before the new session starts modifying the same files.

## Copy-paste resume prompt

> You are continuing the AAA Game Builder project, not starting a new project or building one game. Inspect current branch, status and recent commits. Read AGENTS.md, CLAUDE.md, README.md, docs/product-vision.md, docs/AAA-AI-Game-Builder-Blueprint-v0.1.md, docs/decisions.md, docs/roadmap.md, docs/quality-and-evaluation.md, docs/windows-setup.md, docs/status.md and this handoff guide. Use these and actual repository code/tests as the source of truth. State the latest verified phase and the first unmet exit criterion. Continue the next unblocked task without duplicating completed work. If Phase 0 is not passed, collect workstation inventory and exercise the real host/editor integration on a disposable original fixture before advancing. Never fabricate test evidence, install software, upload private assets, or spend money without appropriate authorization. Implement and test the smallest coherent change, record decisions, observed test results, blockers, and exact next step in docs/status.md, then commit reviewed changes and sync the agreed branch. Keep the full product vision; a fixture only proves capability. Ask me only where an actual material decision or permission is required.

## Current capability and gate

Phase 0 authenticated editor/host feasibility and Phase 1 installable core passed for the tested Windows workstation, UE 5.9.0 and Blender 5.3.0 scope. Local v0.1.8 is the verified distribution and v0.1.7 is retained for recovery. Phase 2 schema-8 canonical layout source and native-host acceptance passed, including actual three-map realization, measured endpoint detection and correction, durable job interruption, cancellation, rollback, scoped evidence and both native reinstall lifecycles. Review `docs/status.md`, `docs/phase2-world-layout.md` and `docs/capability-matrix.md`. Phase 2 remains open. Resume the next milestone: verify an actual supported UE 5.9.0 runtime level-link mechanism on the approved canonical connection, define a typed owner-reviewed runtime link and playable route contract, and exercise collision/navigation, traversal, scale and independent area preservation in a real disposable runtime fixture. Incremental realization into existing maps and broader asset/material operations remain explicitly gated.

Runtime-link source work is now in progress. Read [Phase 2 runtime links](phase2-runtime-links.md) and the latest status first. The actual schema-9 fixture has published its persistent route and passed a complete native PIE bidirectional traversal and collision/navigation baseline; actual controlled obstruction blocked the downstream job. Reuse the private `runtime-link-fixture.json` on the completed original disposable project. The actual quality-only gate passed, including owner-approved correction, real runtime revalidation, rollback, reversal and independent evidence preservation. Run `node tests/integration/runtime-link-gates.mjs "<same workspace>" --recovery-only` next, followed by focused regressions. Build v0.1.9 after source acceptance and exercise native Codex and Claude Code package lifecycle. The strongest verified distributable remains v0.1.8.

## Host instructions

Codex discovers root AGENTS.md in project context ([official guide](https://learn.chatgpt.com/docs/agent-configuration/agents-md)); Claude Code supports project CLAUDE.md and, in supported versions, AGENTS.md ([official guide](https://code.claude.com/docs/en/memory)). Our CLAUDE.md points to the canonical AGENTS.md and docs, so instructions are not duplicated. Other coding agents may require the explicit resume prompt. This does not guarantee feature parity or model access across hosts.

For Codex, `.codex/config.toml` and `.codex/agents/*.toml` provide native project defaults and role definitions in trusted projects. See [agent architecture](multi-agent-architecture.md) for client-specific evidence and [usage management](usage-management.md) for preflight checks. Claude Code follows the same routing responsibilities via AGENTS.md, with its own verified models and supported mechanisms.
