# Phase 0 host and editor feasibility checkpoint

## Observed tool versions, 2026-12-21

| Component | Installed version or status | Evidence |
|---|---|---|
| Git | 2.53.0 | Clean checkout, fetch and remote comparison |
| Node | 24.24.0 | Doctor version probe |
| npm | 11.21.3 | Doctor version probe |
| Python | 3.15.3 | Doctor version probe and routing checker executed |
| Codex, npm CLI | 0.149.0 | ChatGPT login status, agent discovery, Luna fallback and resume |
| Codex, desktop executable | 0.179.0-alpha.5.1 | ChatGPT login status, preferred roles executed with metadata confirmation |
| Claude Code | 2.1.346 | `claude --version`, `claude auth status --json` reported first-party Claude login, and CLI help |
| Blender | 5.3.0 | Doctor did not find it on PATH; executable located separately and `--version` succeeded |
| Unreal Editor | 5.9.0, changelist 61469031 | Existing custom installation, `UnrealEditor.exe` version metadata, `Engine/Build/Build.version`, and real commandlet Python inspection |

The versions are measured workstation inventory and engineering-agent test evidence. Full support for the game builder still requires host packaging and authenticated bridge tests. Raw inventory, system paths, account details and machine specifications remain local.

The initial doctor missed the existing Epic Launcher-installed engine because it only considered standard installation locations, registry entries and the conventional launcher installation list. The standard launcher data and engine registry entries were absent on the tested machine. An all-drive search located the real editor executable in a custom nested D: folder. The updated doctor adds individual launcher `.item` manifests, registered custom engine builds and a bounded mounted-drive directory scan. Automatic discovery with no arguments and explicit root discovery with the scan disabled both identified the same 5.9.0 installation.

## Unreal 5.9 native agent capabilities

The installed engine contains these descriptors, inspected without changing the installation:

| Plugin | Installed descriptor version | Status |
|---|---|---|
| `ModelContextProtocol` (Unreal MCP) | 1.0 | Experimental; descriptor enabled by default |
| `ToolsetRegistry` | 1.0 | Experimental; MCP dependency |
| `AllToolsets` | 1.0 | Enabled by default; aggregate includes shell, filesystem, editor and other toolsets |
| `EditorToolset` | 1.0 | Experimental; includes editor Python execution and API lookup |
| `PythonScriptPlugin` | 1.0 | Available; explicitly enabled in disposable fixture |
| `EditorScriptingUtilities` | 1.0 | Available; explicitly enabled in disposable fixture |

Epic's 5.9 documentation describes an editor-hosted MCP server with typed tool discovery and calls, local HTTP transport, custom Python/C++ toolsets, and production-domain toolsets for worlds, Blueprints, animation, Sequencer, materials, navigation, audio and profiling. The installed Python API can execute fixed scripts in editor mode, and Toolset Registry can expose typed custom methods using Python decorators. These documented domains require separate real integration and quality tests before claiming builder support.

The native MCP server is experimental. Its default loopback transport has no authentication layer, and the all-toolsets bundle includes shell, filesystem and arbitrary Python execution capabilities. Directly exposing that aggregate to a builder host would not satisfy our authenticated, allowlisted editor control requirement. The disposable MCP probe disables the aggregate and broad execution plugins, uses a dedicated loopback port and calls only a custom read-only tool. Even with the aggregate disabled, the actual server advertised built-in toolsets including `Engine.ConsoleSubsystem`, `FabToolset.FabToolset`, actor, PCG and Sequencer toolsets. Production editor commands must be limited by a builder-owned authenticated boundary and project authorization/revision checks. Do not register the raw native endpoint in the user's global host configuration or enable its server in packaged gameplay.

