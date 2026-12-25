/**
 * Draws a subtitle on a picture. The page's preview and the video worker both
 * call this, so what is shown is what is saved. LEAF MODULE.
 */

export interface CaptionStyle {
  /** Letter height as a share of the picture's height, 0.03–0.12. */
  size: number;
  position: "bottom" | "top";
  /** A dark box behind the words, or a dark edge around each letter. */
  backing: "outline" | "box";
  colour: string;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  size: 0.055,
  position: "bottom",
  backing: "outline",
  colour: "#ffffff",
};

export interface CaptionCue {
  /** Seconds of the source clip. */
  start: number;
  end: number;
  text: string;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Subtitle files mark up italics and position; a plain renderer drops both. */
export function plainCaption(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/\\N/g, "\n")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

/** Every caption showing at `seconds`, in file order. */
export function captionsAt(cues: readonly CaptionCue[], seconds: number): string {
  return cues
    .filter((c) => seconds >= c.start && seconds < c.end && c.text)
    .map((c) => c.text)
    .join("\n");
}

function wrap(ctx: Ctx, text: string, room: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    // Scripts written without spaces break between characters instead.
    const words = paragraph.includes(" ") ? paragraph.split(/\s+/) : [paragraph];
    for (const word of words) {
      const joined = line ? `${line} ${word}` : word;
      if (ctx.measureText(joined).width <= room) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const character of word) {
        if (line && ctx.measureText(line + character).width > room) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function drawCaption(
  ctx: Ctx,
  width: number,
  height: number,
  text: string,
  style: CaptionStyle,
): void {
  if (!text) return;
  const size = Math.max(10, height * style.size);
  ctx.save();
  ctx.font = `600 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  const lines = wrap(ctx, text, width * 0.9);
  const step = size * 1.3;
  const margin = height * 0.05;
  const top = style.position === "top" ? margin : height - margin - lines.length * step;
  lines.forEach((line, i) => {
    const y = top + (i + 0.5) * step;
    if (style.backing === "box") {
      const boxWidth = ctx.measureText(line).width + size * 0.6;
      ctx.fillStyle = "rgba(0,0,0,0.75)";
      ctx.fillRect((width - boxWidth) / 2, y - step / 2, boxWidth, step);
    } else {
      ctx.strokeStyle = "rgba(0,0,0,0.9)";
      ctx.lineWidth = size * 0.16;
      ctx.strokeText(line, width / 2, y);
    }
    ctx.fillStyle = style.colour;
    ctx.fillText(line, width / 2, y);
  });
  ctx.restore();
}
