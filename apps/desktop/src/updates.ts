import { type BrowserWindow, app, ipcMain } from "electron";
import { autoUpdater } from "electron-updater";
import { newer } from "./version";

/**
 * Updates from the GitHub releases of jlurgo/gepetta-studio (see "publish" in
 * package.json). Windows only: macOS refuses to update an unsigned app.
 *
 * The new version downloads in the background and installs when the app
 * closes; the renderer can offer to restart right away. Errors (no internet
 * in the workshop, GitHub down) are ignored: the next start tries again.
 */

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/** What looking for an update found (asked by hand from the app's "about" window). */
export interface UpdateCheck {
  /** "unsupported": this app does not update itself (not installed, or not Windows); "latest": nothing newer; "downloading": a newer one is on its way; "ready": downloaded, installs on restart. */
  state: "unsupported" | "latest" | "downloading" | "ready" | "error";
  /** The newer version, when there is one. */
  version?: string;
  message?: string;
}

export function registerUpdates(getWindow: () => BrowserWindow | null): () => void {
  let ready: string | null = null;
  const can = app.isPackaged && process.platform === "win32";
  ipcMain.handle("update:pending", () => ready);
  ipcMain.handle("update:install", () => {
    if (ready) autoUpdater.quitAndInstall(true, true);
  });
  ipcMain.handle("update:info", () => ({ version: app.getVersion(), can }));
  ipcMain.handle("update:check", async (): Promise<UpdateCheck> => {
    if (!can) return { state: "unsupported" };
    if (ready) return { state: "ready", version: ready };
    try {
      const found = await autoUpdater.checkForUpdates();
      const version = found?.updateInfo.version;
      // A newer one starts downloading by itself (see autoDownload).
      return version && newer(version, app.getVersion()) ? { state: "downloading", version } : { state: "latest" };
    } catch (e) {
      console.warn("update check failed:", e instanceof Error ? e.message : e);
      return { state: "error", message: "No se pudo buscar: fijate que haya internet e intentá de nuevo." };
    }
  });
  if (!can) return () => undefined;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-downloaded", (info) => {
    ready = info.version;
    getWindow()?.webContents.send("update:ready", info.version);
  });
  autoUpdater.on("download-progress", (p) => getWindow()?.webContents.send("update:progress", Math.round(p.percent)));
  autoUpdater.on("error", (err) => {
    console.warn("update check failed:", err.message);
    getWindow()?.webContents.send("update:failed");
  });

  const check = () => void autoUpdater.checkForUpdates().catch(() => undefined);
  check();
  const timer = setInterval(check, CHECK_EVERY_MS);
  return () => clearInterval(timer);
}
