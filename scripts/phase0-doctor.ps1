# Phase 0 workstation inventory (Windows PowerShell 5.1+).
# Read-only inspection; no installs, network calls, project edits, or files written.
# Review the script and share the JSON output privately, not in the public repository.
[CmdletBinding()]
param(
    [string]$ProjectRoot = 'D:\AAA-game-builder',
    [string[]]$UnrealRoot = @(),
    [ValidateRange(0, 5)][int]$UnrealScanDepth = 2
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Run this doctor on the target Windows workstation.' }

function Get-ToolVersion([string]$Name) {
    $cmd = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $cmd) { return @{ status = 'not_on_path'; version = $null } }
    try {
        $output = (& $cmd.Source --version 2>&1 | Out-String)
        $exitCode = $LASTEXITCODE
        $match = [regex]::Match($output, '\d+\.\d+(?:\.\d+){0,2}')
        if ($exitCode -eq 0 -and $match.Success) { return @{ status = 'version_detected'; version = $match.Value } }
        return @{ status = 'version_unverified'; version = $null; exit_code = $exitCode }
    } catch { return @{ status = 'probe_failed'; version = $null } }
}

$tools = [ordered]@{}
foreach ($name in @('git','node','npm','python','codex','claude','blender')) {
    $tools[$name] = Get-ToolVersion $name
}
$hardware = [ordered]@{ ram_gib = $null; gpu_models = @(); d_free_gib = $null; os_version = $null }
try { $hardware.ram_gib = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1) } catch {}
try { $hardware.gpu_models = @(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) } catch {}
try { $hardware.os_version = (Get-CimInstance Win32_OperatingSystem).Version } catch {}
try {
    $disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='D:'"
    if ($disk) { $hardware.d_free_gib = [math]::Round($disk.FreeSpace / 1GB, 1) }
} catch {}

