$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'signing-credential.ps1')

$TestTarget = 'MiliSync:ReleaseSigning:Test:' + [Guid]::NewGuid().ToString('N')
$FirstText = 'Temporary fixture ' + [Guid]::NewGuid().ToString('N')
$SecondText = 'Replacement fixture ' + [char]0x6C34 + [char]0xD83D + [char]0xDE00
$FirstSecret = ConvertTo-SecureString -String $FirstText -AsPlainText -Force
$SecondSecret = ConvertTo-SecureString -String $SecondText -AsPlainText -Force
$OriginalPassword = [Environment]::GetEnvironmentVariable('TAURI_SIGNING_PRIVATE_KEY_PASSWORD', 'Process')

function Assert-StoredCredential {
    param([string]$ExpectedText)

    $Recovered = Read-MiliSyncSigningCredential -TargetName $TestTarget
    if ($null -eq $Recovered) { throw 'Expected a saved disposable credential.' }
    try {
        Set-MiliSyncSigningEnvironment -Passphrase $Recovered
        if ($env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -cne $ExpectedText) {
            throw 'Disposable credential did not round-trip exactly.'
        }
    } finally {
        Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
        $Recovered.Dispose()
    }
}

try {
    if ($null -ne (Read-MiliSyncSigningCredential -TargetName $TestTarget)) {
        throw 'Unexpected disposable credential collision.'
    }
    Save-MiliSyncSigningCredential -TargetName $TestTarget -Passphrase $FirstSecret
    Assert-StoredCredential -ExpectedText $FirstText
    Save-MiliSyncSigningCredential -TargetName $TestTarget -Passphrase $SecondSecret
    Assert-StoredCredential -ExpectedText $SecondText
    if (!(Remove-MiliSyncSigningCredential -TargetName $TestTarget)) { throw 'Disposable credential was not removed.' }
    if ($null -ne (Read-MiliSyncSigningCredential -TargetName $TestTarget)) { throw 'Removed credential is still available.' }
    if (Remove-MiliSyncSigningCredential -TargetName $TestTarget) { throw 'Missing credential should report false.' }
    Write-Output 'PASS: Windows Credential Manager create, read, Unicode replacement and removal.'
} finally {
    try { [void](Remove-MiliSyncSigningCredential -TargetName $TestTarget) }
    finally {
        $FirstSecret.Dispose()
        $SecondSecret.Dispose()
        [Environment]::SetEnvironmentVariable('TAURI_SIGNING_PRIVATE_KEY_PASSWORD', $OriginalPassword, 'Process')
    }
}
