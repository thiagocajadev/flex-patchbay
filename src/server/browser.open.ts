import { spawn } from "node:child_process";

type OpenCommand = { command: string; args: string[] };

// why: the address is built by the CLI from a validated port, never from user text, so passing it to the shell opener is safe
function openBrowser(
  address: string,
  platform: NodeJS.Platform,
  onFailure: (address: string) => void,
): void {
  const opener = selectOpener(address, platform);
  const child = spawn(opener.command, opener.args, { detached: true, stdio: "ignore" });

  child.once("error", () => onFailure(address));
  child.unref();
}

function selectOpener(address: string, platform: NodeJS.Platform): OpenCommand {
  if (platform === "win32") {
    const windowsOpener: OpenCommand = { command: "explorer.exe", args: [address] };

    return windowsOpener;
  }

  if (platform === "darwin") {
    const macOpener: OpenCommand = { command: "open", args: [address] };

    return macOpener;
  }

  const linuxOpener: OpenCommand = { command: "xdg-open", args: [address] };

  return linuxOpener;
}

export { openBrowser, selectOpener };
