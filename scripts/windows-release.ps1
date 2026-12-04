param(
    [Parameter(Mandatory = $true)][string]$PrivateKeyPath,
    [Parameter(Mandatory = $true)][string]$ReleaseNotesPath,
    [string]$SourceDirectory,
    [switch]$PromptSigningPassphrase
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ([System.Environment]::OSVersion.Platform -ne [System.PlatformID]::Win32NT) {
    throw "Run this script on the Windows release machine."
}

$ToolRepositoryDirectory = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($SourceDirectory)) {
    $SourceDirectory = $ToolRepositoryDirectory
}
$CandidateDirectory = (Resolve-Path -LiteralPath $SourceDirectory).Path
$SourceHelperPath = Join-Path $CandidateDirectory "scripts\release-source.mjs"
$ManifestHelperPath = Join-Path $CandidateDirectory "scripts\update-manifest.mjs"
$ReadinessHelperPath = Join-Path $PSScriptRoot "release-readiness.mjs"
$ReceiptNormalizerPath = Join-Path $PSScriptRoot "normalize-release-receipt.cjs"
$ReadinessTestsPath = Join-Path $PSScriptRoot "release-readiness.test.mjs"

if (!(Test-Path -LiteralPath $SourceHelperPath -PathType Leaf)) {
    throw "Use -SourceDirectory to select the reviewed updater candidate containing scripts/release-source.mjs."
}
$SourceInformation = & node $SourceHelperPath $CandidateDirectory
if ($LASTEXITCODE -ne 0) { throw "Release source verification failed." }
$ReleaseSource = $SourceInformation | ConvertFrom-Json
$Version = $ReleaseSource.version

$ResolvedKey = (Resolve-Path -LiteralPath $PrivateKeyPath).Path
$ResolvedNotes = (Resolve-Path -LiteralPath $ReleaseNotesPath).Path
$PinnedPublicKeyPath = Join-Path $CandidateDirectory "src-tauri\updater-public.key"

