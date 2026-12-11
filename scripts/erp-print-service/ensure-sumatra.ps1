# Portable SumatraPDF beside this script (silent PDF -> named Windows printer).
$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$dest = Join-Path $ScriptDir 'SumatraPDF-64.exe'
if (Test-Path -LiteralPath $dest) { exit 0 }

$urls = @(
    'https://github.com/sumatrapdfreader/sumatrapdf/releases/download/3.5.2/SumatraPDF-3.5.2-64.exe',
    'https://github.com/sumatrapdfreader/sumatrapdf/releases/download/3.4.6/SumatraPDF-3.4.6-64.exe',
    'https://www.sumatrapdfreader.org/dl/rel/SumatraPDF-3.5.2-64.exe'
)

Write-Host 'SumatraPDF not found — downloading for Epson/PDF printing…'
$ok = $false
foreach ($url in $urls) {
    try {
        Write-Host "  Trying $url"
        Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing -TimeoutSec 120
        if ((Test-Path -LiteralPath $dest) -and ((Get-Item -LiteralPath $dest).Length -gt 2000000)) {
            $ok = $true
            break
        }
        Remove-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue
    } catch {
        Write-Host "  Failed: $($_.Exception.Message)"
    }
}

if (-not $ok) {
    Write-Warning 'Could not download SumatraPDF. Install from https://www.sumatrapdfreader.org/download-free-pdf-viewer or run: winget install SumatraPDF.SumatraPDF'
    exit 0
}
Write-Host "SumatraPDF ready: $dest"