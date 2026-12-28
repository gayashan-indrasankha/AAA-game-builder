# Quality and evaluation

The product must demonstrate more than basic code or visuals. Its central value proposition is high-quality coherent, playable production combining story, natural motion, acting, audio, cinematics and gameplay. This is an evaluation plan, not a result.

The verified local v0.1.7 distribution includes the first reusable [quality validation and bounded correction engine](phase1-quality.md), including actual measured automated criteria, explicit unavailable and human-review outcomes, and the native cross-host lifecycle. See the [capability matrix](capability-matrix.md) for the completed Phase 1 audit, measurement scope and remaining later-phase evidence gates.

## Quality contract per generated scene

- Narrative: stable story/character/world IDs, timeline continuity, dialogue conditions, objectives, correct player/NPC state.
- Environment: consistent units/scale, asset identity, materials, connected spaces, navigation/collision, lighting/art direction and performance budget.
- Skeleton and locomotion: compatible rig hierarchy, retargeting, anatomical constraints, movement speed and weight shifts, grounded feet, contact timing, turns, blends, walk/run/idle transitions, terrain interaction, no conspicuous sliding/penetration/joint pops.
- Facial and voice: eye gaze, emotional expression appropriate to dialogue, consistent authorized voice and performance, viseme/phoneme alignment, body/face/voice continuity.
- Audio: footsteps correspond to contact and surface; clothing/foley, impacts and fictional combat effects correspond to appropriate events; immersive ambience, spatial attenuation, intelligible dialogue, music and dynamic mixing; no missing or clipping cues.
- Cinematic: coherent blocking, shot sequence, lens/camera positions, framing, camera collision avoidance, lighting, common scene clock, audiovisual alignment and successful handoff back to player control.
- Gameplay: input response, objective completion, fail/retry behavior, NPC interactions, state persistence, ability to play through connected scenes.
- Runtime/release: build, cook, package, launch, memory/frame-time profile on specified hardware, no required missing assets or critical crashes, source and asset/licensing manifest.

## Evidence model

Every test records the test ID, software/asset version, project and scene ID, hardware/environment, exact threshold or rubric, observed measurement, pass/fail/blocked, artifact/evidence reference, defects and next action. A test not run is **not run**, never passed. Timing budgets and thresholds are set before each benchmark, based on scene requirements and capture/sample rate. Human review is required where measurable proxies cannot establish artistic quality.

Suggested benchmark prompts: cautious forest walk and reaction; original dialogue with emotional turn and lip sync; playable multi-character encounter with cinematic transition; connected chapter revision that must preserve story and voice continuity. These are fixture scenarios, not the product.

## Comparison methodology

Compare the same host/model, original brief, assets, machine, engine, allowed tools, time/budget and reviewer rubric with and without the builder. Record build/play success, human interventions, defects, editability, consistency, motion/audio timing and blind independent scoring of acting, movement, sound, cinematics, responsiveness and narrative. Repeat with several prompts and runs; report worst cases and limitations. Do not claim AAA capability from a cherry-picked render or a single scene.

## Corrective loop

Detect -> classify -> propose scoped repair -> checkpoint -> apply -> revalidate affected dependencies -> pass or report failure. Limits on retries, time and provider cost; require approval for breaking canon, external data transfer, billable work or destructive changes. Retain last accepted version. Public reports must distinguish verified automated measurements, human judgment, proposals and untested capabilities.
