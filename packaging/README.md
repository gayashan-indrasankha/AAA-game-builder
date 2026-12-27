# AAA Game Builder development plugin

Requires Node.js 24 on PATH and a compatible installed host. Build or extract the
host marketplace into a stable local directory. Verify its SHA-256 and file
inventory before installing.

Codex:

```powershell
codex.exe plugin marketplace add "<codex-marketplace>" --json
codex.exe plugin add aaa-game-builder@aaa-game-builder-dev --json
codex.exe plugin list --json
```

Claude Code:

```powershell
claude plugin validate "<claude-code-marketplace>"
claude plugin marketplace add "<claude-code-marketplace>" --scope local --json
claude plugin install aaa-game-builder@aaa-game-builder-dev --scope local --json
claude plugin list --json
```

Open the exact authorized project root and start a new session. Claude Code binds
its embedded server to the host-provided project root. Codex starts the plugin
in its own context and provides no project-root placeholder in the portable
manifest. Its bundled setup tool requires an explicit project MCP binding.
For a new
project, the owner may run the bundled CLI from the plugin directory:

```powershell
node runtime/scripts/project-memory.mjs init --workspace "<project root>" --bible "<reviewed Bible JSON>"
```

Initialization defaults to read-only grant capabilities. Explicit owner-only
`--allow-proposals` and `--allow-jobs` options authorize the existing scoped
workflows. See `project-memory.mjs` for local approval and inspection commands.
The server never creates grants during plugin startup. Restart sessions after
local grant changes. Keep the project directory and grant private.

For Codex, from the extracted plugin directory, the owner generates the explicit
project binding (the command prints TOML):

```powershell
node runtime/scripts/project-memory.mjs plugin-config --host codex --grant "<project root>/.aaa-builder/grant.json" --read-only
```

Review and merge the printed `[mcp_servers.aaa_builder_project]` table into the
trusted project's `.codex/config.toml`. Omit `--read-only` only when the owner
intends to exercise existing grant permissions. Preserve other configuration
tables. Bind only the intended project. Refresh this table when switching
versions and restart sessions. To fully uninstall the integration, remove only
the generated table as well as the plugin registration.

For uninstall, use the matching host and scope:

```powershell
codex.exe plugin remove aaa-game-builder@aaa-game-builder-dev --json
codex.exe plugin marketplace remove aaa-game-builder-dev --json
claude plugin uninstall aaa-game-builder@aaa-game-builder-dev --scope local --json
claude plugin marketplace remove aaa-game-builder-dev --scope local --json
```

To upgrade, stop host sessions, uninstall the selected registration, verify and
register the new version's marketplace, and install again. Keep the old archive
until the new version has been checked. Existing project memory stays in the
project root. Reinstallation uses the same commands.

For troubleshooting, confirm Node 24, the exact project root, valid grant and
host plugin discovery. Uninitialized projects expose only
`builder_setup_status`. Local memory and production tools use the same core;
the generalized Unreal bridge supports a bounded content-only project scope.
The Phase 0 editor bridge remains available through its existing fixture-scoped
explicit configuration. The versioned external production executors operate
only on approved typed plan tasks with both grants bound to the same root.

## Authorized Unreal project

Use the local owner CLI to connect a trusted, content-only Unreal 5.9.0 project.
The descriptor must already enable PythonScriptPlugin and EditorScriptingUtilities
and disable ModelContextProtocol, its aggregate/individual toolsets and
AndroidFileServer. Custom project modules, plugins and Python startup paths are
unsupported. The CLI never edits the descriptor or enables permissions by default.

```powershell
node runtime/scripts/unreal-project.mjs register --project "<project root>/<project>.uproject" --unreal-root "<verified UE root>" --read --execute
node runtime/scripts/unreal-project.mjs codex-config --grant "<project root>/.aaa-unreal/grant.json" --read-only
```

Review and merge the printed Codex table into the exact trusted project. Claude
detects the existing Unreal grant at its host project root. Local owner
`--write` and `--rollback` flags require conscious authorization; to change permissions
use the local `permissions` command with the complete desired set. Restart sessions
after permission changes. The `unreal_describe` tool discovers the separately registered
Unreal project UUID. `unreal_inspect` opens a copy of saved content in the real editor.
Use only managed level/actor UUIDs and the typed `unreal_apply` operation.
The controller requires exclusive editor access, builds candidate map packages
in a private stage, verifies them on a fresh editor invocation and publishes only
approved resources. The current inventory limits are 4 GiB and 10,000 source files.
If recovery is required, close all editor processes and review the durable evidence.
The local owner may run `recover --grant "<grant>" --confirm-exclusive`. Do not
manually unblock or overwrite an ambiguous resource. Preserve the private journal.

## Plan-bound Unreal production

