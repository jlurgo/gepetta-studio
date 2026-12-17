import { useEffect, useState } from "react";
import { Dialog } from "./Dialog";

type Found = { state: "idle" | "checking" | "unsupported" | "latest" | "downloading" | "ready" | "error"; version?: string; message?: string; percent?: number };

declare const __APP_VERSION__: string;

/** Empty when the dev server has not restarted since the version was built in. */
const BUILT_AS = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "";

interface Info {
  version: string;
  /** Whether it updates itself (installed on Windows). */
  can: boolean;
  /** The desktop app has not restarted since it was updated: it cannot look for updates until it does. */
  stale?: boolean;
}

/**
 * This app's version: the one it was built as, until its desktop part says
 * which it is running as (and whether it updates itself).
 */
function useVersion(): Info {
  const [info, setInfo] = useState<Info>({ version: BUILT_AS, can: false, stale: !!window.gepetta && !window.gepetta.updates.info });
  useEffect(() => void window.gepetta?.updates.info?.().then(setInfo, () => undefined), []);
  return info;
}

/** The app's version, small: a click opens what there is to know about it, and looking for a newer one. */
export function VersionButton() {
  const info = useVersion();
  const [open, setOpen] = useState(false);
  if (!info.version) return null;
  return (
    <>
      <button className="version-btn" onClick={() => setOpen(true)} title="Versión de Gepetta Studio y actualizaciones">
        v{info.version}
      </button>
      {open && <AboutDialog info={info} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The version, and a button that looks for a newer one, downloads it and installs it. */
function AboutDialog({ info, onClose }: { info: Info; onClose(): void }) {
  const [found, setFound] = useState<Found>({ state: "idle" });
  const updates = window.gepetta?.updates;
  useEffect(() => {
    if (!updates) return;
    // One already downloaded (it came by itself) is ready to install.
    void updates.pending().then((v) => v && setFound({ state: "ready", version: v }));
    const offs = [
      updates.onReady((version) => setFound({ state: "ready", version })),
      updates.onProgress?.((percent) => setFound((now) => (now.state === "ready" ? now : { ...now, state: "downloading", percent }))),
      updates.onFailed?.(() => setFound((now) => (now.state === "downloading" ? { state: "error", message: "No se pudo bajar la versión nueva: fijate que haya internet e intentá de nuevo." } : now))),
    ];
    return () => offs.forEach((off) => off?.());
  }, [updates]);

  async function check() {
    if (!updates?.check) return;
    setFound({ state: "checking" });
    try {
      const got = await updates.check();
      setFound((now) => (now.state === "ready" ? now : got));
    } catch {
      setFound({ state: "error", message: "No se pudo buscar: fijate que haya internet e intentá de nuevo." });
    }
  }

  return (
    <Dialog title="Gepetta Studio" onClose={onClose}>
      <p className="about-version">
        Versión <strong>{info.version}</strong>
      </p>
      {info.stale ? (
        <p className="hint">Para buscar actualizaciones desde acá, cerrá la app y volvé a abrirla.</p>
      ) : !info.can ? (
        <p className="hint">Esta copia no se actualiza sola (solo la instalada en Windows lo hace).</p>
      ) : (
        <>
          {found.state === "latest" && <p className="hint">Ya tenés la última versión.</p>}
          {found.state === "checking" && <p className="hint">Buscando…</p>}
          {found.state === "downloading" && (
            <p className="hint">
              Hay una versión nueva{found.version ? ` (${found.version})` : ""}: bajándola{found.percent !== undefined ? `… ${found.percent} %` : "…"}
            </p>
          )}
          {found.state === "ready" && <p className="hint">La versión {found.version} ya está bajada. Se instala al cerrar la app, o ahora mismo:</p>}
          {found.state === "error" && <p className="panel-error">{found.message}</p>}
          <div className="row end">
            {found.state === "ready" ? (
              <button className="btn primary" onClick={() => void updates?.install()}>
                Instalar y reiniciar
              </button>
            ) : (
              <button className="btn primary" disabled={found.state === "checking" || found.state === "downloading"} onClick={() => void check()}>
                Buscar actualización
              </button>
            )}
          </div>
        </>
      )}
    </Dialog>
  );
}
