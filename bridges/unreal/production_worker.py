"""Authenticated fixed Unreal commandlet for staged content-only projects."""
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
    require(type(value) is dict and set(value) == set(keys), "Invalid fields")


def identifier(value):
    require(type(value) is str and str(uuid.UUID(value)) == value, "Invalid identifier")
    return value


def level_path(value):
    return "/Game/AAABuilder/L_" + identifier(value).replace("-", "")


def validate_transform(value):
    fields(value, ("position", "rotation", "scale"))
    ranges = {"position": [(-1000000, 1000000)] * 3, "rotation": [(-179, 179), (-89, 89), (-179, 179)],
              "scale": [(0.01, 100)] * 3}
    for name, limits in ranges.items():
        vector = value[name]
        require(type(vector) is list and len(vector) == 3, "Invalid vector")
        for item, (low, high) in zip(vector, limits):
            require(type(item) in (int, float) and math.isfinite(item) and low <= item <= high, "Invalid component")


def load_level(subsystem, level_id):
    require(subsystem.load_level(level_path(level_id)), "Cannot open managed level")


def actor_identity(actor):
    matches = [str(tag)[4:] for tag in actor.tags if str(tag).startswith("AAA:")]
    require(len(matches) <= 1, "Conflicting actor identities")
    return identifier(matches[0]) if matches else None


def guid(actor):
    value = actor.get_editor_property("actor_guid")
    return unreal.GuidLibrary.conv_guid_to_string(value).replace("-", "").lower()


def actor_report(actor, registered):
    require(isinstance(actor, unreal.StaticMeshActor), "Unsupported managed actor")
    mesh = actor.static_mesh_component.static_mesh
    require(mesh, "Missing mesh")
    tags = [str(tag)[9:] for tag in actor.tags if str(tag).startswith("AAAAsset:")]
    require(len(tags) <= 1, "Duplicate registered asset association")
    extra = {}
    if tags:
        asset = registered.get(tags[0])
        require(asset and mesh.get_path_name() == asset["object"], "Unexpected registered mesh")
        component = actor.static_mesh_component
        materials = [component.get_material(i).get_path_name() if component.get_material(i) else None
                     for i in range(component.get_num_materials())]
        require(materials == asset["materials"], "Registered actor material references changed")
        extra = {"assetId": asset["assetId"], "assetVersion": asset["assetVersion"], "materials": materials}
    else:
        require(mesh.get_path_name() == "/Engine/BasicShapes/Cube.Cube", "Unexpected mesh")
    loc, rot, scale = actor.get_actor_location(), actor.get_actor_rotation(), actor.get_actor_scale3d()
    return {"actorId": actor_identity(actor), "engineGuid": guid(actor), "mesh": mesh.get_path_name(), **extra,
            "transform": {"position": [loc.x, loc.y, loc.z], "rotation": [rot.roll, rot.pitch, rot.yaw],
                          "scale": [scale.x, scale.y, scale.z]}}


def inspect_level(actors, level_id, registered, spatial=False):
    all_actors = actors.get_all_level_actors()
    reports = [actor_report(actor, registered) for actor in all_actors if actor_identity(actor)]
    require(len(reports) == len({actor["actorId"] for actor in reports}), "Duplicate managed actor IDs")
    report = {"levelId": level_id, "package": level_path(level_id),
              "actors": sorted(reports, key=lambda item: item["actorId"]), "totalActors": len(all_actors)}
    if spatial:
        bounds = []
        for actor in all_actors:
            actor_id = actor_identity(actor)
            if actor_id:
                origin, extent = actor.get_actor_bounds(False, False)
                bounds.append({"actorId": actor_id, "min": [origin.x-extent.x, origin.y-extent.y, origin.z-extent.z],
                               "max": [origin.x+extent.x, origin.y+extent.y, origin.z+extent.z]})
        report["actorBounds"] = sorted(bounds, key=lambda item: item["actorId"])
    return report


