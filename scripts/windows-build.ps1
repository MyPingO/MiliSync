$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ([System.Environment]::OSVersion.Platform -ne [System.PlatformID]::Win32NT) {
    throw "Run this script on Windows. See docs/windows-build.md for cross compilation."
}

$RepositoryDirectory = Split-Path -Parent $PSScriptRoot
$WindowsTarget = "x86_64-pc-windows-msvc"

foreach ($RequiredCommand in @("node", "npm.cmd", "cargo", "rustup")) {
    if (-not (Get-Command $RequiredCommand -ErrorAction SilentlyContinue)) {
        throw "Missing prerequisite: $RequiredCommand. See docs/windows-build.md."
    }
}

function Invoke-CheckedCommand {
    param(
        [Parameter(Mandatory = $true)][string]$Command,
        [string[]]$Arguments = @()
    )

    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Command failed with exit code $LASTEXITCODE."
    }
}

Push-Location $RepositoryDirectory
try {
    Invoke-CheckedCommand -Command "node" -Arguments @("--eval", 'if (Number(process.versions.node.split(".")[0]) < 24) { throw new Error("MiliSync requires Node.js 24 or newer."); }')
    Invoke-CheckedCommand -Command "rustup" -Arguments @("target", "add", $WindowsTarget)
    Invoke-CheckedCommand -Command "npm.cmd" -Arguments @("ci")
    Invoke-CheckedCommand -Command "npm.cmd" -Arguments @("run", "desktop:build", "--", "--target", $WindowsTarget, "--ci", "--", "--locked")
    Write-Output "Windows build completed. Run the smoke checks in docs/windows-build.md before distributing the installer."
}
finally {
    Pop-Location
}
