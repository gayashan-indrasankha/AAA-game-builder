"""Fixed Unreal Editor Python commandlet worker for the disposable Phase 0 fixture."""

import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import tempfile
import uuid

import unreal


PROJECT_NAME = "AAABuilderBridgePhase0.uproject"
ASSET_PATH = "/Game/AAABuilder/BridgeMaterial.BridgeMaterial"
REQUEST_FIELDS = {"project_file", "project_id", "operation_id", "action", "two_sided"}


class WorkerError(RuntimeError):
    pass


def absolute_local_path(value):
    if type(value) is not str or not value or "\x00" in value:
        raise WorkerError("Invalid file path")
    path = Path(value)
    if not path.is_absolute() or path.drive.startswith("\\\\"):
        raise WorkerError("A local absolute file path is required")
    return path


def invocation_files():
    request = absolute_local_path(os.environ.get("AAA_BRIDGE_REQUEST"))
    response = absolute_local_path(os.environ.get("AAA_BRIDGE_RESPONSE"))
    directory = request.parent.resolve(strict=True)
    if response.parent.resolve(strict=True) != directory:
        raise WorkerError("Request and response must share an invocation directory")
    request = directory / request.name
    response = directory / response.name
    if request == response or request.is_symlink() or response.is_symlink():
        raise WorkerError("Invalid invocation files")
    if not request.is_file() or response.exists():
        raise WorkerError("Invocation files must contain a request and no response")
    return request, response


def unique_fields(pairs):
    result = {}
    for name, value in pairs:
        if name in result:
            raise WorkerError("Duplicate JSON field")
        result[name] = value
    return result


def sign(payload, key):
    return hmac.new(key, payload.encode("utf-8"), hashlib.sha256).hexdigest()


def read_request(path, key):
    envelope = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_fields)
    if type(envelope) is not dict or set(envelope) != {"payload", "mac"}:
        raise WorkerError("Invalid request envelope")
    payload, mac = envelope["payload"], envelope["mac"]
    if type(payload) is not str or type(mac) is not str or not re.fullmatch(r"[0-9a-f]{64}", mac):
        raise WorkerError("Invalid request envelope")
    if not hmac.compare_digest(sign(payload, key), mac):
        raise WorkerError("Request authentication failed")

    request = json.loads(payload, object_pairs_hook=unique_fields)
    if type(request) is not dict or set(request) != REQUEST_FIELDS:
        raise WorkerError("Invalid request fields")
    for field in ("project_id", "operation_id"):
        value = request[field]
        if type(value) is not str:
            raise WorkerError("Invalid request identifier")
        try:
            uuid.UUID(value)
        except ValueError as error:
            raise WorkerError("Invalid request identifier") from error

    if type(request["project_file"]) is not str:
        raise WorkerError("Invalid project file")
    action = request["action"]
    if type(action) is not str or action not in ("initialize", "inspect", "set_two_sided"):
        raise WorkerError("Invalid action")
    value = request["two_sided"]
    if action == "set_two_sided":
        if type(value) is not bool:
            raise WorkerError("set_two_sided requires a boolean")
    elif value is not None:
        raise WorkerError("initialize and inspect require a null two_sided value")
    return request


def validate_project(request):
    requested = absolute_local_path(request["project_file"])
    if requested.name != PROJECT_NAME:
        raise WorkerError("Project is outside the Phase 0 fixture")
    editor_project = unreal.Paths.convert_relative_path_to_full(unreal.Paths.get_project_file_path())
    actual = absolute_local_path(editor_project).resolve(strict=True)
    # The caller must supply the canonical project path. Compare to the real editor
    # path without resolving an untrusted requested path outside the fixture.
    if actual.name != PROJECT_NAME or requested != actual:
        raise WorkerError("Editor project identity mismatch")


def check_material(material):
    if not isinstance(material, unreal.Material) or material.get_path_name() != ASSET_PATH:
        raise WorkerError("Expected fixture material is unavailable")
    value = material.get_editor_property("two_sided")
    if type(value) is not bool:
        raise WorkerError("Fixture material returned an invalid two_sided property")
    return value


def run_action(request):
    validate_project(request)
    assets = unreal.get_editor_subsystem(unreal.EditorAssetSubsystem)
    if assets is None:
        raise WorkerError("Editor asset subsystem is unavailable")

    action = request["action"]
    exists = assets.does_asset_exist(ASSET_PATH)
    if action == "initialize":
        # Refuse reinitialization, preserving the original material and its state.
        if exists:
            raise WorkerError("Fixture material already exists")
        material = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
            "BridgeMaterial", "/Game/AAABuilder", unreal.Material, unreal.MaterialFactoryNew()
        )
        value = False
    else:
        if not exists:
            raise WorkerError("Fixture material does not exist")
        material = assets.load_asset(ASSET_PATH)
        value = request["two_sided"]

    current = check_material(material)
    if action == "inspect":
        return current
    material.set_editor_property("two_sided", value)
    if check_material(material) is not value:
        raise WorkerError("Fixture material did not accept the requested value")
    if not assets.save_loaded_asset(material, False):
        raise WorkerError("Fixture material could not be saved")
    return check_material(material)


def write_response(path, key, response):
    payload = json.dumps(response, ensure_ascii=False, separators=(",", ":"))
    envelope = {"payload": payload, "mac": sign(payload, key)}
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as temporary:
        json.dump(envelope, temporary, ensure_ascii=False)
        temporary.flush()
        os.fsync(temporary.fileno())
    temporary_path = Path(temporary.name)
    os.replace(temporary_path, path)


def main():
    key_text = os.environ.get("AAA_BRIDGE_KEY", "")
    if not re.fullmatch(r"[0-9a-fA-F]{64}", key_text):
        raise WorkerError("Invalid invocation key")
    key = bytes.fromhex(key_text)
    request_path, response_path = invocation_files()
    request = read_request(request_path, key)
    response = {
        "project_id": request["project_id"],
        "operation_id": request["operation_id"],
        "ok": False,
        "engine_version": unreal.SystemLibrary.get_engine_version(),
        "two_sided": None,
        "error": None,
    }
    try:
        response["two_sided"] = run_action(request)
        response["ok"] = True
    except WorkerError as error:
        response["error"] = str(error)
    except Exception as error:
        # Editor exceptions may include machine/project details. Keep those out of
        # the authenticated response, which the controller may return to a host.
        response["error"] = f"Unreal worker failed ({type(error).__name__})"
        unreal.log_warning(response["error"])
    write_response(response_path, key, response)


main()