Existing version-1 Unreal grants continue to support standalone editor tools.
Stop older host sessions; the local owner can explicitly enable the coordinated
grant format without changing permissions or project resources:

```powershell
node runtime/scripts/unreal-project.mjs enable-production --grant "<project root>/.aaa-unreal/grant.json"
node runtime/scripts/unreal-project.mjs codex-config --grant "<project root>/.aaa-unreal/grant.json" --memory-grant "<project root>/.aaa-builder/grant.json"
```

New registrations already use coordination version 2. The older runtime cannot
open a coordinated Unreal grant. The first approved external task upgrades the
memory journal metadata to version 2 so previous runtimes cannot use generic
recovery on an external attempt. Current runtimes support old local-only state.
Keep both host bindings on the current package; restart sessions after migration.

Discover `production_capabilities` for the canonical registered project, exact
scopes and availability. Propose a typed `external` task against the approved
Bible and explicit editor revision, then use the local owner plan approval CLI.
Initial external capabilities are managed level creation, cube placement,
transform update and inspection. Each run durably records its operation ID before
launching a real editor process. Cancellation can return `reconciling`; a timeout
does not establish editor termination. Use the local owner editor recovery
command if the Unreal journal is pending, then invoke `production_job_recover`
to reconcile the linked job. Retry only a terminal failed attempt. A committed
receipt with lost acknowledgement is verified and accepted without repeating
its mutation. Do not bypass the production journal by issuing a direct edit
for a pending production task.

### Registered static mesh production

Stop older host sessions before using the local owner-only asset workflow.
Activate schema-3 coordination explicitly and register an existing trusted local
mesh package against its approved Bible identity and provenance:

```powershell
node runtime/scripts/unreal-project.mjs enable-assets --grant "<project root>/.aaa-unreal/grant.json"
node runtime/scripts/asset-registry.mjs register --memory-grant "<project root>/.aaa-builder/grant.json" --unreal-grant "<project root>/.aaa-unreal/grant.json" --asset "<approved asset UUID>" --package "/Game/AAAAssets/LocalMesh" --expected-editor-revision 0 --expected-bible-revision 0 --approve
```

Use the actual current editor and Bible revisions when reviewing registration.
Existing verified registrations retain their original version. Read the exact record through
`unreal_asset_read`. Version-2 external contracts require `assets` entries with
`assetId`, `version`, `recordDigest`, `provenance` (from `canon.provenance`)
and `dependencies` copied from the verified record. Include every affected
registered asset as a declared Bible input, including pre-existing actors in
the target levels. Use the asset executors advertised by
`production_capabilities`. Registered-asset inspection has `operation.kind`
`inspect_assets` and an empty `levelIds` array.

Owner approval of the first asset-aware plan advances production journal
metadata to schema 3. Older packaged runtime versions cannot open the upgraded
production journal. Stop them before migration. Shared registered mesh and material packages remain immutable. Drift can
invalidate approved artifacts and downstream work; review the recorded job
status and resolve ambiguous project inventory through the local owner workflow.

### Owner-approved asset versions and local OBJ imports

Stop existing host sessions and explicitly upgrade both same-root journals.
This preserves project permissions and advances grant revisions. The bundled
runtime supports existing trusted package version proposals under schema 4 and
the validated local OBJ workflow under schema 5:

```powershell
node runtime/scripts/unreal-project.mjs enable-asset-imports --grant "<project root>/.aaa-unreal/grant.json" --memory-grant "<project root>/.aaa-builder/grant.json"
```

Place the owner-authorized geometry in the project-local `SourceAssets`
directory as a single `.obj` file. The constrained profile accepts ASCII vertex
and positive triangular face records and comments, with up to 2 MiB, 10,000
vertices and 20,000 triangles. Use centimeters and OBJ axes X/Y/Z. The verified
Unreal import maps them to X/-Y/Z. MTL, UV/normal records, linked files, textures
and additional importer settings are outside the supported profile. Choose a
trusted existing project-local Material under `/Game/AAAAssets`.

Discover `unreal_asset_source_inspect` and `unreal_asset_import_propose`. The
source tool returns exact geometry, bounds, source digest, material digest and
current revisions. A proposal binds stable asset ID, version and current active
parent, approved Bible revision and that exact source/material evidence. The
destination is a unique version-specific package. It is staged and independently
reopened without modifying live packages. Review the exact candidate through
`unreal_asset_version_proposals`, then use the local owner CLI:

```powershell
node runtime/scripts/asset-registry.mjs approve-import --memory-grant "<memory grant>" --unreal-grant "<Unreal grant>" --proposal "<proposal UUID>" --proposal-digest "<reviewed SHA-256>" --operation "<new publication UUID>" --approve
```

