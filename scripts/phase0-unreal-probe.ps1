# Launch only a new disposable project with the installed Unreal commandlet.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$UnrealRoot, [ValidateRange(30, 1800)][int]$TimeoutSeconds = 300)

$ErrorActionPreference = 'Stop'
$editor = Join-Path $UnrealRoot 'Engine\Binaries\Win64\UnrealEditor-Cmd.exe'
if (-not (Test-Path -LiteralPath $editor -PathType Leaf)) { throw 'Unreal commandlet binary not found' }
$probe = Join-Path $PSScriptRoot 'phase0-unreal-python-probe.py'
$localRoot = Join-Path (Split-Path $PSScriptRoot -Parent) '.phase0-local'
$fixture = Join-Path $localRoot ('unreal-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path (Join-Path $fixture 'Content') -Force | Out-Null
$project = Join-Path $fixture 'AAABuilderPhase0.uproject'
@{
    FileVersion = 3
    Description = 'Disposable AAA Game Builder Phase 0 Python inspection fixture'
    Plugins = @(
        @{ Name = 'PythonScriptPlugin'; Enabled = $true },
        @{ Name = 'EditorScriptingUtilities'; Enabled = $true },
        @{ Name = 'ModelContextProtocol'; Enabled = $false },
        @{ Name = 'AllToolsets'; Enabled = $false }
    )
} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $project -Encoding utf8

$log = Join-Path $fixture 'editor.log'
$arguments = @(
    ('"{0}"' -f $project), '-run=pythonscript', ('-script="{0}"' -f $probe),
    '-unattended', '-nop4', '-nullrhi', '-nosplash', '-NoSound', '-NoAnalytics',
    '-stdout', '-FullStdOutLogOutput', ('-abslog="{0}"' -f $log)
)
$process = Start-Process -FilePath $editor -ArgumentList $arguments -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $fixture 'stdout.log') `
    -RedirectStandardError (Join-Path $fixture 'stderr.log')
if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
    Stop-Process -InputObject $process -ErrorAction SilentlyContinue
    throw "Fixture commandlet timed out. Review private logs in $fixture"
}
if ($process.ExitCode -ne 0) { throw "Editor exited $($process.ExitCode). Review private logs in $fixture" }
$record = Select-String -LiteralPath $log -SimpleMatch 'AAA_PHASE0_INSPECTION ' | Select-Object -Last 1
if (-not $record) { throw "No inspection record found. Review private logs in $fixture" }
$result = ($record.Line -split 'AAA_PHASE0_INSPECTION ', 2)[1] | ConvertFrom-Json
if ($result.project -ne 'AAABuilderPhase0.uproject' -or $result.game_asset_count -ne 0) {
    throw "Unexpected inspection result. Review private logs in $fixture"
}
$result | ConvertTo-Json
