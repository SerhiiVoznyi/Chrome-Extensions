<#
.SYNOPSIS
  Removes the Video Downloader helper registration and its local data.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File host\uninstall.ps1
#>
$HostName = "com.local.ytdl"
$AppDir = Join-Path $env:LOCALAPPDATA "YTDownloader"

$keys = @(
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName",
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName"
)
foreach ($key in $keys) {
    if (Test-Path $key) {
        Remove-Item -Path $key -Recurse -Force
        Write-Host "Removed $key"
    }
}

if (Test-Path $AppDir) {
    Remove-Item -Path $AppDir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "Removed $AppDir"
}

Write-Host "Helper uninstalled. Downloaded files were not touched." -ForegroundColor Green
Write-Host "You can now remove the extension from chrome://extensions."
