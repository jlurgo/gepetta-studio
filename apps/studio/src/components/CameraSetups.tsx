import { useRef, useState } from "react";
import { useBusy } from "../state/busy";
import { type Rig, useCamera } from "../state/camera";
import { exportSetup, importSetup, useCameraPresets } from "../state/cameraPresets";
import { Icon } from "./Icon";

/**
 * A camera's configurations: the film remembers by itself how each camera is
 * set; here they are also saved by name (for any film), put back, and carried
 * to another computer as a file.
 */
export function CameraSetups({ rig }: { rig: Rig }) {
  const presets = useCameraPresets((s) => s.presets);
  const [chosen, setChosen] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const notify = useBusy.getState().notify;
  const preset = presets.find((p) => p.id === chosen) ?? null;
  const ready = !!rig.source && !busy;

  async function apply(setup: { controls: (typeof presets)[number]["controls"]; shot?: (typeof presets)[number]["shot"] }, label: string) {
    setBusy(true);
    try {
      await useCamera.getState().applySetup(rig.id, setup);
      notify(`Configuración «${label}» puesta en la cámara.`);
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const setup = useCamera.getState().currentSetup(rig.id);
    if (!setup) return;
    const saved = useCameraPresets.getState().save(name || preset?.name || setup.camera, setup);
    setChosen(saved.id);
    setName("");
    notify(`Configuración «${saved.name}» guardada.`);
  }

  async function exportFile() {
    const setup = preset ?? useCamera.getState().currentSetup(rig.id);
    if (!setup) return;
    const label = preset?.name ?? (name.trim() || setup.camera);
    const path = await exportSetup(label, setup);
    if (path) notify(`Configuración «${label}» exportada.`);
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    const read = await importSetup(file);
    if (!read) return notify("Ese archivo no es una configuración de cámara de Gepetta.", "error");
    setChosen(read.id);
    notify(`Configuración «${read.name}» importada. Tocá «Cargar» para ponerla en esta cámara.`);
  }

  return (
    <div className="camera-setups">
      <p className="hint">La película recuerda sola cómo dejás cada cámara y la pone igual cuando la conectás. Acá guardás configuraciones con nombre, para usarlas en cualquier película o llevarlas a otra compu.</p>
      <label className="control">
        <span>Guardadas</span>
        <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
          <option value="">{presets.length ? "Elegí una…" : "Todavía no hay ninguna"}</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.camera && p.camera !== p.name ? ` (${p.camera})` : ""}
            </option>
          ))}
        </select>
      </label>
      <div className="action-row">
        <button className="btn small" disabled={!ready || !preset} onClick={() => preset && void apply(preset, preset.name)} title="Pone la cámara como dice la configuración elegida (lo que esta cámara tenga de ella)">
          <Icon name="check" size={14} /> Cargar
        </button>
        <button
          className="btn small danger"
          disabled={!preset}
          onClick={() => {
            if (!preset) return;
            useCameraPresets.getState().remove(preset.id);
            setChosen("");
          }}
        >
          <Icon name="close" size={14} /> Borrar
        </button>
      </div>
      <label className="control">
        <span>Guardar la de ahora como</span>
        <input type="text" value={name} placeholder={preset?.name ?? "Nombre"} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => (e.stopPropagation(), e.key === "Enter" && ready && save())} />
      </label>
      <div className="action-row">
        <button className="btn small" disabled={!ready} onClick={save} title={preset && !name.trim() ? `Reemplaza «${preset.name}» con cómo está la cámara ahora` : "Guarda cómo está la cámara ahora"}>
          <Icon name="plus" size={14} /> {preset && !name.trim() ? "Reemplazar" : "Guardar"}
        </button>
        <button className="btn small" disabled={!preset && !ready} onClick={() => void exportFile()} title="Escribe la configuración elegida (o la de ahora) en un archivo">
          Exportar…
        </button>
        <button className="btn small" onClick={() => fileInput.current?.click()} title="Lee una configuración de un archivo exportado">
          Importar…
        </button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={(e) => (void importFile(e.target.files?.[0]), (e.target.value = ""))} />
      </div>
    </div>
  );
}
