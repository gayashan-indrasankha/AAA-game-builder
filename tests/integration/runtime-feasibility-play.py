"""Editor-side driver for a ticking, native Play-In-Editor game world."""
import json
import math
from pathlib import Path
import time
import traceback
import unreal

levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
editor = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
project = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_dir()))
begin = time.monotonic()
phase = 'start'
report = {'engine': unreal.SystemLibrary.get_engine_version(), 'samples': [], 'paths': [], 'streaming': []}
character = None
controller = None
last_sample = 0
target = None
finished = 0
arrival_tolerance = 40.0


def vector(value):
    return [value.x, value.y, value.z]


def done(ok, error=None):
    global phase, finished
    report.update(ok=ok, error=error)
    (project / 'runtime-result.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    phase = 'finish'
    finished = time.monotonic()
    if editor.get_game_world():
        levels.editor_request_end_play()


def go(world, x):
    global target
    target = unreal.Vector(x, 0, 100)
    path = unreal.NavigationSystemV1.find_path_to_location_synchronously(world, character.get_actor_location(), target, character)
    result = {'target': vector(target), 'valid': bool(path and path.is_valid()), 'partial': bool(path and path.is_partial()),
              'points': [vector(point) for point in path.path_points] if path else []}
    report['paths'].append(result)
    if not result['valid'] or result['partial']:
        raise RuntimeError('No complete native navigation path')
    status = controller.move_to_location(target, 15.0, False, True, True, False, None, False)
    result['move_request'] = str(status)


def hit_data(hit):
    if hit is None:
        return None
    fields = hit.to_tuple()
    return {'blocking': fields[0], 'actor': fields[9].get_path_name() if fields[9] else None,
            'point': vector(fields[5]), 'normal': vector(fields[7])}


def collision(world):
    ignores = [character, unreal.GameplayStatics.get_player_pawn(world, 0)]
    ignores = [actor for actor in ignores if actor]
    for x in (0, 1000):
        hit = unreal.SystemLibrary.line_trace_single(world, unreal.Vector(x, 0, 200), unreal.Vector(x, 0, -100),
            unreal.TraceTypeQuery.TRACE_TYPE_QUERY1, False, ignores, unreal.DrawDebugTrace.NONE)
        report.setdefault('floor_hits', []).append(hit_data(hit))
    radius = character.capsule_component.get_scaled_capsule_radius()
    half_height = character.capsule_component.get_scaled_capsule_half_height()
    report['capsule'] = [radius, half_height]
    for name, y in [('clear', 0), ('blocked', 170)]:
        hit = unreal.SystemLibrary.capsule_trace_single_by_profile(world, unreal.Vector(0, y, 100), unreal.Vector(1000, y, 100), radius,
            half_height, unreal.Name('Pawn'), False, ignores, unreal.DrawDebugTrace.NONE)
        report.setdefault('sweeps', {})[name] = hit_data(hit)


def tick(delta):
    global phase, character, controller, last_sample
    try:
        now = time.monotonic()
        if phase == 'finish':
            if now - finished > 2:
                unreal.SystemLibrary.execute_console_command(editor.get_editor_world(), 'QUIT_EDITOR')
                return False
            return True
        if now - begin > 90:
            done(False, 'Runtime tick deadline expired in ' + phase)
            return True
        if phase == 'start':
            if editor.get_editor_world() and now - begin > 2:
                settings = levels.get_play_settings()
                settings.set_editor_property('play_number_of_clients', 1)
                settings.set_editor_property('run_under_one_process', True)
                settings.set_editor_property('launch_separate_server', False)
                settings.set_editor_property('play_net_mode', unreal.PlayNetMode.PIE_STANDALONE)
                levels.editor_request_begin_play_with_settings(settings)
                phase = 'wait'
            return True
        world = editor.get_game_world()
        if not world:
            return True
        if phase == 'wait':
            found = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Character)
            if not found or not found[0].get_controller():
                return True
            character = found[0]
            controller = character.get_controller()
            if not character.character_movement.is_moving_on_ground():
                return True
            report.update(world=world.get_path_name(), pawn=character.get_path_name(), controller=controller.get_class().get_name(),
                          initial=vector(character.get_actor_location()))
            for name in ['A', 'B']:
                stream = unreal.GameplayStatics.get_streaming_level(world, unreal.Name('/Game/RuntimeProbe/' + name))
                report['streaming'].append({'name': name, 'loaded': bool(stream and stream.is_level_loaded()), 'visible': bool(stream and stream.is_level_visible()),
                                             'package': stream.get_loaded_level().get_path_name() if stream and stream.get_loaded_level() else None})
            report['markers'] = [{'label': actor.get_actor_label(), 'path': actor.get_path_name(), 'position': vector(actor.get_actor_location())}
                                 for actor in unreal.GameplayStatics.get_all_actors_of_class(world, unreal.StaticMeshActor)]
            report['navigation'] = [str(actor.get_path_name()) for actor in unreal.GameplayStatics.get_all_actors_of_class(world, unreal.RecastNavMesh)]
            collision(world)
            go(world, 1000)
            phase = 'forward'
        if phase in ('forward', 'reverse'):
            location = character.get_actor_location()
            if now - last_sample >= 0.15:
                report['samples'].append({'phase': phase, 'position': vector(location), 'velocity': vector(character.get_velocity()),
                                          'rotation': str(character.get_actor_rotation()), 'seconds': now - begin})
                last_sample = now
            remaining = math.hypot(location.x - target.x, location.y - target.y)
            if remaining <= arrival_tolerance and controller.get_move_status() == unreal.PathFollowingStatus.IDLE:
                if phase == 'forward':
                    report['forward_arrival'] = vector(location)
                    go(world, 0)
                    phase = 'reverse'
                else:
                    report['reverse_arrival'] = vector(location)
                    done(True)
        return True
    except Exception:
        done(False, traceback.format_exc())
        return True


handle = unreal.register_ticker_callback(tick, 0.05)
