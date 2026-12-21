# Phase 1 production plans and job orchestration

The [durable asset-aware production](phase1-asset-production.md) extension adds version-2 external task contracts and owner-approved journal schema 3 while preserving existing local and primitive plans.

This milestone extends the existing shared server and versioned Game Bible with a durable, owner-approved work-package graph. It does not require a new database, dependency, model API, engine installation, or host configuration format.

## Project authorization and planning

Existing project grants remain valid. Proposal permission and job-execution permission are separate. The existing `--allow-proposals` grant permits draft Bible and production plan proposals. Job permissions default off, including for legacy grants. The local owner can opt in at initialization using `--allow-jobs`, or change only the job grant on an existing workspace:

```powershell
node scripts/project-memory.mjs grant-jobs --grant '<private local grant>'
node scripts/project-memory.mjs revoke-jobs --grant '<private local grant>'
```

Restart host sessions after grant changes. A monotonically increasing grant revision invalidates old sessions, including after revoke/regrant. The local CLI makes grant changes; MCP cannot grant permissions. A job grant alone is insufficient to execute a job. An owner must also approve the exact plan revision, declared executor and authorization scopes, the plan and Bible must still be current, and dependencies must have succeeded. The same-user OS/shell trust boundary from the initial core applies.

Submit `production_plan_propose` with a stable `proposalId`, a stable `planId`, `expectedPlanRevision` (`null` for the first proposal), `bibleRevision` matching current approved canon, a reason and a strict `plan` document. Plan schema version 1 contains globally unique UUIDs for requirements, tasks, artifacts and acceptance criteria. Tasks reference requirements and other tasks, declare Bible inputs, identify a fixed executor, list required capabilities and authorization scopes, specify expected artifacts and acceptance checks, and bound attempts (1–5) and execution timeout (50–60000 ms). Every requirement needs a task; missing, duplicate or cyclic dependencies, invalid references and undeclared artifact checks are rejected. The plan proposal and decision history remain persistent, and approved plan versions are immutable.

