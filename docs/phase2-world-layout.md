# Phase 2 first milestone — canonical world layout and managed-level realization

Status: proposed next implementation milestone. Phase 1 native package acceptance is complete. This document defines the next scope and acceptance gate; Phase 2 has no implementation or test result yet.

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
