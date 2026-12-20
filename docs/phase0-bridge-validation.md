# Authenticated editor bridge feasibility

This experiment uses the installed Unreal Engine 5.9.0 build 61469031, the existing Node 24 runtime, one local MCP server, and a disposable original project. The single supported mutation changes the two-sided rendering property of a real Unreal Material. The editor saves the package and a later commandlet independently reopens it. The experiment is the evidence gate for the reusable builder, not a production asset workflow.

## Local setup and reproduction

The dependency installation is repository-scoped and pinned by `package-lock.json`. No system tool, engine or account is installed or upgraded. On Windows, from the checkout:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
node scripts/phase0-fixture.mjs --unreal-root '<verified Unreal installation root>' --write
```

The second command creates a new ignored `.phase0-local/bridge-<uuid>` directory, generates a local authorization grant and initializes a real material package at revision zero through the fixed Unreal commandlet script. `--write` is the local operator's explicit grant for this reversible fixture action and its rollback; omitting it gives read-only MCP authority. Copy the private grant path from its output. The fixture path, journal, runtime request envelopes, editor logs and session event streams remain excluded from Git.

```powershell
node tests/integration/phase0-bridge.mjs --grant '<private grant>'
node tests/integration/phase0-worker-auth.mjs --grant '<private grant>'
```

Run each test once against its intended fixture state. `phase0-bridge.mjs` expects revision zero and restores the original property at revision four. `phase0-worker-auth.mjs` expects a false material property and may further advance the revision. Both exercise the installed editor, not a mock.

### Actual host connection

Use the same `mcp-server/phase0-server.mjs` entry point in both hosts. For the read-only host smoke tests, use `--read-only` as an additional launch restriction. The operator selects the local grant; the agent supplies only the matching project UUID.

Codex accepts a local `mcp_servers` configuration with the absolute Node executable, absolute server entry point and the arguments `--grant <private grant> --read-only`. Set `tool_timeout_sec` to 180 or higher for cold commandlet startup. The specific workstation test used the desktop-bundled `codex.exe`, ChatGPT sign-in, Sol/medium, an ephemeral read-only session, no user config or plugins, and the per-session configuration override. The existing global agent infrastructure was preserved.

Claude Code accepts the corresponding local STDIO declaration in session `--mcp-config` JSON. Test with `--strict-mcp-config`, no built-in tools, only `mcp__aaa_builder__project_inspect` allowed, `dontAsk` permission mode, first-party Claude authentication and an ephemeral Haiku session. Do not use API credentials for this test. Ask the host to call the inspect tool with the project UUID and return its actual revision, property and engine version.

Both host event streams were observed to contain a successful real `project_inspect` MCP call, with identical fixture revision 4, `twoSided: false`, engine `5.9.0-61469031+++UE5+Release-5.9`, and capabilities restricted to `inspect`. This verifies local host discovery and read-only tool use. Mutations and failure cases were exercised via the same MCP server with the official SDK client. Host-specific distributable packaging, approvals, and asynchronous jobs are Phase 1 work.

A later cross-host write test also passed with the owner-authorized fixture write grant. The first noninteractive Codex write attempt was cancelled by the host because interactive approval was unavailable. The supported per-session `enabled_tools=["editor_set_material_two_sided"]` and per-tool `approval_mode="approve"` settings authorized exactly that reversible tool (no global permission change). The retry with the same operation ID returned the actual saved edit at revision 9, true, and its checkpoint. Claude Code's session permitted only `mcp__aaa_builder__project_rollback`; it used the checkpoint at revision 9 and returned the actual saved restoration at revision 10, false. This proves a cross-host mutation and rollback, including the host approval boundary. General production approvals remain Phase 1 work.

## Scope and trust boundaries

```mermaid
flowchart LR
    H[Codex or Claude Code] -->|STDIO, typed tools| M[Shared MCP server]
    M -->|Project grant, revision, operation ID| S[Durable local SQLite journal]
    M -->|HMAC request, fixed commandlet| U[Unreal Editor worker]
    U -->|HMAC result| M
    U --> A[Authorized fixture material]
