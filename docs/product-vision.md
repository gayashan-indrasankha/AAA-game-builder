# Product vision and founder requirements

Recorded from the project planning conversation, 20 December 2026. This is a product-focused synthesis, not a verbatim transcript.

## The problem

A person can have an excellent original game idea or story and use modern coding agents to write code, yet struggle to turn it into an actual high-quality story-driven game. Code generation alone does not solve the full production problem: natural acting and locomotion, coherent environments, character rigs, facial emotion, voice, lip synchronization, cinematic staging, contextual sound, gameplay continuity, and quality assurance. Procedural-looking robotic animation is specifically unacceptable as the desired end state.

Motion capture often helps, but the product should coordinate suitable existing animation, retargeting, procedural techniques, licensed motion libraries, capture and generation tools rather than requiring every user to have a studio or capture suit. The required outcome is natural-looking, integrated game performance; the integration method can vary.

## The product

Build the **builder**: a reusable plugin/extension that specializes Codex and Claude Code in AAA-caliber game production. It should let users provide an original idea, a story written elsewhere or generated with an assistant, and subsequent prompts in ordinary language. It must coordinate actual production tools and persistent project state, not just supply generic instructions or output isolated code snippets.

The inspiration is the general specialization pattern discussed in relation to REA (Reverse Engineer Anything): enhance an existing AI agent with a domain-specific workflow, knowledge, tools and quality checks. AAA Game Builder is a separate original project, not a clone or reverse-engineering tool, and has no required REA dependency.

## Required capabilities

| ID | Founder requirement | Expected result |
|---|---|---|
| V-01 | Idea/story to actual game | An editable, playable game project with gameplay, not a screenplay or cinematic-only video |
| V-02 | Story generation and continuity | Plan chapters, dialogue, missions, motivations, chronology, character state and consequences; honor the approved canon over successive prompts |
| V-03 | Plan the whole world first | Establish a coherent map, geography, locations, scale, environmental rules and visual direction; implement connected environments incrementally |
| V-04 | World-aware asset production | Create or acquire appropriate original/licensed 3D models, textures, materials, props, rigs and environmental assets that fit the approved world |
| V-05 | Natural body performance | Realistic walk/run/turn/idle, body weight and posture, natural joint/skeleton movement, ground contacts, transitions, gestures and combat actions |
| V-06 | Natural facial acting | Emotional expressions, eye gaze, facial rig, subtle reactions and dialogue-aware performance |
| V-07 | Character voice continuity | Consistent character-specific voice, delivery, emotion, dialogue and timing; use authorized voices only |
| V-08 | Synchronized speech | Correct lip/viseme timing, audible dialogue and consistent facial/body performance aligned on one scene timeline |
| V-09 | Contextual game audio | Movement and surface-dependent footsteps, clothing/foley, ambient sound, impact and fictional combat sound effects, spatial sound, music and mixing |
| V-10 | Drama and cinematic scenes | Multi-character acting, scene blocking, cinematic camera, lighting, synchronized audio, cuts and seamless handoff back to player control |
| V-11 | Consistent scene-by-scene development | Update the existing world and game using chapter-by-chapter prompts; preserve stable character, environment, asset, voice and plot identities |
| V-12 | Interactive mechanics and runtime | Playable input, interactions, combat where relevant, NPC behavior, objectives, state progression, transitions and packaging |
| V-13 | Quality management | Detect defects in builds, movement, acting, gameplay, synchronization and consistency; repair and retest with evidence and explicit unresolved issues |
| V-14 | Reusability | Installable integrations for both agents sharing one production core, applicable to new original game projects |
| V-15 | AAA-caliber ambition | Evaluate naturalness, art direction, playable scope, polish, stability, performance and production scalability independently; never equate an attractive render with proven AAA quality |

## Intended workflow

1. Install the extension in Codex or Claude Code; discover tools, dependencies, permissions and engine version.
2. Supply the original idea/story and creative preferences, optionally with owned assets.
3. Build an editable project bible, world/map plan, character roster, story plan, style direction, asset plan, production budgets and quality gates.
4. Present the plan and material choices for approval.
5. Build world, assets and systems as dependency-aware work packages. Reuse approved existing content.
6. Produce chapter/scene performances: body and face motion, voices, contextual audio, cinematics and interactive runtime logic.
7. Run playtests and measurable validations; use bounded corrective iteration and human review for artistic judgment.
8. Apply subsequent prompts as explicit revisions; preserve canon and checkpoints.
9. Deliver editable source and a runnable packaged build for a supported target once verified.

## Scope and product strategy

- The desired product is the extension/builder itself, not a single game. A test scene or benchmark game is supporting evidence only.
- The founder wants to own a product that can serve a global market. Commercial demand, pricing and distribution remain hypotheses to validate, not promises.
- No fixed 30-day deadline; quality and real capabilities take precedence. Develop incrementally without shrinking the ultimate product vision.
- The earlier discussion of a standalone game, generic SaaS, playable-ad maker and other income paths was exploratory; the chosen project is this game-production builder.
- Existing technical recommendations are recorded in the [decision register](decisions.md) and [master blueprint](AAA-AI-Game-Builder-Blueprint-v0.1.md).
