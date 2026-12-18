$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
function Invoke-SetupStep($Program) {
    & $Program @args
    if ($LASTEXITCODE -ne 0) { throw "Setup failed: $Program $args" }
}
if (!(Test-Path ".venv\Scripts\python.exe")) { Invoke-SetupStep python -m venv .venv }
Invoke-SetupStep ".venv\Scripts\python.exe" -m pip install -r requirements.txt
if (!$env:CASHMERE_PG_BIN -and !(Test-Path ".local\pg\node_modules\@embedded-postgres\windows-x64\native\bin\initdb.exe")) {
    Invoke-SetupStep npm.cmd install --no-audit --no-fund --prefix .local/pg "@embedded-postgres/windows-x64@17.12.0-beta.19"
}
foreach ($app in "web","hall") { Invoke-SetupStep npm.cmd ci --prefix $app --no-fund --no-audit }
