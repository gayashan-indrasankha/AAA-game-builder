# Phase 1 initial shared core and Game Bible

The Phase 0 editor control feasibility milestone is complete on the tested Windows/Unreal fixture. Phase 1 starts with one reusable MCP server entry point, mode-scoped project grants and persistent canonical project memory. The full Phase 1 product acceptance gate remains open.

## Project memory workflow

Choose a local workspace for the original game and an explicitly reviewed initial Game Bible JSON file. Initialization creates a new `.aaa-builder` metadata directory only; it refuses to replace existing project memory. The selected workspace must be canonical. For this first contract, an initial file can describe the concept before any world assets exist:

```json
{
  "schemaVersion": 1,
  "game": {
    "title": "Original game title",
    "premise": "An original story premise",
    "genre": "Adventure",
    "creativePillars": ["Exploration"],
    "mechanics": [],
    "artDirection": "To be refined through owner-approved proposals",
    "audioDirection": "To be refined through owner-approved proposals",
    "targetPlatforms": ["Windows"],
    "ratingTarget": null,
    "performanceTarget": null
  },
  "world": { "coordinateSystem": "Engine coordinates", "units": "centimeters", "rules": [], "locations": [], "connections": [] },
  "characters": [],
  "chapters": [],
  "scenes": [],
  "assets": []
}
```

From the builder checkout, with its verified dependency lock installed:

```powershell
node scripts/project-memory.mjs init --workspace '<existing local project directory>' --bible '<reviewed initial Game Bible JSON>' --allow-proposals
```

This initializes revision zero and returns a private project UUID and grant path. `--allow-proposals` permits the agent to draft Bible and production plan proposals; `--allow-jobs` separately permits lifecycle requests against owner-approved production plans. Omit both for read-only access. Existing proposal-only grants remain proposal-only. The local store uses SQLite transactions and retains immutable accepted revisions, proposals, decision timestamps and reasons. Stable UUIDs are unique across locations, connections, characters, chapters, scenes, assets and dialogue. References must resolve within the project, scene dependencies must be acyclic, and established entity IDs cannot disappear or switch category in this initial revision workflow. Planned assets may have pending provenance; original, owned and licensed assets require source information, and licensed assets require the license record. See [production planning](phase1-production.md) for the independent job grant and work-package workflow.

## Shared MCP and host configuration

The same `mcp-server/server.mjs` starts in either the verified fixture editor mode with a local `--grant`, or in project memory mode with `--memory-grant`. The previous Phase 0 server entry point imports this shared entry point, preserving existing fixture host configurations. The two modes deliberately require separate scoped grants.

Generate the matching local host configuration, optionally with `--read-only` for a read-only session:

```powershell
node scripts/project-memory.mjs host-config --grant '<private grant>' --host codex --read-only
node scripts/project-memory.mjs host-config --grant '<private grant>' --host claude --read-only
```

The Codex command prints a TOML server declaration, and the Claude Code command prints a JSON server declaration. Use the respective project-scoped or session config mechanism. No command changes a host's global configuration or project trust. This is the first reusable host adapter, and an installable distributable plugin package remains to be built and verified.

| Shared memory MCP tool | Purpose |
|---|---|
| `project_describe` | Discover authorized project UUID, schema/revision and capabilities |
| `game_bible_read` | Read current approved canon or a specified historic revision |
| `game_bible_history` | List immutable revision history and approval reasons |
| `game_bible_propose` | Submit a strictly validated candidate document with expected revision and stable proposal ID |
| `game_bible_proposals` | List pending/historic proposal statuses |
| `game_bible_proposal_read` | Retrieve a candidate for owner review |

The agent cannot approve a proposal through these tools. The local operator can inspect the exact candidate and explicitly approve or reject it:

```powershell
node scripts/project-memory.mjs show-proposal --grant '<private grant>' --proposal '<proposal UUID>'
node scripts/project-memory.mjs approve --grant '<private grant>' --proposal '<proposal UUID>' --expected-revision 0
```

Use `reject` in place of `approve` to reject a proposal. A pending proposal does not change approved canon. Stale approvals fail; approval of a valid proposal increments the revision atomically. An identical proposal ID may be replayed without creating duplicates; conflicting reuse is rejected. Accepted history remains readable. The local owner/OS trust boundary remains the same as Phase 0; a process with unrestricted same-user filesystem or shell access is outside the MCP permission boundary. Keep local grants and SQLite state private. `.aaa-builder` is ignored in this repository, and users should exclude the equivalent state directory from any public game repository unless they explicitly approve exporting reviewed canon.

## Observed evidence

`node tests/integration/game-memory.mjs --phase0-grant '<verified disposable Unreal grant>'` passed on Node 24.24.0 with the pinned MCP SDK:

- Schema validation rejected duplicate stable identities, dangling location references, cyclic scene dependencies and missing required licensed provenance.
- Normal CLI initialization and both host config generators passed. MCP client initialized against the shared server with exactly the six typed memory tools.
- A valid synthetic proposal remained pending until explicit local approval. Wrong-project and read-only writes, changed proposal ID reuse, an attempted deletion of an existing stable identity and remote approval attempts were denied.
- Owner approved one synthetic dialogue revision, then the client disconnected and reopened. Revision 1 contained the approved line, revision 0 retained the original line, and history contained both revisions. An outdated proposal was rejected without modifying canon; the stale approval call failed.
- A shared server regression call used the existing Phase 0 editor grant and reopened the actual Unreal fixture. Tool discovery, authenticated inspection, a real authorized property change and rollback still passed after the common entry-point refactor. The fixture ended at revision 8 with its original false property restored.
- The generated Codex and Claude Code read-only configurations were each tested with actual first-party authenticated host sessions. Both produced a real `game_bible_read` tool result with revision 1, the synthetic fixture title `Harbor of Glass`, and the approved line `The tide is rising.`. The distinct host sessions observed the same locally persisted approved canon.
- An additional compatibility check used the shared entry point to apply a real authorized material change through Codex at revision 9 and restore its checkpoint through Claude Code at revision 10, with the original property false. See the [Phase 0 host write evidence](phase0-bridge-validation.md).

The synthetic fixture, grant and logs are local and ignored. These tests exercise actual persistent state, without creating a new game or writing any real game project assets.

## Remaining Phase 1 criteria

- Formal host distributable plugin manifests/skills, clean install, uninstall, reinstall and package versioning.
- Register genuine editor and asset production executors with adapter-specific authorization, recovery and checkpoint contracts. The [production plan and job engine](phase1-production.md) already executes local canon snapshots and has tested cancellation, retry, invalidation and recovery with controlled executors.
- Reusable authorized Unreal project adapter, editor operation validation, larger checkpoints, and controlled recoverability beyond the disposable material.
- Asset management and Blender adapters, policy for approved asset provenance, and structured test/evaluation evidence.

The next unfinished Phase 1 task is distributable local host packaging with clean installation, discovery, uninstall and reinstall tests. General editor integration will subsequently consume approved production plans, and the later roadmap phases remain evidence-gated.
