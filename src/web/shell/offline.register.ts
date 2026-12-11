const WORKER_FILE = "/sw.js";

// why: a worker registered on the Vite dev server's origin would outlive the session there, so only the built page the proxy serves registers it
function registerOfflinePage(isBuilt: boolean): void {
  if (!isBuilt || !("serviceWorker" in navigator)) {
    return;
  }

  void navigator.serviceWorker.register(WORKER_FILE).catch(() => undefined);
}

export { registerOfflinePage };
