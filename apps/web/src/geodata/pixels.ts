/**
 * Purpose: RGBA pixels (north row first) as a PNG data URL, for a picture laid over the map (the noise bands,
 * the population grid). Output: the URL, or null where there is no canvas (tests) or nothing to draw.
 */
export function pixelsToDataUrl(pixels: Uint8Array, width: number, height: number): string | null {
  if (typeof document === "undefined" || width <= 0 || height <= 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return null;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  return canvas.toDataURL("image/png");
}
