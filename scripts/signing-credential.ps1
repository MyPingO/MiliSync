Set-StrictMode -Version Latest

function Initialize-MiliSyncCredentialStore {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
        throw 'Windows Credential Manager is available only on Windows.'
    }
    if ('MiliSync.Release.CredentialStore' -as [type]) { return }

    Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security;

namespace MiliSync.Release
{
    public static class CredentialStore
    {
        private const uint GenericCredential = 1;
        private const uint LocalMachinePersistence = 2;
        private const uint MaximumSecretBytes = 2560;
        private const int CredentialNotFound = 1168;

        [StructLayout(LayoutKind.Sequential)]
        private struct NativeCredential
        {
            public uint Flags;
            public uint Type;
            public IntPtr TargetName;
            public IntPtr Comment;
            public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
            public uint CredentialBlobSize;
            public IntPtr CredentialBlob;
            public uint Persist;
            public uint AttributeCount;
            public IntPtr Attributes;
            public IntPtr TargetAlias;
            public IntPtr UserName;
        }

        [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool ReadCredential(string targetName, uint type, uint flags, out IntPtr credential);

        [DllImport("advapi32.dll", EntryPoint = "CredWriteW", ExactSpelling = true, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool WriteCredential(ref NativeCredential credential, uint flags);

        [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool DeleteCredential(string targetName, uint type, uint flags);

        [DllImport("advapi32.dll", EntryPoint = "CredFree", ExactSpelling = true)]
        private static extern void FreeCredential(IntPtr credential);

        private static void ValidateTarget(string targetName)
        {
            if (String.IsNullOrEmpty(targetName) || !targetName.StartsWith("MiliSync:ReleaseSigning:", StringComparison.Ordinal)
                || targetName.IndexOf('\0') >= 0 || targetName.Length > 256)
                throw new ArgumentException("Invalid MiliSync signing credential target.");
        }

        public static SecureString Read(string targetName)
        {
            ValidateTarget(targetName);
            IntPtr credentialPointer;
            if (!ReadCredential(targetName, GenericCredential, 0, out credentialPointer))
            {
                int errorCode = Marshal.GetLastWin32Error();
                if (errorCode == CredentialNotFound) return null;
                throw new Win32Exception(errorCode);
            }

            SecureString secret = null;
            try
            {
                NativeCredential credential = (NativeCredential)Marshal.PtrToStructure(credentialPointer, typeof(NativeCredential));
                if (credential.Type != GenericCredential || credential.CredentialBlob == IntPtr.Zero ||
                    credential.CredentialBlobSize == 0 || credential.CredentialBlobSize > MaximumSecretBytes ||
                    credential.CredentialBlobSize % 2 != 0)
                    throw new InvalidOperationException("Stored signing credential has an invalid format.");

                secret = new SecureString();
                for (int byteOffset = 0; byteOffset < (int)credential.CredentialBlobSize; byteOffset += 2)
                {
                    char character = unchecked((char)(ushort)Marshal.ReadInt16(credential.CredentialBlob, byteOffset));
                    if (character == '\0')
                        throw new InvalidOperationException("Stored signing credential contains an invalid character.");
                    secret.AppendChar(character);
                }
                secret.MakeReadOnly();
                return secret;
            }
            catch
            {
                if (secret != null) secret.Dispose();
                throw;
            }
            finally
            {
                FreeCredential(credentialPointer);
            }
        }

        public static void Write(string targetName, SecureString secret)
        {
            ValidateTarget(targetName);
            if (secret == null || secret.Length == 0 || secret.Length > MaximumSecretBytes / 2)
                throw new ArgumentException("Signing passphrase length is outside the supported range.");

            IntPtr secretPointer = IntPtr.Zero;
            IntPtr targetPointer = IntPtr.Zero;
            IntPtr userPointer = IntPtr.Zero;
            try
            {
                secretPointer = Marshal.SecureStringToGlobalAllocUnicode(secret);
                for (int byteOffset = 0; byteOffset < secret.Length * 2; byteOffset += 2)
                    if (Marshal.ReadInt16(secretPointer, byteOffset) == 0)
                        throw new ArgumentException("Signing passphrase contains an invalid character.");

                targetPointer = Marshal.StringToHGlobalUni(targetName);
                userPointer = Marshal.StringToHGlobalUni("MiliSync release signing");
                NativeCredential credential = new NativeCredential();
                credential.Type = GenericCredential;
                credential.TargetName = targetPointer;
                credential.UserName = userPointer;
                credential.CredentialBlobSize = (uint)(secret.Length * 2);
                credential.CredentialBlob = secretPointer;
                credential.Persist = LocalMachinePersistence;
                if (!WriteCredential(ref credential, 0))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            finally
            {
                if (secretPointer != IntPtr.Zero) Marshal.ZeroFreeGlobalAllocUnicode(secretPointer);
                if (targetPointer != IntPtr.Zero) Marshal.FreeHGlobal(targetPointer);
                if (userPointer != IntPtr.Zero) Marshal.FreeHGlobal(userPointer);
            }
        }

        public static bool Remove(string targetName)
        {
            ValidateTarget(targetName);
            if (DeleteCredential(targetName, GenericCredential, 0)) return true;
            int errorCode = Marshal.GetLastWin32Error();
            if (errorCode == CredentialNotFound) return false;
            throw new Win32Exception(errorCode);
        }
    }
}
'@
}

function Get-MiliSyncSigningCredentialTarget {
    param([Parameter(Mandatory = $true)][string]$PublicKeyPath)

    $Fingerprint = (Get-FileHash -LiteralPath $PublicKeyPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($Fingerprint -cnotmatch '^[0-9a-f]{64}$') {
        throw 'Unable to identify the signing public key.'
    }
    return "MiliSync:ReleaseSigning:MyPingO/MiliSync:$Fingerprint"
}

function Read-MiliSyncSigningCredential {
    param([Parameter(Mandatory = $true)][string]$TargetName)

    Initialize-MiliSyncCredentialStore
    return [MiliSync.Release.CredentialStore]::Read($TargetName)
}

function Save-MiliSyncSigningCredential {
    param(
        [Parameter(Mandatory = $true)][string]$TargetName,
        [Parameter(Mandatory = $true)][Security.SecureString]$Passphrase
    )

    Initialize-MiliSyncCredentialStore
    [MiliSync.Release.CredentialStore]::Write($TargetName, $Passphrase)
}

function Remove-MiliSyncSigningCredential {
    param([Parameter(Mandatory = $true)][string]$TargetName)

    Initialize-MiliSyncCredentialStore
    return [MiliSync.Release.CredentialStore]::Remove($TargetName)
}

function Set-MiliSyncSigningEnvironment {
    param([Parameter(Mandatory = $true)][Security.SecureString]$Passphrase)

    if ($Passphrase.Length -eq 0) { throw 'The signing passphrase must not be empty.' }
    $PasswordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Passphrase)
    try {
        $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($PasswordPointer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($PasswordPointer)
    }
}
