"""Authenticated and bounded input/report helpers for fixed runtime-link workers."""
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import re
import tempfile
import uuid

import unreal


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def fields(value, keys):
    require(type(value) is dict and set(value) == set(keys), 'Invalid fields')


def identifier(value):
    require(type(value) is str and str(uuid.UUID(value)) == value, 'Invalid identifier')
    return value


def number(value, low=-1000000, high=1000000):
    require(type(value) in (int, float) and math.isfinite(value) and low <= value <= high, 'Invalid numeric component')
    return value


def vector(value):
    return [value.x, value.y, value.z]


def vector_input(value):
    require(type(value) is list and len(value) == 3, 'Invalid coordinate')
    for component in value:
        number(component)


def near(a, b, tolerance=0.01):
    return len(a) == len(b) and all(abs(x - y) <= tolerance for x, y in zip(a, b))


def yaw(start, end):
    return math.degrees(math.atan2(end[1] - start[1], end[0] - start[0]))


def level_path(level_id):
    return '/Game/AAABuilder/L_' + identifier(level_id).replace('-', '')


def guid(actor):
    value = actor.get_editor_property('actor_guid')
    return unreal.GuidLibrary.conv_guid_to_string(value).replace('-', '').lower()


def actor_identity(actor):
    matches = [str(tag)[4:] for tag in actor.tags if str(tag).startswith('AAA:')]
    require(len(matches) <= 1, 'Conflicting managed actor identities')
    return identifier(matches[0]) if matches else None


def runtime_role(actor):
    matches = [str(tag)[11:] for tag in actor.tags if str(tag).startswith('AAARuntime:')]
    require(len(matches) <= 1, 'Conflicting runtime actor roles')
    return matches[0] if matches else None


def actor_level(actor, spec):
    path = actor.get_path_name()
    for level_id in (spec['routeId'], spec['source']['levelId'], spec['destination']['levelId']):
        package = level_path(level_id)
        leaf = package.rsplit('/', 1)[1]
        if path.startswith(package + '.') or re.match(r'^/Game/AAABuilder/UEDPIE_[0-9]+_' + leaf + r'\.', path):
            return level_id
    return None


def check_guid(value):
    require(type(value) is str and re.fullmatch('[0-9a-f]{32}', value), 'Invalid actor GUID')


def check_object_reference(value):
    require(type(value) is str and len(value) <= 256 and re.fullmatch(r'/Game/AAAAssets/[A-Za-z0-9_/]+\.[A-Za-z0-9_]+', value), 'Invalid registered object path')