def apply_transform(actor, value):
    validate_transform(value)
    position, rotation, scale = value["position"], value["rotation"], value["scale"]
    actor.set_actor_location(unreal.Vector(*position), False, False)
    actor.set_actor_rotation(unreal.Rotator(*rotation), False)
    actor.set_actor_scale3d(unreal.Vector(*scale))


def mesh_report(package, triangles=False):
    require(type(package) is str and re.fullmatch(r"/Game/AAAAssets/[A-Za-z][A-Za-z0-9_]{0,79}", package),
            "Unsupported static mesh package")
    registry = unreal.AssetRegistryHelpers.get_asset_registry()
    registry.scan_paths_synchronous(["/Game"], True)
    options = unreal.AssetRegistryDependencyOptions(include_soft_package_references=True,
        include_hard_package_references=True, include_game_package_references=True,
        include_editor_only_package_references=True)
    pending, found = [package], {}
    supported = {"StaticMesh", "Material"}
    scripts = {"/Script/Engine", "/Script/CoreUObject", "/Script/UnrealEd", "/Script/PhysicsCore",
               "/Script/MeshDescription", "/Script/StaticMeshDescription", "/Script/DeveloperSettings", "/Script/NavigationSystem"}
    while pending:
        name = pending.pop()
        if name in found:
            continue
        require(len(found) < 128, "Dependency graph exceeds supported limit")
        if name.startswith("/Script/"):
            found[name] = "EngineScriptModule"
            continue
        require(re.fullmatch(r"/Game(?:/[A-Za-z0-9_]+)+", name), "Unsupported package dependency")
        records = registry.get_assets_by_package_name(name, include_only_on_disk_assets=True)
        require(records is not None and len(records) == 1, "Ambiguous or absent package dependency")
        cls = str(records[0].asset_class_path.asset_name)
        require(cls == "StaticMesh" if name == package else cls in supported - {"StaticMesh"},
                "Unsupported dependency asset class: " + cls)
        found[name] = cls
        dependencies = registry.get_dependencies(name, options)
        require(dependencies is not None, "Package dependency graph unavailable")
        pending.extend(str(item) for item in dependencies)
    unknown_scripts = sorted(name for name in found if name.startswith("/Script/") and name not in scripts)
    require(not unknown_scripts, "Unsupported script dependencies: " + ", ".join(unknown_scripts))
    mesh = unreal.load_asset(package)
    require(isinstance(mesh, unreal.StaticMesh), "Static mesh unavailable")
    report = geometry_report(mesh, package, triangles)
    require(all(path.split(".")[0] in found for path in report["materials"]), "Material not in registered package graph")
    report["dependencies"] = [{"package": name, "class": found[name]} for name in sorted(found)]
    return report


def geometry_report(mesh, package, triangles):
    count = mesh.get_num_vertices(0)
    lods = mesh.get_num_lods()
    boxes = mesh.get_bounding_box()
    minimum, maximum = boxes.get_editor_property("min"), boxes.get_editor_property("max")
    bounds = {"min": [minimum.x, minimum.y, minimum.z], "max": [maximum.x, maximum.y, maximum.z]}
    require(count > 0 and lods > 0 and all(hi > lo for lo, hi in zip(bounds["min"], bounds["max"])), "Invalid mesh geometry")
    materials = []
    for slot in mesh.get_editor_property("static_materials"):
        material = slot.get_editor_property("material_interface")
        require(material, "Unresolved material slot")
        path = material.get_path_name()
        materials.append(path)
    require(materials, "Static mesh has no material slots")
    report = {"package": package, "object": mesh.get_path_name(), "vertices": count, "lods": lods,
            "bounds": bounds, "materials": materials}
    if triangles:
        report["triangles"] = mesh.get_num_triangles(0)
        require(report["triangles"] > 0, "Missing triangle geometry")
    return report


