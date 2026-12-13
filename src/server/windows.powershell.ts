// why: PowerShell's first start can take several seconds on a cold machine
const POWERSHELL_TIMEOUT_MS = 30_000;
// why: PowerShell ends a single-quoted string at any of these four characters, so each is doubled to stay literal
const POWERSHELL_QUOTES = /['‘’‚‛]/g;

function composePowerShellArguments(script: string): string[] {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const args = ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded];

  return args;
}

function quotePowerShell(text: string): string {
  const quoted = `'${text.replace(POWERSHELL_QUOTES, (quote) => `${quote}${quote}`)}'`;

  return quoted;
}

export { composePowerShellArguments, POWERSHELL_TIMEOUT_MS, quotePowerShell };