def validate_spec(spec):
    fields(spec, ('schemaVersion', 'routeId', 'source', 'destination', 'direction', 'surfaceZ', 'playerStart', 'criteria', 'navBounds', 'expectedActors'))
    require(type(spec['schemaVersion']) is int and spec['schemaVersion'] == 1, 'Unsupported runtime link schema')
    identifier(spec['routeId'])
    require(spec['direction'] in ('forward', 'bidirectional'), 'Unsupported traversal direction')
    surface = number(spec['surfaceZ'])
    vector_input(spec['playerStart'])
    for endpoint in (spec['source'], spec['destination']):
        fields(endpoint, ('levelId', 'locationId', 'origin', 'endpointId', 'endpointWorld', 'endpointGuid', 'spawn', 'floorActorId'))
        for key in ('levelId', 'locationId', 'endpointId', 'floorActorId'):
            identifier(endpoint[key])
        check_guid(endpoint['endpointGuid'])
        for key in ('origin', 'endpointWorld', 'spawn'):
            vector_input(endpoint[key])
        require(endpoint['floorActorId'] != endpoint['endpointId'], 'Endpoint and support identities overlap')
        require(surface + 88 <= endpoint['spawn'][2] <= surface + 115, 'Unsupported spawn height')
    source, destination = spec['source'], spec['destination']
    require(len({spec['routeId'], source['levelId'], destination['levelId']}) == 3 and source['locationId'] != destination['locationId'], 'Level identity overlap')
    require(source['endpointId'] != destination['endpointId'] and near(source['endpointWorld'], destination['endpointWorld'], 1), 'Endpoint alignment mismatch')
    horizontal = math.dist(source['spawn'][:2], destination['spawn'][:2])
    require(300 <= horizontal <= 10000, 'Traversal distance exceeds supported bounds')
    require(math.dist(source['spawn'][:2], spec['playerStart'][:2]) >= 150, 'PlayerStart overlaps probe spawn')
    require(math.dist(destination['spawn'][:2], spec['playerStart'][:2]) >= 100, 'PlayerStart overlaps arrival')
    criteria = spec['criteria']
    fields(criteria, ('arrivalToleranceCm', 'verticalToleranceCm', 'headingToleranceDeg', 'agentRadiusCm', 'agentHalfHeightCm', 'maxWalkSpeedCmS', 'maxLegSeconds', 'minimumUpNormal'))
    for key, (low, high) in {'arrivalToleranceCm': (40, 40), 'verticalToleranceCm': (15, 15), 'headingToleranceDeg': (25, 25),
                             'agentRadiusCm': (34, 34), 'agentHalfHeightCm': (88, 88), 'maxWalkSpeedCmS': (300, 300),
                             'maxLegSeconds': (25, 25), 'minimumUpNormal': (0.95, 0.95)}.items():
        number(criteria[key], low, high)
    bounds = spec['navBounds']
    fields(bounds, ('min', 'max'))
    vector_input(bounds['min'])
    vector_input(bounds['max'])
    require(all(200 <= maximum - minimum <= 20000 for minimum, maximum in zip(bounds['min'], bounds['max'])), 'Unsupported navigation bounds')
    require(all(low <= value <= high for position in (source['spawn'], destination['spawn']) for low, value, high in zip(bounds['min'], position, bounds['max'])), 'Spawn outside navigation bounds')
    require(type(spec['expectedActors']) is list and 4 <= len(spec['expectedActors']) <= 64, 'Invalid managed actor scope')
    expected = {}
    for item in spec['expectedActors']:
        base = ('actorId', 'levelId', 'engineGuid', 'mesh')
        registered = 'assetId' in item
        fields(item, base + ('assetId', 'assetVersion', 'materials') if registered else base)
        identity = identifier(item['actorId'])
        require(identity not in expected and item['levelId'] in (source['levelId'], destination['levelId']), 'Unexpected actor scope')
        check_guid(item['engineGuid'])
        if registered:
            identifier(item['assetId'])
            require(type(item['assetVersion']) is int and 0 < item['assetVersion'] <= 100000, 'Invalid registered version')
            check_object_reference(item['mesh'])
            require(type(item['materials']) is list and 1 <= len(item['materials']) <= 32, 'Invalid material scope')
            for material in item['materials']:
                require(type(material) is str and 0 < len(material) <= 256 and re.fullmatch(r'/(?:Game|Engine)/[A-Za-z0-9_/]+\.[A-Za-z0-9_]+', material), 'Invalid material reference')
        else:
            require(item['mesh'] == '/Engine/BasicShapes/Cube.Cube', 'Unsupported unregistered actor mesh')
        expected[identity] = item
    for endpoint in (source, destination):
        marker = expected.get(endpoint['endpointId'])
        floor = expected.get(endpoint['floorActorId'])
        require(marker and marker['levelId'] == endpoint['levelId'] and marker['engineGuid'] == endpoint['endpointGuid'], 'Endpoint binding mismatch')
        require(floor and floor['levelId'] == endpoint['levelId'], 'Support binding mismatch')
    return spec


def signed_request(action_set):
    key_text = os.environ.get('AAA_BRIDGE_KEY', '')
    require(re.fullmatch('[0-9a-f]{64}', key_text), 'Invalid invocation key')
    key = bytes.fromhex(key_text)
    request_path, response_path = (Path(os.environ[name]) for name in ('AAA_BRIDGE_REQUEST', 'AAA_BRIDGE_RESPONSE'))
    require(request_path.is_absolute() and response_path.is_absolute() and request_path.parent == response_path.parent and not request_path.is_symlink() and not response_path.exists(), 'Invalid invocation files')
    envelope = json.loads(request_path.read_text(encoding='utf-8'))
    fields(envelope, ('payload', 'mac'))
    require(type(envelope['payload']) is str and type(envelope['mac']) is str, 'Invalid request envelope')
    payload = envelope['payload'].encode('utf-8')
    require(hmac.compare_digest(hmac.new(key, payload, hashlib.sha256).hexdigest(), envelope['mac']), 'Request authentication failed')
    request = json.loads(payload)
    fields(request, ('project_file', 'project_id', 'operation_id', 'action', 'spec'))
    identifier(request['project_id'])
    identifier(request['operation_id'])
    require(request['action'] in action_set, 'Unsupported worker action')
    actual_project = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.get_project_file_path())).resolve()
    require(actual_project == Path(request['project_file']).resolve(), 'Staged project identity mismatch')
    validate_spec(request['spec'])
    return request, response_path, key


