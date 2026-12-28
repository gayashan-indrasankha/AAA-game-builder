"""Original disposable content-only runtime feasibility project."""
import json
from pathlib import Path
import unreal


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
editor = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
cube = unreal.load_asset('/Engine/BasicShapes/Cube.Cube')


def block(label, position, scale):
    actor = actors.spawn_actor_from_class(unreal.StaticMeshActor, unreal.Vector(*position))
    require(actor, 'Cannot spawn probe cube')
    actor.set_actor_label(label)
    actor.static_mesh_component.set_static_mesh(cube)
    actor.set_actor_scale3d(unreal.Vector(*scale))
    return actor


for name, marker in [('A', 500), ('B', -500), ('C', 0)]:
    require(levels.new_level('/Game/RuntimeProbe/' + name, False), 'Cannot create original probe map')
    block('Floor_' + name, (0, 0, -25), (10, 5, 0.5))
    block('Marker_' + name, (marker, 0, 250), (0.2, 0.2, 0.5)).set_actor_enable_collision(False)
    if name == 'A':
        block('ProbeObstacle', (200, 170, 100), (0.5, 0.5, 2))
    require(levels.save_current_level(), 'Cannot save probe map')

require(levels.new_level('/Game/RuntimeProbe/Route', False), 'Cannot create persistent route')
world = editor.get_editor_world()
for name, origin in [('A', 0), ('B', 1000)]:
    stream = unreal.EditorLevelUtils.add_level_to_world_with_transform(world, '/Game/RuntimeProbe/' + name,
        unreal.LevelStreamingAlwaysLoaded, unreal.Transform(location=unreal.Vector(origin, 0, 0)))
    require(stream, 'Cannot add translated sublevel')

require(levels.set_current_level_by_name(unreal.Name('Route')), 'Cannot select persistent route')

nav = actors.spawn_actor_from_class(unreal.NavMeshBoundsVolume, unreal.Vector(500, 0, 100))
require(nav, 'Navmesh volume unavailable')
nav.set_actor_label('RuntimeProbeNavigation')
nav.set_actor_scale3d(unreal.Vector(20, 7, 6))
start = actors.spawn_actor_from_class(unreal.PlayerStart, unreal.Vector(-400, 180, 100))
require(start, 'PlayerStart unavailable')
character = actors.spawn_actor_from_class(unreal.Character, unreal.Vector(0, 0, 100))
require(character, 'Native test character unavailable')
character.set_actor_label('RuntimeProbeCharacter')
character.set_editor_property('auto_possess_ai', unreal.AutoPossessAI.PLACED_IN_WORLD)
character.set_editor_property('ai_controller_class', unreal.AIController)
character.character_movement.set_editor_property('max_walk_speed', 300.0)
require(levels.save_current_level(), 'Cannot save linked persistent level')
require('/Game/RuntimeProbe/Route.Route:' in character.get_path_name(), 'Test character must belong to persistent level')
out = {'engine': unreal.SystemLibrary.get_engine_version(), 'nav_bounds': str(nav.get_actor_bounds(False)),
       'character': character.get_path_name(), 'play_actions': [name for name in dir(levels) if 'play' in name],
       'nav_actions': [name for name in dir(unreal.NavigationSystemV1) if 'path' in name or 'build' in name],
       'stream_actions': [name for name in dir(unreal.LevelStreaming) if 'loaded' in name or 'visible' in name],
       'net_modes': [name for name in dir(unreal.PlayNetMode) if name.isupper()]}
Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_dir()), 'prepared.json').write_text(json.dumps(out), encoding='utf-8')
print('Runtime feasibility preparation complete')
