"""Fixed commandlet: prepare or independently inspect a persistent runtime route."""
import importlib.util
from pathlib import Path

import unreal

helper_spec = importlib.util.spec_from_file_location('aaa_runtime_link_common', Path(__file__).with_name('runtime_link_common.py'))
common = importlib.util.module_from_spec(helper_spec)
helper_spec.loader.exec_module(common)


def route_actors(actors, spec):
    roles = {}
    for actor in actors:
        role = common.runtime_role(actor)
        if role:
            common.require(common.actor_level(actor, spec) == spec['routeId'] and role not in roles, 'Unexpected runtime actor role')
            roles[role] = actor
    common.require(set(roles) == {'character', 'navigation', 'player_start'}, 'Runtime actor composition changed')
    character, navigation, start = (roles[name] for name in ('character', 'navigation', 'player_start'))
    common.require(character.get_class().get_name() == 'Character' and navigation.get_class().get_name() == 'NavMeshBoundsVolume'
                   and start.get_class().get_name() == 'PlayerStart', 'Runtime actor class changed')
    common.require(common.near(common.vector(character.get_actor_location()), spec['source']['spawn']) and common.near(common.vector(start.get_actor_location()), spec['playerStart']), 'Probe or player start position changed')
    rotation = character.get_actor_rotation()
    expected_yaw = common.yaw(spec['source']['spawn'], spec['destination']['spawn'])
    common.require(abs(((rotation.yaw - expected_yaw + 180) % 360) - 180) <= 0.01 and abs(rotation.pitch) <= 0.01 and abs(rotation.roll) <= 0.01, 'Probe start heading changed')
    common.require(common.near(common.vector(character.get_actor_scale3d()), [1, 1, 1]) and common.near(common.vector(start.get_actor_scale3d()), [1, 1, 1]), 'Probe or player start scale changed')
    common.require(character.get_editor_property('auto_possess_ai') == unreal.AutoPossessAI.PLACED_IN_WORLD
                   and character.get_editor_property('ai_controller_class').get_name() == 'AIController', 'Probe controller setting changed')
    criteria = spec['criteria']
    common.require(abs(character.capsule_component.get_scaled_capsule_radius() - criteria['agentRadiusCm']) <= 0.01
                   and abs(character.capsule_component.get_scaled_capsule_half_height() - criteria['agentHalfHeightCm']) <= 0.01
                   and abs(character.character_movement.get_editor_property('max_walk_speed') - criteria['maxWalkSpeedCmS']) <= 0.01, 'Probe movement setting changed')
    origin, extent = navigation.get_actor_bounds(False)
    minimum = [origin.x - extent.x, origin.y - extent.y, origin.z - extent.z]
    maximum = [origin.x + extent.x, origin.y + extent.y, origin.z + extent.z]
    common.require(common.near(minimum, spec['navBounds']['min'], 0.1) and common.near(maximum, spec['navBounds']['max'], 0.1), 'Navigation bounds changed')
    return character, navigation, start


def inspect_route(spec):
    editor = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
    actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_all_level_actors()
    world = editor.get_editor_world()
    common.require(world and world.get_path_name().startswith(common.level_path(spec['routeId']) + '.'), 'Route is not the current editor world')
    streams = common.stream_reports(world, spec)
    common.verify_actors(actors, spec)
    character, navigation, start = route_actors(actors, spec)
    return {'levelId': spec['routeId'], 'package': common.level_path(spec['routeId']), 'actors': [], 'totalActors': 3,
            'runtimeRoute': {'spec': spec, 'streams': streams, 'characterGuid': common.guid(character),
                             'navGuid': common.guid(navigation), 'playerStartGuid': common.guid(start)}}


def create_route(spec):
    levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    editor = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
    package = common.level_path(spec['routeId'])
    common.require(not unreal.EditorAssetLibrary.does_asset_exist(package), 'Route package already exists')
    for endpoint in (spec['source'], spec['destination']):
        common.require(unreal.EditorAssetLibrary.does_asset_exist(common.level_path(endpoint['levelId'])), 'Approved source or destination map unavailable')
    common.require(levels.new_level(package, False), 'Cannot create nonpartitioned route map')
    world = editor.get_editor_world()
    for endpoint in (spec['source'], spec['destination']):
        stream = unreal.EditorLevelUtils.add_level_to_world_with_transform(world, common.level_path(endpoint['levelId']),
            unreal.LevelStreamingAlwaysLoaded, unreal.Transform(location=unreal.Vector(*endpoint['origin'])))
        common.require(stream, 'Cannot attach approved translated level')
    common.require(levels.set_current_level_by_name(unreal.Name(package.rsplit('/', 1)[1])), 'Cannot select persistent route')

    def spawn(role, kind, position, rotation=None):
        actor = actors.spawn_actor_from_class(kind, unreal.Vector(*position), rotation or unreal.Rotator())
        common.require(actor and common.actor_level(actor, spec) == spec['routeId'], 'Actor spawned outside persistent route')
        actor.set_editor_property('tags', [unreal.Name('AAARuntime:' + role)])
        actor.set_actor_label('AAA_Runtime_' + role)
        return actor

    minimum, maximum = spec['navBounds']['min'], spec['navBounds']['max']
    center = [(lo + hi) / 2 for lo, hi in zip(minimum, maximum)]
    half = [(hi - lo) / 2 for lo, hi in zip(minimum, maximum)]
    nav = spawn('navigation', unreal.NavMeshBoundsVolume, center)
    base_center, extent = nav.get_actor_bounds(False)
    base = common.vector(extent)
    common.require(common.near(common.vector(base_center), center) and all(value > 0 for value in base), 'Unexpected base navigation volume')
    nav.set_actor_scale3d(unreal.Vector(*(size / original for size, original in zip(half, base))))
    spawn('player_start', unreal.PlayerStart, spec['playerStart'])
    rotation = unreal.Rotator(0, 0, common.yaw(spec['source']['spawn'], spec['destination']['spawn']))
    character = spawn('character', unreal.Character, spec['source']['spawn'], rotation)
    character.set_editor_property('auto_possess_ai', unreal.AutoPossessAI.PLACED_IN_WORLD)
    character.set_editor_property('ai_controller_class', unreal.AIController)
    character.character_movement.set_editor_property('max_walk_speed', spec['criteria']['maxWalkSpeedCmS'])
    report = inspect_route(spec)
    # Never save streamed sublevels. Existing publication checks compare every
    # staged resource and permit only the new persistent route map.
    common.require(levels.save_current_level(), 'Cannot save persistent route map')
    return report


def main():
    request, response, key = common.signed_request({'runtime_prepare', 'runtime_inspect'})
    try:
        spec = request['spec']
        if request['action'] == 'runtime_prepare':
            report = create_route(spec)
        else:
            levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
            common.require(levels.load_level(common.level_path(spec['routeId'])), 'Cannot independently reopen route map')
            report = inspect_route(spec)
        common.signed_reply(request, response, key, 'route', report)
    except Exception as error:
        unreal.log_warning('AAA runtime route worker: ' + str(error))
        common.signed_reply(request, response, key, 'route', None, 'Fixed route operation failed; inspect private editor log')


main()
