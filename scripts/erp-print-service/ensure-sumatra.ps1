# Ensures SumatraPDF is available for silent PDF -> named printer (invoices, quotation PDFs).
# GitHub release assets are often empty; sumatrapdfreader.org CDN links may 404 — winget is the reliable path.
$ErrorActionPreference = 'Continue'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PortableName = 'SumatraPDF-64.exe'
$PortablePath = Join-Path $ScriptDir $PortableName
$AppDataDir = Join-Path $env:LOCALAPPDATA 'KCJewellers\PrintService'
$AppDataPortable = Join-Path $AppDataDir $PortableName

function Test-SumatraExe([string]$Path) {
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return $false }
    try {
        $len = (Get-Item -LiteralPath $Path).Length
        return $len -gt 500000
    } catch {
        return $false
    }
}

function Find-InstalledSumatraExe {
    $cmd = Get-Command SumatraPDF.exe -ErrorAction SilentlyContinue
    if ($cmd -and (Test-SumatraExe $cmd.Source)) { return $cmd.Source }

    $candidates = @(
        $PortablePath,
        $AppDataPortable,
        (Join-Path $ScriptDir 'SumatraPDF.exe'),
        "${env:ProgramFiles}\SumatraPDF\SumatraPDF.exe",
        "${env:ProgramFiles(x86)}\SumatraPDF\SumatraPDF.exe",
        (Join-Path $env:LOCALAPPDATA 'SumatraPDF\SumatraPDF.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\SumatraPDF\SumatraPDF.exe')
    )
    foreach ($c in $candidates) {
        if (Test-SumatraExe $c) { return $c }
    }
    try {
        $wingetRoot = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
        if (Test-Path -LiteralPath $wingetRoot) {
            $hit = Get-ChildItem -LiteralPath $wingetRoot -Recurse -Filter 'SumatraPDF.exe' -ErrorAction SilentlyContinue |
                Select-Object -First 1
            if ($hit -and (Test-SumatraExe $hit.FullName)) { return $hit.FullName }
        }
    } catch { }
    return $null
}

function Copy-SumatraPortable([string]$SourceExe) {
    if (-not (Test-SumatraExe $SourceExe)) { return $null }
    foreach ($dest in @($PortablePath, $AppDataPortable)) {
        try {
            $dir = Split-Path -Parent $dest
            if (-not (Test-Path -LiteralPath $dir)) {
                New-Item -ItemType Directory -Path $dir -Force | Out-Null
            }
            Copy-Item -LiteralPath $SourceExe -Destination $dest -Force
            if (Test-SumatraExe $dest) { return $dest }
        } catch { }
    }
    return $SourceExe
}

function Install-SumatraViaWinget {
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) { return $false }
    Write-Host 'Installing SumatraPDF via winget (one-time, for silent PDF printing)…'
    & winget.exe install -e --id SumatraPDF.SumatraPDF --silent `
        --accept-package-agreements --accept-source-agreements 2>&1 | ForEach-Object { Write-Host $_ }
    Start-Sleep -Seconds 4
    $exe = Find-InstalledSumatraExe
    if ($exe) {
        Copy-SumatraPortable $exe | Out-Null
        return $true
    }
    return $false
}

function Download-SumatraPortable {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $urls = @(
        'https://github.com/sumatrapdfreader/sumatrapdf/releases/download/3.6.1rel/SumatraPDF-3.6.1-64.exe',
        'https://github.com/sumatrapdfreader/sumatrapdf/releases/download/3.6rel/SumatraPDF-3.6-64.exe'
    )
    if (-not (Test-Path -LiteralPath $AppDataDir)) {
        New-Item -ItemType Directory -Path $AppDataDir -Force | Out-Null
    }
    foreach ($url in $urls) {
        foreach ($dest in @($PortablePath, $AppDataPortable)) {
            try {
                Write-Host "  Trying $url"
                if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
                    & curl.exe -fL --retry 2 --connect-timeout 30 -o $dest $url 2>$null
                } else {
                    Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing -TimeoutSec 120 `
                        -Headers @{ 'User-Agent' = 'KC-Jewellers-ERP-Print/1.0' }
                }
                if (Test-SumatraExe $dest) {
                    Write-Host "SumatraPDF ready: $dest"
                    return $true
                }
                Remove-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue
            } catch {
                Write-Host "  Failed: $($_.Exception.Message)"
            }
        }
    }
    return $false
}

$existing = Find-InstalledSumatraExe
if ($existing) {
    if (-not (Test-SumatraExe $PortablePath)) {
        $copied = Copy-SumatraPortable $existing
        if ($copied) { Write-Host "SumatraPDF ready: $copied" }
    }
    exit 0
}

Write-Host 'SumatraPDF not found — setting up for Epson/PDF printing…'
$installed = Install-SumatraViaWinget
if (-not $installed) {
    $installed = Download-SumatraPortable
}

if (-not $installed) {
    Write-Warning @'
Could not auto-install SumatraPDF (needed for one-click PDF print to Epson L3250/L3310).
Run once in PowerShell or CMD:
  winget install -e --id SumatraPDF.SumatraPDF
Or install from https://www.sumatrapdfreader.org/download-free-pdf-viewer
Then restart START-KC-Label-Print.bat.
Until then, PDF Print in the preview will open the browser print dialog instead.
'@
    exit 0
}

Write-Host 'SumatraPDF installed for silent PDF printing.'