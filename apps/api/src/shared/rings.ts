/** Ring geometry on longitudes and latitudes, used for project areas by the API and the web app (README.md). */

export type LonLat = [number, number];

const R_KM = 6371.0088;
const RAD = Math.PI / 180;

/** Purpose: the area a ring encloses, km² (spherical excess on a sphere of the mean Earth radius). */
export function ringAreaKm2(ring: readonly LonLat[]): number {
  let sum = 0;
  for (let i = 0; i + 1 < ring.length; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[i + 1]!;
    sum += (x2 - x1) * RAD * (2 + Math.sin(y1 * RAD) + Math.sin(y2 * RAD));
  }
  return Math.abs((sum * R_KM * R_KM) / 2);
}

/** Purpose: whether a point lies inside a ring (even-odd rule). */
export function pointInRing([x, y]: LonLat, ring: readonly LonLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Purpose: the area some rings cover together, km²: where rings overlap, the ground is counted once (the sum
 * of the rings' areas counts it again for each).
 * Method: the rings' areas minus their overlap. The overlap is measured on horizontal lines across the rings,
 * in longitude and the sine of latitude (where `ringAreaKm2` takes a ring's sides as straight, and equal areas
 * are equal): on each line, the length the rings cover one by one minus the length they cover together.
 * Rings that do not overlap give exactly the sum of their areas.
 */
export function ringsAreaKm2(rings: readonly (readonly LonLat[])[]): number {
  const sum = rings.reduce((s, r) => s + ringAreaKm2(r), 0);
  if (rings.length < 2) return sum;
  const pts = rings.map((r) => r.map(([x, y]) => [x * RAD, Math.sin(y * RAD)] as const));
  const sides = pts.reduce((n, r) => n + r.length, 0);
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of pts)
    for (const [, v] of r) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  if (!(hi > lo)) return sum;
  // More lines for few sides, fewer for many, so the work stays bounded.
  const lines = Math.max(200, Math.min(4000, Math.round(4e6 / Math.max(1, sides))));
  const step = (hi - lo) / lines;
  let twice = 0;
  for (let i = 0; i < lines; i++) {
    const v = lo + (i + 0.5) * step;
    // Where each ring is crossed on this line: inside between the 1st and 2nd crossing, the 3rd and 4th…
    const spans: [number, number][] = [];
    for (const r of pts) {
      const xs: number[] = [];
      for (let k = 0; k + 1 < r.length; k++) {
        const [x1, v1] = r[k]!;
        const [x2, v2] = r[k + 1]!;
        if (v1 > v !== v2 > v) xs.push(x1 + ((x2 - x1) * (v - v1)) / (v2 - v1));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) spans.push([xs[k]!, xs[k + 1]!]);
    }
    if (spans.length < 2) continue;
    spans.sort((a, b) => a[0] - b[0]);
    let each = 0;
    let together = 0;
    let end = -Infinity;
    for (const [a, b] of spans) {
      each += b - a;
      if (b > end) {
        together += b - Math.max(a, end);
        end = b;
      }
    }
    twice += each - together;
  }
  return Math.max(0, sum - twice * step * R_KM * R_KM);
}
