import { spawn } from "node:child_process";
import path from "node:path";

type CredentialCheck = "absent" | "match" | "differs";

// why: the store only answers whether the entry holds a given secret, so a stored secret never travels back into this process
type CredentialStore = {
  check: (target: string, secret: string) => Promise<CredentialCheck>;
  write: (target: string, secret: string) => Promise<void>;
  remove: (target: string) => Promise<boolean>;
};

type StoreOptions = { systemRoot?: string };

const HELPER_TIMEOUT_MS = 30_000;
const CHECK_ANSWERS: readonly CredentialCheck[] = ["absent", "match", "differs"];
// why: @napi-rs/keyring 2.1.2 writes an empty credential the moment Entry.withTarget builds one, which wiped the entry on every read (Retranca harness, 2026-12-14), so the helper calls CredReadW, CredWriteW and CredDeleteW itself; it writes a generic credential with local-machine persistence and UTF-8 bytes, as Retranca does
const HELPER_SOURCE = `
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class FlexPatchbayCredential {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct Credential {
    public int Flags;
    public int Type;
    public string TargetName;
    public string Comment;
    public long LastWritten;
    public int CredentialBlobSize;
    public IntPtr CredentialBlob;
    public int Persist;
    public int AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }

  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);

  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredWriteW(ref Credential credential, int flags);

  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredDeleteW(string target, int type, int flags);

  [DllImport("advapi32.dll")]
  private static extern void CredFree(IntPtr credential);

  private const int Generic = 1;
  private const int LocalMachine = 2;
  private const int NotFound = 1168;

  public static string Check(string target, byte[] secret) {
    IntPtr pointer;

    if (!CredReadW(target, Generic, 0, out pointer)) {
      int error = Marshal.GetLastWin32Error();

      if (error == NotFound) {
        return "absent";
      }

      throw new Win32Exception(error);
    }

    try {
      Credential credential = (Credential)Marshal.PtrToStructure(pointer, typeof(Credential));
      int size = credential.CredentialBlobSize;

      if (size != secret.Length || credential.CredentialBlob == IntPtr.Zero) {
        return size == 0 && secret.Length == 0 ? "match" : "differs";
      }

      byte[] stored = new byte[size];
      Marshal.Copy(credential.CredentialBlob, stored, 0, size);
      int difference = 0;

      for (int index = 0; index < size; index++) {
        difference |= stored[index] ^ secret[index];
      }

      Array.Clear(stored, 0, size);

      return difference == 0 ? "match" : "differs";
    } finally {
      CredFree(pointer);
    }
  }

  public static string Write(string target, byte[] secret) {
    IntPtr blob = Marshal.AllocHGlobal(secret.Length);

    try {
      Marshal.Copy(secret, 0, blob, secret.Length);
      Credential credential = new Credential();
      credential.Type = Generic;
      credential.TargetName = target;
      credential.CredentialBlobSize = secret.Length;
      credential.CredentialBlob = blob;
      credential.Persist = LocalMachine;

      if (!CredWriteW(ref credential, 0)) {
        throw new Win32Exception(Marshal.GetLastWin32Error());
      }

      return "written";
    } finally {
      for (int index = 0; index < secret.Length; index++) {
        Marshal.WriteByte(blob, index, 0);
      }

      Marshal.FreeHGlobal(blob);
    }
  }

  public static string Remove(string target) {
    if (CredDeleteW(target, Generic, 0)) {
      return "removed";
    }

    int error = Marshal.GetLastWin32Error();

    if (error == NotFound) {
      return "absent";
    }

    throw new Win32Exception(error);
  }
}
`;
// why: the action, the target and the secret arrive on stdin, base64 for the secret, so none of them sits on a command line another process can read
const HELPER_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -TypeDefinition @'",
  HELPER_SOURCE,
  "'@",
  "$action = [Console]::In.ReadLine()",
  "$target = [Console]::In.ReadLine()",
  "$encoded = [Console]::In.ReadLine()",
  "$secret = [Convert]::FromBase64String([string]$encoded)",
  "try {",
  "  switch ($action) {",
  "    'check' { [Console]::Out.WriteLine([FlexPatchbayCredential]::Check($target, $secret)) }",
  "    'write' { [Console]::Out.WriteLine([FlexPatchbayCredential]::Write($target, $secret)) }",
  "    'remove' { [Console]::Out.WriteLine([FlexPatchbayCredential]::Remove($target)) }",
  "    default { exit 2 }",
  "  }",
  "} finally {",
  "  [Array]::Clear($secret, 0, $secret.Length)",
  "}",
].join("\n");

function createSystemCredentialStore(options: StoreOptions = {}): CredentialStore {
  const powershell = path.win32.join(
    options.systemRoot ?? process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const run = (lines: readonly string[]) => runHelper(powershell, lines);
  const store: CredentialStore = {
    check: async (target, secret) => {
      const answer = await run(["check", target, encodeSecret(secret)]);
      const checked = CHECK_ANSWERS.find((known) => known === answer);

      if (checked === undefined) {
        throw new Error("the credential helper gave an unexpected answer");
      }

      return checked;
    },
    write: async (target, secret) => {
      await run(["write", target, encodeSecret(secret)]);
    },
    remove: async (target) => {
      const answer = await run(["remove", target, ""]);
      const wasRemoved = answer === "removed";

      return wasRemoved;
    },
  };

  return store;
}

function encodeSecret(secret: string): string {
  const encoded = Buffer.from(secret, "utf8").toString("base64");

  return encoded;
}

// why: the helper's own error text is dropped, so whatever Windows says never reaches a log or the page
function runHelper(powershell: string, lines: readonly string[]): Promise<string> {
  const encodedScript = Buffer.from(HELPER_SCRIPT, "utf16le").toString("base64");
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-EncodedCommand",
    encodedScript,
  ];
  const answer = new Promise<string>((resolve, reject) => {
    const child = spawn(powershell, args, {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
      timeout: HELPER_TIMEOUT_MS,
    });
    let output = "";

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
    });
    child.once("error", () => reject(new Error("the credential helper could not start")));
    child.once("close", (code) => {
      if (code === 0) {
        resolve(output.trim());
        return;
      }

      reject(new Error(`the credential helper stopped with exit code ${String(code)}`));
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(`${lines.join("\n")}\n`);
  });

  return answer;
}

export type { CredentialCheck, CredentialStore };
export { createSystemCredentialStore };
