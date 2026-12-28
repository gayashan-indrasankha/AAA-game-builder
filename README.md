# AAA Game Builder

**Status: Phase 0 and Phase 1 passed for the verified Windows workstation and Unreal 5.9.0 scope. Phase 2 canonical world layout and managed-level realization passed source and native Codex / Claude Code acceptance. Local v0.1.8 is the verified development distribution. Phase 2 remains open for runtime level linking and playable routes.**

AAA Game Builder is a reusable AI game-production extension for **Codex and Claude Code**. The goal is to turn an original game idea, story, or incremental natural-language direction into a coherent, editable, playable game through a persistent production pipeline. The builder—not a particular game or demo—is the product.

The long-term goal is AAA-caliber game production, including consistent story and world design, natural skeletal and facial animation, expressive dialogue, synchronized contextual audio, cinematic scenes, interactive gameplay, and evidence-based iterative quality improvement. AAA quality is a target to prove, not a guaranteed capability.

## Project principles

- Extend existing coding agents with specialized game-production knowledge, real tools, persistent state, and validation; do not build a new foundation model.
- Use an Unreal-first production bridge with an extensible engine adapter architecture.
- Preserve world, character, voice, and story canon across prompts and chapters.
- Produce editable runtime game projects, not just videos or static concept art.
- Make quality and consistency verifiable; report failures honestly and repair within approved limits.
- Use original, owned, or properly licensed assets. Keep local work local unless external providers are explicitly approved.
- Develop step by step against evidence gates rather than an arbitrary deadline.

## Documentation

| Document | Purpose |
|---|---|
| [Product vision and founder requirements](docs/product-vision.md) | Original idea, problem, user experience and hard requirements |
| [Master blueprint v0.1](docs/AAA-AI-Game-Builder-Blueprint-v0.1.md) | Full existing architecture, requirements and technical contracts |
| [Decision register](docs/decisions.md) | Agreed directions, proposed implementation choices and open decisions |
| [Development roadmap](docs/roadmap.md) | Ordered implementation phases and immediate feasibility tasks |
| [Quality and evaluation](docs/quality-and-evaluation.md) | Natural movement, cinematic/audio and full-game acceptance strategy |
| [Windows local setup](docs/windows-setup.md) | Clone and work from the requested D: drive |
| [Phase 0 host feasibility](docs/phase0-host-feasibility.md) | Observed versions and proposed disposable editor/host test |
| [Authenticated bridge validation](docs/phase0-bridge-validation.md) | Verified Phase 0 host, authentication, mutation and rollback tests |
| [Initial Phase 1 core](docs/phase1-core.md) | Shared server, project identity, persistent canon and proposal workflow |
| [Phase 1 production planning](docs/phase1-production.md) | Owner-approved plans, job graph, execution scope, recovery and evidence |
| [Phase 1 plugin packaging](docs/phase1-packaging.md) | Local package build, installation, project binding, lifecycle and validation |
| [Authorized Unreal project operations](docs/phase1-unreal.md) | Registered project grants, staged managed level/actor operations, checkpoints and recovery |
| [Durable Unreal production executors](docs/phase1-external-production.md) | Plan-bound editor jobs, transaction fences, durable recovery and dependency evidence |
| [Authorized asset registry](docs/phase1-assets.md) | Owner provenance, local mesh fingerprints, direct placement and recovery checkpoint |
| [Durable asset-aware production](docs/phase1-asset-production.md) | Approved asset contracts, shared dependency reconciliation, registered mesh production and verification |
| [Immutable asset version evolution](docs/phase1-asset-versions.md) | Owner review and activation, historical versions, exact-version scene upgrade and migration |
| [Validated local OBJ import](docs/phase1-obj-import.md) | Strict source contract, real importer, immutable publication and recovery |
| [Local Blender asset production](docs/phase1-blender.md) | Pinned original geometry profile, editable sources, plan-bound review and verified Unreal import |
| [Structured quality validation](docs/phase1-quality.md) | Versioned thresholds, actual measurement, dependency gates and bounded approved correction |
| [Capability matrix and Phase 1 audit](docs/capability-matrix.md) | Verified capabilities and remaining acceptance gates |
| [Phase 2 world layout milestone](docs/phase2-world-layout.md) | Canonical spatial graph, managed level realization, measured spatial quality and acceptance evidence |
| [Phase 2 runtime link milestone](docs/phase2-runtime-links.md) | Native PIE level linking, navigation and collision contracts, actual runtime evidence and remaining acceptance gates |
| [Cross-agent handoff and complete setup](docs/agent-handoff.md) | Setup, diagnostic inventory, Git workflow and reusable resume prompt |
| [Adaptive engineering agents](docs/multi-agent-architecture.md) | Development roles, native Codex configuration and validation |
| [Routing policy](docs/model-routing-policy.md) | Task classification, escalation, model availability and fallback |
| [Subscription usage](docs/usage-management.md) | Standard-speed, sequential work and actual usage probes |
| [Project status](docs/status.md) | Current progress and evidence log |

Coding agents must read [AGENTS.md](AGENTS.md) and the linked documentation before implementing. Claude Code also has [CLAUDE.md](CLAUDE.md).

## Local development (Windows)

In PowerShell, with Git installed and D: available:

```powershell
git clone https://github.com/gayashan-indrasankha/AAA-game-builder.git "D:\AAA-game-builder"
Set-Location "D:\AAA-game-builder"
git remote -v
git status
```

Use a fresh destination; do not clone over an existing project. The current hosted workspace cannot directly create a folder on the user's Windows D: drive.

## Next step

Follow the [setup and handoff guide](docs/agent-handoff.md) and the current [project status](docs/status.md). Verified local v0.1.8 packages include the shared server, persistent Game Bible, dependency-aware production, authenticated managed Unreal editing, owner-registered immutable static mesh versions, constrained OBJ import, bounded original Blender generation and structured quality inspection with approved transform correction. The [Phase 1 audit](docs/capability-matrix.md) records the passed core gate. [Canonical world layout and managed-level realization](docs/phase2-world-layout.md) adds owner-reviewed spatial geography, real level assembly, measured connection endpoints and scoped repairs. The next Phase 2 milestone verifies actual runtime level linking, collision/navigation and a connected playable route.

Project name, public distribution terms and business model remain open. No software license has yet been selected.
