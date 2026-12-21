# AAA Game Builder development plugin

Requires Node.js 24 on PATH and a compatible installed host. Build or extract the
host marketplace into a stable local directory. Verify its SHA-256 and file
inventory before installing.

Codex:

```powershell
codex.exe plugin marketplace add "<codex-marketplace>" --json
codex.exe plugin add aaa-game-builder@aaa-game-builder-dev --json
codex.exe plugin list --json
```

Claude Code:

```powershell
claude plugin validate "<claude-code-marketplace>"
claude plugin marketplace add "<claude-code-marketplace>" --scope local --json
claude plugin install aaa-game-builder@aaa-game-builder-dev --scope local --json
claude plugin list --json
```

Open the exact authorized project root and start a new session. Claude Code binds
its embedded server to the host-provided project root. Codex starts the plugin
in its own context and provides no project-root placeholder in the portable
manifest. Its bundled setup tool requires an explicit project MCP binding.
For a new
project, the owner may run the bundled CLI from the plugin directory:

```powershell
node runtime/scripts/project-memory.mjs init --workspace "<project root>" --bible "<reviewed Bible JSON>"
```

Initialization defaults to read-only grant capabilities. Explicit owner-only
`--allow-proposals` and `--allow-jobs` options authorize the existing scoped
workflows. See `project-memory.mjs` for local approval and inspection commands.
The server never creates grants during plugin startup. Restart sessions after
local grant changes. Keep the project directory and grant private.

For Codex, from the extracted plugin directory, the owner generates the explicit
project binding (the command prints TOML):

```powershell
node runtime/scripts/project-memory.mjs plugin-config --host codex --grant "<project root>/.aaa-builder/grant.json" --read-only
```

Review and merge the printed `[mcp_servers.aaa_builder_project]` table into the
trusted project's `.codex/config.toml`. Omit `--read-only` only when the owner
intends to exercise existing grant permissions. Preserve other configuration
tables. Bind only the intended project. Refresh this table when switching
versions and restart sessions. To fully uninstall the integration, remove only
the generated table as well as the plugin registration.

For uninstall, use the matching host and scope:

```powershell
codex.exe plugin remove aaa-game-builder@aaa-game-builder-dev --json
codex.exe plugin marketplace remove aaa-game-builder-dev --json
claude plugin uninstall aaa-game-builder@aaa-game-builder-dev --scope local --json
claude plugin marketplace remove aaa-game-builder-dev --scope local --json
```

To upgrade, stop host sessions, uninstall the selected registration, verify and
register the new version's marketplace, and install again. Keep the old archive
until the new version has been checked. Existing project memory stays in the
project root. Reinstallation uses the same commands.

For troubleshooting, confirm Node 24, the exact project root, valid grant and
host plugin discovery. Uninitialized projects expose only
`builder_setup_status`. Local memory and production tools use the same core;
general Unreal project editing and external production executors remain future
work. The Phase 0 editor bridge remains available through its existing
fixture-scoped explicit configuration.
