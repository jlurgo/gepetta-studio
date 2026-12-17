import { type Stroke, composeTransforms } from "@gepetta/core";
import { useEffect, useRef, useState } from "react";
import { pictureMatrix } from "../render/frame";
import { TEXT_FONTS, textBox } from "../render/strokes";
import { useEditor } from "../state/editor";
import { removeStrokes, updateStrokes, useStrokePreview, useTextEdit } from "../state/strokes";

/**
 * Writing a text on the picture itself: a text box over the text being
 * written (see useTextEdit), its letters where the picture's are. What is
 * typed shows on the picture at once; it is kept on leaving the box (a click
 * elsewhere, or Esc), as one history step. A text left empty is taken out.
 */
export function TextOnStage({ filmRect }: { filmRect: React.RefObject<{ x: number; y: number; s: number } | null> }) {
  const at = useTextEdit((s) => s.at);
  const film = useEditor((s) => s.film);
  const clip = at && film ? film.clips[at.clip] : undefined;
  const stroke = clip?.strokes?.find((s) => s.id === at?.id && s.tool === "text");
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const kept = useRef(false);
  const id = stroke?.id;

  // A text to write: its words in the box, all picked when it is a new one (typing replaces them).
  useEffect(() => {
    if (!id || !stroke) return;
    kept.current = false;
    setText(stroke.text ?? "");
    const fresh = at?.fresh;
    // Once the box shows the words.
    const raf = requestAnimationFrame(() => {
      const el = box.current;
      if (!el) return;
      el.focus();
      if (fresh) el.select();
      else el.setSelectionRange(el.value.length, el.value.length);
    });
    return () => cancelAnimationFrame(raf);
    // Only when another text starts being written.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Gone (undone, its picture taken out): nothing to write on.
  useEffect(() => {
    if (at && !stroke) useTextEdit.setState({ at: null });
  }, [at, stroke]);

  if (!at || !film || !clip || !stroke || !filmRect.current) return null;
  const track = film.tracks.find((t) => t.id === clip.track);
  if (!track) return null;

  const shown: Stroke = { ...stroke, text: text || " " };
  const letters = textBox(shown);
  if (!letters) return null;
  // From the picture's pixels to the stage's: the picture in the film, the film on the stage.
  const m = pictureMatrix({ media: clip.media, transform: composeTransforms(track.transform, clip.transform), look: clip.look }, film.settings, clip.media);
  const r = filmRect.current;
  const scale = (Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1) * r.s;
  const middle = m.transformPoint(new DOMPoint(letters.x + letters.width / 2, letters.y + letters.height / 2));
  const size = stroke.points![0]![2] * scale;
  const width = letters.width * scale + size;
  const height = letters.height * scale;
  const turn = Math.atan2(m.b, m.a) + (stroke.rotation ?? 0);

  const preview = (next: string) => {
    setText(next);
    useStrokePreview.setState({ preview: { clip: clip.id, strokes: (clip.strokes ?? []).map((s) => (s.id === stroke.id ? { ...s, text: next || " " } : s)) } });
  };
  const keep = () => {
    if (kept.current) return;
    kept.current = true;
    useStrokePreview.setState({ preview: null });
    useTextEdit.setState({ at: null });
    const next = text.replace(/\s+$/, "");
    if (!next) removeStrokes(clip.id, [stroke.id]);
    else if (next !== stroke.text) updateStrokes(clip.id, [{ id: stroke.id, patch: { text: next } }], "Escribir el texto");
  };

  return (
    <textarea
      ref={box}
      className="text-on-stage"
      value={text}
      spellCheck={false}
      style={{
        left: r.x + middle.x * r.s - width / 2,
        top: r.y + middle.y * r.s - height / 2,
        width,
        height,
        fontSize: size,
        fontFamily: (TEXT_FONTS[stroke.font ?? "simple"] ?? TEXT_FONTS.simple!).css,
        fontWeight: stroke.bold ? "bold" : "normal",
        fontStyle: stroke.italic ? "italic" : "normal",
        textAlign: stroke.align ?? "left",
        // The box is half a letter wider on each side, so the caret shows at the ends.
        padding: `${size * 0.1}px ${size / 2}px 0`,
        transform: turn ? `rotate(${turn}rad)` : undefined,
      }}
      onChange={(e) => preview(e.target.value)}
      onBlur={keep}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") e.currentTarget.blur();
      }}
      // The stage's own gestures (picking, dragging) are not for the box.
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}
