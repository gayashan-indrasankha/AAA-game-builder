"""Local test-owner fixture creation. Never distributed or exposed by MCP."""
import unreal

assets = unreal.get_editor_subsystem(unreal.EditorAssetSubsystem)
tools = unreal.AssetToolsHelpers.get_asset_tools()
material = tools.create_asset("FixtureMaterial", "/Game/AAAAssets", unreal.Material, unreal.MaterialFactoryNew())
assert material and assets.save_loaded_asset(material, False)
for name in ("Sphere", "Cone"):
    mesh = assets.duplicate_asset("/Engine/BasicShapes/" + name, "/Game/AAAAssets/Fixture" + name)
    assert isinstance(mesh, unreal.StaticMesh)
    for index in range(len(mesh.get_editor_property("static_materials"))):
        mesh.set_material(index, material)
    assert assets.save_loaded_asset(mesh, False)
    unreal.log("AAA fixture mesh saved: " + mesh.get_path_name())
