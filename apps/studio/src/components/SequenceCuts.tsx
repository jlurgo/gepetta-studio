import { type Clip, neighbor } from "@gepetta/core";
import { useEditor } from "../state/editor";
import { canCutAt, cutAtCursor, joinWith } from "../state/sequences";

/** Cutting a sequence (pictures or a sound) in two at the cursor, and joining it with the one it touches. */
export function SequenceCuts({ clip }: { clip: Clip }) {
  const film = useEditor((s) => s.film)!;
  const cursor = useEditor((s) => s.cursor);
  const cuttable = canCutAt(clip, cursor.track, cursor.cell);
  const before = neighbor(film, clip, "start");
  const after = neighbor(film, clip, "end");
  return (
    <div className="action-row">
      <button className="btn small" disabled={!cuttable} onClick={() => cutAtCursor(clip)} title="La parte desde la celda del cursor queda como otra secuencia. Poné el cursor adentro, donde querés el corte.">
        ✂ Cortar en la celda {cuttable ? cursor.cell + 1 : "del cursor"}
      </button>
      {before && (
        <button className="btn small" onClick={() => joinWith(clip, "start")} title="Queda una sola secuencia con la que tiene pegada antes">
          ⇤ Unir con la anterior
        </button>
      )}
      {after && (
        <button className="btn small" onClick={() => joinWith(clip, "end")} title="Queda una sola secuencia con la que tiene pegada después">
          Unir con la siguiente ⇥
        </button>
      )}
    </div>
  );
}
