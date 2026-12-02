param(
    [Parameter(Mandatory = $true)][string]$PrivateKeyPath,
    [Parameter(Mandatory = $true)][string]$ReleaseNotesPath
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ([System.Environment]::OSVersion.Platform -ne [System.PlatformID]::Win32NT) {
    throw "Run this script on the Windows release machine."
}

$RepositoryDirectory = Split-Path -Parent $PSScriptRoot
$ResolvedKey = (Resolve-Path -LiteralPath $PrivateKeyPath).Path
$ResolvedNotes = (Resolve-Path -LiteralPath $ReleaseNotesPath).Path
$PinnedPublicKeyPath = Join-Path $RepositoryDirectory "src-tauri\updater-public.key"
$RepositoryPrefix = $RepositoryDirectory.TrimEnd('\') + '\'

if ($ResolvedKey.StartsWith($RepositoryPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Keep the signing private key outside the repository."
}

if (!(Test-Path -LiteralPath $PinnedPublicKeyPath -PathType Leaf)) {
    throw "The release public key has not been provisioned. See docs/updater.md."
}

$PublicKey = (Get-Content -LiteralPath $PinnedPublicKeyPath -Raw).Trim()
$LocalPublicKey = (Get-Content -LiteralPath "$ResolvedKey.pub" -Raw).Trim()
if ([string]::IsNullOrWhiteSpace($PublicKey) -or $PublicKey -cne $LocalPublicKey) {
    throw "The signing key's public key must match the pinned release key."
}

function Invoke-CheckedCommand {
    param([string]$Command, [string[]]$Arguments = @())
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command failed with exit code $LASTEXITCODE." }
}

$SourceInformation = & node (Join-Path $PSScriptRoot "release-source.mjs") $RepositoryDirectory
if ($LASTEXITCODE -ne 0) { throw "Release source verification failed." }
$ReleaseSource = $SourceInformation | ConvertFrom-Json
$Version = $ReleaseSource.version
$OutputDirectory = Join-Path $RepositoryDirectory "release-output\v$Version"
if (Test-Path -LiteralPath $OutputDirectory) {
    throw "A release directory for this version already exists. Use a new version; do not replace a published artifact."
}

$OverlayPath = Join-Path ([System.IO.Path]::GetTempPath()) ("milisync-updater-" + [guid]::NewGuid().ToString("N") + ".json")
$PreviousPrivateKey = $env:TAURI_SIGNING_PRIVATE_KEY
$PreviousSigningPassword = $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
$PreviousReleaseFlag = $env:MILISYNC_SIGNED_RELEASE
$PreviousTarget = $env:CARGO_TARGET_DIR
$TargetDirectory = Join-Path $RepositoryDirectory "src-tauri\target"
$StagingDirectory = Join-Path $RepositoryDirectory ("release-output\.v$Version-" + [guid]::NewGuid().ToString("N"))

Push-Location $RepositoryDirectory
try {
    Invoke-CheckedCommand "node" @("--eval", 'if (Number(process.versions.node.split(".")[0]) < 24) throw new Error("MiliSync requires Node.js 24 or newer.")')
    Invoke-CheckedCommand "npm.cmd" @("ci")
    Invoke-CheckedCommand "npm.cmd" @("test")
    Invoke-CheckedCommand "npm.cmd" @("run", "test:updates")
    Invoke-CheckedCommand "cargo" @("test", "--locked", "--manifest-path", "crates/milisync-store/Cargo.toml")
    Invoke-CheckedCommand "cargo" @("test", "--locked", "--manifest-path", "crates/milisync-release-verify/Cargo.toml")
    Invoke-CheckedCommand "cargo" @("check", "--locked", "--manifest-path", "src-tauri/Cargo.toml")
    Invoke-CheckedCommand "cargo" @("test", "--locked", "--manifest-path", "src-tauri/Cargo.toml", "--lib")
    Invoke-CheckedCommand "npm.cmd" @("run", "test:browser")
    Invoke-CheckedCommand "rustup" @("target", "add", "x86_64-pc-windows-msvc")

    $Overlay = @{
        bundle = @{ createUpdaterArtifacts = $true }
        plugins = @{
            updater = @{
                pubkey = $PublicKey
                endpoints = @("https://github.com/MyPingO/MiliSync/releases/latest/download/latest.json")
                requireSignedVersion = $true
                allowDowngrades = $false
                windows = @{ installMode = "passive" }
            }
        }
    }
    [System.IO.File]::WriteAllText($OverlayPath, ($Overlay | ConvertTo-Json -Depth 8), [System.Text.UTF8Encoding]::new($false))

    if ($null -eq $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
        $SecurePassword = Read-Host "Update signing key password" -AsSecureString
        $PasswordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecurePassword)
        try {
            $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($PasswordPointer)
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($PasswordPointer)
        }
    }

    $env:TAURI_SIGNING_PRIVATE_KEY = $ResolvedKey
    $env:MILISYNC_SIGNED_RELEASE = "1"
    $env:CARGO_TARGET_DIR = $TargetDirectory
    Invoke-CheckedCommand "npm.cmd" @("run", "desktop:build", "--", "--target", "x86_64-pc-windows-msvc", "--config", $OverlayPath, "--ci", "--", "--locked")

    $InstallerName = "MiliSync_$($Version)_x64-setup.exe"
    $InstallerPath = Join-Path $TargetDirectory "x86_64-pc-windows-msvc\release\bundle\nsis\$InstallerName"
    if (!(Test-Path -LiteralPath $InstallerPath -PathType Leaf) -or !(Test-Path -LiteralPath "$InstallerPath.sig" -PathType Leaf)) {
        throw "The expected installer and updater signature were not produced."
    }

    $VerifiedSourceInformation = & node (Join-Path $PSScriptRoot "release-source.mjs") $RepositoryDirectory
    if ($LASTEXITCODE -ne 0) { throw "Release sources changed during the build." }
    $VerifiedSource = $VerifiedSourceInformation | ConvertFrom-Json
    if ($VerifiedSource.sourceCommit -cne $ReleaseSource.sourceCommit) {
        throw "The source commit changed during the build."
    }

    [System.IO.Directory]::CreateDirectory($StagingDirectory) | Out-Null
    $ReleaseInstallerPath = Join-Path $StagingDirectory $InstallerName
    Copy-Item -LiteralPath $InstallerPath -Destination $ReleaseInstallerPath
    Copy-Item -LiteralPath "$InstallerPath.sig" -Destination "$ReleaseInstallerPath.sig"
    Invoke-CheckedCommand "cargo" @("run", "--locked", "--manifest-path", "crates/milisync-release-verify/Cargo.toml", "--", $Version, $ReleaseInstallerPath, $PinnedPublicKeyPath)
    Invoke-CheckedCommand "node" @("scripts/update-manifest.mjs", $Version, $ReleaseInstallerPath, $ResolvedNotes, (Join-Path $StagingDirectory "latest.json"))

    $Receipt = @{
        version = $Version
        sourceCommit = $ReleaseSource.sourceCommit
        updaterVersion = $ReleaseSource.updaterVersion
        target = "x86_64-pc-windows-msvc"
        createdAt = [DateTime]::UtcNow.ToString("o")
        publicKeySha256 = (Get-FileHash -LiteralPath $PinnedPublicKeyPath -Algorithm SHA256).Hash.ToLowerInvariant()
        installerSha256 = (Get-FileHash -LiteralPath $ReleaseInstallerPath -Algorithm SHA256).Hash.ToLowerInvariant()
        checked = @("merge and package tests", "updater manifest and source tests", "storage tests", "release signature tests", "native check and tests", "frontend build", "browser tests", "signed NSIS build", "installer signature and signed version")
        windowsUpgradeAcceptance = "pending"
    }
    [System.IO.File]::WriteAllText((Join-Path $StagingDirectory "build-receipt.json"), ($Receipt | ConvertTo-Json -Depth 8), [System.Text.UTF8Encoding]::new($false))

    Get-ChildItem -LiteralPath $StagingDirectory -File | Sort-Object Name | ForEach-Object {
        $Hash = Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256
        "$($Hash.Hash.ToLowerInvariant())  $($_.Name)"
    } | Set-Content -LiteralPath (Join-Path $StagingDirectory "SHA256SUMS.txt") -Encoding ASCII
    [System.IO.Directory]::Move($StagingDirectory, $OutputDirectory)
    Write-Output "Release files are staged in $OutputDirectory. Run the Windows upgrade checks before publishing."
} finally {
    $env:TAURI_SIGNING_PRIVATE_KEY = $PreviousPrivateKey
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $PreviousSigningPassword
    $env:MILISYNC_SIGNED_RELEASE = $PreviousReleaseFlag
    $env:CARGO_TARGET_DIR = $PreviousTarget
    Remove-Item -LiteralPath $OverlayPath -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $StagingDirectory) {
        Remove-Item -LiteralPath $StagingDirectory -Recurse -Force
    }
    Pop-Location
}