The owner may use `reject-import` with the proposal UUID and digest. A successful
approval of an initial version selects version 1. Later approved versions require
the explicit `activate-version` command with the exact record digest, version,
expected active version and current Bible/editor revisions. Existing actors keep
their exact historical version, while new placements require the active version.
For version 2 and above, production asset pins also include the exact `object`
reference. The plan-bound `unreal.upgrade_static_mesh` executor requires both
source and current destination pins and owner-approved actor scope.

If the import operation is pending, the local owner uses the existing
`recover --confirm-exclusive` workflow after verifying editor exclusivity. A
known uncommitted package is removed to restore the prior baseline. A committed
publication is replayable using the exact original approval operation ID. Keep
private snapshots and historical packages. Generic checkpoint rollback applies
to managed maps and refuses committed asset package removal. Both hosts use the
same local registry.

### Original Blender asset production

The schema-6 migration authorizes the verified local Blender 5.3.0 Windows build
(build hash 02f0899d78e3) without installing or updating it. Run the bundled
`runtime/scripts/blender-discover.ps1` to locate candidates and review the selected
executable. Stop active project sessions and close Blender before the local owner runs:

```powershell
node runtime/scripts/unreal-project.mjs enable-blender --grant "<Unreal grant>" --memory-grant "<memory grant>" --blender-exe "<existing blender.exe>"
```

This explicit upgrade fences prior runtimes and preserves both permission sets,
asset history and project files. Restart the hosts with the intended runtime.
`blender_asset_spec_inspect` accepts a stable proposal UUID, an existing local
material package and an original spec such as
`{"schemaVersion":1,"kind":"right_tetrahedron","origin":[10,20,30],"dimensions":[100,50,30]}`.
Positions and positive dimensions are integer centimeters. The preview returns
the exact Blender pin, predicted geometry and digest, material pin and current
revisions. Submit those unchanged with the approved original Bible asset UUID,
intended version and expected active version to `blender_asset_import_propose`.
The runtime invokes the fixed offline Blender worker, saves and reopens its
editable `.blend`, verifies the native geometry-only OBJ export and stages a
real Unreal import. The generated source belongs to the private operation
snapshot; the logical source path identifies the export and is never an inbox
write. Review and approve via the same local `approve-import` workflow above.

For an approved production plan, `blender.prepare_import` requires external
contract schema 3 with operation `prepare_blender_import`, the exact asset UUID,
version, active parent, Blender specification and executable digest, source
digest, material package and digest, expected editor revision and registered
project root. Use `production_capabilities` for its required scopes and one
`blender_review` artifact. The job prepares an immutable review and can depend
on approved local tasks. After successful review acceptance, the local owner
may publish its exact proposal and activate the version separately. Subsequent
Unreal placement plans bind the approved version record digest. If a plan-bound
review remains uncertain, recover the production attempt and any pending editor
operation before retry. Keep the private generated OBJ and Blender source files.

The verified profile creates a single original asymmetric right tetrahedron.
Other forms, arbitrary Blender files/scripts, advanced mesh processing,
materials, textures and animation are outside this capability. Active Blender
processes block execution and recovery until verified idle, so close Blender
before running generation or reconciling an interruption.

### Structured quality validation and correction

The local owner explicitly enables schema 7 with the same-root grants. Stop
active sessions and reconcile pending external operations first.

```powershell
node runtime/scripts/unreal-project.mjs enable-quality --grant "<Unreal grant>" --memory-grant "<memory grant>"
```

Discover `quality_capabilities`. Propose an immutable quality profile with
`quality_profile_propose` using exact asset version pins or managed level and
complete asset scope, stable criterion IDs, typed expected measurements and
tolerances, severity, required flags and bounded correction limits. The local
owner reviews the proposal and digest, then approves explicitly:

```powershell
node runtime/scripts/quality.mjs approve-profile --memory-grant "<memory grant>" --unreal-grant "<Unreal grant>" --proposal "<proposal UUID>" --proposal-digest "<reviewed SHA-256>" --approve
```

`quality_preview` performs actual read-only inspection without a memory result
write. `quality_validate` persists actual measured evidence using the existing
job grant and editor read/execute authorization. Read historical evidence and
current scoped validity with `quality_run_read`. Approved read-only inspection
plans may bind `qualityProfile` (profile UUID, version and digest), creating a
persistent quality run at the job operation UUID. Required failures block work
and retain measured evidence. Unsupported checks and human review have explicit
outcomes. The initial scope is exact static mesh geometry, material and source
integrity, managed actor identity, placement and transform measurements.

`quality_correction_propose` prepares exactly one scoped transform mutation
from a measured failed run. The resulting production proposal requires normal
local `plan-approve`, then queue/run through production tools. Reconcile a
pending operation before retry. Use `quality_validate` with `correctionId` after
the accepted mutation to independently reopen and measure the result. Inspect
the immutable history and rollback checkpoint with `quality_correction_read`.
Quality preview and validation cannot change live game packages.
