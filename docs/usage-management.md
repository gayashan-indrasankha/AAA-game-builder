# ChatGPT subscription usage management

The approved budget is the existing ChatGPT Plus subscription. Use ChatGPT authentication and standard speed (`service_tier = "default"` in this project's Codex configuration). Never activate paid API billing, buy credits, change plans or bypass limits.

## Operating rules

- Execute straightforward work in the main session. Delegate only when the specialization, independently required evidence or separation of context is worth the additional inference.
- One active subagent is the normal workflow. A second is reserved for genuinely independent work. Close completed work before spawning a replacement. Avoid redundant reviews, full-context duplication and unnecessary expensive effort. Use the [routing policy](model-routing-policy.md) for escalation and de-escalation.
- Use focused reproducible tests. Stop after a bounded failed attempt and one evidence-driven retry of the same failure. Checkpoint long-running tasks at coherent milestones and before known limits.
- Inspect actual usage and availability at the start of work and before escalation where supported. If usage is unavailable, treat it as unknown, keep tasks small, and checkpoint conservatively. Do not infer remaining quota from token counts or API token prices. Plus consumption and API billing are distinct.
- On a limit warning or an exhausted applicable window, record a coherent checkpoint, finish safe local work if possible, and stop further model jobs that would exceed the limit. Resume after the legitimate reset or via the owner's available and authorized model selection. Do not attempt alternate credentials or providers to bypass restrictions.

## Supported observation

The desktop-bundled Codex 0.179.0-alpha.5.1 and older standalone CLI 0.149.0 expose `login status`, `debug models`, and the local app-server methods `model/list`, `config/read`, and `account/rateLimits/read`. The latter returned actual usage window metadata through both executables. The app-server interface may change; verify against the installed CLI on upgrade. The desktop can also expose account usage and model availability in its own UI. Use only observation or read-only queries.

From the checkout, run:

```powershell
codex.exe --version
codex.exe login status
python scripts/check-codex-routing.py --live
```

The script displays the applicable rate-limit windows when returned by the server, including its reported usage percentage, duration and reset timestamp, and reports when unavailable. A percentage represents that returned window only. It does not establish model-specific entitlement or a dollar amount. Treat raw account responses, session IDs, paths, and logs as private. Record only test outcomes and limitations in public Git.

Official references: [Codex usage and pricing](https://learn.chatgpt.com/docs/pricing), [App Server account and rate limits](https://learn.chatgpt.com/docs/app-server#accounts-and-authentication).
