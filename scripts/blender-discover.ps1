# Read-only discovery of existing Blender installations on Windows.
$ErrorActionPreference = 'Stop'
$candidates = @()
$command = Get-Command blender.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($command) { $candidates += $command.Source }
foreach ($registry in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')) {
    $candidates += @(Get-ItemProperty $registry -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match '^Blender' -and $_.InstallLocation } | ForEach-Object { Join-Path $_.InstallLocation 'blender.exe' })
}
$driveRoots = @(Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -match '^[A-Za-z]:\\$' } | ForEach-Object Root)
foreach ($drive in $driveRoots) {
    foreach ($name in @('Blender', 'Blender Foundation', 'Program Files\Blender Foundation', 'Program Files (x86)\Blender Foundation')) {
        $folder = Join-Path $drive $name
        if (Test-Path -LiteralPath $folder -PathType Container) {
            $candidates += Join-Path $folder 'blender.exe'
            $candidates += @(Get-ChildItem -LiteralPath $folder -Directory -Filter 'Blender*' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'blender.exe' })
        }
    }
    $candidates += @(Get-ChildItem -LiteralPath $drive -Directory -Filter 'blender-*' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'blender.exe' })
}
$candidates = @($candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Sort-Object -Unique)
ConvertTo-Json -InputObject $candidates
