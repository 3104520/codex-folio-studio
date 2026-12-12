param(
    [switch]$Install,
    [switch]$Uninstall,
    [switch]$Remove,
    [switch]$RestoreShortcut,
    [switch]$Isolated,
    [switch]$NoRelaunch,
    [switch]$NoWatch,
    [switch]$Silent,
    [string]$ThreadId = $env:CODEX_THREAD_ID
)
& (Join-Path $PSScriptRoot 'plugins\folio\Native.ps1') @PSBoundParameters
exit $LASTEXITCODE
