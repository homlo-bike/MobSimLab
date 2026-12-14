/** The planner's logo on the network map: read from an image file and made small enough to save with the project. */
import { LOGO_H, LOGO_W } from "./common";

/**
 * Purpose: a logo from an image file: scaled to fit `LOGO_W` × `LOGO_H` px of the drawing, kept at twice that
 * resolution as a PNG data URL. Rejects when the file is not an image the browser can read.
 */
export async function readLogo(file: Blob): Promise<{ src: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(LOGO_W / img.naturalWidth, LOGO_H / img.naturalHeight);
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    const canvas = document.createElement("canvas");
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(img, 0, 0, w * 2, h * 2);
    return { src: canvas.toDataURL("image/png"), w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}
