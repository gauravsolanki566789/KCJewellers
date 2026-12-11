# KC ERP — send a PDF file to a named Windows printer (invoices, quotation PDFs).
param(
    [Parameter(Mandatory = $true)][string]$PrinterName,
    [Parameter(Mandatory = $true)][string]$FilePath,
    [string]$Paper = 'A4'
)

$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnsurePs1 = Join-Path $ScriptDir 'ensure-sumatra.ps1'
if (Test-Path -LiteralPath $EnsurePs1) {
    try { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $EnsurePs1 2>$null } catch { }
}

if (-not (Test-Path -LiteralPath $FilePath)) {
    throw "PDF not found: $FilePath"
}

$names = @()
try { $names = @(Get-Printer | Select-Object -ExpandProperty Name) } catch { $names = @() }
$resolved = $PrinterName.Trim()
function Resolve-InkjetPrinterName([string]$Requested, [string[]]$Installed) {
    if ($Installed -contains $Requested) { return $Requested }
    foreach ($n in $Installed) {
        if ($n -ieq $Requested) { return $n }
    }
    $req = $Requested.Trim()
    foreach ($n in $Installed) {
        if ($n -like "*$req*" -or $req -like "*$n*") { return $n }
    }
    if ($req -match '(?i)L(\d{3,4})') {
        $model = $Matches[0]
        foreach ($n in $Installed) {
            if ($n -match [regex]::Escape($model)) { return $n }
        }
    }
    if ($req -match '(?i)EPSON([A-Z0-9]+)') {
        $id = $Matches[1]
        foreach ($n in $Installed) {
            if ($n -match $id) { return $n }
        }
    }
    foreach ($n in $Installed) {
        if ($n -match 'L3250|L-3250|L3310|L-3310|EcoTank|L3210|L3110') { return $n }
    }
    foreach ($n in $Installed) {
        if ($n -match 'EPSON|Epson') { return $n }
    }
    return $Requested
}
if ($names -notcontains $resolved) {
    $resolved = Resolve-InkjetPrinterName $resolved $names
}

function Test-SumatraExe([string]$Path) {
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return $false }
    try { return (Get-Item -LiteralPath $Path).Length -gt 500000 } catch { return $false }
}

function Get-SumatraPath {
    $appPortable = Join-Path $env:LOCALAPPDATA 'KCJewellers\PrintService\SumatraPDF-64.exe'
    $candidates = @(
        (Join-Path $ScriptDir 'SumatraPDF-64.exe'),
        (Join-Path $ScriptDir 'SumatraPDF.exe'),
        $appPortable,
        "${env:ProgramFiles}\SumatraPDF\SumatraPDF.exe",
        "${env:ProgramFiles(x86)}\SumatraPDF\SumatraPDF.exe",
        (Join-Path ${env:LocalAppData} 'SumatraPDF\SumatraPDF.exe'),
        (Join-Path ${env:LocalAppData} 'Programs\SumatraPDF\SumatraPDF.exe')
    )
    foreach ($c in $candidates) {
        if (Test-SumatraExe $c) { return $c }
    }
    $cmd = Get-Command SumatraPDF.exe -ErrorAction SilentlyContinue
    if ($cmd -and (Test-SumatraExe $cmd.Source)) { return $cmd.Source }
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

function Get-AcrobatPath {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe",
        "${env:ProgramFiles}\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe",
        "${env:ProgramFiles(x86)}\Adobe\Acrobat DC\Acrobat\Acrobat.exe"
    )
    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath $c) { return $c }
    }
    return $null
}

function Invoke-SumatraPrint([string]$Exe, [string]$Printer, [string]$Pdf) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Exe
    $psi.Arguments = "-print-to `"$Printer`" -silent `"$Pdf`""
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    $null = $p.WaitForExit(120000)
    if (-not $p.HasExited) {
        try { $p.Kill() } catch { }
        throw 'SumatraPDF print timed out.'
    }
    if ($p.ExitCode -ne 0) {
        throw "SumatraPDF exit code $($p.ExitCode)"
    }
}

function Invoke-AcrobatPrint([string]$Exe, [string]$Printer, [string]$Pdf) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Exe
    $psi.Arguments = "/t `"$Pdf`" `"$Printer`""
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    $null = $p.WaitForExit(120000)
    if (-not $p.HasExited) {
        try { $p.Kill() } catch { }
        throw 'Acrobat print timed out.'
    }
}

$printed = $false
$lastErr = ''

$sumatra = Get-SumatraPath
if ($sumatra) {
    try {
        Invoke-SumatraPrint $sumatra $resolved $FilePath
        $printed = $true
    } catch {
        $lastErr = $_.Exception.Message
    }
}

if (-not $printed) {
    $acro = Get-AcrobatPath
    if ($acro) {
        try {
            Invoke-AcrobatPrint $acro $resolved $FilePath
            $printed = $true
        } catch {
            $lastErr = $_.Exception.Message
        }
    }
}

if (-not $printed) {
    $list = if ($names.Count) { ($names -join ', ') } else { 'none' }
    throw @"
PDF silent print needs SumatraPDF on this PC (same as one-click label print).
1) Close this window, open PowerShell, run: winget install -e --id SumatraPDF.SumatraPDF
2) Run START-KC-Label-Print.bat again.
3) Retry Print in the PDF preview.
Until then use the browser print dialog (ERP will open it automatically if local print fails).
Printer resolved: $resolved. Installed: $list. $lastErr
"@
}

Write-Output "OK printed to $resolved (paper hint: $Paper)"