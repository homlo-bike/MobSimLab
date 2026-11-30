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