References: [Unreal MCP](https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor), [Using Python with AI Agents](https://dev.epicgames.com/documentation/unreal-engine/using-python-with-ai-agents-in-unreal-engine?application_version=5.9), [5.9 release notes](https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes).

## Proposed minimal packaging for the spike

Use one local MCP server process with a single strict typed inspection tool and editor adapter. Keep wrappers thin and test the same server artifact in both clients. For Phase 0, use the latest officially documented mechanisms that the selected installed hosts actually accept. Do not ship empty manifests or register a server before its real implementation exists.

| Codex | Claude Code |
|---|---|
| Test a local STDIO server via project-scoped `mcp_servers` configuration. | Test the identical STDIO launch command via session `--mcp-config` and a reviewed MCP JSON file. |
| Package a small skill and server in a portable root `plugin.json` and `mcp.json` where the desktop executable supports them. A `.codex-plugin/plugin.json` compatibility manifest remains a documented option. Install from a repo-local marketplace for the controlled test. | Package the equivalent skill and same launcher with a Claude plugin manifest and plugin MCP config. Load first with `claude --plugin-dir` for a disposable session. |
| Verify discovery, initialization, tool list and a successful real tool call, then remove only the test registration. | Verify the same capability and tool result through the actual Claude client, then remove only the test registration. |

Source references: [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins), [Codex MCP setup](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [Claude plugin overview](https://code.claude.com/docs/en/plugins/overview), [Claude MCP](https://code.claude.com/docs/en/mcp), [Claude CLI](https://code.claude.com/docs/en/cli-reference).

## First editor experiment

1. Locate the existing Unreal 5.9.0 installation and verify its executable and version. Completed. The owner requires approval before any reinstall or update.
2. Create a new disposable blank original project, outside existing game projects. Completed for project inspection with `scripts/phase0-unreal-probe.ps1`. The script created an ignored local fixture, enabled editor Python and scripting utilities, and launched `UnrealEditor-Cmd.exe` using the documented Python commandlet. Exit code 0 and a real editor log record returned engine version `5.9.0-61469031+++UE5+Release-5.9`, embedded Python `3.13.17`, fixture `AAABuilderPhase0.uproject` and zero project assets. No level mutation or rollback was tested. The documented headless commandlet requires explicitly loading the level when needed.
3. Native MCP feasibility passed through `scripts/phase0-unreal-mcp-probe.py`. It launched a separate empty fixture with a project-local Python toolset, verified the native MCP initialization and `tools/list`, and called a typed read-only inspection through `list_toolsets` and `call_tool`. The first run initialized the server before the Python toolset registered, so discovery failed. A readiness check based on the toolset's startup marker fixed that race, and the next run passed. The server negotiated MCP protocol `2025-11-25`; its selected endpoint was observed listening on 127.0.0.1. This test used a direct local protocol client. Pin the tested editor build for the experiment and select/pin the builder MCP SDK only after exercising the shared authenticated server and both real hosts.
4. Test a single allowlisted change, such as placement of a known built-in primitive at a validated transform in the disposable fixture. Require a matching revision, operation ID, local checkpoint and authorization scope. Reject wrong project, path traversal, invalid arguments, stale revision and arbitrary script input. Reopen and inspect the result, then restore the checkpoint and re-inspect. No shell or arbitrary code execution is exposed through MCP.
5. Record results, actual command evidence and residual threats. Verify the would-be Phase 1 dependency and license inventory before marking the phase passed.

Official references: [Unreal installation](https://dev.epicgames.com/documentation/en-us/unreal-engine/install-unreal-engine), [Editor Python and commandlets](https://dev.epicgames.com/documentation/en-us/unreal-engine/scripting-the-unreal-editor-using-python).

To reproduce the project inspection, take the engine root from the private doctor report and run the following. The output and fixture logs remain in the ignored `.phase0-local/` folder.

```powershell
.\scripts\phase0-doctor.ps1
.\scripts\phase0-unreal-probe.ps1 -UnrealRoot '<verified engine root>'
python scripts/phase0-unreal-mcp-probe.py --unreal-root '<verified engine root>'
```

The Phase 0 gate remains open pending actual host and authenticated editor control path tests.
