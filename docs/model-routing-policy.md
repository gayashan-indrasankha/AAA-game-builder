# Adaptive model routing policy

The development orchestrator chooses work based on complexity, risk, architectural impact, previous attempts, and available usage. Start with a local repository and phase-gate inspection. Confirm the preferred model and reasoning level are selectable in the active client. The names below describe the desired configuration for an entitled host.

| Tier or role | Preferred model ID | Effort | When to use |
|---|---|---|---|
| Main orchestrator, direct | `gpt-6.2-sol` | `high` | Coordination, simple work, integration, final review and checkpointing |
| `setup_maintenance` | `gpt-6.2-sol` | `medium` | Bounded maintenance, docs, setup, routine coding |
| `development_engineer` | `gpt-6.2-sol` | `high` | Substantial implementation, plugin integration, refactoring and tests |
| `advanced_debugging` | `gpt-6.3-astra` | `medium` | Difficult reproducible cross-system failures or performance investigations |
| `principal_architecture` | `gpt-6.3-astra` | `xhigh` | Critical architectural/security decisions, advanced animation, audio/cinematic and Unreal/MCP boundaries, or unresolved high-impact engineering problems |

## Routing procedure

1. Define the task, phase, acceptance evidence, dependencies, touched paths, permissions and risk. Clarify material owner decisions before execution.
2. Classify complexity as routine, substantial, difficult, or critical using the table. Assess whether delegation will save the main thread substantial investigation or provide needed specialist evidence. For clear routine work, execute directly. For substantial work, first consider doing it directly or assigning one development agent an isolated implementation. For difficult or critical work, use the relevant specialist only when existing evidence explains why the lower tier is insufficient.
3. Estimate relative effort and usage qualitatively from task size, context, tools, iterations, and test duration. Consider actual account limits where available. Every additional agent has its own model and tool work. Prefer sequential execution at standard speed and avoid unnecessary duplicate context and reviews.
4. Delegate only a bounded task, with relevant requirement/ADR IDs, permitted file paths, read/write scope, known evidence, stopping condition, tests and concise return format. Avoid full-context forks when a short brief suffices. Do not start agents with overlapping writes. The main orchestrator retains review, merge, commit and push responsibilities.
5. Validate each result using focused real tests. Close the agent before starting its replacement. If a first attempt fails, reproduce and identify a specific change to the approach before retrying. After one purposeful retry of the same failure, escalate or report the blocker. Repeated invalid calls, unavailable models, expired auth, or exhausted budget are reasons to stop that route. Critical security or destructive actions require the applicable owner approval.
6. Escalate difficult integration defects to advanced debugging with the reproduction and failed approaches. Escalate to principal architecture for high-impact design choices, risks, or an evidenced failure beyond the debugging tier. Use `xhigh` only where the significance and depth justify it. Once resolved, return implementation and validation to the routine tier. Record any material architectural choice in the decision register.

The routing policy is an instruction-driven workflow. Model selection for configured native agents and host concurrency controls are provided by Codex. Complexity, risk, escalation, and budget judgments are made by the orchestrator. They are not a deterministic scheduler or cost prediction service.

## Model or client unavailable

- Check the active client's model picker or official model catalog. A model ID valid in OpenAI documentation or another client may be unavailable with the current authentication and entitlement.
- On the tested Windows workstation, `codex.exe` selects the desktop-bundled client with the preferred Sol/Astra catalog, while `codex` in PowerShell selects the older npm CLI. Confirm their versions and available catalog before selecting a client; do not make global PATH or configuration changes merely to route this project's work.
- If the requested role is unavailable, keep the role and its scope in the plan. Use the lowest capable selectable model with an available effort, execute directly in the parent, or move to a host where the requested role is available. For critical work that requires the unavailable tier, checkpoint and report the blocker. Do not silently substitute an inaccessible model or keep retrying it.
- For a Codex client accepting CLI options, select an available model and effort for a new session with `codex -m <model-id> -c 'model_reasoning_effort="medium"'`. Resume the exact existing session with `codex resume <session-id> -m <model-id> -c 'model_reasoning_effort="medium"'`, using the actual ID and supported effort. The desktop model picker can also be used where available. Preserve the handoff state specified in [agent handoff](agent-handoff.md). Custom role files fix their preferred model, so a root model override alone cannot make an inaccessible native custom role available. In that case execute the role's task directly or use an available built-in role with inherited settings and its explicit scope.
- Claude Code and other hosts apply the same classification, file ownership, review and escalation policy using their own supported models and delegation features. If project-level subagents are unavailable, the main agent can perform the work or preserve a manual handoff. Never assume the Codex model IDs work in another provider.

Official references: [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [model selection](https://developers.openai.com/api/docs/guides/model-selection), [CLI command reference](https://learn.chatgpt.com/docs/cli/reference).
