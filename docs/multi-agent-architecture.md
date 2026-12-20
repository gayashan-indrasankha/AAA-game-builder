# Development agent architecture

This infrastructure coordinates engineering of the AAA Game Builder across sessions. Product implementation and runtime integrations remain governed by the existing phase gates.

```mermaid
flowchart TD
    A[Main orchestrator] --> B[Assess task and available models]
    B --> C[Direct work]
    B --> D[Setup or development agent]
    B --> E[Advanced debugging agent]
    B --> F[Principal architecture agent]
    C --> G[Review and verify]
    D --> G
    E --> G
    F --> G
    G --> H[Checkpoint and resume roadmap]
```

## Native Codex configuration

| File | Purpose |
|---|---|
| `.codex/config.toml` | Preferred orchestrator model, high effort, standard service tier, maximum two subagents, depth one |
| `.codex/agents/setup_maintenance.toml` | Agent 01 |
| `.codex/agents/development_engineer.toml` | Agent 02 |
| `.codex/agents/advanced_debugging.toml` | Agent 03 |
| `.codex/agents/principal_architecture.toml` | Agent 04 |
| `AGENTS.md` | Automatically discovered repository policy and links for the main orchestrator |

Codex loads project settings for trusted projects. Each standalone custom agent file specifies its name, description, instructions, model and reasoning effort. The root session is the orchestrator. These definitions inherit the parent sandbox, approvals, provider and MCP permissions. The role instructions bound file ownership and prevent independent commits and pushes. Assign read-only analysis where possible and keep all writes under one orchestrator's ownership. For a second simultaneous subagent, use isolated disjoint paths or a separate reviewed worktree and never share a writable game project or editor fixture.

Both installed CLI executables accept the legacy `agents.max_threads` key, resolve it to `max_concurrent_threads_per_session`, and accept `max_depth`. The host cap applies to a root session, so the operator must also coordinate any simultaneous independent sessions. The policy defaults to one active subagent and forbids nested delegation. The effective configuration verified the cap and depth limit. A bounded desktop test temporarily lowered the cap to one and attempted a second spawn immediately after starting the first. The second was rejected with `agent thread limit reached`; the first completed successfully. A previous probe accepted a second spawn after the first completed. The runtime rejection therefore has evidence for overlapping active work at the lower cap, with the project cap of two confirmed by configuration. The exact two-agent boundary and nested-spawn rejection have not been exercised live. Retain explicit orchestration limits.

## Client availability and validation

See [status](status.md) for dated observed tests. This workstation has two separate CLI executables on PATH. The desktop-bundled `codex.exe` (0.179.0-alpha.5.1) exposed both `gpt-6.2-sol` and `gpt-6.3-astra`, with all requested efforts, and successfully executed all four native roles. The session metadata matched each role's configured model and effort. The older npm `codex` (0.149.0) reported a different accessible catalog with `gpt-5.6-luna` selectable. Its attempted Sol turn failed with `model_not_in_accessible_catalog`. Use the desktop-bundled executable for these preferred roles on this workstation. The standalone CLI fallback was exercised using its selectable Luna model, a built-in worker, and exact session resume. Verify the active executable's version and catalog again after an update or login change.

The supported manual fallback preserves the exact scope, current Git revision, tests and next action in the repository. The official CLI can also resume a named session or exact ID. Native role discovery is tested separately from actual model execution. The desktop's explicit subagent spawn interface is separate from CLI native custom role loading. A result from one client does not establish the settings or capabilities of another.

Run `python scripts/check-codex-routing.py` to verify the checked-in role configuration. Add `--live` for a read-only local app-server query of effective configuration, selectable models, and rate limits. It prefers the `codex.exe` executable on PATH; pass `--codex` with the intended executable to check a different installation. This probe performs no model turn, does not modify project trust, and only displays selected non-secret fields. Keep any account usage output private. See [usage management](usage-management.md) and the [routing policy](model-routing-policy.md) for the supported fallback procedure.

References: [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference), [App Server](https://learn.chatgpt.com/docs/app-server).