def signed_reply(request, response_path, key, result_key, result, error=None):
    output = {'project_id': request['project_id'], 'operation_id': request['operation_id'],
              'engine_version': unreal.SystemLibrary.get_engine_version(), 'ok': error is None,
              'error': error, result_key: result}
    payload = json.dumps(output, separators=(',', ':'), ensure_ascii=False, allow_nan=False)
    envelope = {'payload': payload, 'mac': hmac.new(key, payload.encode('utf-8'), hashlib.sha256).hexdigest()}
    require(not response_path.exists(), 'Response already exists')
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=response_path.parent, delete=False) as temporary:
        json.dump(envelope, temporary)
        temporary.flush()
        os.fsync(temporary.fileno())
    os.replace(temporary.name, response_path)


def actor_report(actor, spec):
    actor_id = actor_identity(actor)
    require(actor_id and isinstance(actor, unreal.StaticMeshActor), 'Unsupported managed actor')
    level_id = actor_level(actor, spec)
    component = actor.static_mesh_component
    mesh = component.static_mesh
    require(mesh, 'Managed actor has no mesh')
    result = {'actorId': actor_id, 'levelId': level_id, 'engineGuid': guid(actor), 'mesh': mesh.get_path_name()}
    asset_tags = [str(tag)[9:] for tag in actor.tags if str(tag).startswith('AAAAsset:')]
    require(len(asset_tags) <= 1, 'Conflicting registered asset identities')
    if asset_tags:
        asset_id, version = asset_tags[0].split(':')
        result.update(assetId=identifier(asset_id), assetVersion=int(version), materials=[
            component.get_material(i).get_path_name() if component.get_material(i) else None for i in range(component.get_num_materials())])
    loc, rot, scale = actor.get_actor_location(), actor.get_actor_rotation(), actor.get_actor_scale3d()
    result['transform'] = {'position': vector(loc), 'rotation': [rot.roll, rot.pitch, rot.yaw], 'scale': vector(scale)}
    return result


def verify_actors(actors, spec):
    actual = [actor_report(actor, spec) for actor in actors if actor_identity(actor)]
    expected = sorted(spec['expectedActors'], key=lambda item: item['actorId'])
    actual.sort(key=lambda item: item['actorId'])
    require([{key: value for key, value in item.items() if key != 'transform'} for item in actual] == expected, 'Streamed actor identity or registered asset references changed')
    by_id = {item['actorId']: item for item in actual}
    for endpoint in (spec['source'], spec['destination']):
        require(near(by_id[endpoint['endpointId']]['transform']['position'], endpoint['endpointWorld'], 1), 'Streamed endpoint coordinates differ')
    return actual


def stream_reports(world, spec, runtime=False):
    # EditorLevelUtils exposes the world's actual loaded levels, including the
    # persistent route. The trusted worker authors exactly two streaming entries.
    levels = unreal.EditorLevelUtils.get_levels(world)
    require(len(levels) == 3, 'Runtime route contains unexpected loaded levels')
    reports = []
    for endpoint in (spec['source'], spec['destination']):
        stream = unreal.GameplayStatics.get_streaming_level(world, unreal.Name(level_path(endpoint['levelId'])))
        require(stream and stream.get_class().get_name() == 'LevelStreamingAlwaysLoaded', 'Expected always-loaded level missing')
        transform = stream.get_editor_property('level_transform')
        origin = vector(transform.translation)
        rotation = transform.rotation
        require(near(origin, endpoint['origin']) and near(vector(transform.scale3d), [1, 1, 1]) and near([rotation.x, rotation.y, rotation.z, abs(rotation.w)], [0, 0, 0, 1]), 'Unexpected streaming transform')
        report = {'levelId': endpoint['levelId'], 'origin': origin, 'kind': 'always_loaded'}
        if runtime:
            loaded = stream.get_loaded_level()
            report.update(loaded=bool(stream.is_level_loaded()), visible=bool(stream.is_level_visible()), package=loaded.get_path_name() if loaded else None)
        reports.append(report)
    return reports
