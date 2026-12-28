# Phase 2 first milestone — canonical world layout and managed-level realization

Status: source implementation, genuine Unreal fixture acceptance and native v0.1.8 package acceptance passed. Phase 2 remains open for runtime linking and playable routes.

## Objective

Bind the approved Game Bible's world geography to a reproducible spatial layout and the managed Unreal level registry. Enable an owner to review the locations, scale, connecting endpoints and asset intent before authorizing incremental construction. This is the first part of the Phase 2 world/asset pipeline and addresses founder requirements V-03, V-04 and V-11 and blueprint requirements FR-02 through FR-05, FR-11 and FR-12.

## Existing dependencies

- The Game Bible schema already provides stable location and connection UUIDs, scene-to-location relationships, approved world rules, coordinate-system and unit declarations, and immutable revision approval. Keep these identities authoritative.
- Preserve the existing owner authorization of a canonical project root, the managed-level UUID and deterministic UE package identity, exact asset version pins and provenance, generated and imported source evidence, and the current `create_level`, `place_cube`, `place_static_mesh` and `set_transform` operations.
- Reuse the shared orchestration DAG, exact task inputs, authenticated stage/reopen, project/grant/memory fences, editor checkpoint and recovery, and versioned quality inspection evidence. Use the verified local v0.1.7 runtime as the baseline once certified.
- The first implementation stays in the existing verified Windows/UE 5.9.0 content-only, managed nonpartitioned project scope. Blender 5.3.0 and registered original/owned/licensed static mesh versions are available within their existing verified profiles. No provider, engine or dependency upgrade is required for this scope.

## Proposed architecture

1. Introduce a strict versioned world-layout contract pinned to one approved Bible revision, stable world/layout ID and exact project identity. Keep canonical location/connection IDs in the Bible and reference them from spatial layout revisions. Implement owner-reviewed proposals, atomic approval, historical versions and deterministic digests in the existing project memory; use explicit schema migration and prior-runtime fencing if the journal requires a new contract.
2. Bind each initially supported location to one stable managed level ID and an approved world-space origin, extent and local-to-world transform. Define the supported Unreal centimeter frame and axes explicitly. Limit the first profile to the verified coordinate range and translation-only mapping into an agreed global frame. Review each bound location's level identity, scale, intended geometry, scene references and exact registered asset versions. Derive package paths only from managed level identities.
3. Represent each approved Bible connection with stable endpoint IDs, source/destination locations, local and global endpoint positions, orientation and required traversal intent. Keep world graph adjacency separate from production job dependencies. A geographic loop may be valid, while cyclic job dependencies remain invalid. Reject missing or reallocated references, duplicate level bindings, invalid dimensions/units and inconsistent connectors. Require an owner-approved spatial layout update when topology or the approved boundary changes.
4. Compile a bounded, reviewable realization plan from the approved layout using existing typed editor jobs. Create the managed levels, place minimal original or registered geometry at approved coordinates and place distinguishable supported endpoint marker actors where specified. Use exact version/provenance pins, declared Bible inputs and accepted dependencies. Reuse already approved resources only through verified current evidence and existing authorization/ownership contracts.
5. Add deterministic spatial validation to the quality engine through real authenticated independent level reopening. Record actor identity, local/world position, actual package digest, exact asset version, endpoint alignment and scope-specific input fingerprints. Bind acceptance and correction proposals to the approved layout version and current editor revision. Correct supported transformations through the existing bounded owner-approved mechanism. Unsupported collision, navigation or runtime travel checks have explicit unavailable results.

## Initial fixture and acceptance criteria

Use an original disposable world with three canonical locations. Two have an approved connection and the third is an independent comparison area. Treat the fixture as reusable-system evidence. Set the numeric acceptance thresholds in its reviewed profile before generation; the proposed initial spatial alignment tolerance is 1 cm.

