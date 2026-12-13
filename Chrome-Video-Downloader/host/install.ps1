<#
.SYNOPSIS
  Registers the Video Downloader helper with Chrome (and Edge) for the current user.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File host\install.ps1
  powershell -ExecutionPolicy Bypass -File host\install.ps1 -InstallTools
#>
param(
    [string]$ExtensionId = "djjgdjmancgjcgmopjeebfolmmangolk",
    [switch]$InstallTools
)

$ErrorActionPreference = "Stop"
$HostName = "com.local.ytdl"
$HostDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppDir = Join-Path $env:LOCALAPPDATA "YTDownloader"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Status($ok, $label, $detail) {
    if ($ok) { Write-Host ("  [OK]      " + $label) -ForegroundColor Green -NoNewline }
    else     { Write-Host ("  [MISSING] " + $label) -ForegroundColor Yellow -NoNewline }
    if ($detail) { Write-Host ("  " + $detail) -ForegroundColor DarkGray } else { Write-Host "" }
}

function Update-SessionPath {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $links = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links"
    $env:Path = "$machine;$user;$links"
}

Write-Host ""
Write-Host "Video Downloader - helper setup" -ForegroundColor Cyan
Write-Host ""

$tools = @(
    @{ Name = "Python"; Command = "python"; Winget = "Python.Python.3.14" },
    @{ Name = "yt-dlp"; Command = "yt-dlp"; Winget = "yt-dlp.yt-dlp" },
    @{ Name = "FFmpeg"; Command = "ffmpeg"; Winget = "Gyan.FFmpeg" },
    @{ Name = "Deno";   Command = "deno";   Winget = "DenoLand.Deno" }
)

Update-SessionPath

if ($InstallTools) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "winget is not available. Install 'App Installer' from the Microsoft Store first."
    }
    foreach ($t in $tools) {
        if (-not (Get-Command $t.Command -ErrorAction SilentlyContinue)) {
            Write-Host ("Installing " + $t.Name + "...") -ForegroundColor Cyan
            winget install --id $t.Winget -e --accept-source-agreements --accept-package-agreements
        }
    }
    Update-SessionPath
    Write-Host ""
}

# --- Find Python -----------------------------------------------------------
$python = $null
foreach ($candidate in @("python", "py")) {
    $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
    if ($cmd) {
        try {
            $output = @(& $cmd.Source -c "import sys; print(sys.executable)" 2>$null)
            $exe = if ($output.Count) { "$($output[0])".Trim() } else { "" }
            if ($LASTEXITCODE -eq 0 -and $exe -and (Test-Path $exe)) { $python = $exe; break }
        } catch { }
    }
}
if (-not $python) {
    Write-Host "Python was not found." -ForegroundColor Red
    Write-Host "Install it with:  winget install Python.Python.3.14   then run this script again."
    exit 1
}

# --- Write launcher and host manifest --------------------------------------
New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
$script = Join-Path $HostDir "ytdl_host.py"
$bat = Join-Path $AppDir "ytdl_host.bat"
$batText = "@echo off`r`n`"$python`" -u `"$script`" %*`r`n"
[IO.File]::WriteAllText($bat, $batText, [Text.Encoding]::Default)

$manifest = [ordered]@{
    name            = $HostName
    description     = "Video Downloader (Local) helper - runs yt-dlp for the Chrome extension"
    path            = $bat
    type            = "stdio"
    allowed_origins = @("chrome-extension://$ExtensionId/")
}
$manifestPath = Join-Path $AppDir "$HostName.json"
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json), $Utf8NoBom)

# --- Register with browsers ------------------------------------------------
$browsers = [ordered]@{
    "Chrome / Brave" = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
    "Microsoft Edge" = "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName"
}
foreach ($entry in $browsers.GetEnumerator()) {
    New-Item -Path $entry.Value -Force | Out-Null
    Set-Item -Path $entry.Value -Value $manifestPath
}

Write-Host "Helper registered:" -ForegroundColor Green
Write-Host "  Extension ID : $ExtensionId"
Write-Host "  Manifest     : $manifestPath"
Write-Host "  Python       : $python"
Write-Host ""

# --- Tool check ------------------------------------------------------------
Write-Host "Tools:" -ForegroundColor Cyan
$missing = @()
foreach ($t in $tools) {
    $cmd = Get-Command $t.Command -ErrorAction SilentlyContinue
    if ($t.Command -eq "python") { $cmd = $python }
    Write-Status ([bool]$cmd) $t.Name $(if ($cmd -is [string]) { $cmd } elseif ($cmd) { $cmd.Source } else { "winget install " + $t.Winget })
    if (-not $cmd) { $missing += $t }
}
Write-Host ""

if ($missing.Count -gt 0) {
    Write-Host "Some tools are missing. Install them with:" -ForegroundColor Yellow
    foreach ($t in $missing) { Write-Host ("  winget install " + $t.Winget) }
    Write-Host "or run:  powershell -ExecutionPolicy Bypass -File host\install.ps1 -InstallTools"
    Write-Host ""
}

Write-Host "Done. Reload the extension in chrome://extensions, then open its Settings page" -ForegroundColor Green
Write-Host "and check that the health check shows everything in green."
Write-Host ""