def import_obj(project_file, package, material_package, source_digest):
    require(type(package) is str and re.fullmatch(r"/Game/AAAAssets/A_[0-9a-f]{32}_V[1-9][0-9]{0,15}", package), "Invalid version-specific destination")
    require(type(material_package) is str and re.fullmatch(r"/Game/AAAAssets/[A-Za-z][A-Za-z0-9_]{0,79}", material_package), "Invalid material package")
    require(type(source_digest) is str and re.fullmatch(r"[0-9a-f]{64}", source_digest), "Invalid source digest")
    name = package.rsplit("/", 1)[1]
    source = project_file.parent / "SourceAssets" / (name + ".obj")
    require(source.resolve(strict=True) == source and source.is_file() and 0 < source.stat().st_size <= 2 * 1024 * 1024,
            "Invalid staged source path")
    require(hashlib.sha256(source.read_bytes()).hexdigest() == source_digest, "Staged source digest changed")
    assets = unreal.get_editor_subsystem(unreal.EditorAssetSubsystem)
    require(not assets.does_asset_exist(package), "Destination already exists")
    material = unreal.load_asset(material_package)
    require(isinstance(material, unreal.Material) and material.get_path_name() == material_package + "." + material_package.rsplit("/", 1)[1],
            "Expected approved local material")
    # Pinned to the actual 5.9.0 legacy FbxFactory OBJ feasibility probe.
    options = unreal.FbxImportUI()
    for key, value in {"automated_import_should_detect_type": False, "mesh_type_to_import": unreal.FBXImportType.FBXIT_STATIC_MESH,
                       "import_mesh": True, "import_as_skeletal": False, "import_materials": False,
                       "import_textures": False, "import_animations": False}.items():
        options.set_editor_property(key, value)
    data = options.get_editor_property("static_mesh_import_data")
    for key, value in {"combine_meshes": True, "auto_generate_collision": False, "generate_lightmap_u_vs": False,
                       "import_mesh_lo_ds": False, "build_nanite": False, "convert_scene": False,
                       "convert_scene_unit": False, "force_front_x_axis": False, "import_uniform_scale": 1.0,
                       "import_translation": unreal.Vector(0, 0, 0), "import_rotation": unreal.Rotator(0, 0, 0)}.items():
        data.set_editor_property(key, value)
    task = unreal.AssetImportTask()
    for key, value in {"filename": str(source), "destination_path": "/Game/AAAAssets", "destination_name": name,
                       "automated": True, "async_": False, "replace_existing": False, "replace_existing_settings": False,
                       "save": False, "factory": unreal.FbxFactory(), "options": options}.items():
        task.set_editor_property(key, value)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    objects = task.get_objects()
    require(len(objects) == 1 and isinstance(objects[0], unreal.StaticMesh), "Expected one imported static mesh")
    mesh = objects[0]
    require(mesh.get_path_name() == package + "." + name and len(mesh.get_editor_property("static_materials")) == 1,
            "Imported package or slot scope differs")
    mesh.set_material(0, material)
    require(assets.save_loaded_asset(mesh, False), "Imported mesh save failed")
    require(hashlib.sha256(source.read_bytes()).hexdigest() == source_digest, "Staged source changed during import")
    # Newly imported package dependency data is not guaranteed to be populated
    # in this process. Only the independent saved-package reopen supplies it.
    return geometry_report(mesh, package, True)


