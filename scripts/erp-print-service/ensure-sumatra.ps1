# Downloads portable SumatraPDF beside this script when missing (silent PDF → named printer).
$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$dest = Join-Path $ScriptDir 'SumatraPDF-64.exe'
if (Test-Path -LiteralPath $dest) { exit 0 }

$zipUrl = 'https://www.sumatrapdfreader.org/dl2/SumatraPDF-3.5.2-64.zip'
$zipPath = Join-Path $env:TEMP 'kc-sumatra.zip'
Write-Host 'SumatraPDF not found — downloading for reliable Epson/PDF printing…'
try {
    Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
    Expand-Archive -LiteralPath $zipPath -DestinationPath $ScriptDir -Force
    $inner = Get-ChildItem -Path $ScriptDir -Filter 'SumatraPDF*.exe' -Recurse | Select-Object -First 1
    if ($inner -and $inner.FullName -ne $dest) {
        Copy-Item -LiteralPath $inner.FullName -Destination $dest -Force
    }
    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
} catch {
    Write-Warning "Could not download SumatraPDF: $($_.Exception.Message). Install SumatraPDF manually or set Adobe Reader as default PDF app."
    exit 0
}
if (Test-Path -LiteralPath $dest) {
    Write-Host "SumatraPDF ready: $dest"
}