| Gate | Measurable evidence |
| --- | --- |
| Approved graph | Reject an unknown location/edge, duplicate level binding, invalid coordinates/units, disconnected required route and inconsistent endpoint contract. Reopen the approved version and confirm identical canonical IDs and digest across restarts. |
| Identity and version integrity | Exactly three registered managed level IDs match the three approved locations. All placed asset references resolve to the exact approved registry UUID/version/package and provenance. Repeated requests reuse their exact operation or proposal identity with no duplicated levels or actors. |
| Real realization | Actual owner-approved dependency-ordered jobs create/save all three Unreal maps and place declared actors. A fresh authenticated commandlet reopens every map, checks the actor GUIDs and confirms saved package digests. |
| Connection geometry | For each declared connection, actual reopened marker positions transformed to the common centimeter frame match the reviewed endpoint contract within 1 cm per axis. Inject an authorized spatial defect, observe its real measured deviation and block the dependent gate until corrected. |
| Revision control and scoped repair | Require review for a new layout revision; reject stale or unauthorized production and corrections. Apply a bounded approved transform correction to the affected actor, reopen and pass the gate. Preserve exact identity, provenance, and package/evidence hashes of the independent area. |
| Durability | Exercise a real interrupted job, cancellation, duplicate request, recovery and committed-checkpoint rollback on the disposable project. Show retained historical layout, maps and measured evidence, plus precise invalidation of dependent work. |
| Integration and packaging | Discover typed layout/inspection capabilities through the shared MCP server, run focused legacy-quality and editor regressions, and verify actual installed-host use and reproducible local packages before claiming the new capability. |

## Subsequent Phase 2 gates

After the canonical layout and spatial realization pass, verify a narrow actual runtime level-link mechanism on the installed Unreal Engine version. Add collision and navigation/reachability measurements with an independently exercised playable route between the connected locations, stable scene identities and scale throughout. Extend geometry families, material/texture and collision contracts incrementally using approved original or licensed assets. Phase 2 closes only after connected scenes are genuinely traversable and incremental changes preserve unaffected canon, assets and areas. Character performance, facial/voice work, cross-scene audiovisual timing and gameplay systems follow their existing roadmap gates.

## Implemented contracts and owner workflow

The schema-8 world layout journal stores exact versioned proposals and immutable approved layout records in the existing Game Memory SQLite database. A project has one stable world/layout identity. Each version binds the exact project and Unreal registration, current approved Bible revision, canonical location/connection/scene IDs, stable level IDs, locally bounded actor intentions, registered asset pins and reviewed endpoint positions. Canonical location, connection and scene references must be complete. The supported frame is Unreal X-forward/Y-right/Z-up in centimeters, with translation-only origins; Bible coordinate declarations `Engine`, `Unreal` and the explicit frame name are accepted with centimeter units. Endpoint local-to-global arithmetic is exact in the approved contract. Geographic routes use a reachability walk supporting directed and bidirectional geographic loops independently of the production DAG.

Explicit local owner migration requires matching schema-7 editor and memory coordination, idle verified editor and reconciled production/quality attempts. The migration extends memory first and advances grant generations. Repeat the same migration if interrupted between the journals. Schema-7 runtimes refuse schema-8 journals. Keep the verified v0.1.7 distribution and pre-migration owner backups for older projects.

```powershell
node scripts/unreal-project.mjs enable-world-layout --grant "<editor grant>" --memory-grant "<memory grant>"
node scripts/world-layout.mjs proposals --memory-grant "<memory grant>" --unreal-grant "<editor grant>"
node scripts/world-layout.mjs approve --memory-grant "<memory grant>" --unreal-grant "<editor grant>" --proposal "<proposal UUID>" --proposal-digest "<reviewed SHA-256>" --approve
```

Use `world_layout_propose`, `world_layout_proposals`, `world_layout_history`, and `world_layout_read` through the shared MCP. Layout approval/rejection is local only. `world_layout_compile` takes the exact approved layout identity/version/digest and starting editor revision. It generates stable task/artifact/plan/proposal IDs, an exact deterministic dependency-ordered plan for initial realization, and one independent chain per location. It uses existing typed external operations, exact cumulative asset pins and expected editor revisions. Queue the dependency-ordered plan after distinct standard local owner plan approval. An out-of-order editor revision fails closed. Initial realization requires unused managed map and actor identities; replay of the exact plan returns its existing proposal. Existing managed maps can receive authorized bounded transform corrections. Incremental layout recompilation into already realized maps requires a future explicit map-head reconciliation contract.

The existing memory transaction, editor project/grant locks and authenticated staged/reopen publication fences enforce the layout reference and exact plan at proposal, approval, claim, publication and result acceptance. An approved layout revision fences earlier realization plans. Changed location and connection scopes invalidate affected accepted realization jobs; unrelated accepted jobs and historical evidence remain retained. Current quality runs also pin the exact approved layout version and Bible revision. A prior layout's report stays historical when the layout changes.

