param(
    [Parameter(Mandatory = $true)][string]$PlanPath,
    [Parameter(Mandatory = $true)][string]$FixtureDirectory,
    [Parameter(Mandatory = $true)][string]$EvidenceOutputDirectory,
    [Parameter(Mandatory = $true)][string]$RunName,
    [string]$RecoverFrom,
    [switch]$PromptSigningPassphrase
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or ![Environment]::Is64BitOperatingSystem) { throw 'MiliSync requires 64-bit Windows.' }
if ($RunName -cnotmatch '^\d{8}-\d{6}-[a-f0-9]{8}$') { throw 'Invalid build run identifier.' }
if ($RecoverFrom -and ($RecoverFrom -cnotmatch '^\d{8}-\d{6}-[a-f0-9]{8}$' -or $RecoverFrom -ceq $RunName)) { throw 'Invalid recovery run identifier.' }
$Plan = Get-Content -LiteralPath $PlanPath -Raw | ConvertFrom-Json
$PlanHash = (Get-FileHash -LiteralPath $PlanPath -Algorithm SHA256).Hash.ToLowerInvariant()
$WorkerHash = (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($Plan.schemaVersion -ne 1 -or $Plan.repository -cne 'MyPingO/MiliSync' -or $Plan.worker.sha256 -cne $WorkerHash) { throw 'Unsupported or altered build recipe.' }
$Revision = [string]$Plan.candidate.commit
$ExpectedTree = [string]$Plan.candidate.tree
$ExpectedFileCount = [int]$Plan.candidate.trackedFiles
$ReleaseVersion = [string]$Plan.candidate.version
$UpdaterVersion = [string]$Plan.candidate.updaterVersion
$PublicKeyHash = '8c1399b2b9da9a853b983eb676840d24609646fb4791ed78f205d1926ffcf62d'
$Repository = 'MyPingO/MiliSync'
$PinnedRustToolchain = '1.100.1-x86_64-pc-windows-msvc'
$WindowsTarget = 'x86_64-pc-windows-msvc'
if ($Revision -cnotmatch '^[0-9a-f]{40}$' -or $ExpectedTree -cnotmatch '^[0-9a-f]{40}$' -or $ExpectedFileCount -lt 1 -or $ExpectedFileCount -gt 20000) { throw 'Invalid source identity in build recipe.' }
if ($ReleaseVersion -cnotmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' -or $UpdaterVersion -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+$' -or $Plan.candidate.publicKeySha256 -cne $PublicKeyHash) { throw 'Invalid release version or signing identity.' }
$ExpectedFixtures = [ordered]@{
    'MiliSync_Independent_Base.gil' = 'ece008b4146c6973ecc48aab0fe27fe1723286d137a33f54cfc07cd52a26c2a7'
    'Native_Local.gil' = 'a11df9a9390d80f6c3ee408d70e044a43161810419910d466f172250bca0aa7e'
    'Native_Incoming.gil' = '5227ad09fdf559b403a7d2b3bb74d840c9f953a8a82d5d6dfb9441533e561290'
}
$ExpectedBlobs = [ordered]@{}
foreach ($Property in $Plan.candidate.pinnedBlobs.PSObject.Properties) {
    if ($Property.Name -cnotmatch '^[A-Za-z0-9_. /-]+$' -or $Property.Name.StartsWith('/') -or ($Property.Name.Split('/') -contains '..') -or $Property.Value -cnotmatch '^[0-9a-f]{40}$') { throw 'Invalid pinned file in recipe.' }
    $ExpectedBlobs[$Property.Name] = [string]$Property.Value
}
foreach ($Name in @('package.json','package-lock.json','src-tauri/Cargo.toml','src-tauri/Cargo.lock','src-tauri/tauri.conf.json','src-tauri/updater-public.key','src/core/unified-standalone.ts','scripts/release-readiness.mjs','scripts/signing-credential.ps1','scripts/signing-credential.test.ps1','scripts/normalize-release-receipt.cjs')) {
    if (!$ExpectedBlobs.Contains($Name)) { throw "Recipe is missing a required pin: $Name" }
}
$NativeCorePassCount = [int]$Plan.tests.nativeCorePassCount
$NativeBrowserPassCount = [int]$Plan.tests.nativeBrowserPassCount
if ($NativeCorePassCount -lt 1 -or $NativeCorePassCount -gt 10000 -or $NativeBrowserPassCount -lt 1 -or $NativeBrowserPassCount -gt 10000) { throw 'Invalid required regression counts.' }
if ([string]::IsNullOrWhiteSpace([string]$Plan.releaseNotes) -or ([string]$Plan.releaseNotes).Length -gt 20000) { throw 'Invalid release notes.' }

$NewNativeEditorTrialRequired = $false
$NativeEditorScope = 'Previously accepted native scene cases; no new native operation declared.'
$ValidationProperty = $Plan.PSObject.Properties['validation']
if ($null -ne $ValidationProperty) {
    $Validation = $ValidationProperty.Value
    if ($null -eq $Validation -or $Validation -isnot [pscustomobject]) { throw 'Invalid native acceptance metadata in recipe.' }
    $NativeTrialProperty = $Validation.PSObject.Properties['newNativeEditorTrialRequired']
    $NativeScopeProperty = $Validation.PSObject.Properties['nativeEditorScope']
    if ($null -ne $NativeTrialProperty) {
        if ($NativeTrialProperty.Value -isnot [bool]) { throw 'The native trial requirement must be a Boolean.' }
        $NewNativeEditorTrialRequired = $NativeTrialProperty.Value
    }
    if ($null -ne $NativeScopeProperty) {
        if ($NativeScopeProperty.Value -isnot [string] -or [string]::IsNullOrWhiteSpace($NativeScopeProperty.Value) -or $NativeScopeProperty.Value.Length -gt 2000) {
            throw 'The native acceptance scope must be a nonempty string of at most 2000 characters.'
        }
        $NativeEditorScope = $NativeScopeProperty.Value
    }
    if ($NewNativeEditorTrialRequired -and $null -eq $NativeScopeProperty) { throw 'A new native trial requires an explicit scope.' }
}

function Assert-Fixtures {
    foreach ($Name in $ExpectedFixtures.Keys) {
        $Path = Join-Path $FixtureDirectory $Name
        if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing native regression input: $Name" }
        $Actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($Actual -cne $ExpectedFixtures[$Name]) { throw "Native input fingerprint mismatch: $Name" }
    }
}

$WorkRoot = Join-Path $env:LOCALAPPDATA 'MiliSyncValidation'
[IO.Directory]::CreateDirectory($WorkRoot) | Out-Null
$BuildLockPath = Join-Path $WorkRoot 'manager-build.lock'
try { $BuildLock = [IO.File]::Open($BuildLockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
catch { throw 'Another MiliSync Build Manager build is active. Close it before starting another.' }
$RunDirectory = Join-Path $WorkRoot $RunName
if (Test-Path -LiteralPath $RunDirectory) { $BuildLock.Dispose(); throw 'A run already exists with this identifier.' }
$SourceDirectory = Join-Path $RunDirectory 'source'
$OriginalRunDirectory = $null
if ($RecoverFrom) {
    $OriginalRunDirectory = Join-Path $WorkRoot $RecoverFrom
    $SourceDirectory = Join-Path $OriginalRunDirectory 'source'
    if (!(Test-Path -LiteralPath $SourceDirectory -PathType Container)) { $BuildLock.Dispose(); throw 'The original source checkout is missing; retry the build instead.' }
}

$ReusableBuildDirectory = $null
$RememberCandidate = $null
$CredentialTarget = $null
$EvidenceDirectory = Join-Path $RunDirectory 'evidence'
$LogDirectory = Join-Path $EvidenceDirectory 'logs'
$InstallerDirectory = Join-Path $RunDirectory 'release-bundle'
$PrivateKeyPath = Join-Path $env:LOCALAPPDATA 'MiliSyncSigning\milisync.key'
$PinnedPublicKeyPath = Join-Path $SourceDirectory 'src-tauri\updater-public.key'
[IO.Directory]::CreateDirectory($EvidenceOutputDirectory) | Out-Null
$EvidenceZip = Join-Path $EvidenceOutputDirectory ("MiliSync_${ReleaseVersion}_Signed_Evidence_$RunName.zip")
$ReleaseNotesPath = Join-Path $RunDirectory 'release-notes.txt'
[IO.Directory]::CreateDirectory($RunDirectory) | Out-Null
[IO.File]::WriteAllText($ReleaseNotesPath, [string]$Plan.releaseNotes, (New-Object System.Text.UTF8Encoding($false)))
[IO.Directory]::CreateDirectory($LogDirectory) | Out-Null
$GateNames = @('native-inputs', 'source-download', 'signing-key-match', 'credential-manager-test', 'node-toolchain', 'locked-npm-install', 'release-source', 'unit-tests', 'native-core-regression', 'typecheck', 'frontend-build', 'updater-tooling-tests', 'browser-install', 'browser-tests', 'native-browser-regression', 'rust-toolchain', 'storage-tests', 'windows-target', 'compiler-preflight', 'signature-verifier-tests', 'release-tooling-tests', 'desktop-check', 'desktop-tests', 'source-integrity', 'installer-build', 'signature-verification', 'final-integrity', 'release-readiness')
$Gates = [ordered]@{}
foreach ($Name in $GateNames) { $Gates[$Name] = [ordered]@{ status = 'pending' } }
$Receipt = [ordered]@{
    schemaVersion = 1
    repository = $Repository
    sourceCommit = $Revision
    startedUtc = [DateTime]::UtcNow.ToString('o')
    managerRecipeSha256 = $PlanHash
    managerWorkerSha256 = $WorkerHash
    signedArtifact = $null
    evidenceZip = $EvidenceZip
    recoveredFrom = $RecoverFrom
    windowsVersion = [Environment]::OSVersion.VersionString
    target = 'x86_64-pc-windows-msvc'
    nativeInputs = $ExpectedFixtures
    sourceTree = $null
    toolchain = [ordered]@{}
    gates = $Gates
    installer = $null
    windowsRuntimeAcceptance = 'pending'
    officialEditorRepeatRequired = $NewNativeEditorTrialRequired
    nativeEditorAcceptance = [ordered]@{
        status = $(if ($NewNativeEditorTrialRequired) { 'pending' } else { 'not-requested' })
        newTrialRequired = $NewNativeEditorTrialRequired
        previouslyAcceptedCasesRepeatRequired = $false
        scope = $NativeEditorScope
    }
    releaseVersion = $ReleaseVersion
    publicKeySha256 = $PublicKeyHash
    buildEnvironment = 'Rust 1.100.1, one job, isolated signed release with exact Git checkout and signed-configuration compile check'
    reusedBuildCache = $false
    credentialManager = 'not used'
    published = $false
    status = 'incomplete'
}
$SourceEntries = @()
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Write-Receipt {
    $ReceiptPath = Join-Path $EvidenceDirectory 'validation-receipt.json'
    $PendingPath = Join-Path $EvidenceDirectory 'validation-receipt.pending'
    [IO.File]::WriteAllText($PendingPath, ($Receipt | ConvertTo-Json -Depth 12), $Utf8)
    if ([IO.File]::Exists($ReceiptPath)) {
        $BackupPath = Join-Path $EvidenceDirectory 'validation-receipt.previous'
        [IO.File]::Replace($PendingPath, $ReceiptPath, $BackupPath)
        [IO.File]::Delete($BackupPath)
    }
    else { [IO.File]::Move($PendingPath, $ReceiptPath) }
}

function Invoke-Gate {
    param([string]$Name, [scriptblock]$Action)
    Write-Host "`n=== $Name ===" -ForegroundColor Cyan
    $Gates[$Name] = [ordered]@{ status = 'running' }
    Write-Receipt
    $Started = [DateTime]::UtcNow
    $LogPath = Join-Path $LogDirectory ($Name + '.log')
    try {
        & $Action *>&1 | ForEach-Object {
            $Line = $_.ToString()
            [IO.File]::AppendAllText($LogPath, $Line + [Environment]::NewLine, $Utf8)
            Write-Host $Line
        }
        $Gates[$Name] = [ordered]@{ status = 'passed'; seconds = [Math]::Round(([DateTime]::UtcNow - $Started).TotalSeconds, 2) }
        Write-Host "PASS: $Name" -ForegroundColor Green
    } catch {
        $Message = $_.Exception.Message
        [IO.File]::AppendAllText($LogPath, $Message + [Environment]::NewLine, $Utf8)
        $Gates[$Name] = [ordered]@{ status = 'failed'; seconds = [Math]::Round(([DateTime]::UtcNow - $Started).TotalSeconds, 2); message = $Message }
        Write-Host "FAILED: $Message" -ForegroundColor Yellow
    }
    Write-Receipt
}

function Skip-Gate {
    param([string]$Name, [string]$Reason)
    $Gates[$Name] = [ordered]@{ status = 'skipped'; message = $Reason }
    Write-Host "SKIPPED ${Name}: $Reason" -ForegroundColor Yellow
    Write-Receipt
}

function Passed {
    param([string]$Name)
    return $Gates[$Name].status -eq 'passed'
}

function Invoke-CheckedCommand {
    param([string]$Command, [string[]]$Arguments = @())
    if (!(Get-Command $Command -ErrorAction SilentlyContinue)) { throw "Required command is unavailable: $Command" }
    Write-Output ("> " + $Command + ' ' + ($Arguments -join ' '))
    $PreviousPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & $Command @Arguments 2>&1 | ForEach-Object { Write-Output $_.ToString() }
        $ExitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $PreviousPreference
    }
    if ($ExitCode -ne 0) { throw "$Command exited with code $ExitCode" }
}

function Get-GitBlobHash {
    param([string]$Path)
    $Bytes = [IO.File]::ReadAllBytes($Path)
    $Prefix = [Text.Encoding]::ASCII.GetBytes(('blob ' + $Bytes.Length + [char]0))
    $Payload = New-Object byte[] ($Prefix.Length + $Bytes.Length)
    [Array]::Copy($Prefix, 0, $Payload, 0, $Prefix.Length)
    [Array]::Copy($Bytes, 0, $Payload, $Prefix.Length, $Bytes.Length)
    $Hasher = [Security.Cryptography.SHA1]::Create()
    try { return ([BitConverter]::ToString($Hasher.ComputeHash($Payload))).Replace('-', '').ToLowerInvariant() }
    finally { $Hasher.Dispose() }
}

function Assert-Source {
    param([switch]$ExactFileCount)
    foreach ($Entry in $script:SourceEntries) {
        if ($Entry.type -ne 'blob') { continue }
        if ($Entry.path -notmatch '^[A-Za-z0-9_. /-]+$' -or ($Entry.path.Split('/') -contains '..') -or $Entry.path.StartsWith('/')) {
            throw "Unexpected tracked path: $($Entry.path)"
        }
        if ($Entry.mode -notin @('100644', '100755')) { throw "Unexpected file mode: $($Entry.path)" }
        $Path = Join-Path $SourceDirectory ($Entry.path.Replace('/', '\'))
        if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing tracked source: $($Entry.path)" }
        if ((Get-Item -LiteralPath $Path).Length -ne $Entry.size -or (Get-GitBlobHash $Path) -cne $Entry.sha) {
            throw "Tracked source differs from the pinned Git tree: $($Entry.path)"
        }
    }
    foreach ($Name in $ExpectedBlobs.Keys) {
        $Path = Join-Path $SourceDirectory ($Name.Replace('/', '\'))
        if ((Get-GitBlobHash $Path) -cne $ExpectedBlobs[$Name]) { throw "Independent pinned source fingerprint mismatch: $Name" }
    }
    if ($ExactFileCount) {
        $Tracked = @(& git.exe -C $SourceDirectory ls-files)
        if ($LASTEXITCODE -ne 0) { throw 'Unable to list tracked source files.' }
        $ExpectedNames = @($script:SourceEntries | Where-Object { $_.type -eq 'blob' } | ForEach-Object { $_.path })
        if ($Tracked.Count -ne $ExpectedNames.Count -or @(Compare-Object ($ExpectedNames | Sort-Object) ($Tracked | Sort-Object) -CaseSensitive).Count -ne 0) {
            throw 'The checkout contains an unexpected tracked file set.'
        }
    }
    $CurrentRevision = (& git.exe -C $SourceDirectory rev-parse HEAD | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $CurrentRevision -cne $Revision) { throw 'Source revision changed.' }
    $CurrentTree = (& git.exe -C $SourceDirectory rev-parse 'HEAD^{tree}' | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $CurrentTree -cne $Receipt.sourceTree) { throw 'Source tree changed.' }
    $Changes = @(& git.exe -C $SourceDirectory status --porcelain=v1 --untracked-files=normal)
    if ($LASTEXITCODE -ne 0 -or $Changes.Count -ne 0) { throw 'Source checkout is not clean.' }
    Write-Output 'All tracked source file fingerprints match.'
}

function Get-PinnedSource {
    if (!(Get-Command git.exe -ErrorAction SilentlyContinue)) { throw 'Git for Windows is required for signed release source checks.' }
    if (!$RecoverFrom) {
        [IO.Directory]::CreateDirectory($SourceDirectory) | Out-Null
        Invoke-CheckedCommand 'git.exe' @('-C', $SourceDirectory, 'init', '--quiet')
        Invoke-CheckedCommand 'git.exe' @('-C', $SourceDirectory, 'config', 'core.autocrlf', 'false')
        Invoke-CheckedCommand 'git.exe' @('-C', $SourceDirectory, 'config', 'core.eol', 'lf')
        Invoke-CheckedCommand 'git.exe' @('-C', $SourceDirectory, 'config', 'core.longpaths', 'true')
        $InfoDirectory = Join-Path $SourceDirectory '.git\info'
        [IO.Directory]::CreateDirectory($InfoDirectory) | Out-Null
        [IO.File]::WriteAllText((Join-Path $InfoDirectory 'attributes'), ('* -text -ident !filter !working-tree-encoding !eol' + "`n"), $Utf8)
        Invoke-CheckedCommand 'git.exe' @('-C', $SourceDirectory, 'remote', 'add', 'origin', "https://github.com/$Repository.git")
        Invoke-CheckedCommand 'git.exe' @('-C', $SourceDirectory, 'fetch', '--depth=1', '--no-tags', 'origin', $Revision)
        Invoke-CheckedCommand 'git.exe' @('-C', $SourceDirectory, 'checkout', '--detach', $Revision)
    }
    $ActualRevision = (& git.exe -C $SourceDirectory rev-parse HEAD | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $ActualRevision -cne $Revision) { throw 'Unexpected source commit.' }
    $ActualTree = (& git.exe -C $SourceDirectory rev-parse 'HEAD^{tree}' | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $ActualTree -cne $ExpectedTree) { throw 'Unexpected source tree.' }
    $TreeLines = @(& git.exe -C $SourceDirectory -c core.quotePath=false ls-tree -r -l $Revision)
    if ($LASTEXITCODE -ne 0 -or $TreeLines.Count -ne $ExpectedFileCount) { throw 'Unexpected pinned tree contents.' }
    $script:SourceEntries = @($TreeLines | ForEach-Object {
        if ($_ -cnotmatch '^([0-9]{6}) blob ([0-9a-f]{40})\s+([0-9]+)\t([A-Za-z0-9_. /-]+)$') { throw 'Unexpected Git tree entry.' }
        [pscustomobject]@{ mode = $Matches[1]; type = 'blob'; sha = $Matches[2]; size = [long]$Matches[3]; path = $Matches[4] }
    })
    $Receipt.sourceTree = $ActualTree
    Assert-Source -ExactFileCount
}

function Initialize-Node {
    $ExistingNode = Get-Command node.exe -ErrorAction SilentlyContinue
    $ExistingNpm = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if ($ExistingNode -and $ExistingNpm) {
        $Version = & $ExistingNode.Source --version
        if ($LASTEXITCODE -eq 0 -and $Version -match '^v([0-9]+)\.' -and [int]$Matches[1] -ge 24) {
            $Receipt.toolchain['node'] = $Version
            $Receipt.toolchain['nodeSource'] = 'existing installation'
            Write-Output "Using Node $Version"
            Invoke-CheckedCommand 'npm.cmd' @('--version')
            return
        }
    }
    Write-Output 'Downloading the official portable Node.js 24 Windows x64 distribution (no system installation).'
    $Manifest = (Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt').Content
    $MatchesFound = @([regex]::Matches($Manifest, '(?m)^([a-fA-F0-9]{64})\s+\*?(node-v24\.\d+\.\d+-win-x64\.zip)\s*$'))
    if ($MatchesFound.Count -ne 1) { throw 'The official Node.js checksum manifest did not identify exactly one Windows x64 ZIP.' }
    $ExpectedHash = $MatchesFound[0].Groups[1].Value.ToLowerInvariant()
    $FileName = $MatchesFound[0].Groups[2].Value
    $Version = $FileName -replace '^node-(v24\.\d+\.\d+)-win-x64\.zip$', '$1'
    $NodeArchive = Join-Path $RunDirectory $FileName
    Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/$Version/$FileName" -OutFile $NodeArchive
    if ((Get-FileHash -LiteralPath $NodeArchive -Algorithm SHA256).Hash.ToLowerInvariant() -cne $ExpectedHash) { throw 'Portable Node archive checksum mismatch.' }
    Expand-Archive -LiteralPath $NodeArchive -DestinationPath (Join-Path $RunDirectory 'node')
    $NodeDirectory = Join-Path (Join-Path $RunDirectory 'node') ($FileName -replace '\.zip$', '')
    if (!(Test-Path -LiteralPath (Join-Path $NodeDirectory 'node.exe')) -or !(Test-Path -LiteralPath (Join-Path $NodeDirectory 'npm.cmd'))) { throw 'Portable Node extraction incomplete.' }
    $env:PATH = $NodeDirectory + ';' + $env:PATH
    $ActualVersion = & node.exe --version
    if ($LASTEXITCODE -ne 0 -or $ActualVersion -cne $Version) { throw 'Portable Node executable version mismatch.' }
    $Receipt.toolchain['node'] = $ActualVersion
    $Receipt.toolchain['nodeSource'] = 'official portable ZIP'
    $Receipt.toolchain['nodeArchiveSha256'] = $ExpectedHash
    Invoke-CheckedCommand 'npm.cmd' @('--version')
}

function Run-SourceCommand {
    param([string]$Command, [string[]]$Arguments)
    Push-Location $SourceDirectory
    try { Invoke-CheckedCommand $Command $Arguments } finally { Pop-Location }
}

function Assert-LogContains {
    param([string]$Path, [string]$Pattern, [string]$Message)
    if (!(Test-Path -LiteralPath $Path) -or (Get-Content -LiteralPath $Path -Raw) -notmatch $Pattern) { throw $Message }
}

function Initialize-ReusableBuildCache {
    $script:ReusableBuildDirectory = Join-Path $WorkRoot 'manager-cache-1.100.1'
    [IO.Directory]::CreateDirectory($script:ReusableBuildDirectory) | Out-Null
    if ((Get-Item -LiteralPath $script:ReusableBuildDirectory).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Build cache must not be a link.' }
    $Receipt.reusedBuildCache = $true
    $script:LegacyDesktopCache = $null
    $PriorRun = Join-Path $WorkRoot '20261204-011350-1545cf'
    $LegacyCache = Join-Path $WorkRoot '20261204-002159-0145e3'
    try {
        $PriorReceipt = Get-Content -LiteralPath (Join-Path $PriorRun 'evidence\validation-receipt.json') -Raw | ConvertFrom-Json
        if ($PriorReceipt.sourceCommit -cne '5921f6948c3174b47980e960a68fa24659a33133' -or $PriorReceipt.gates.'installer-build'.status -cne 'passed' -or $PriorReceipt.gates.'source-integrity'.status -cne 'passed' -or $PriorReceipt.toolchain.cargoJobs -ne 1 -or $PriorReceipt.toolchain.rust -notmatch '^rustc 1\.100\.1(?:\s|$)') { return }
        foreach ($Directory in @($LegacyCache, (Join-Path $LegacyCache 'desktop-target'), (Join-Path $LegacyCache 'desktop-intermediates'))) {
            if (!(Test-Path -LiteralPath $Directory -PathType Container) -or ((Get-Item -LiteralPath $Directory).Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
        }
        $script:LegacyDesktopCache = $LegacyCache
        Write-Host 'Reusing the previous verified desktop dependency cache. Installer outputs are never reused for a new build.'
    } catch { Write-Host 'Using the permanent manager compilation cache.' }
}

function Set-RustBuildDirectories {
    param([string]$Phase)
    $BuildDirectory = $script:ReusableBuildDirectory
    if ($Phase -eq 'desktop' -and $null -ne $script:LegacyDesktopCache) { $BuildDirectory = $script:LegacyDesktopCache }
    $env:CARGO_TARGET_DIR = Join-Path $BuildDirectory ($Phase + '-target')
    $env:CARGO_BUILD_TARGET_DIR = $env:CARGO_TARGET_DIR
    $env:CARGO_BUILD_BUILD_DIR = Join-Path $BuildDirectory ($Phase + '-intermediates')
    foreach ($Directory in @($env:CARGO_TARGET_DIR, $env:CARGO_BUILD_BUILD_DIR)) {
        [IO.Directory]::CreateDirectory($Directory) | Out-Null
        if ((Get-Item -LiteralPath $Directory).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Compilation cache must not be a link.' }
    }
    Write-Output "Rust build output: $env:CARGO_TARGET_DIR"
    Write-Output "Rust intermediate files: $env:CARGO_BUILD_BUILD_DIR"
}

function Initialize-PinnedRust {
    if (!(Get-Command rustup.exe -ErrorAction SilentlyContinue)) {
        throw 'Rustup is not available on PATH. Install Rustup before building the native desktop candidate.'
    }
    $env:RUSTUP_HOME = Join-Path $WorkRoot 'rustup-validation-1.100.1'
    $env:CARGO_HOME = Join-Path $WorkRoot 'cargo-validation-1.100.1'
    # Isolate compiler selection, build flags, compiler wrappers, and artifact directories.
    foreach ($Name in $RustOverrideNames) {
        [Environment]::SetEnvironmentVariable($Name, $null, 'Process')
    }
    $env:CARGO_INCREMENTAL = '0'
    $env:CARGO_BUILD_INCREMENTAL = 'false'
    $env:CARGO_BUILD_JOBS = '1'
    $env:CARGO_PROFILE_DEV_DEBUG = '0'
    $env:CARGO_PROFILE_TEST_DEBUG = '0'
    $env:RUSTUP_TOOLCHAIN = $PinnedRustToolchain
    Write-Output "Installing or reusing isolated official Rust toolchain $PinnedRustToolchain"
    Invoke-CheckedCommand 'rustup.exe' @('toolchain', 'install', $PinnedRustToolchain, '--profile', 'minimal', '--no-self-update')
    $CargoPath = (& rustup.exe which --toolchain $PinnedRustToolchain cargo | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $CargoPath -PathType Leaf)) { throw 'The pinned Cargo executable could not be located.' }
    $ToolchainBin = Split-Path -Parent $CargoPath
    $RustCompiler = Join-Path $ToolchainBin 'rustc.exe'
    $RustDocumentation = Join-Path $ToolchainBin 'rustdoc.exe'
    if (!(Test-Path -LiteralPath $RustCompiler -PathType Leaf) -or !(Test-Path -LiteralPath $RustDocumentation -PathType Leaf)) { throw 'The pinned Rust toolchain is incomplete.' }
    $env:PATH = $ToolchainBin + ';' + $env:PATH
    $env:RUSTC = $RustCompiler
    $env:RUSTDOC = $RustDocumentation
    $Receipt.toolchain['cargo'] = (& cargo.exe --version | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $Receipt.toolchain['cargo'] -notmatch '^cargo 1\.100\.1(?:\s|$)') { throw 'Cargo version differs from the pinned toolchain.' }
    $Receipt.toolchain['rust'] = (& rustc.exe --version | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $Receipt.toolchain['rust'] -notmatch '^rustc 1\.100\.1(?:\s|$)') { throw 'Rust compiler version differs from the pinned toolchain.' }
    $Receipt.toolchain['rustIsolation'] = 'separate validation-only rustup and Cargo homes; no default toolchain change'
    $Receipt.toolchain['cargoJobs'] = 1
    $Receipt.toolchain['devTestDebugSymbols'] = 'disabled for memory conservation'
    Invoke-CheckedCommand 'rustc.exe' @('-vV')
    Invoke-CheckedCommand 'cargo.exe' @('-vV')
    Write-Output 'Pinned compiler and Cargo versions verified.'
}

function Test-CompilerMetadata {
    $ProbeDirectory = Join-Path $RunDirectory 'rust-metadata-probe'
    [IO.Directory]::CreateDirectory((Join-Path $ProbeDirectory 'src')) | Out-Null
    $Manifest = @'
[package]
name = "milisync-metadata-probe"
version = "0.1.0"
edition = "2021"
publish = false
'@
    $BuildScript = @'
fn main() {
    let layout = core::alloc::Layout::new::<u64>();
    assert_eq!(layout.size(), 8);
}
'@
    $LibrarySource = @'
pub fn layout_size() -> usize {
    core::alloc::Layout::new::<u64>().size()
}
#[cfg(test)]
mod tests {
    #[test]
    fn standard_library_metadata_is_available() {
        assert_eq!(super::layout_size(), 8);
    }
}
'@
    [IO.File]::WriteAllText((Join-Path $ProbeDirectory 'Cargo.toml'), $Manifest, $Utf8)
    [IO.File]::WriteAllText((Join-Path $ProbeDirectory 'build.rs'), $BuildScript, $Utf8)
    [IO.File]::WriteAllText((Join-Path $ProbeDirectory 'src\lib.rs'), $LibrarySource, $Utf8)
    Invoke-CheckedCommand 'rustc.exe' @('--print', 'sysroot')
    Invoke-CheckedCommand 'rustc.exe' @('--print', 'target-libdir', '--target', $WindowsTarget)
    Set-RustBuildDirectories 'metadata-probe'
    Push-Location $ProbeDirectory
    try {
        Invoke-CheckedCommand 'cargo.exe' @('generate-lockfile', '--offline')
        Invoke-CheckedCommand 'cargo.exe' @('check', '--locked', '--offline', '--target', $WindowsTarget)
        Invoke-CheckedCommand 'cargo.exe' @('test', '--locked', '--offline', '--target', $WindowsTarget)
    } finally { Pop-Location }
    Write-Output 'Host build-script and target standard-library metadata probe passed.'
}


function Assert-SigningIdentity {
    foreach ($Path in @($PrivateKeyPath, "$PrivateKeyPath.pub", $PinnedPublicKeyPath)) {
        if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { throw 'The permanent key pair or pinned public key is missing. Restore the existing key; do not generate a replacement.' }
        $Item = Get-Item -LiteralPath $Path
        if ($Item.Length -eq 0 -or ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'The signing file is empty or is a link.' }
    }
    foreach ($Path in @("$PrivateKeyPath.pub", $PinnedPublicKeyPath)) {
        if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $PublicKeyHash) {
            throw 'The local signing public key does not match the pinned MiliSync identity.'
        }
    }
    Write-Output 'Pinned and local public-key files match. Private-key possession is checked by installer signature verification.'
}

function Assert-ReleaseSource {
    Assert-Source
    $Information = & node.exe (Join-Path $SourceDirectory 'scripts\release-source.mjs') $SourceDirectory
    if ($LASTEXITCODE -ne 0) { throw 'Release-source preflight failed.' }
    $Information = ($Information | Out-String) | ConvertFrom-Json
    if ($Information.sourceCommit -cne $Revision -or $Information.version -cne $ReleaseVersion -or $Information.updaterVersion -cne $UpdaterVersion) { throw 'Release version, dependency lock or source identity mismatch.' }
    Write-Output 'Release source, locked versions and application identity verified.'
}

function Get-SignedUpdaterConfiguration {
    $Overlay = @{
        bundle = @{ createUpdaterArtifacts = $true }
        plugins = @{
            updater = @{
                pubkey = (Get-Content -LiteralPath $PinnedPublicKeyPath -Raw).Trim()
                endpoints = @('https://github.com/MyPingO/MiliSync/releases/latest/download/latest.json')
                requireSignedVersion = $true
                allowDowngrades = $false
                windows = @{ installMode = 'passive' }
            }
        }
    }
    return ($Overlay | ConvertTo-Json -Depth 8 -Compress)
}

function Test-SignedDesktopConfiguration {
    Assert-SigningIdentity
    Set-RustBuildDirectories 'desktop'
    $env:TAURI_CONFIG = Get-SignedUpdaterConfiguration
    $env:MILISYNC_SIGNED_RELEASE = '1'
    try {
        Run-SourceCommand 'cargo.exe' @('check', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--target', $WindowsTarget, '--features', 'tauri/custom-protocol')
        Write-Output 'The actual signed updater configuration compiled without requiring the signing passphrase.'
    } finally {
        Remove-Item Env:TAURI_CONFIG -ErrorAction SilentlyContinue
        Remove-Item Env:MILISYNC_SIGNED_RELEASE -ErrorAction SilentlyContinue
    }
}

function Build-SignedInstaller {
    Assert-ReleaseSource
    Assert-SigningIdentity
    Set-RustBuildDirectories 'desktop'
    $InstallerName = "MiliSync_$($ReleaseVersion)_x64-setup.exe"
    $InstallerPath = Join-Path $env:CARGO_TARGET_DIR "x86_64-pc-windows-msvc\release\bundle\nsis\$InstallerName"
    foreach ($ExistingArtifact in @($InstallerPath, "$InstallerPath.sig")) {
        if (Test-Path -LiteralPath $ExistingArtifact) {
            $ArtifactItem = Get-Item -LiteralPath $ExistingArtifact
            if ($ArtifactItem.PSIsContainer -or ($ArtifactItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected cached installer path.' }
            $Quarantine = Join-Path $RunDirectory 'previous-cache-artifacts'
            [IO.Directory]::CreateDirectory($Quarantine) | Out-Null
            [IO.File]::Move($ExistingArtifact, (Join-Path $Quarantine $ArtifactItem.Name))
        }
    }
    $OverlayPath = Join-Path $RunDirectory 'signing-overlay.json' 
    [IO.File]::WriteAllText($OverlayPath, (Get-SignedUpdaterConfiguration), $Utf8)
    $SecurePassword = $null
    $EnteredManually = $false
    Push-Location $SourceDirectory
    try {
        [Console]::WriteLine("The automated checks passed. Signing MiliSync $ReleaseVersion with your existing key.")
        [Console]::WriteLine('Signing/build output is shown locally, not collected in evidence logs.')
        if (!$PromptSigningPassphrase) {
            try {
                $SecurePassword = Read-MiliSyncSigningCredential -TargetName $CredentialTarget
                if ($null -ne $SecurePassword) {
                    [Console]::WriteLine('Using the saved MiliSync signing passphrase.')
                    $Receipt.credentialManager = 'retrieved saved credential'
                }
            } catch {
                [Console]::WriteLine('Saved credential unavailable; enter the existing passphrase manually.')
            }
        }
        if ($null -eq $SecurePassword) {
            $SecurePassword = Read-Host 'Signing key passphrase' -AsSecureString
            $EnteredManually = $true
            $Receipt.credentialManager = 'manual entry; not yet saved'
        }
        Set-MiliSyncSigningEnvironment -Passphrase $SecurePassword
        $env:TAURI_SIGNING_PRIVATE_KEY = $PrivateKeyPath
        $env:MILISYNC_SIGNED_RELEASE = '1'
        $PreviousPreference = $ErrorActionPreference
        try {
            $ErrorActionPreference = 'Continue'
            & npm.cmd run desktop:build -- --target $WindowsTarget --config $OverlayPath --ci -- --locked 2>&1 | ForEach-Object { [Console]::WriteLine($_.ToString()) }
            $BuildExitCode = $LASTEXITCODE
        } finally { $ErrorActionPreference = $PreviousPreference }
        if ($BuildExitCode -ne 0) { throw "Signed desktop build failed (exit $BuildExitCode). Signing-stage console output is intentionally excluded from evidence. Inspect the local console and share only a redacted error. If a saved passphrase was incorrect, select manual passphrase in Build Manager and retry." }
        if ($EnteredManually) {
            $script:RememberCandidate = $SecurePassword
            $SecurePassword = $null
        }
    } finally {
        if ($null -ne $SecurePassword) { $SecurePassword.Dispose() }
        Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
        Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
        Remove-Item Env:MILISYNC_SIGNED_RELEASE -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $OverlayPath -ErrorAction SilentlyContinue
        Pop-Location
    }
    $InstallerName = "MiliSync_$($ReleaseVersion)_x64-setup.exe"
    $InstallerPath = Join-Path $env:CARGO_TARGET_DIR "x86_64-pc-windows-msvc\release\bundle\nsis\$InstallerName"
    if (!(Test-Path -LiteralPath $InstallerPath -PathType Leaf) -or !(Test-Path -LiteralPath "$InstallerPath.sig" -PathType Leaf)) {
        throw 'Signed installer or signature was not produced. Do not install this candidate.'
    }
    [IO.Directory]::CreateDirectory($InstallerDirectory) | Out-Null
    [IO.File]::Copy($InstallerPath, (Join-Path $InstallerDirectory $InstallerName), $false)
    [IO.File]::Copy("$InstallerPath.sig", (Join-Path $InstallerDirectory "$InstallerName.sig"), $false)
    $Receipt.signedArtifact = [ordered]@{
        installerSha256 = (Get-FileHash -LiteralPath (Join-Path $InstallerDirectory $InstallerName) -Algorithm SHA256).Hash.ToLowerInvariant()
        signatureSha256 = (Get-FileHash -LiteralPath (Join-Path $InstallerDirectory "$InstallerName.sig") -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    Write-Output 'Installer and signature staged for independent verification (not yet approved for use).'

}

function Verify-AndDescribeSignedInstaller {
    Assert-ReleaseSource
    Assert-SigningIdentity
    Set-RustBuildDirectories 'signature-verifier'
    $InstallerName = "MiliSync_$($ReleaseVersion)_x64-setup.exe"
    $StagedInstaller = Join-Path $InstallerDirectory $InstallerName
    Run-SourceCommand 'cargo.exe' @('run', '--quiet', '--offline', '--locked', '--manifest-path', 'crates/milisync-release-verify/Cargo.toml', '--', $ReleaseVersion, $StagedInstaller, $PinnedPublicKeyPath)
    Run-SourceCommand 'node.exe' @('scripts/update-manifest.mjs', $ReleaseVersion, $StagedInstaller, $ReleaseNotesPath, (Join-Path $InstallerDirectory 'latest.json'))
    $BuildReceipt = [ordered]@{
        schemaVersion = 1
        repository = $Repository
        releaseTag = "v$ReleaseVersion"
        version = $ReleaseVersion
        sourceCommit = $Revision
        updaterVersion = $UpdaterVersion
        target = $WindowsTarget
        createdAt = [DateTime]::UtcNow.ToString('o')
        publicKeySha256 = $PublicKeyHash
        installerSha256 = (Get-FileHash -LiteralPath $StagedInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        checked = @('merge and package tests', 'updater manifest and source tests', 'release readiness tests', 'storage tests', 'release signature tests', 'native check and tests', 'frontend build', 'browser tests', 'signed NSIS build', 'installer signature and signed version')
        windowsUpgradeAcceptance = 'pending'
    }
    $BuildReceiptPath = Join-Path $InstallerDirectory 'build-receipt.json'
    $RawReceiptPath = Join-Path $RunDirectory 'build-receipt.raw.json'
    [IO.File]::WriteAllText($RawReceiptPath, ($BuildReceipt | ConvertTo-Json -Depth 8), $Utf8)
    Run-SourceCommand 'node.exe' @('scripts/normalize-release-receipt.cjs', $RawReceiptPath, $BuildReceiptPath)
    Remove-Item -LiteralPath $RawReceiptPath
    $Checksums = @(Get-ChildItem -LiteralPath $InstallerDirectory -File | Sort-Object Name | ForEach-Object {
        "$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())  $($_.Name)"
    })
    [IO.File]::WriteAllText((Join-Path $InstallerDirectory 'SHA256SUMS.txt'), (($Checksums -join "`n") + "`n"), $Utf8)
}

function Assert-SignedReleaseReadiness {
    Assert-ReleaseSource
    Set-RustBuildDirectories 'signature-verifier'
    $ReportPath = Join-Path $EvidenceDirectory 'release-readiness.json'
    $ReportText = & node.exe (Join-Path $SourceDirectory 'scripts\release-readiness.mjs') --source $SourceDirectory --bundle $InstallerDirectory
    $ReportExit = $LASTEXITCODE
    $ReportText = $ReportText | Out-String
    [IO.File]::WriteAllText($ReportPath, $ReportText, $Utf8)
    if ($ReportExit -ne 0) { throw 'Independent release-readiness verification failed. See release-readiness.json.' }
    $Report = $ReportText | ConvertFrom-Json
    if (!$Report.integrityVerified -or $Report.signatureVerification.status -cne 'passed' -or $Report.signatureVerification.version -cne $ReleaseVersion -or $Report.sourceCommit -cne $Revision -or $Report.publicationAuthorized) {
        throw 'Release-readiness evidence did not authenticate the exact candidate.'
    }
    $Installer = Join-Path $InstallerDirectory "MiliSync_$($ReleaseVersion)_x64-setup.exe"
    $Receipt.installer = [ordered]@{
        path = $Installer
        sha256 = (Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
        bytes = (Get-Item -LiteralPath $Installer).Length
        signing = 'Tauri signed updater installer; independent signature and version verified; Authenticode not established'
    }
    Write-Output 'The exact five public release files passed independent integrity and signature checks.'
}

function Import-SignedRecovery {
    $OriginalEvidence = Join-Path $OriginalRunDirectory 'evidence'
    $OriginalReceiptPath = Join-Path $OriginalEvidence 'validation-receipt.json'
    $Original = Get-Content -LiteralPath $OriginalReceiptPath -Raw | ConvertFrom-Json
    if ($Original.sourceCommit -cne $Revision -or $Original.sourceTree -cne $ExpectedTree -or $Original.releaseVersion -cne $ReleaseVersion -or $Original.managerRecipeSha256 -cne $PlanHash -or $Original.managerWorkerSha256 -cne $WorkerHash -or $Original.publicKeySha256 -cne $PublicKeyHash) { throw 'The previous run does not match this immutable recipe. Retry as a new build.' }
    if ($null -eq $Original.signedArtifact) { throw 'No completed signed installer stage is available. Retry as a new build.' }
    $Required = @($GateNames | Where-Object { $_ -notin @('signature-verification','final-integrity','release-readiness') })
    foreach ($Name in $Required) {
        $PreviousGate = $Original.gates.PSObject.Properties[$Name]
        if ($null -eq $PreviousGate -or $PreviousGate.Value.status -cne 'passed') { throw "Previous prerequisite was not passed: $Name" }
        if (!(Test-Path -LiteralPath (Join-Path $OriginalEvidence "logs\$Name.log") -PathType Leaf)) { throw "Previous gate log missing: $Name" }
    }
    foreach ($Name in $ExpectedFixtures.Keys) { if ($Original.nativeInputs.PSObject.Properties[$Name].Value -cne $ExpectedFixtures[$Name]) { throw 'Native regression fingerprints differ.' } }
    Assert-Fixtures
    Get-PinnedSource
    Assert-SigningIdentity
    $OriginalBundle = Join-Path $OriginalRunDirectory 'release-bundle'
    $InstallerName = "MiliSync_$($ReleaseVersion)_x64-setup.exe"
    $OriginalInstaller = Join-Path $OriginalBundle $InstallerName
    if ((Get-FileHash -LiteralPath $OriginalInstaller -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Original.signedArtifact.installerSha256 -or (Get-FileHash -LiteralPath "$OriginalInstaller.sig" -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Original.signedArtifact.signatureSha256) { throw 'Staged signed installer or signature changed.' }
    [IO.Directory]::CreateDirectory($InstallerDirectory) | Out-Null
    Copy-Item -LiteralPath $OriginalInstaller -Destination (Join-Path $InstallerDirectory $InstallerName)
    Copy-Item -LiteralPath "$OriginalInstaller.sig" -Destination (Join-Path $InstallerDirectory "$InstallerName.sig")
    foreach ($Name in $Required) {
        Copy-Item -LiteralPath (Join-Path $OriginalEvidence "logs\$Name.log") -Destination (Join-Path $LogDirectory "$Name.log")
        $Gates[$Name] = [ordered]@{ status = 'passed'; reusedFrom = $RecoverFrom }
    }
    foreach ($Name in @('native-browser-results.json','validation-receipt.json')) {
        $OriginalPath = Join-Path $OriginalEvidence $Name
        if (Test-Path -LiteralPath $OriginalPath -PathType Leaf) {
            $DestinationName = $Name
            if ($Name -eq 'validation-receipt.json') { $DestinationName = 'original-validation-receipt.json' }
            Copy-Item -LiteralPath $OriginalPath -Destination (Join-Path $EvidenceDirectory $DestinationName)
        }
    }
    $Receipt.signedArtifact = $Original.signedArtifact
    $Receipt['originalToolchain'] = $Original.toolchain
    $Receipt.credentialManager = 'recovery; no passphrase requested'
    Write-Receipt
    Initialize-Node
    Initialize-PinnedRust
    Write-Output 'Original source and staged signed bytes rechecked. Resuming packaging without signing again.'
}

$RustOverrideNames = @('RUSTC', 'RUSTDOC', 'RUSTFLAGS', 'RUSTDOCFLAGS', 'RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER', 'RUSTC_BOOTSTRAP', 'RUSTC_LOG', 'CARGO_ENCODED_RUSTFLAGS', 'CARGO_ENCODED_RUSTDOCFLAGS', 'CARGO_BUILD_RUSTC', 'CARGO_BUILD_RUSTDOC', 'CARGO_BUILD_RUSTC_WRAPPER', 'CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER', 'CARGO_BUILD_RUSTFLAGS', 'CARGO_BUILD_RUSTDOCFLAGS', 'CARGO_BUILD_TARGET', 'CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS', 'CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER', 'CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUNNER', 'CARGO_INCREMENTAL', 'CARGO_BUILD_INCREMENTAL', 'CARGO_BUILD_JOBS', 'CARGO_PROFILE_DEV_DEBUG', 'CARGO_PROFILE_TEST_DEBUG')
$OriginalEnvironment = @{}
$EnvironmentNames = @('PATH', 'CI', 'CARGO_TARGET_DIR', 'PLAYWRIGHT_BROWSERS_PATH', 'MILISYNC_INDEPENDENT_NATIVE_DIRECTORY', 'MILISYNC_CHROMIUM_PATH', 'TAURI_SIGNING_PRIVATE_KEY', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD', 'TAURI_CONFIG', 'MILISYNC_SIGNED_RELEASE', 'PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JSON_OUTPUT_NAME', 'MILISYNC_RELEASE_VERIFIER_SOURCE')
$EnvironmentNames = @($EnvironmentNames + $RustOverrideNames + @('RUSTUP_HOME', 'RUSTUP_TOOLCHAIN', 'CARGO_HOME', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_BUILD_DIR') + @(Get-ChildItem Env: | Where-Object { $_.Name -like 'MILISYNC_*' } | ForEach-Object { $_.Name }) | Select-Object -Unique)
foreach ($Name in $EnvironmentNames) { $OriginalEnvironment[$Name] = [Environment]::GetEnvironmentVariable($Name, 'Process') }
$PreviousProgress = $ProgressPreference
$PreviousProtocol = [Net.ServicePointManager]::SecurityProtocol
$ExitResult = 1
try {
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = $PreviousProtocol -bor [Net.SecurityProtocolType]::Tls12
    $env:CI = '1'
    Remove-Item Env:TAURI_CONFIG -ErrorAction SilentlyContinue
    Remove-Item Env:PLAYWRIGHT_JSON_OUTPUT_FILE -ErrorAction SilentlyContinue
    Remove-Item Env:PLAYWRIGHT_JSON_OUTPUT_NAME -ErrorAction SilentlyContinue
    $env:CARGO_TARGET_DIR = Join-Path $RunDirectory 'target'
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $WorkRoot 'browser-cache'
    $env:MILISYNC_INDEPENDENT_NATIVE_DIRECTORY = $FixtureDirectory
    foreach ($Name in @($EnvironmentNames | Where-Object { ($_ -like 'MILISYNC_*' -and $_ -ne 'MILISYNC_INDEPENDENT_NATIVE_DIRECTORY') -or $_ -in @('TAURI_SIGNING_PRIVATE_KEY', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD') })) {
        [Environment]::SetEnvironmentVariable($Name, $null, 'Process')
    }
    Write-Host "MiliSync $ReleaseVersion signed candidate: $Revision" -ForegroundColor Cyan
    Write-Host "Isolated working directory: $RunDirectory"
    Write-Host 'No current project files or installed application will be changed.'
    Initialize-ReusableBuildCache
    Write-Receipt
    if ($RecoverFrom) {
        Import-SignedRecovery
    } else {
    Invoke-Gate 'native-inputs' { Assert-Fixtures; Write-Output 'Three exact native inputs verified.' }
    Invoke-Gate 'source-download' { Get-PinnedSource }
    if (Passed 'source-download') {
        Invoke-Gate 'signing-key-match' { Assert-SigningIdentity }
        if (Passed 'signing-key-match') {
            Invoke-Gate 'credential-manager-test' {
                Run-SourceCommand 'powershell.exe' @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $SourceDirectory 'scripts\signing-credential.test.ps1'))
                Assert-LogContains (Join-Path $LogDirectory 'credential-manager-test.log') 'PASS: Windows Credential Manager create, read, Unicode replacement and removal\.' 'The disposable credential test must pass before signing.'
            }
            if (Passed 'credential-manager-test') {
                . (Join-Path $SourceDirectory 'scripts\signing-credential.ps1')
                $CredentialTarget = Get-MiliSyncSigningCredentialTarget -PublicKeyPath $PinnedPublicKeyPath
            }
        }
    }
    Invoke-Gate 'node-toolchain' { Initialize-Node }
    if ((Passed 'source-download') -and (Passed 'node-toolchain') -and (Passed 'signing-key-match')) {
        Invoke-Gate 'locked-npm-install' { Run-SourceCommand 'npm.cmd' @('ci', '--no-audit', '--no-fund') }
    } else { Skip-Gate 'locked-npm-install' 'Source or Node.js prerequisite failed.' }
    if (Passed 'locked-npm-install') {
        Invoke-Gate 'release-source' { Assert-ReleaseSource }
        Invoke-Gate 'unit-tests' { Run-SourceCommand 'npm.cmd' @('test') }
        Invoke-Gate 'updater-tooling-tests' { Run-SourceCommand 'npm.cmd' @('run', 'test:updates') }
        if (Passed 'native-inputs') {
            Invoke-Gate 'native-core-regression' {
                Run-SourceCommand 'node.exe' @('--test', '--test-reporter=tap', 'tests/unified-standalone.test.ts')
                Assert-LogContains (Join-Path $LogDirectory 'native-core-regression.log') '(?m)^# skipped 0\s*$' 'The required native regression must run without skipped tests.'
                Assert-LogContains (Join-Path $LogDirectory 'native-core-regression.log') ("(?m)^# pass $NativeCorePassCount\s*$") 'The required focused regression count must pass.' 
            }
        } else { Skip-Gate 'native-core-regression' 'Exact native inputs unavailable.' }
        Invoke-Gate 'typecheck' { Run-SourceCommand 'npm.cmd' @('run', 'typecheck') }
        if (Passed 'typecheck') { Invoke-Gate 'frontend-build' { Run-SourceCommand 'npm.cmd' @('run', 'build') } }
        else { Skip-Gate 'frontend-build' 'TypeScript check failed.' }
        if (Passed 'frontend-build') {
            Invoke-Gate 'browser-install' { Run-SourceCommand (Join-Path $SourceDirectory 'node_modules\.bin\playwright.cmd') @('install', 'chromium') }
            if (Passed 'browser-install') {
                Invoke-Gate 'browser-tests' { Run-SourceCommand (Join-Path $SourceDirectory 'node_modules\.bin\playwright.cmd') @('test', '--reporter=line') }
                if (Passed 'native-inputs') {
                    Invoke-Gate 'native-browser-regression' {
                        $env:PLAYWRIGHT_JSON_OUTPUT_FILE = Join-Path $EvidenceDirectory 'native-browser-results.json'
                        [Environment]::SetEnvironmentVariable('PLAYWRIGHT_JSON_OUTPUT_NAME', $null, 'Process')
                        try {
                            Run-SourceCommand (Join-Path $SourceDirectory 'node_modules\.bin\playwright.cmd') @('test', 'tests/browser/structural.spec.ts', '--grep', 'native independent branches export accepted', '--reporter=line,json')
                        } finally { Remove-Item Env:PLAYWRIGHT_JSON_OUTPUT_FILE -ErrorAction SilentlyContinue }
                        $ReportPath = Join-Path $EvidenceDirectory 'native-browser-results.json'
                        if (!(Test-Path -LiteralPath $ReportPath)) { throw 'Native browser JSON result missing.' }
                        $Report = Get-Content -LiteralPath $ReportPath -Raw | ConvertFrom-Json
                        if ($Report.stats.expected -ne $NativeBrowserPassCount -or $Report.stats.skipped -ne 0 -or $Report.stats.unexpected -ne 0 -or $Report.stats.flaky -ne 0) { throw 'All required native browser cases must pass without skips or retries.' }
                    }
                } else { Skip-Gate 'native-browser-regression' 'Exact native inputs unavailable.' }
            } else {
                Skip-Gate 'browser-tests' 'Browser installation failed.'
                Skip-Gate 'native-browser-regression' 'Browser installation failed.'
            }
        }
    }
    Invoke-Gate 'rust-toolchain' { Initialize-PinnedRust }
    if ((Passed 'source-download') -and (Passed 'rust-toolchain') -and (Passed 'signing-key-match')) {
        Invoke-Gate 'windows-target' { Invoke-CheckedCommand 'rustup.exe' @('target', 'add', $WindowsTarget, '--toolchain', $PinnedRustToolchain) }
        if (Passed 'windows-target') {
            Invoke-Gate 'compiler-preflight' { Test-CompilerMetadata }
        }
        if (Passed 'compiler-preflight') {
            Invoke-Gate 'signature-verifier-tests' {
                Set-RustBuildDirectories 'signature-verifier'
                Run-SourceCommand 'cargo.exe' @('test', '--locked', '--manifest-path', 'crates/milisync-release-verify/Cargo.toml')
            }
            if ((Passed 'signature-verifier-tests') -and (Passed 'locked-npm-install')) {
                Invoke-Gate 'release-tooling-tests' {
                    $env:MILISYNC_RELEASE_VERIFIER_SOURCE = $SourceDirectory
                    try { Run-SourceCommand 'npm.cmd' @('run', 'test:release') }
                    finally { Remove-Item Env:MILISYNC_RELEASE_VERIFIER_SOURCE -ErrorAction SilentlyContinue }
                }
            }
            Invoke-Gate 'storage-tests' {
                Set-RustBuildDirectories 'storage'
                Run-SourceCommand 'cargo.exe' @('test', '--locked', '--manifest-path', 'crates/milisync-store/Cargo.toml')
            }
            if (Passed 'frontend-build') {
                Invoke-Gate 'desktop-check' {
                    Test-SignedDesktopConfiguration
                }
                if (Passed 'desktop-check') {
                    Invoke-Gate 'desktop-tests' { Run-SourceCommand 'cargo.exe' @('test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--lib', '--target', $WindowsTarget) }
                }
            }
        }
    }
    if (Passed 'source-download') { Invoke-Gate 'source-integrity' { Assert-Source; Assert-Fixtures } }
    }
    $RequiredBeforeBuild = @($GateNames | Where-Object { $_ -notin @('installer-build', 'signature-verification', 'final-integrity', 'release-readiness') })
    $NotPassed = @($RequiredBeforeBuild | Where-Object { !(Passed $_) })
    if ($NotPassed.Count -eq 0) {
        if (!$RecoverFrom) { Invoke-Gate 'installer-build' { Build-SignedInstaller } }
        if (Passed 'installer-build') {
            Invoke-Gate 'signature-verification' { Verify-AndDescribeSignedInstaller }
        }
        if (Passed 'signature-verification') {
            Invoke-Gate 'final-integrity' { Assert-Source; Assert-Fixtures }
            if (Passed 'final-integrity') { Invoke-Gate 'release-readiness' { Assert-SignedReleaseReadiness } }
        }
    } else {
        Skip-Gate 'installer-build' ('Required gates have not passed: ' + ($NotPassed -join ', '))
    }
    if (@($GateNames | Where-Object { !(Passed $_) }).Count -eq 0) {
        Copy-Item -LiteralPath $InstallerDirectory -Destination (Join-Path $EvidenceDirectory 'release-bundle') -Recurse
        $Receipt.status = 'signed-candidate-verified-windows-upgrade-pending'
        $ExitResult = 0
        if ($null -ne $script:RememberCandidate) {
            try {
                Write-Host 'The signed update passed verification. Processes running under your Windows account can access remembered credentials.'
                $RememberChoice = Read-Host 'Remember this passphrase in Windows Credential Manager for future releases? [y/N]'
                if ($RememberChoice -match '^(y|yes)$') {
                    Save-MiliSyncSigningCredential -TargetName $CredentialTarget -Passphrase $script:RememberCandidate
                    $Receipt.credentialManager = 'saved with consent after verified signing'
                    Write-Host 'Passphrase saved for future MiliSync builds.'
                } else {
                    $Receipt.credentialManager = 'manual entry; user declined storage'
                }
            } catch {
                $Receipt.credentialManager = 'manual entry; storage unavailable'
                Write-Warning 'The verified release is ready, but Credential Manager storage did not complete.'
            }
        }
    }
} catch {
    $Receipt['unexpectedError'] = $_.Exception.Message
    Write-Host $_.Exception.Message -ForegroundColor Yellow
} finally {
    if ($null -ne $script:RememberCandidate) {
        $script:RememberCandidate.Dispose()
        $script:RememberCandidate = $null
    }
    foreach ($Name in $GateNames) {
        if ($Gates[$Name].status -in @('pending','running')) { $Gates[$Name] = [ordered]@{ status = 'skipped'; message = 'An earlier prerequisite or validation gate did not complete.' } }
    }
    try {
        $Screenshots = Join-Path $SourceDirectory 'validation\screenshots'
        if (Test-Path -LiteralPath $Screenshots -PathType Container) {
            Copy-Item -LiteralPath $Screenshots -Destination (Join-Path $EvidenceDirectory 'screenshots') -Recurse
        }
        $Receipt['finishedUtc'] = [DateTime]::UtcNow.ToString('o')
        Write-Receipt
        Compress-Archive -Path (Join-Path $EvidenceDirectory '*') -DestinationPath $EvidenceZip -CompressionLevel Optimal
        Write-Host "`nEvidence ZIP: $EvidenceZip" -ForegroundColor Cyan
        Write-Host "Status: $($Receipt.status)"
        if ($ExitResult -eq 0 -and $Receipt.installer) { Write-Host "Verified candidate (not installed; send evidence first): $($Receipt.installer.path)" }
    } catch {
        $ExitResult = 1
        Write-Host "Could not package evidence: $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host "Evidence folder: $EvidenceDirectory"
    }
    foreach ($Name in $EnvironmentNames) { [Environment]::SetEnvironmentVariable($Name, $OriginalEnvironment[$Name], 'Process') }
    $ProgressPreference = $PreviousProgress
    [Net.ServicePointManager]::SecurityProtocol = $PreviousProtocol
    $BuildLock.Dispose()
}
exit $ExitResult