$roots = @($UnrealRoot)
$driveRoots = @(Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -match '^[A-Za-z]:\\$' } | ForEach-Object { $_.Root })
foreach ($base in @($env:ProgramFiles, [Environment]::GetEnvironmentVariable('ProgramFiles(x86)'))) {
    if ($base) {
        $epic = Join-Path $base 'Epic Games'
        if (Test-Path -LiteralPath $epic) {
            $roots += @(Get-ChildItem -LiteralPath $epic -Directory -Filter 'UE_*' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
        }
    }
}
foreach ($registry in @('HKLM:\SOFTWARE\EpicGames\Unreal Engine','HKLM:\SOFTWARE\WOW6432Node\EpicGames\Unreal Engine')) {
    if (Test-Path -LiteralPath $registry) {
        foreach ($key in @(Get-ChildItem -LiteralPath $registry -ErrorAction SilentlyContinue)) {
            try { $roots += (Get-ItemProperty -LiteralPath $key.PSPath -Name InstalledDirectory).InstalledDirectory } catch {}
        }
    }
}
foreach ($registry in @('HKCU:\SOFTWARE\Epic Games\Unreal Engine\Builds','HKLM:\SOFTWARE\Epic Games\Unreal Engine\Builds')) {
    if (Test-Path -LiteralPath $registry) {
        try {
            $key = Get-Item -LiteralPath $registry
            foreach ($name in $key.GetValueNames()) {
                $roots += $key.GetValue($name)
            }
        } catch {}
    }
}
try {
    $launcherData = Join-Path $env:ProgramData 'Epic\UnrealEngineLauncher\LauncherInstalled.dat'
    if (Test-Path -LiteralPath $launcherData) {
        $installed = Get-Content -LiteralPath $launcherData -Raw | ConvertFrom-Json
        $roots += @($installed.InstallationList | Where-Object { $_.AppName -like 'UE_*' } | ForEach-Object { $_.InstallLocation })
    }
} catch {}
foreach ($manifestDir in @(
    (Join-Path $env:ProgramData 'Epic\EpicGamesLauncher\Data\Manifests'),
    (Join-Path $env:LOCALAPPDATA 'EpicGamesLauncher\Data\Manifests')
)) {
    if (Test-Path -LiteralPath $manifestDir -PathType Container) {
        foreach ($file in @(Get-ChildItem -LiteralPath $manifestDir -File -Filter '*.item' -ErrorAction SilentlyContinue)) {
            try {
                $item = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
                if ($item.AppName -like 'UE_*' -or $item.DisplayName -like 'Unreal Engine*') {
                    $roots += $item.InstallLocation
                }
            } catch {}
        }
    }
}
# Launcher installs may be in custom folders on any mounted drive, even when
# launcher manifests and registry entries are missing. Scan bounded directory
# levels for standard engine folder names without descending through junctions.
foreach ($drive in $driveRoots) {
    $parents = @($drive)
    for ($depth = 0; $depth -lt $UnrealScanDepth; $depth++) {
        $children = @(
            foreach ($parent in $parents) {
                Get-ChildItem -LiteralPath $parent -Directory -Force -ErrorAction SilentlyContinue |
                    Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) }
            }
        )
        $roots += @($children | Where-Object { $_.Name -like 'UE_*' -or $_.Name -like 'UnrealEngine*' } | ForEach-Object { $_.FullName })
        $parents = @($children | Where-Object { $_.Name -notmatch '^(Windows|System Volume Information|\$RECYCLE\.BIN|UE_.+|UnrealEngine.*)$' } | ForEach-Object { $_.FullName })
    }
}
$unreal = @()
foreach ($root in @($roots | Where-Object { $_ -is [string] -and $_ } | Sort-Object -Unique)) {
    try {
        $exe = Join-Path $root 'Engine\Binaries\Win64\UnrealEditor.exe'
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { continue }
        $version = 'unknown'
        $metadata = Join-Path $root 'Engine\Build\Build.version'
        if (Test-Path -LiteralPath $metadata -PathType Leaf) {
            $v = Get-Content -LiteralPath $metadata -Raw | ConvertFrom-Json
            if ($null -ne $v.MajorVersion -and $null -ne $v.MinorVersion -and $null -ne $v.PatchVersion) {
                $version = '{0}.{1}.{2}' -f $v.MajorVersion,$v.MinorVersion,$v.PatchVersion
            }
        }
        $unreal += @{
            editor_binary_found = $true
            editor_path = (Get-Item -LiteralPath $exe).FullName
            file_version = (Get-Item -LiteralPath $exe).VersionInfo.FileVersion
            version = $version
            launch_tested = $false
        }
    } catch {}
}
$checkout = [ordered]@{ requested_folder_exists = (Test-Path -LiteralPath $ProjectRoot -PathType Container); repo_root_matches = $false; expected_origin = $false; dirty = $null; commit = $null }
if ($checkout.requested_folder_exists -and $tools.git.status -eq 'version_detected') {
    try {
        $root = (& git -C $ProjectRoot rev-parse --show-toplevel 2>$null | Select-Object -First 1)
        if ($LASTEXITCODE -eq 0 -and $root) {
            $checkout.repo_root_matches = [IO.Path]::GetFullPath($root).TrimEnd([char[]]@('\','/')) -eq [IO.Path]::GetFullPath($ProjectRoot).TrimEnd([char[]]@('\','/'))
        }
        if ($checkout.repo_root_matches) {
            $origin = (& git -C $ProjectRoot remote get-url origin 2>$null | Select-Object -First 1)
            $checkout.expected_origin = $origin -match '^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)gayashan-indrasankha/AAA-game-builder(\.git)?/?$'
            $status = @(& git --no-optional-locks -C $ProjectRoot status --porcelain 2>$null)
            if ($LASTEXITCODE -eq 0) { $checkout.dirty = ($status.Count -gt 0) }
            $sha = (& git -C $ProjectRoot rev-parse HEAD 2>$null | Select-Object -First 1)
            if ($LASTEXITCODE -eq 0 -and $sha -match '^[0-9a-f]{40,64}$') { $checkout.commit = $sha }
        }
    } catch {}
}

[ordered]@{
    schema_version = 1
    purpose = 'inventory_only_not_integration_evidence'
    powershell_version = $PSVersionTable.PSVersion.ToString()
    checkout = $checkout
    tools = $tools
    hardware = $hardware
    unreal_editors_detected = $unreal
    host_mcp_tested = $false
    unreal_integration_tested = $false
    notes = @('Missing on PATH does not prove a tool is absent.', "Unreal discovery checks launcher manifests, registry, standard locations and $UnrealScanDepth directory levels on mounted drive roots. Use -UnrealRoot for a deeper or custom-named installation.", 'Review this workstation report privately before sharing; it includes local executable paths.')
} | ConvertTo-Json -Depth 6
