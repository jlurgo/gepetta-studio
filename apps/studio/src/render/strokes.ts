import type { AssetId, Stroke, StrokeTool } from "@gepetta/core";

/**
 * Drawing strokes, shared by the painting tools (drawn as the pointer moves)
 * and by every place that shows a picture with its strokes (drawn again from
 * what was kept). Points are in the picture's own pixels; the context's
 * transform takes them to the canvas.
 */

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type StrokePoint = [x: number, y: number, w: number, p: number];

/** Airbrush: soft round dabs instead of a hard line. */
export function isSoft(stroke: Pick<Stroke, "tool" | "brush">): boolean {
  return stroke.tool === "draw" && stroke.brush === "airbrush";
}

/** How a stroke's layer goes on the picture: erasing cuts it, tinting only colors what is there. */
export function strokeOperation(tool: StrokeTool): GlobalCompositeOperation {
  return tool === "erase" ? "destination-out" : tool === "tint" ? "source-atop" : "source-over";
}

/** A soft round dab (airbrush), denser with more pen pressure. */
function softDab(ctx: Ctx, color: string, [x, y, w, p]: StrokePoint) {
  const r = Math.max(1, w / 2);
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, `${color}00`);
  ctx.globalAlpha = 0.12 * p;
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

/** Points between two, close enough for dabs to make a continuous line. */
export function* along(a: StrokePoint, b: StrokePoint, spacing: number): Generator<StrokePoint> {
  const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(0.5, spacing)));
  for (let k = 1; k <= steps; k++) {
    const t = k / steps;
    yield [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
  }
}

/**
 * Draws a line stroke from point `from` on (0: from its start, with the dot a
 * click alone leaves), at full strength.
 */
