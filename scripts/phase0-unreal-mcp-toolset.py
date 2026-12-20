"""An original, read-only Toolset Registry experiment for the disposable fixture."""

import pathlib

import toolset_registry
import unreal
from toolset_registry.registration import Registration


@unreal.uclass()
class AAAFixtureInspection(unreal.ToolsetDefinition):
    """Inspect the engine and empty Phase 0 fixture."""

    @toolset_registry.tool_call(mode=unreal.ToolAccessMode.READ)
    @staticmethod
    def inspect_fixture() -> str:
        """Return the verified fixture's engine version without changing it."""
        project = pathlib.PureWindowsPath(unreal.Paths.get_project_file_path()).name
        if project != "AAABuilderMcpPhase0.uproject":
            raise RuntimeError("Unexpected fixture project")
        return project + ": " + unreal.SystemLibrary.get_engine_version()


registration = Registration([AAAFixtureInspection])
