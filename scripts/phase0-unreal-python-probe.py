"""Read-only inspection executed inside the disposable Unreal Editor fixture."""

import json
import pathlib
import sys

import unreal


project_name = pathlib.PureWindowsPath(unreal.Paths.get_project_file_path()).name
if project_name != "AAABuilderPhase0.uproject":
    raise RuntimeError("The Phase 0 script may only run inside its disposable fixture")

registry = unreal.AssetRegistryHelpers.get_asset_registry()
assets = registry.get_assets_by_path("/Game", recursive=True)
result = {
    "project": project_name,
    "engine_version": unreal.SystemLibrary.get_engine_version(),
    "python_version": ".".join(str(part) for part in sys.version_info[:3]),
    "game_asset_count": len(assets),
}
unreal.log("AAA_PHASE0_INSPECTION " + json.dumps(result, sort_keys=True))
