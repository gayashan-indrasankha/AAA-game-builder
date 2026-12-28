"""Fixed authenticated driver for a ticking native PIE game world."""
import importlib.util
import math
from pathlib import Path
import time

import unreal


helper_spec = importlib.util.spec_from_file_location('aaa_runtime_link_common', Path(__file__).with_name('runtime_link_common.py'))
common = importlib.util.module_from_spec(helper_spec)
helper_spec.loader.exec_module(common)


def hit_data(hit, spec):
    if hit is None:
        return None
    fields = hit.to_tuple()
    actor = fields[9]
    return {'blocking': bool(fields[0]), 'actorId': common.actor_identity(actor) if actor else None,
            'levelId': common.actor_level(actor, spec) if actor else None,
            'path': actor.get_path_name() if actor else None,
            'point': common.vector(fields[5]), 'normal': common.vector(fields[7])}


class RuntimeDriver:
    def __init__(self, request, response, key):
        self.request, self.response, self.key = request, response, key
        self.spec = request['spec']
        self.criteria = self.spec['criteria']
        self.levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
        self.editor = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
        self.started = time.monotonic()
        self.phase = 'start'
        self.character = None
        self.controller = None
        self.leg = None
        self.leg_started = None
        self.last_sample = None
        self.finished_at = None
        self.report = {'world': None, 'controller': None, 'capsule': None, 'streams': [], 'actors': [],
                       'floors': [], 'clearance': {'hit': None}, 'legs': []}

    def finish(self, error=None):
        if self.phase == 'finish':
            return
        self.phase = 'finish'
        self.finished_at = time.monotonic()
        if self.controller:
            self.controller.stop_movement()
        common.signed_reply(self.request, self.response, self.key, 'runtime', self.report if error is None else None, error)
        if self.editor.get_game_world():
            self.levels.editor_request_end_play()

    def ignored_pawns(self, world):
        return [actor for actor in (self.character, unreal.GameplayStatics.get_player_pawn(world, 0)) if actor]

    def ground_trace(self, world, position):
        surface = self.spec['surfaceZ']
        start = unreal.Vector(position[0], position[1], max(position[2] + 100, surface + 200))
        end = unreal.Vector(position[0], position[1], surface - 100)
        hit = unreal.SystemLibrary.line_trace_single(world, start, end, unreal.TraceTypeQuery.TRACE_TYPE_QUERY1, False,
                                                    self.ignored_pawns(world), unreal.DrawDebugTrace.NONE)
        return hit_data(hit, self.spec)

    def measure_scene(self, world):
        spec = self.spec
        self.report['world'] = world.get_path_name()
        self.report['controller'] = self.controller.get_class().get_name()
        common.require(self.report['controller'] == 'AIController', 'Unexpected runtime controller')
        capsule = self.character.capsule_component
        radius, half_height = capsule.get_scaled_capsule_radius(), capsule.get_scaled_capsule_half_height()
        speed = self.character.character_movement.get_editor_property('max_walk_speed')
        self.report['capsule'] = {'radius': radius, 'halfHeight': half_height, 'maxWalkSpeed': speed}
        self.report['streams'] = common.stream_reports(world, spec, runtime=True)
        common.require(all(item['loaded'] and item['visible'] for item in self.report['streams']), 'Runtime sublevels unavailable')
        self.report['actors'] = common.verify_actors(unreal.GameplayStatics.get_all_actors_of_class(world, unreal.StaticMeshActor), spec)
        for endpoint in (spec['source'], spec['destination']):
            self.report['floors'].append({'levelId': endpoint['levelId'], 'hit': self.ground_trace(world, endpoint['spawn'])})
        hit = unreal.SystemLibrary.capsule_trace_single_by_profile(world, unreal.Vector(*spec['source']['spawn']),
            unreal.Vector(*spec['destination']['spawn']), radius, half_height, unreal.Name('Pawn'), False,
            self.ignored_pawns(world), unreal.DrawDebugTrace.NONE)
        self.report['clearance'] = {'hit': hit_data(hit, spec)}

    def new_leg(self, direction, source, destination):
        return {'direction': direction, 'fromLevelId': source['levelId'], 'toLevelId': destination['levelId'],
                'target': destination['spawn'], 'path': {'valid': False, 'partial': False, 'points': [], 'moveRequest': None},
                'samples': [], 'arrival': None, 'failure': None}

    def sample(self, now):
        location = self.character.get_actor_location()
        measurement = {'seconds': now - self.leg_started, 'position': common.vector(location),
                       'velocity': common.vector(self.character.get_velocity()), 'yaw': self.character.get_actor_rotation().yaw,
                       'grounded': bool(self.character.character_movement.is_moving_on_ground())}
        common.require(len(self.leg['samples']) < 256, 'Runtime sample budget exceeded')
        self.leg['samples'].append(measurement)
        self.last_sample = now
        return measurement

    def begin_leg(self, world, direction):
        source, destination = self.spec['source'], self.spec['destination']
        if direction == 'reverse':
            source, destination = destination, source
        self.leg = self.new_leg(direction, source, destination)
        self.report['legs'].append(self.leg)
        self.leg_started = time.monotonic()
        self.sample(self.leg_started)
        if not self.leg['samples'][0]['grounded']:
            self.leg['failure'] = 'PROBE_NOT_GROUNDED'
            self.end_leg(world, False)
            return
        target = unreal.Vector(*destination['spawn'])
        path = unreal.NavigationSystemV1.find_path_to_location_synchronously(world, self.character.get_actor_location(), target, self.character)
        self.leg['path'] = {'valid': bool(path and path.is_valid()), 'partial': bool(path and path.is_partial()),
                            'points': [common.vector(point) for point in path.path_points] if path else [], 'moveRequest': None}
        if not self.leg['path']['valid'] or self.leg['path']['partial']:
            self.leg['failure'] = 'NO_COMPLETE_NAVIGATION_PATH'
            self.end_leg(world, False)
            return
        common.require(len(self.leg['path']['points']) <= 256, 'Runtime path point budget exceeded')
        status = self.controller.move_to_location(target, 15.0, False, True, True, False, None, False)
        self.leg['path']['moveRequest'] = str(status)
        if 'REQUEST_SUCCESSFUL' not in str(status):
            self.leg['failure'] = 'MOVE_REQUEST_REJECTED'
            self.end_leg(world, False)
            return
        self.phase = 'moving'

    def end_leg(self, world, reached):
        if self.leg['direction'] == 'forward' and self.spec['direction'] == 'bidirectional':
            if reached:
                self.begin_leg(world, 'reverse')
                return
            skipped = self.new_leg('reverse', self.spec['destination'], self.spec['source'])
            skipped['failure'] = 'FORWARD_NOT_REACHED'
            self.report['legs'].append(skipped)
        self.finish()

    def update_leg(self, world, now):
        move_status = self.controller.get_move_status()
        idle = move_status == unreal.PathFollowingStatus.IDLE
        expired = now - self.leg_started >= self.criteria['maxLegSeconds']
        if now - self.last_sample >= 0.15 or idle or expired:
            sample = self.sample(now)
        else:
            return
        if not idle and not expired:
            return
        self.leg['arrival'] = {'position': sample['position'], 'yaw': sample['yaw'], 'grounded': sample['grounded'],
                               'support': self.ground_trace(world, sample['position']), 'moveStatus': str(move_status)}
        horizontal = math.dist(sample['position'][:2], self.leg['target'][:2])
        vertical = abs(sample['position'][2] - self.leg['target'][2])
        reached = idle and sample['grounded'] and horizontal <= self.criteria['arrivalToleranceCm'] and vertical <= self.criteria['verticalToleranceCm']
        if not reached:
            self.leg['failure'] = 'MOVEMENT_DEADLINE' if expired and not idle else 'ARRIVAL_OUTSIDE_TOLERANCE'
            self.controller.stop_movement()
        self.end_leg(world, reached)

    def tick(self, delta):
        try:
            now = time.monotonic()
            if self.phase == 'finish':
                if now - self.finished_at > 2:
                    unreal.SystemLibrary.execute_console_command(self.editor.get_editor_world(), 'QUIT_EDITOR')
                    return False
                return True
            if now - self.started > 90:
                self.finish('Fixed PIE runtime exceeded internal deadline')
                return True
            if self.phase == 'start':
                editor_world = self.editor.get_editor_world()
                if editor_world and now - self.started > 2:
                    common.require(editor_world.get_path_name().startswith(common.level_path(self.spec['routeId']) + '.'), 'Unexpected editor startup map')
                    settings = self.levels.get_play_settings()
                    settings.set_editor_property('play_number_of_clients', 1)
                    settings.set_editor_property('run_under_one_process', True)
                    settings.set_editor_property('launch_separate_server', False)
                    settings.set_editor_property('play_net_mode', unreal.PlayNetMode.PIE_STANDALONE)
                    self.levels.editor_request_begin_play_with_settings(settings)
                    self.phase = 'waiting'
                return True
            world = self.editor.get_game_world()
            if not world:
                return True
            if self.phase == 'waiting':
                found = [actor for actor in unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Character)
                         if common.runtime_role(actor) == 'character']
                common.require(len(found) <= 1, 'Duplicate route probe character')
                if not found or not found[0].get_controller():
                    return True
                self.character, self.controller = found[0], found[0].get_controller()
                if not self.character.character_movement.is_moving_on_ground() and now - self.started < 35:
                    return True
                self.measure_scene(world)
                self.begin_leg(world, 'forward')
            elif self.phase == 'moving':
                self.update_leg(world, now)
            return True
        except Exception as error:
            unreal.log_warning('AAA runtime PIE worker: ' + str(error))
            self.finish('Fixed runtime inspection failed; inspect private editor log')
            return True


request, response, key = common.signed_request({'runtime_play'})
driver = RuntimeDriver(request, response, key)
handle = unreal.register_ticker_callback(driver.tick, 0.05)
