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


def actor_report(actor):
    require(isinstance(actor, unreal.StaticMeshActor), "Unsupported managed actor")
    mesh = actor.static_mesh_component.static_mesh
    require(mesh and mesh.get_path_name() == "/Engine/BasicShapes/Cube.Cube", "Unexpected mesh")
    loc, rot, scale = actor.get_actor_location(), actor.get_actor_rotation(), actor.get_actor_scale3d()
    return {"actorId": actor_identity(actor), "engineGuid": guid(actor), "mesh": mesh.get_path_name(),
            "transform": {"position": [loc.x, loc.y, loc.z], "rotation": [rot.roll, rot.pitch, rot.yaw],
                          "scale": [scale.x, scale.y, scale.z]}}


def inspect_level(actors, level_id):
    all_actors = actors.get_all_level_actors()
    reports = [actor_report(actor) for actor in all_actors if actor_identity(actor)]
    require(len(reports) == len({actor["actorId"] for actor in reports}), "Duplicate managed actor IDs")
    return {"levelId": level_id, "package": level_path(level_id),
            "actors": sorted(reports, key=lambda item: item["actorId"]), "totalActors": len(all_actors)}


def apply_transform(actor, value):
    validate_transform(value)
    position, rotation, scale = value["position"], value["rotation"], value["scale"]
    actor.set_actor_location(unreal.Vector(*position), False, False)
    actor.set_actor_rotation(unreal.Rotator(*rotation), False)
    actor.set_actor_scale3d(unreal.Vector(*scale))


def run_action(request):
    fields(request, ("project_file", "project_id", "operation_id", "action", "changes", "level_ids"))
    identifier(request["project_id"])
    identifier(request["operation_id"])
    actual = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.get_project_file_path())).resolve(strict=True)
    require(actual == Path(request["project_file"]), "Staged project identity mismatch")
    action, changes, level_ids = request["action"], request["changes"], request["level_ids"]
    require(action in ("inspect", "apply") and type(changes) is list and type(level_ids) is list
            and len(changes) <= 8 and len(level_ids) <= 8, "Invalid request shape")
    require(all(identifier(value) for value in level_ids) and len(set(level_ids)) == len(level_ids), "Invalid level IDs")
    require((action == "apply" and changes and not level_ids) or (action == "inspect" and not changes), "Invalid operation")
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
        fields(change, ("kind", "levelId", "actorId", "transform"))
        require(kind in ("place_cube", "set_transform"), "Unsupported operation")
        actor_id = identifier(change["actorId"])
        validate_transform(change["transform"])
        load_level(levels, level_id)
        matches = [actor for actor in actors.get_all_level_actors() if actor_identity(actor) == actor_id]
        if kind == "place_cube":
            require(not matches, "Actor already exists")
            actor = actors.spawn_actor_from_class(unreal.StaticMeshActor, unreal.Vector(), unreal.Rotator())
            require(actor, "Actor creation failed")
            mesh = unreal.load_asset("/Engine/BasicShapes/Cube.Cube")
            require(mesh, "Engine cube unavailable")
            actor.static_mesh_component.set_static_mesh(mesh)
            actor.set_editor_property("tags", [unreal.Name("AAA:" + actor_id)])
            actor.set_actor_label("AAA_" + actor_id[:8])
        else:
            require(len(matches) == 1, "Unknown or ambiguous actor")
            actor = matches[0]
            actor_report(actor)
        apply_transform(actor, change["transform"])
        require(levels.save_current_level(), "Level save failed")
    reports = []
    for level_id in sorted(affected):
        load_level(levels, level_id)
        reports.append(inspect_level(actors, level_id))
    registry = unreal.AssetRegistryHelpers.get_asset_registry()
    registry.scan_paths_synchronous(["/Game"], True)
    records = registry.get_assets_by_path("/Game", recursive=True)
    require(len(records) <= 5000, "Asset inventory exceeds supported limit")
    inventory = sorted([{"package": str(record.package_name), "class": str(record.asset_class_path.asset_name)}
                        for record in records], key=lambda record: (record["package"], record["class"]))
    return inventory, reports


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
        output["assets"], output["levels"] = run_action(request)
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