`world_layout_quality_propose` builds per-location owner-reviewed quality profiles after real managed realization. Criteria bind stable actor UUID and verified engine GUID, managed level identity, count, local position, translated world position, approved origin extent, rotation and scale, exact cube or asset-version reference, and measured geometry containment. The fixed `inspect_spatial` commandlet action calls Unreal's `Actor.get_actor_bounds(False, False)` for managed components; the actual UE 5.9.0 invocation was verified. It measures map-local axis-aligned bounds (the global extent is translated by the approved origin). Endpoint markers are point contracts with a fixed distinguishable small cube transform. Their point positions may sit on a location boundary. Declared scene geometry must fit within the approved extent with 1 cm tolerance per axis. The published actor bounds API is documented [by Epic](https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/Actor).

Use `quality_validate` for fresh authenticated read-only editor measurements with persistent evidence and the existing job grant. A `qualityProfile`-bound inspection task gates consumers on required criteria, preserving failed reports. `world_layout_connections` independently evaluates both actual world-space marker positions from current scoped persistent run IDs under the editor/grant/read snapshot fence. It returns marker GUIDs, expected/actual positions, per-axis deviations, separation, run and resource digests and deterministic aggregate evidence. Both endpoint criteria and pair separation must meet the reviewed 1 cm tolerance. Missing or stale resource/run evidence is rejected. The component quality runs persist in memory; the pair result is reproducible from those inputs. Bounded transform defects use the existing exact run/profile/layout-bound correction plan, separate owner approval and independent reopen. Unsupported actor identity/version or geometry redesign requires owner review.

## Observed source acceptance

Commands (private disposable workspace output is retained locally):

```powershell
npm run test:world-layout-contract
node tests/integration/obj-import-fixture.mjs --unreal-root "<verified UE root>"
node tests/integration/world-layout.mjs "<printed disposable workspace>"
node tests/integration/world-layout-bounds.mjs "<same workspace>"
node tests/integration/world-layout-gates.mjs "<same workspace>"
node tests/integration/world-host-fixture.mjs "<same workspace>" . setup
node tests/integration/world-layout-recovery.mjs "<same workspace>"
npm run test:memory
npm run test:production
npm run test:quality-contract
npm run test:obj-source
npm run test:external -- --unreal-root "<verified UE root>" --lost-ack-only
```

- Controlled contract tests passed a valid directed geographic loop, strict frame/units/tolerance/route checks, deterministic realization DAG and measured-coordinate arithmetic. These contract-only observations were synthetic.
- Genuine UE 5.9.0 original asymmetric OBJ import and independent saved-package reopen passed. Explicit schema-8 migration retained the immutable registry record and rejected the actual extracted v0.1.7 editor and production runtime. An approved original three-location layout survived restart with identical digest. Unknown edge, duplicate level binding, invalid extent, disconnected route, inconsistent endpoint and foreign project were rejected. Proposal replay and wrong approval digest checks passed.
- Actual dependency-ordered production created three managed maps, placed two registered-identifiable endpoint markers, one exact registered original static mesh and two supported geometry cubes, and independently reopened all three maps. Repeated run requests and repeat compile returned existing identities. All three spatial quality runs passed. Actual reopened geometry bounds were `[10,-70,30]` to `[110,-20,60]` cm for the asymmetric imported mesh and `[-50,-50,-50]` to `[50,50,50]` cm for each cube. All geometry passed approved extent checks.
- Both actual connected marker world positions were `[500,0,0]` cm. An authorized 20 cm endpoint deviation was measured in a fresh Unreal reopen and the saved pair evidence failed. A plan-bound quality job failed with `QUALITY_GATE_UNRESOLVED` and blocked its downstream job. Explicit owner correction restored the expected position while preserving the marker GUID. A separate actual rollback restored the defect; the independent third level kept its exact map SHA-256, GUIDs and current matching evidence, and the registered asset digest remained intact. Source MCP initialization, tool discovery, current pair evidence, read-only and foreign-project rejection passed via the real SDK client.
- Actual spatial inspection cancellation and controller interruption were reconciled only after verified editor process absence, with live package hashes unchanged. Plan-bound spatial job interruption, blocked quality receipt, exact replay, successful retry, active cancellation and reconciliation also passed. Reviewed layout v2 preserved history, fenced prior realization/quality work and retained unrelated accepted realization jobs. The independent third location passed the separately approved current layout profile.
- Existing Game Bible, dependency DAG, retry/cancellation, stale revision, legacy/read-only, strict OBJ parser and quality contract suites passed. Genuine primitive external job publication, actual controller exit, lost acknowledgement reconciliation and duplicate replay passed.