```

- Local operator creates the fixture grant independent of the host/model. The grant is bound to one canonical project, its descriptor digest, verified editor build and capability list. No MCP input can choose paths, executable, command arguments or arbitrary Python. All three tools use strict input schemas; write/rollback capabilities and project UUID are checked in the server. External API calls, purchases, deletes, shell execution and arbitrary scripts have no registered tool.
- Editor process receives a single invocation-specific 256-bit secret in its filtered environment, and a signed JSON envelope in a unique private directory. The fixed worker verifies HMAC and strict fields before touching the editor, checks the canonical project filename/path and exact material object/type, saves only the named property, and returns an authenticated atomic response with matching operation and project identifiers. The MCP server does not expose native Unreal MCP. Native MCP and broad aggregate toolsets are disabled in the fixture.
- Path validation prohibits traversal, links/junctions, files outside the authorized fixture, unexpected material package sidecars and project descriptor drift. A local SQLite lock serializes cooperating bridge processes. Each edit checks the latest revision and file digest, records an immutable operation ID and logical checkpoint before launch, then commits the new revision and observed package hash only after a verified result. Identical successful replay returns the original receipt. Checkpoint restoration creates a new monotonic revision. The current checkpoint captures the supported property's prior value and package hash; package bytes may differ after a legitimate Unreal resave. Full project snapshots and multi-asset checkpoints are future work.
- If a mutation's outcome is uncertain, further inspection and writes are refused until explicit **local** recovery. After confirming no editor process still has the fixture open and no independent writes occurred, run `node scripts/phase0-fixture.mjs --recover '<private grant>' --confirm-no-editor`. It reopens the real editor and reconciles against the prior hash/value and intended value. If neither matches, it fails closed. A recovery that sees the prior unchanged package marks the operation failed; a fresh operation ID is required. This fixture requires exclusive ownership during tests; recovery cannot establish the authorship of arbitrary unrelated external edits that reproduce the intended property. Shared projects require stronger artifact snapshots and recovery authorization.
- The trusted local operator, host process, checkout, engine, OS user and same-user files are within the trust boundary. The grant and ephemeral process secret limit agent-controlled requests and unauthorized IPC tampering; they cannot defend against another malicious process running as the same user with arbitrary filesystem/process access. No network listener or remote editor API is required. No production runtime server is installed.

## Dependencies and licensing

Tested Node 24.24.0, npm 11.21.3, `@modelcontextprotocol/sdk` 1.32.3 and `zod` 4.6.7 (MIT). The exact transitive versions, integrity and declared licenses are in the lockfile. The Node SDK's local STDIO server/client APIs implement protocol negotiation and tool validation. The SQLite module is part of the tested Node runtime. Unreal Python is the installed editor's embedded interpreter. The material is created from an engine editor factory in an original blank fixture; no downloaded or third-party game asset was used. UE licensing remains applicable; final builder software release license is still open. `npm audit --omit=dev` returned zero reported vulnerabilities at the checkpoint. Results are point-in-time evidence.

References: [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x), [Codex MCP setup](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [Claude MCP setup](https://code.claude.com/docs/en/mcp), [Unreal Editor Python](https://dev.epicgames.com/documentation/en-us/unreal-engine/scripting-the-unreal-editor-using-python).

## Observed acceptance evidence, 2026-12-21

| ID | Test and required result | Observed |
|---|---|---|
| AUTH-01 | HMAC rejects modified data and wrong key | Passed in Node envelope verifier |
| MCP-01 | SDK initialization and exact typed tool listing | Passed; exactly three tools, additional properties forbidden |
| EDITOR-01 | Actual saved baseline material inspection | Passed; revision 0, false, verified UE build |
| AUTH-02 | Wrong project, path injection, wrong type, shell/Python request, read-only write rejected | Passed; asset hash unchanged |
| EDITOR-02 | Edit true, save changed package, checkpoint, identical replay, operation-ID conflict, stale revision and wrong checkpoint | Passed; revision 1 with changed package digest; denied calls did not mutate fixture |
| EDITOR-03 | Close/restart server, inspect saved material, restore original and reinspect | Passed; reopened revision 1 true, restored revision 2 false |
| RECOVERY-01 | Inject loss of acknowledgement after actual successful editor process exit, block pending operations, reconcile and roll back | Passed; recovered revision 3 true, restored revision 4 false |
| HOST-01 | Desktop Codex 0.179.0-alpha.5.1 actual MCP tool event | Passed; revision 4 false, UE build 61469031, inspection capability only |
| HOST-02 | Claude Code 2.1.346 actual tool invocation, tool result and successful completion | Passed; same revision 4 and engine/property result using first-party authentication |
| AUTH-03 | Send forged signed request to actual installed editor worker | Passed; log reported `Request authentication failed`, no response envelope, original asset digest unchanged |
| FS-01 | Reject traversal, directory junction, unexpected package sidecar | Passed; package unchanged |
| LOCK-01 | Two independent DB connections attempting to own fixture | Passed; contender returned `BUSY`, package unchanged |
| RECOVERY-02 | Simulated failure before editor save, reconcile unchanged package, failed ID terminal, new real change and rollback | Passed; original property restored; final revision 6 |
| HOST-03 | Owner-authorized Codex edit and Claude Code rollback through shared entry point | Passed after scoped Codex tool approval; actual edit revision 9 true, Claude rollback revision 10 false |

All test scripts exited zero. Reproduction commands are above; private logs and database records remain in the local ignored fixture. The host test streams contain actual tool results, rather than relying on the model's summary. The bounded principal architecture review confirmed no remaining Phase 0 blocker for an exclusively owned disposable fixture. Findings addressed included fixture parent confinement before creation, recovery inspection digest consistency, terminal failed operation retries, forged-request and independent-connection tests. General production isolation, external edits, asynchronous cancellation and arbitrary asset recovery remain separate Phase 1 acceptance work.

## Phase 1 task breakdown and future acceptance

1. Shared installable server entry point, capability registry and thin host wrappers. Verify plugin package discovery, install/uninstall/reinstall, and the same initialized project from both hosts, including cancellation and restart.
2. Persistent project identity and Game Bible. Test schema, stable IDs, optimistic revision conflicts, saved canon and history across sessions, and lossless handoff from both hosts. Project initialization must require local authorization.
3. Production planning and dependency graph. Test valid dependencies, cycle rejection, stable job IDs, approval scope, idempotent execution, restart, cancellation, blocked dependents, and evidence records.
4. Generalize the Unreal bridge to explicitly approved project roots with authenticated allowlisted operation adapters, multi-asset checkpoints and controlled failure recovery. Test a real level, fixture actors, transforms, references, non-overlapping mutation scopes and rollback without corrupting an accepted state.
5. Asset registry, Blender integration and quality validation follow the roadmap. Prove license/provenance, stable identity, compatible imports, structured validators, bounded corrections and measured quality without claiming the animation, cinematics or gameplay gates in advance.