foreach ($ProtectedDirectory in @($CandidateDirectory, $ToolRepositoryDirectory)) {
    $RepositoryPrefix = $ProtectedDirectory.TrimEnd('\') + '\'
    if ($ResolvedKey.StartsWith($RepositoryPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Keep the signing private key outside both the source and tooling repositories."
    }
}

if (!(Test-Path -LiteralPath $PinnedPublicKeyPath -PathType Leaf)) {
    throw "The release public key has not been provisioned in the candidate. See its docs/updater.md."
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

$OutputDirectory = Join-Path $CandidateDirectory "release-output\v$Version"
if (Test-Path -LiteralPath $OutputDirectory) {
    throw "A release directory for this version already exists. Use a new version; do not replace a published artifact."
}

$OverlayPath = Join-Path ([System.IO.Path]::GetTempPath()) ("milisync-updater-" + [guid]::NewGuid().ToString("N") + ".json")
$PreviousPrivateKey = $env:TAURI_SIGNING_PRIVATE_KEY
$PreviousSigningPassword = $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
$PreviousReleaseFlag = $env:MILISYNC_SIGNED_RELEASE
$PreviousTarget = $env:CARGO_TARGET_DIR
$PreviousVerifierSource = $env:MILISYNC_RELEASE_VERIFIER_SOURCE
$SigningPassphrase = $null
$EnteredPassphrase = $false
$CredentialTarget = $null
$CredentialHelperAvailable = $false
$TargetDirectory = Join-Path $CandidateDirectory "src-tauri\target"
$StagingDirectory = Join-Path $CandidateDirectory ("release-output\.v$Version-" + [guid]::NewGuid().ToString("N"))

Push-Location $CandidateDirectory
try {
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:MILISYNC_SIGNED_RELEASE -ErrorAction SilentlyContinue
    try {
        . (Join-Path $CandidateDirectory 'scripts\signing-credential.ps1')
        Initialize-MiliSyncCredentialStore
        $CredentialTarget = Get-MiliSyncSigningCredentialTarget -PublicKeyPath $PinnedPublicKeyPath
        $CredentialHelperAvailable = $true
    } catch {
        Write-Warning 'Windows Credential Manager is unavailable. This release will use the manual passphrase prompt.'
    }
    $NodeVersion = (& node --version | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $NodeVersion -notmatch '^v([0-9]+)\.' -or [int]$Matches[1] -lt 24) {
        throw "MiliSync requires Node.js 24 or newer."
    }
    Invoke-CheckedCommand "npm.cmd" @("ci")
    Invoke-CheckedCommand "npm.cmd" @("test")
    Invoke-CheckedCommand "npm.cmd" @("run", "test:updates")
    Invoke-CheckedCommand "cargo" @("test", "--locked", "--manifest-path", "crates/milisync-store/Cargo.toml")
    Invoke-CheckedCommand "cargo" @("test", "--locked", "--manifest-path", "crates/milisync-release-verify/Cargo.toml")
    $env:MILISYNC_RELEASE_VERIFIER_SOURCE = $CandidateDirectory
    Invoke-CheckedCommand "node" @("--test", $ReadinessTestsPath)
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

    if (!$PromptSigningPassphrase -and ![string]::IsNullOrEmpty($PreviousSigningPassword)) {
        $SigningPassphrase = ConvertTo-SecureString -String $PreviousSigningPassword -AsPlainText -Force
    } elseif (!$PromptSigningPassphrase -and $CredentialHelperAvailable) {
        try {
            $SigningPassphrase = Read-MiliSyncSigningCredential -TargetName $CredentialTarget
            if ($null -ne $SigningPassphrase) { Write-Host 'Using the saved MiliSync signing passphrase.' }
        } catch {
            Write-Warning 'The saved signing credential could not be read. Enter the passphrase manually.'
        }
    }

    if ($null -eq $SigningPassphrase) {
        $SigningPassphrase = Read-Host 'Update signing key password' -AsSecureString
        $EnteredPassphrase = $true
    }
    if ($SigningPassphrase.Length -eq 0) { throw 'The signing passphrase must not be empty.' }

    $PasswordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SigningPassphrase)
    try {
        $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($PasswordPointer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($PasswordPointer)
    }
    try {
        $env:TAURI_SIGNING_PRIVATE_KEY = $ResolvedKey
        $env:MILISYNC_SIGNED_RELEASE = "1"
        $env:CARGO_TARGET_DIR = $TargetDirectory
        Invoke-CheckedCommand "npm.cmd" @("run", "desktop:build", "--", "--target", "x86_64-pc-windows-msvc", "--config", $OverlayPath, "--ci", "--", "--locked")
    } finally {
        Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
        Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
        Remove-Item Env:MILISYNC_SIGNED_RELEASE -ErrorAction SilentlyContinue
    }

    $InstallerName = "MiliSync_$($Version)_x64-setup.exe"
    $InstallerPath = Join-Path $TargetDirectory "x86_64-pc-windows-msvc\release\bundle\nsis\$InstallerName"
    if (!(Test-Path -LiteralPath $InstallerPath -PathType Leaf) -or !(Test-Path -LiteralPath "$InstallerPath.sig" -PathType Leaf)) {
        throw "The expected installer and updater signature were not produced."
    }

    $VerifiedSourceInformation = & node $SourceHelperPath $CandidateDirectory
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
    Invoke-CheckedCommand "node" @($ManifestHelperPath, $Version, $ReleaseInstallerPath, $ResolvedNotes, (Join-Path $StagingDirectory "latest.json"))

    $Receipt = @{
        schemaVersion = 1
        repository = "MyPingO/MiliSync"
        releaseTag = "v$Version"
        version = $Version
        sourceCommit = $ReleaseSource.sourceCommit
        updaterVersion = $ReleaseSource.updaterVersion
        target = "x86_64-pc-windows-msvc"
        createdAt = [DateTime]::UtcNow.ToString("o")
        publicKeySha256 = (Get-FileHash -LiteralPath $PinnedPublicKeyPath -Algorithm SHA256).Hash.ToLowerInvariant()
        installerSha256 = (Get-FileHash -LiteralPath $ReleaseInstallerPath -Algorithm SHA256).Hash.ToLowerInvariant()
        checked = @("merge and package tests", "updater manifest and source tests", "release readiness tests", "storage tests", "release signature tests", "native check and tests", "frontend build", "browser tests", "signed NSIS build", "installer signature and signed version")
        windowsUpgradeAcceptance = "pending"
    }
    $ReceiptPath = Join-Path $StagingDirectory "build-receipt.json"
    $RawReceiptPath = Join-Path $StagingDirectory "build-receipt.raw.json"
    [System.IO.File]::WriteAllText($RawReceiptPath, ($Receipt | ConvertTo-Json -Depth 8), [System.Text.UTF8Encoding]::new($false))
    Invoke-CheckedCommand "node" @($ReceiptNormalizerPath, $RawReceiptPath, $ReceiptPath)
    Remove-Item -LiteralPath $RawReceiptPath

    Get-ChildItem -LiteralPath $StagingDirectory -File | Sort-Object Name | ForEach-Object {
        $Hash = Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256
        "$($Hash.Hash.ToLowerInvariant())  $($_.Name)"
    } | Set-Content -LiteralPath (Join-Path $StagingDirectory "SHA256SUMS.txt") -Encoding ASCII
    Invoke-CheckedCommand "node" @($ReadinessHelperPath, "--source", $CandidateDirectory, "--bundle", $StagingDirectory)
    [System.IO.Directory]::Move($StagingDirectory, $OutputDirectory)
    Write-Output "Release files are staged in $OutputDirectory. Run the Windows upgrade checks before publishing."
    if ($EnteredPassphrase -and $CredentialHelperAvailable) {
        try {
            Write-Host 'A saved passphrase is accessible to processes running under your Windows account.'
            $RememberChoice = Read-Host 'Save this verified signing passphrase in Windows Credential Manager for future releases? [y/N]'
            if ($RememberChoice -match '^(y|yes)
    $env:TAURI_SIGNING_PRIVATE_KEY = $PreviousPrivateKey
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $PreviousSigningPassword
    $env:MILISYNC_SIGNED_RELEASE = $PreviousReleaseFlag
    $env:CARGO_TARGET_DIR = $PreviousTarget
    $env:MILISYNC_RELEASE_VERIFIER_SOURCE = $PreviousVerifierSource
    Remove-Item -LiteralPath $OverlayPath -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $StagingDirectory) {
        Remove-Item -LiteralPath $StagingDirectory -Recurse -Force
    }
    Pop-Location
}
) {
                Save-MiliSyncSigningCredential -TargetName $CredentialTarget -Passphrase $SigningPassphrase
                Write-Host 'Signing passphrase saved for this key and Windows account.'
            }
        } catch {
            Write-Warning 'The release is verified, but the passphrase could not be saved. The next release can still use manual entry.'
        }
    }
} finally {
    if ($null -ne $SigningPassphrase) { $SigningPassphrase.Dispose() }
    $env:TAURI_SIGNING_PRIVATE_KEY = $PreviousPrivateKey
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $PreviousSigningPassword
    $env:MILISYNC_SIGNED_RELEASE = $PreviousReleaseFlag
    $env:CARGO_TARGET_DIR = $PreviousTarget
    $env:MILISYNC_RELEASE_VERIFIER_SOURCE = $PreviousVerifierSource
    Remove-Item -LiteralPath $OverlayPath -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $StagingDirectory) {
        Remove-Item -LiteralPath $StagingDirectory -Recurse -Force
    }
    Pop-Location
}