export function drawLine(ctx: Ctx, stroke: Pick<Stroke, "tool" | "brush" | "color">, points: readonly StrokePoint[], from = 0) {
  const color = stroke.color ?? "#000000";
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineCap = ctx.lineJoin = "round";
  const soft = isSoft(stroke);
  if (from === 0 && points[0]) {
    const p = points[0];
    if (soft) softDab(ctx, color, p);
    else {
      ctx.beginPath();
      ctx.arc(p[0], p[1], p[2] / 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (let i = Math.max(1, from); i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (soft) for (const q of along(a, b, Math.min(a[2], b[2]) / 8)) softDab(ctx, color, q);
    else {
      ctx.lineWidth = (a[2] + b[2]) / 2;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** The typefaces a text can have: fonts every Mac and Windows computer has, so a film looks alike on both. */
export const TEXT_FONTS: Record<string, { label: string; css: string }> = {
  simple: { label: "Simple", css: "Arial, Helvetica, sans-serif" },
  redonda: { label: "Redonda", css: '"Arial Rounded MT Bold", "Trebuchet MS", Verdana, sans-serif' },
  clasica: { label: "Clásica", css: 'Georgia, "Times New Roman", serif' },
  maquina: { label: "Máquina de escribir", css: '"Courier New", Courier, monospace' },
  impacto: { label: "Impacto", css: 'Impact, "Arial Black", sans-serif' },
  historieta: { label: "Historieta", css: '"Comic Sans MS", "Chalkboard SE", "Comic Neue", cursive' },
  manuscrita: { label: "Manuscrita", css: '"Brush Script MT", "Segoe Script", "Snell Roundhand", cursive' },
};

type TextStroke = Pick<Stroke, "text" | "font" | "bold" | "italic" | "align" | "outline" | "color" | "points">;

const LINE_HEIGHT = 1.2;

function textFont(stroke: TextStroke, size: number): string {
  return `${stroke.italic ? "italic " : ""}${stroke.bold ? "bold " : ""}${size}px ${(TEXT_FONTS[stroke.font ?? "simple"] ?? TEXT_FONTS.simple!).css}`;
}

let measurer: OffscreenCanvasRenderingContext2D | null = null;

/** The box a text takes, in the picture's pixels (null: not a text, or one that says nothing). */
export function textBox(stroke: TextStroke): { x: number; y: number; width: number; height: number } | null {
  const at = stroke.points?.[0];
  if (!at || !stroke.text) return null;
  measurer ??= new OffscreenCanvas(1, 1).getContext("2d");
  if (!measurer) return null;
  const size = at[2];
  measurer.font = textFont(stroke, size);
  const lines = stroke.text.split("\n");
  const width = Math.max(1, ...lines.map((l) => measurer!.measureText(l).width));
  const x = stroke.align === "center" ? at[0] - width / 2 : stroke.align === "right" ? at[0] - width : at[0];
  return { x, y: at[1], width, height: lines.length * size * LINE_HEIGHT };
}

/**
 * Strokes that are one thing with a middle (a text, a rectangle, an ellipse):
 * turned, they turn about it (see Stroke.rotation), as lines turn point by point.
 */
export function isRigid(stroke: Pick<Stroke, "tool" | "shape">): boolean {
  return stroke.tool === "text" || (stroke.tool === "shape" && stroke.shape !== "line");
}

/** The box of a rigid stroke before it is turned, in the picture's pixels (a shape: with its line's width). */
export function rigidBox(stroke: Stroke): { x: number; y: number; width: number; height: number } | null {
  if (stroke.tool === "text") return textBox(stroke);
  const pts = stroke.points;
  if (!isRigid(stroke) || !pts?.length) return null;
  const [a, b] = [pts[0]!, pts[pts.length - 1]!];
  const r = a[2] / 2;
  return { x: Math.min(a[0], b[0]) - r, y: Math.min(a[1], b[1]) - r, width: Math.abs(b[0] - a[0]) + 2 * r, height: Math.abs(b[1] - a[1]) + 2 * r };
}

/** The middle a rigid stroke turns about (null: not one). */
export function strokeMiddle(stroke: Stroke): { x: number; y: number } | null {
  const box = rigidBox(stroke);
  return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
}

/** A point of the picture as a turned stroke has it: turned back about the stroke's middle. */
export function unturned(stroke: Stroke, x: number, y: number): { x: number; y: number } {
  const middle = stroke.rotation ? strokeMiddle(stroke) : null;
  if (!middle) return { x, y };
  const [c, s] = [Math.cos(-stroke.rotation!), Math.sin(-stroke.rotation!)];
  const [dx, dy] = [x - middle.x, y - middle.y];
  return { x: middle.x + dx * c - dy * s, y: middle.y + dx * s + dy * c };
}

/** A text from its point: line under line, outlined first when it has an outline. */
export function drawText(ctx: Ctx, stroke: TextStroke) {
  const at = stroke.points?.[0];
  if (!at || !stroke.text) return;
  const size = at[2];
  ctx.save();
  ctx.font = textFont(stroke, size);
  ctx.textBaseline = "top";
  ctx.textAlign = stroke.align ?? "left";
  ctx.fillStyle = stroke.color ?? "#000";
  ctx.lineJoin = "round";
  stroke.text.split("\n").forEach((line, i) => {
    const y = at[1] + i * size * LINE_HEIGHT + size * 0.1;
    if (stroke.outline && stroke.outline.width > 0) {
      ctx.strokeStyle = stroke.outline.color;
      ctx.lineWidth = size * stroke.outline.width * 2;
      ctx.strokeText(line, at[0], y);
    }
    ctx.fillText(line, at[0], y);
  });
  ctx.restore();
}

/** A shape between its two corners. */
export function drawShape(ctx: Ctx, stroke: Pick<Stroke, "shape" | "filled" | "color">, points: readonly StrokePoint[]) {
  const a = points[0];
  const b = points[points.length - 1];
  if (!a || !b) return;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = stroke.color ?? "#000000";
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.lineWidth = a[2];
  ctx.beginPath();
  if (stroke.shape === "box") ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  else if (stroke.shape === "ellipse") ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, Math.PI * 2);
  else {
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  if (stroke.filled && stroke.shape !== "line") ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws a whole stroke at full strength on a clear layer whose transform takes
 * picture pixels to the layer's. A fill or clone stroke is its kept image
 * (`layer`), stretched over its box of the picture; a fill takes its color again.
 */
export function drawStroke(ctx: Ctx, stroke: Stroke, picture: { width: number; height: number }, layer?: CanvasImageSource) {
  if (stroke.layer) {
    if (!layer) return;
    const b = stroke.box ?? { x: 0, y: 0, ...picture };
    ctx.drawImage(layer, b.x, b.y, b.width, b.height);
    if (stroke.tool === "fill" && stroke.color) {
      ctx.save();
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = stroke.color;
      ctx.fillRect(0, 0, picture.width, picture.height);
      ctx.restore();
    }
    return;
  }
  const points = stroke.points ?? [];
  const middle = stroke.rotation ? strokeMiddle(stroke) : null;
  if (middle) {
    ctx.save();
    ctx.translate(middle.x, middle.y);
    ctx.rotate(stroke.rotation!);
    ctx.translate(-middle.x, -middle.y);
  }
  if (stroke.tool === "text") drawText(ctx, stroke);
  else if (stroke.tool === "shape") drawShape(ctx, stroke, points);
  else drawLine(ctx, stroke, points);
  if (middle) ctx.restore();
}

/** The kept images fill and clone strokes need. */
export function layerAssets(strokes: readonly Stroke[]): AssetId[] {
  return strokes.flatMap((s) => (s.layer && !s.hidden ? [s.layer] : []));
}

/**
 * Lays strokes on a canvas already showing the picture (`scale`: canvas pixels
 * per picture pixel). Each stroke is drawn alone first, then laid at its
 * strength, so a see-through marker stays even where it crosses itself.
 */
export function composeStrokes(
  canvas: OffscreenCanvas,
  strokes: readonly Stroke[],
  picture: { width: number; height: number },
  layers: (asset: AssetId) => CanvasImageSource | undefined,
) {
  const ctx = canvas.getContext("2d")!;
  const scratch = new OffscreenCanvas(canvas.width, canvas.height);
  const sctx = scratch.getContext("2d")!;
  const sx = canvas.width / picture.width;
  const sy = canvas.height / picture.height;
  for (const stroke of strokes) {
    if (stroke.hidden) continue;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, scratch.width, scratch.height);
    sctx.setTransform(sx, 0, 0, sy, 0, 0);
    drawStroke(sctx, stroke, picture, stroke.layer ? layers(stroke.layer) : undefined);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = stroke.strength;
    ctx.globalCompositeOperation = strokeOperation(stroke.tool);
    ctx.drawImage(scratch, 0, 0);
    ctx.restore();
  }
}