def run_action(request):
    keys = ("project_file", "project_id", "operation_id", "action", "changes", "level_ids")
    fields(request, keys + ("asset_package", "material_package", "source_digest") if request.get("action") == "import_obj" else
           keys + ("asset_packages",) if request.get("action") in ("inspect_assets", "inspect_import", "inspect_quality_assets") else
           keys + ("registered_assets",) if "registered_assets" in request else keys)
    identifier(request["project_id"])
    identifier(request["operation_id"])
    actual = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.get_project_file_path())).resolve(strict=True)
    require(actual == Path(request["project_file"]), "Staged project identity mismatch")
    action, changes, level_ids = request["action"], request["changes"], request["level_ids"]
    if action == "import_obj":
        require(not changes and not level_ids, "Import cannot change managed levels")
        return [], [], [import_obj(actual, request["asset_package"], request["material_package"], request["source_digest"])]
    if action in ("inspect_assets", "inspect_import", "inspect_quality_assets"):
        packages = request["asset_packages"]
        require(type(packages) is list and 1 <= len(packages) <= 8 and not changes and not level_ids, "Invalid asset inspection")
        require(action != "inspect_import" or len(packages) == 1, "Expected one imported package")
        return [], [], [mesh_report(package, action != "inspect_assets") for package in packages]
    require(action in ("inspect", "inspect_spatial", "apply") and type(changes) is list and type(level_ids) is list
            and len(changes) <= 8 and len(level_ids) <= 8, "Invalid request shape")
    require(all(identifier(value) for value in level_ids) and len(set(level_ids)) == len(level_ids), "Invalid level IDs")
    registered = {}
    asset_records = request.get("registered_assets", [])
    require(type(asset_records) is list and len(asset_records) <= 128, "Invalid registered asset scope")
    for asset in asset_records:
        fields(asset, ("assetId", "assetVersion", "object", "materials"))
        identifier(asset["assetId"])
        require(type(asset["assetVersion"]) is int and asset["assetVersion"] > 0, "Invalid registered asset version")
        require(type(asset["object"]) is str and re.fullmatch(r"/Game/AAAAssets/[A-Za-z][A-Za-z0-9_]{0,79}\.[A-Za-z][A-Za-z0-9_]{0,79}", asset["object"]),
                "Invalid registered object path")
        require(type(asset["materials"]) is list and 1 <= len(asset["materials"]) <= 32, "Invalid material references")
        key = asset["assetId"] + ":" + str(asset["assetVersion"])
        require(key not in registered, "Duplicate registered asset version")
        registered[key] = asset
    require((action == "apply" and changes and not level_ids) or (action in ("inspect", "inspect_spatial") and not changes), "Invalid operation")
    levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    assets = unreal.get_editor_subsystem(unreal.EditorAssetSubsystem)
    require(levels and actors and assets, "Required editor subsystems unavailable")
    affected = set(level_ids)
    for change in changes:
        kind = change.get("kind")
        level_id = identifier(change.get("levelId"))
        path = level_path(level_id)
        affected.add(level_id)
        if kind == "create_level":
            fields(change, ("kind", "levelId"))
            require(not assets.does_asset_exist(path), "Level already exists")
            require(levels.new_level(path, False), "Level creation failed")
            continue
        if kind == "upgrade_static_mesh":
            fields(change, ("kind", "levelId", "actorId", "assetId", "fromAssetVersion", "assetVersion"))
        else:
            fields(change, ("kind", "levelId", "actorId", "transform", "assetId", "assetVersion") if kind == "place_static_mesh"
                   else ("kind", "levelId", "actorId", "transform"))
        require(kind in ("place_cube", "place_static_mesh", "set_transform", "upgrade_static_mesh"), "Unsupported operation")
        actor_id = identifier(change["actorId"])
        if kind != "upgrade_static_mesh":
            validate_transform(change["transform"])
        load_level(levels, level_id)
        matches = [actor for actor in actors.get_all_level_actors() if actor_identity(actor) == actor_id]
        if kind in ("place_cube", "place_static_mesh"):
            require(not matches, "Actor already exists")
            actor = actors.spawn_actor_from_class(unreal.StaticMeshActor, unreal.Vector(), unreal.Rotator())
            require(actor, "Actor creation failed")
            tags = [unreal.Name("AAA:" + actor_id)]
            if kind == "place_static_mesh":
                key = identifier(change["assetId"]) + ":" + str(change["assetVersion"])
                asset = registered.get(key)
                require(asset, "Registered asset unavailable")
                mesh = unreal.load_asset(asset["object"])
                tags.append(unreal.Name("AAAAsset:" + key))
            else:
                mesh = unreal.load_asset("/Engine/BasicShapes/Cube.Cube")
            require(isinstance(mesh, unreal.StaticMesh), "Expected static mesh unavailable")
            actor.static_mesh_component.set_static_mesh(mesh)
            actor.set_editor_property("tags", tags)
            actor.set_actor_label("AAA_" + actor_id[:8])
        else:
            require(len(matches) == 1, "Unknown or ambiguous actor")
            actor = matches[0]
            before = actor_report(actor, registered)
            if kind == "upgrade_static_mesh":
                asset_id = identifier(change["assetId"])
                source_version, target_version = change["fromAssetVersion"], change["assetVersion"]
                require(type(source_version) is int and type(target_version) is int and 0 < source_version < target_version,
                        "Invalid version upgrade")
                require(before.get("assetId") == asset_id and before.get("assetVersion") == source_version,
                        "Actor version differs from approved source")
                source_key, target_key = asset_id + ":" + str(source_version), asset_id + ":" + str(target_version)
                target = registered.get(target_key)
                require(target, "Registered upgrade destination unavailable")
                mesh = unreal.load_asset(target["object"])
                require(isinstance(mesh, unreal.StaticMesh), "Expected static mesh unavailable")
                actor.static_mesh_component.set_static_mesh(mesh)
                actor.set_editor_property("tags", [unreal.Name("AAAAsset:" + target_key) if str(tag) == "AAAAsset:" + source_key else tag for tag in actor.tags])
                actor_report(actor, registered)
        if kind != "upgrade_static_mesh":
            apply_transform(actor, change["transform"])
        require(levels.save_current_level(), "Level save failed")
    reports = []
    for level_id in sorted(affected):
        load_level(levels, level_id)
        reports.append(inspect_level(actors, level_id, registered, action == "inspect_spatial"))
    registry = unreal.AssetRegistryHelpers.get_asset_registry()
    registry.scan_paths_synchronous(["/Game"], True)
    records = registry.get_assets_by_path("/Game", recursive=True)
    require(len(records) <= 5000, "Asset inventory exceeds supported limit")
    inventory = sorted([{"package": str(record.package_name), "class": str(record.asset_class_path.asset_name)}
                        for record in records], key=lambda record: (record["package"], record["class"]))
    return inventory, reports, None