Boundaries: the bounded geometry/marker profiles establish measured spatial placement, registered reference integrity and AABB containment for the supported managed content-only maps. Runtime travel, collision/navigation, terrain/streaming, general spatial transforms, arbitrary mesh generation and seamless incremental rebuilding remain subsequent engineering gates.

## Verified v0.1.8 local development packages

Source checkpoint `0cb182f08d440dd3dcf72b4bacfd17b7f08deb3f`. Two independent builds produced identical archives. Both extracted marketplace inventories passed SHA-256 and privacy checks and all 3,700 shared runtime files matched. The actual package lifecycle used the installed Codex CLI 0.180.0-alpha.5.1, Claude Code 2.1.358, Node.js 24.24.0, npm 11.21.3, Python 3.15.3 and UE 5.9.0. Both host marketplaces were extracted into an independent local directory outside the development checkout. All test installations used isolated or local disposable project scope and were removed after verification.

| Final local archive (`dist/0.1.8-final`) | SHA-256 |
| --- | --- |
| `codex-aaa-game-builder-0.1.8.zip` | `2288af3cbbc731cfbb26628d1c34be44e50c54d9895c20151b7b6e8207b3b18e` |
| `claude-code-aaa-game-builder-0.1.8.zip` | `e4121b3deec359cabcd9d202679e8219461fdefb69234337b388f5ae3b0f9969` |

For reproduction, build the same source into fresh directories, prepare `world-host-fixture.json` with distinct run UUIDs on the completed disposable layout fixture, and exercise the native harness. The harness preserves diagnostic logs privately outside Git and requires first-party Claude subscription authentication.

```powershell
python scripts/build-plugins.py --output dist/0.1.8-candidate --version 0.1.8
python scripts/build-plugins.py --output dist/repro-0.1.8-candidate --version 0.1.8
node tests/integration/world-host-fixture.mjs "<completed disposable workspace>" . setup
python tests/integration/world-native-lifecycle.py "<new external validation directory>" "<same workspace>" setup
python tests/integration/world-native-lifecycle.py "<external validation directory>" "<same workspace>" codex
python tests/integration/world-native-lifecycle.py "<external validation directory>" "<same workspace>" claude
python tests/integration/world-native-lifecycle.py "<external validation directory>" "<same workspace>" reinstall
```

- Native Codex discovered the shared world-layout tools and packaged production skill, read both approved layout versions, recorded an exact pending layout proposal and replayed it without duplicating it. Attempted initial recompilation over existing level IDs returned `WORLD_LAYOUT_RECONCILIATION_REQUIRED`. Actual UE reopening of the independent third location under its current approved layout v2 profile passed, including actual geometry bounds. Native read-only and foreign-project writes were denied. A v0.1.7-created legacy memory-only fixture retained its approved Bible and production plan; unauthorized job writes were denied.
- Native Claude Code read the exact approved layout history and the Codex-persisted pending proposal, then made a separate actual UE spatial validation request on the same approved independent location. Both hosts' finalized report and run digests matched the SQLite journal. Foreign-project reads and validation were rejected. Claude likewise read the v0.1.7 legacy Bible and plan and rejected the denied job operation. The pending proposal remains pending without owner approval.
- Actual native uninstall/reinstall in both hosts preserved byte-exact memory/editor journals, source and saved packages, layout history and both distinct persistent measurement runs. Reinstalled hosts independently read the same current evidence; extracted-runtime verification matched it. Native test registrations were removed and v0.1.7 archive checksums independently reverified. The tested byte-identical v0.1.8 archives were copied to the final local directory without a public release.

## Next Phase 2 milestone

Verify a narrow runtime connection mechanism for UE 5.9.0 on an original disposable content-only project. Start from the approved canonical location, level and endpoint identities. Establish a typed owner-approved runtime-link contract and real runtime launch/inspection adapter using verifiable supported engine APIs. Exercise an actual playable route from the source marker to the destination marker (and reverse if declared bidirectional), measure collision/reachability, arrival location, continuity of coordinate frame and stable referenced asset identities, and retain an unrelated comparison level and its package/evidence hashes. Include authorized failure, cancellation, recovery and rollback contracts for runtime-relevant changes before expanding world capabilities. Continue broader geometry, materials, textures and incremental existing-map realization in subsequent scoped gates. Phase 2 remains open.
