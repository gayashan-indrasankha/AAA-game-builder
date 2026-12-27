"""Fixed offline worker for original, integer-centimeter tetrahedra."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import sys

import bpy


def encode(value):
    return json.dumps(value, separators=(',', ':'), ensure_ascii=True)


def main():
    request_file = Path(os.environ['AAA_BRIDGE_REQUEST'])
    response_file = Path(os.environ['AAA_BRIDGE_RESPONSE'])
    key = bytes.fromhex(os.environ['AAA_BRIDGE_KEY'])
    envelope = json.loads(request_file.read_text(encoding='utf-8'))
    payload = envelope['payload']
    assert hmac.compare_digest(envelope['mac'], hmac.new(key, payload.encode(), hashlib.sha256).hexdigest())
    request = json.loads(payload)
    assert set(request) == {'operationId', 'generation'}
    spec = request['generation']['spec']
    assert bpy.app.background and bpy.app.version == (5, 3, 0)
    assert request['generation']['version'] == '5.3.0'
    assert request['generation']['profile'] == 'blender53-original-tetra-v1'
    assert set(spec) == {'schemaVersion', 'kind', 'origin', 'dimensions'}
    assert spec['schemaVersion'] == 1 and spec['kind'] == 'right_tetrahedron'
    origin, dimensions = spec['origin'], spec['dimensions']
    assert len(origin) == len(dimensions) == 3
    assert all(type(v) is int and -900000 <= v <= 900000 for v in origin)
    assert all(type(v) is int and 1 <= v <= 100000 for v in dimensions)
    x, y, z = origin
    dx, dy, dz = dimensions
    vertices = [(x, y, z), (x + dx, y, z), (x, y + dy, z), (x, y, z + dz)]
    faces = [(0, 2, 1), (0, 1, 3), (1, 2, 3), (2, 0, 3)]

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bpy.data.meshes.new('Original')
    mesh.from_pydata(vertices, [], faces)
    assert not mesh.validate(verbose=True)
    mesh.update()
    obj = bpy.data.objects.new('Original', mesh)
    bpy.context.collection.objects.link(obj)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.context.scene.unit_settings.system = 'METRIC'
    bpy.context.scene.unit_settings.scale_length = 0.01
    directory = request_file.parent
    blend = directory / 'mesh.blend'
    assert bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=False) == {'FINISHED'}
    assert bpy.ops.wm.open_mainfile(filepath=str(blend), load_ui=False, use_scripts=False) == {'FINISHED'}
    assert len(bpy.context.scene.objects) == 1
    obj = bpy.context.scene.objects['Original']
    assert obj.type == 'MESH' and not obj.modifiers and not obj.data.materials
    assert bpy.context.scene.unit_settings.system == 'METRIC'
    assert abs(bpy.context.scene.unit_settings.scale_length - 0.01) < 1e-8
    points = [list(v.co) for v in obj.data.vertices]
    triangles = [list(p.vertices) for p in obj.data.polygons]
    assert points == [list(v) for v in vertices] and triangles == [list(f) for f in faces]
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    assert bpy.ops.wm.obj_export(filepath=str(directory / 'raw.obj'), forward_axis='Y', up_axis='Z',
        global_scale=1.0, apply_modifiers=False, export_selected_objects=True, export_uv=False,
        export_normals=False, export_colors=False, export_materials=False, export_triangulated_mesh=True,
        export_object_groups=False, export_material_groups=False, export_vertex_groups=False,
        export_smooth_groups=False) == {'FINISHED'}
    report = encode({'operationId': request['operationId'], 'version': bpy.app.version_string,
        'buildHash': bpy.app.build_hash.decode(), 'pythonVersion': '.'.join(map(str, sys.version_info[:3])),
        'vertices': points, 'triangles': triangles})
    with response_file.open('x', encoding='utf-8') as output:
        output.write(encode({'payload': report, 'mac': hmac.new(key, report.encode(), hashlib.sha256).hexdigest()}))


main()
