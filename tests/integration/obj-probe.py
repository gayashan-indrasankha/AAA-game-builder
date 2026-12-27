"""Owner-only disposable OBJ import feasibility probe; never packaged."""
import json
from pathlib import Path
import unreal

root = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.get_project_file_path())).parent
assets = unreal.get_editor_subsystem(unreal.EditorAssetSubsystem)
tools = unreal.AssetToolsHelpers.get_asset_tools()
material = tools.create_asset('ProbeMaterial', '/Game/AAAAssets', unreal.Material, unreal.MaterialFactoryNew())
assert material and assets.save_loaded_asset(material, False)
options = unreal.FbxImportUI()
for key, value in {'automated_import_should_detect_type': False, 'mesh_type_to_import': unreal.FBXImportType.FBXIT_STATIC_MESH,
                   'import_mesh': True, 'import_as_skeletal': False, 'import_materials': False,
                   'import_textures': False, 'import_animations': False}.items():
    options.set_editor_property(key, value)
data = options.get_editor_property('static_mesh_import_data')
for key, value in {'combine_meshes': True, 'auto_generate_collision': False, 'generate_lightmap_u_vs': False,
                   'import_mesh_lo_ds': False, 'build_nanite': False, 'convert_scene': False,
                   'convert_scene_unit': False, 'force_front_x_axis': False, 'import_uniform_scale': 1.0,
                   'import_translation': unreal.Vector(0, 0, 0), 'import_rotation': unreal.Rotator(0, 0, 0)}.items():
    data.set_editor_property(key, value)
task = unreal.AssetImportTask()
for key, value in {'filename': str(root / 'SourceAssets' / 'Probe.obj'), 'destination_path': '/Game/AAAAssets',
                   'destination_name': 'Probe', 'automated': True, 'async_': False,
                   'replace_existing': False, 'replace_existing_settings': False, 'save': False,
                   'factory': unreal.FbxFactory(), 'options': options}.items():
    task.set_editor_property(key, value)
tools.import_asset_tasks([task])
objects = task.get_objects()
assert len(objects) == 1 and isinstance(objects[0], unreal.StaticMesh), str(objects)
mesh = objects[0]
assert mesh.get_path_name() == '/Game/AAAAssets/Probe.Probe', mesh.get_path_name()
assert len(mesh.get_editor_property('static_materials')) == 1
mesh.set_material(0, material)
assert assets.save_loaded_asset(mesh, False)
box = mesh.get_bounding_box()
lo, hi = box.get_editor_property('min'), box.get_editor_property('max')
print('AAA_PROBE '+json.dumps({'object':mesh.get_path_name(), 'vertices':mesh.get_num_vertices(0), 'lods':mesh.get_num_lods(),
    'triangles':mesh.get_num_triangles(0) if hasattr(mesh, 'get_num_triangles') else None,
    'bounds':{'min':[lo.x,lo.y,lo.z], 'max':[hi.x,hi.y,hi.z]}, 'material':mesh.get_material(0).get_path_name() if hasattr(mesh,'get_material') else str(mesh.get_editor_property('static_materials'))}))