Example minimal task inside `plan.tasks` (replace the example UUIDs with project-specific identifiers and a requirement defined in the plan):

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "title": "Capture approved creative direction",
  "description": "Record the approved game-level fields for downstream work packages",
  "requirementIds": ["22222222-2222-4222-8222-222222222222"],
  "dependsOnTaskIds": [],
  "executor": "canon.snapshot",
  "requiredCapabilities": ["canon.snapshot"],
  "authorizationScopes": ["bible.read", "evidence.write"],
  "bibleInputs": { "game": true, "worldRules": false, "entityIds": [] },
  "expectedArtifacts": [{ "id": "33333333-3333-4333-8333-333333333333", "kind": "canon_snapshot", "description": "Structured snapshot" }],
  "acceptanceCriteria": [{ "id": "44444444-4444-4444-8444-444444444444", "description": "Snapshot exists", "check": "artifact_present", "artifactId": "33333333-3333-4333-8333-333333333333" }],
  "maxAttempts": 2,
  "timeoutMs": 1000
}
```

The enclosing plan has `schemaVersion: 1`, `title`, `requirements` (each with `id`, `description`, and `bibleEntityIds`) and `tasks`. `production_capabilities` returns the available executor, capabilities, scopes and artifact contract. The schema allows future named capabilities to be planned, but jobs with unregistered capabilities, mismatched scopes or incompatible artifact declarations remain blocked.

Review and decide locally, with the current Bible revision explicitly supplied:

```powershell
node scripts/project-memory.mjs plan-show --grant '<private local grant>' --proposal '<proposal UUID>'
node scripts/project-memory.mjs plan-approve --grant '<private local grant>' --proposal '<proposal UUID>' --expected-revision 0
```

Use `plan-reject` to reject. An agent-facing MCP server has no plan or Bible approval tool. Rejected and stale proposals remain inspectable. The first approved plan revision is zero; later revisions require the latest plan revision and current Bible revision. Approval creates approved job rows, with deterministic dependency ordering. A proposal cannot execute.

## Execution lifecycle

Planning and pending approval are represented in the proposal record. On approval, tasks become `approved` jobs (or reused successful jobs). An explicit queue request changes jobs to `queued` or `blocked` if prerequisites or capabilities are unavailable; a blocked queued request is reconsidered when job state changes. `production_job_run_next` claims one dependency-ready job under a SQLite write transaction and runs the registered executor asynchronously outside the transaction. A claimed attempt records its number, lease, plan/Bible revision, input digest, required scope and dependency artifact digests before invoking the executor. The executor output passes through `validating` before it is atomically accepted as `succeeded`; validation failure, executor failure or timeout becomes `failed` without accepted artifacts. Only failed jobs with attempts remaining can be retried. Each job's events and attempt history are retained.

Cancellation fences the attempt, marks it `cancelled`, and signals a cooperative executor. A result arriving after cancellation, revocation, timeout or an approved plan/Bible supersession cannot publish artifacts. If a worker is interrupted, explicit `production_job_recover` reconciles an expired lease to `failed` and records the interruption; live leases are rejected. This is safe for the current pure local executor. Afterwards, the agent may request retry within the approved budget. For every command, use a unique stable `requestId`; identical replay returns the recorded receipt, and conflicting reuse fails. For unavailable work, a no-ready-job request records a blocked receipt and should be retried with a new request ID after state changes.

## MCP tools

All existing memory/fixture tools and host configurations remain supported. In memory mode the shared server adds:

| Tool | Purpose |
|---|---|
| `production_capabilities` | Discover current grant and fixed executors/scopes |
| `production_plan_propose`, `production_plan_proposals`, `production_plan_proposal_read` | Draft and review strict work packages |
| `production_plan_history`, `production_plan_read` | Read immutable approved revisions and active status |
| `production_jobs`, `production_job_evidence` | Inspect consistent job snapshots, checkpoint/attempt history, validation checks, artifact payloads/digests and events |
| `production_job_queue`, `production_job_run_next` | Queue and execute one ready job |
| `production_job_cancel`, `production_job_retry`, `production_job_recover` | Cancel, bounded retry, reconcile expired lease |

The server persists the added tables in the project's existing SQLite database. Read-only startup of a legacy database does not create production tables. Writable startup migrates additively on first use. Owner decisions and job-grant changes remain local CLI actions. Approved external contracts may contain the exact registered workspace and typed editor operations. The server rejects arbitrary filesystem paths, scripts, shell commands, secrets and executor implementations. Status and evidence read within a single SQLite snapshot.

## Invalidation and accepted work reuse

Inputs are the task definition, selected requirements, explicitly declared game/world-rule fields and referenced Bible entities (including their reachable existing canonical references). Revision-sensitive checks on `bibleRevision` include the revision itself in the fingerprint. A Bible approval transaction invalidates affected successful jobs and their transitive dependents; all unfinished work on the previous Bible is fenced and blocked from execution. A plan approval also supersedes the previous plan's unfinished work. Old evidence and artifacts are retained. On approval of a new plan revision, unaffected successful tasks are reused only if the task and its inputs match, and all prerequisite tasks were also reused. Reused artifact rows preserve the original source job, attempt, digest and snapshot revision. Other work is approved anew for execution. A reused snapshot preserves its original provenance, rather than being silently rewritten for a new canon revision. Declaring complete production inputs and future executor-specific dependencies remains essential for selective invalidation.

## Real and controlled execution

`canon.snapshot` is a genuine local deterministic capability. It captures approved canonical fields and referenced entities, requirements and source Bible revision into a durable structured `canon_snapshot` artifact with SHA-256 digest and explicit artifact validation evidence. It requires exactly `canon.snapshot`, `bible.read`, `evidence.write`, and one snapshot artifact. It does not invoke Unreal or generate assets. The failure, delay, invalid output and interruption scenarios in the integration suite use a separate controlled in-process test registry unavailable from the real shared server. Controlled tests verify the orchestration contract but do not demonstrate genuine Unreal production jobs, external resource rollback or AAA-quality capabilities.

Pure-local checkpoints are durable pre-execution input/dependency records and accepted output records. Version 0.1.3 extends the registry with real Unreal operations using separate durable editor checkpoints, verified resource digests, plan-bound transaction fencing and adapter-specific recovery. An expired lease cannot guarantee that an external process stopped. See [durable Unreal production](phase1-external-production.md) for the tested external contract, grant migration, invalidation and evidence. Blender remains a forthcoming adapter.

## Reproduction and acceptance evidence

```powershell
node tests/integration/production-planning.mjs
node tests/integration/game-memory.mjs --phase0-grant '<existing verified disposable fixture grant>'
```

All fixtures, grants, job data and logs remain in ignored local directories. The planning test uses SDK STDIO calls for the genuine snapshot jobs, local CLI approvals, separate SQLite connections and a deliberately terminated child process for controlled interruption. See `docs/status.md` for actual run results and remaining phase criteria.

| Verified test | Result |
|---|---|
| Strict plan, invalid graph/ref, proposal persistence, local approval, unauthorized job grant and cycle protection | Passed |
| Real canon snapshot dependency ordering, duplicate command protection, artifact and checkpoint validation evidence | Passed |
| Bible and plan stale revisions, invalidation and preservation of unrelated work, revision-sensitive artifact check | Passed |
| Controlled failure, invalid artifact, bounded retry, fixed capability/scope refusal | Passed |
| Controlled active cancellation, duplicate claim from independent connection, timeout and fenced active invalidation | Passed |
| Actual child-process termination, unexpired lease refusal, durable recovery, fenced duplicate and successful controlled retry | Passed |
| Concurrent WAL snapshot consistency, legacy read-only migration protection, local grant revocation and regrant fencing | Passed |
| Game Bible regression and existing disposable Unreal bridge real edit/restore | Passed |
| Existing generated Codex/Claude read-only config and actual same approved plan tool call | Passed |

The principal architecture review identified four issues that were corrected and retested: independent job authorization, revision-sensitive reuse, nonmutating read-only opens and coherent multi-query read snapshots. The execution registry remains a pure local capability boundary. Job lease recovery does not itself verify whether an external side effect occurred; that contract is required before adding external executors.
