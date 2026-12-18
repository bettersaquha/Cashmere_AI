param([switch]$ApiOnly)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$python = Join-Path $root ".venv\Scripts\python.exe"
function Invoke-DemoPython {
    & $python @args
    if ($LASTEXITCODE -ne 0) { throw "Python failed: $args" }
}
function Start-DemoProcess($Name, $Exe, $Arguments, $Dir) {
    $file = Join-Path $root ".local\$Name.pid"
    if (Test-Path $file) {
        $saved = Get-Content $file -Raw | ConvertFrom-Json
        $old = Get-Process -Id $saved.id -ErrorAction SilentlyContinue
        if ($old -and ($old.StartTime.ToFileTime().ToString() -eq $saved.started)) { return }
    }
    $process = Start-Process -FilePath $Exe -ArgumentList $Arguments -WorkingDirectory $Dir -WindowStyle Hidden -PassThru -RedirectStandardOutput "$root\.local\$Name.out.log" -RedirectStandardError "$root\.local\$Name.err.log"
    @{id=$process.Id; started=$process.StartTime.ToFileTime().ToString()} | ConvertTo-Json | Set-Content $file
}
Invoke-DemoPython scripts/database.py
Invoke-DemoPython backend/manage.py migrate --noinput
Invoke-DemoPython backend/manage.py seed_demo
Start-DemoProcess "api" $python @("-m","uvicorn","core.asgi:application","--app-dir","backend","--host","127.0.0.1","--port","8765","--no-access-log") $root
Start-DemoProcess "worker" $python @("backend/manage.py","aggregate") $root
if (!$ApiOnly) {
    foreach ($app in "web","hall") {
        $port = if ($app -eq "web") {5173} else {5174}
        Start-DemoProcess $app "node.exe" @("node_modules/vite/bin/vite.js","--host","127.0.0.1","--port",$port,"--strictPort") "$root\$app"
    }
}
Start-Sleep -Seconds 3
Invoke-RestMethod "http://127.0.0.1:8765/api/v1/dashboard/snapshot" -TimeoutSec 6
if (!$ApiOnly) {
    foreach ($url in "http://127.0.0.1:5173/ops","http://127.0.0.1:5174/") {
        if ((Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 5).StatusCode -eq 200) { Write-Host $url }
    }
}
