param([switch]$ApiOnly)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$names = if ($ApiOnly) { "api","worker" } else { "web","hall","api","worker" }
foreach ($name in $names) {
    $file = Join-Path $root ".local\$name.pid"
    if (!(Test-Path $file)) { continue }
    $saved = Get-Content $file -Raw | ConvertFrom-Json
    $owned = Get-Process -Id $saved.id -ErrorAction SilentlyContinue
    if (!$owned -or $owned.StartTime.ToFileTime().ToString() -ne $saved.started) { continue }
    if ($owned.ProcessName -notin "python","node") { throw "Unexpected process for $name" }
    # Windows venv launches a child interpreter. Stop only this launch tree.
    taskkill.exe /PID $owned.Id /T /F
    if ($LASTEXITCODE -ne 0) { throw "Could not stop $name" }
}
if (!$ApiOnly -and (Test-Path ".local\pgdata\postmaster.pid")) {
    & .\.venv\Scripts\python.exe scripts/database.py --stop
    if ($LASTEXITCODE -ne 0) { throw "Could not stop local PostgreSQL" }
}