def signed_payload(path, key):
    envelope = json.loads(path.read_text(encoding="utf-8"))
    fields(envelope, ("payload", "mac"))
    payload = envelope["payload"]
    require(type(payload) is str and type(envelope["mac"]) is str, "Invalid envelope")
    expected = hmac.new(key, payload.encode("utf-8"), hashlib.sha256).hexdigest()
    require(hmac.compare_digest(expected, envelope["mac"]), "Request authentication failed")
    return json.loads(payload)


def main():
    key_text = os.environ.get("AAA_BRIDGE_KEY", "")
    require(re.fullmatch("[0-9a-f]{64}", key_text), "Invalid invocation key")
    key = bytes.fromhex(key_text)
    request_path, response_path = (Path(os.environ[name]) for name in ("AAA_BRIDGE_REQUEST", "AAA_BRIDGE_RESPONSE"))
    require(request_path.is_absolute() and response_path.is_absolute() and request_path.parent == response_path.parent
            and not request_path.is_symlink() and not response_path.exists(), "Invalid invocation files")
    request = signed_payload(request_path, key)
    output = {"project_id": identifier(request["project_id"]), "operation_id": identifier(request["operation_id"]),
              "engine_version": unreal.SystemLibrary.get_engine_version(), "ok": False, "error": None,
              "assets": [], "levels": []}
    try:
        output["assets"], output["levels"], meshes = run_action(request)
        if meshes is not None:
            output["importReports" if request["action"] == "import_obj" else "meshReports"] = meshes
        output["ok"] = True
    except Exception as error:
        unreal.log_warning(f"AAA production worker: {error}")
        output["error"] = "Fixed editor operation failed; inspect private editor log"
    payload = json.dumps(output, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    envelope = {"payload": payload, "mac": hmac.new(key, payload.encode("utf-8"), hashlib.sha256).hexdigest()}
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=response_path.parent, delete=False) as temporary:
        json.dump(envelope, temporary)
        temporary.flush()
        os.fsync(temporary.fileno())
    os.replace(temporary.name, response_path)


main()
