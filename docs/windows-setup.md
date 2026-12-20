# Local Windows setup

Requested development location: `D:\AAA-game-builder`. This repository is the remote source of truth. The hosted ChatGPT workspace is separate from the user's local computer; it cannot directly create folders on that D: drive.

## First checkout

1. Open PowerShell on your Windows development workstation.
2. Confirm D: exists, Git is installed and your GitHub account can access the repository.
3. Clone into a new path:

```powershell
git --version
Test-Path D:\
git clone https://github.com/gayashan-indrasankha/AAA-game-builder.git "D:\AAA-game-builder"
Set-Location "D:\AAA-game-builder"
git remote -v
git status
git log -1 --oneline
```

If `D:\AAA-game-builder` already exists and is non-empty, stop and inspect it before proceeding. Do not overwrite files. If it is already this repository, update it normally rather than cloning again. Authenticate with Git Credential Manager or another trusted mechanism when Git asks; never put credentials in repository files.

## Working with coding agents

Open this local checkout in Codex or run the relevant CLI from PowerShell using the verified host. Do the same with Claude Code as needed. Read AGENTS.md / CLAUDE.md and the docs before editing. The local shared server and memory CLI are available in Phase 1; follow [initial Phase 1 core](phase1-core.md). Distributable plugin packaging remains pending.

Before each work session:

```powershell
Set-Location "D:\AAA-game-builder"
git status
git pull --ff-only
```

Only pull with an appropriate clean working tree. Resolve conflicts explicitly; do not reset or force push. For significant development, use descriptive feature branches and review/test changes before merging. Keep credentials, personal files, machine-specific settings, and proprietary assets out of the public repository. Use a separate disposable fixture for engine integration. Workstation dependency versions and Unreal project storage layout will be established during Phase 0.
