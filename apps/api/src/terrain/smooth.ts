/**
 * Smoothing of ground heights along a line, as the rail profile does it (crates/rail-design/src/terrain.rs,
 * `smooth`): GLO-30 measures the top of buildings and trees, so a street or track beside a tall building takes a
 * false hump. A running median over the window takes the hump out, and a local straight-line fit over the window
 * then evens the steps the median leaves. Both keep a uniform slope as it is, also at the ends.
 */

/** Window the road run's street heights are smoothed over, m: the rail profile's default (`terrain.smoothing_window_m`). */
export const ROAD_SMOOTHING_WINDOW_M = 100;
/** Spacing of the heights sampled along a street for smoothing, m: the rail profile's (`PROFILE_STEP_M`). */
export const ROAD_PROFILE_STEP_M = 10;

/** Purpose: the first index of the sorted `s` at or above `x`. */
function lowerBound(s: readonly number[], x: number): number {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Purpose: the first index of the sorted `s` above `x`. */
function upperBound(s: readonly number[], x: number): number {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid]! <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Purpose: smooth a ground series over a window: a running median over a window kept symmetric (narrower near the
 * ends), then a local straight-line fit over the window (cut at the ends), as the rail profile does.
 * Inputs: distances along the line (ascending, m), the heights there, the window (m).
 * Output: the smoothed heights, one per input.
 */
export function smoothGround(s: readonly number[], v: readonly number[], window: number): number[] {
  const n = s.length;
  if (n === 0) return [];
  const half = window / 2;
  const first = s[0]!;
  const last = s[n - 1]!;
  const within = (i: number, r: number): [number, number] => {
    const a = lowerBound(s, s[i]! - r - 1e-9);
    const b = upperBound(s, s[i]! + r + 1e-9);
    return [a, Math.max(b, i + 1)];
  };
  const med = s.map((x, i) => {
    const r = Math.min(half, x - first, last - x);
    const [a, b] = within(i, r);
    const w = v.slice(a, b).sort((p, q) => p - q);
    const k = w.length;
    return k % 2 === 1 ? w[k >> 1]! : (w[k / 2 - 1]! + w[k / 2]!) / 2;
  });
  return s.map((x, i) => {
    const [a, b] = within(i, half);
    const k = b - a;
    let mx = 0;
    let my = 0;
    for (let j = a; j < b; j++) {
      mx += s[j]!;
      my += med[j]!;
    }
    mx /= k;
    my /= k;
    let sxx = 0;
    let sxy = 0;
    for (let j = a; j < b; j++) {
      sxx += (s[j]! - mx) ** 2;
      sxy += (s[j]! - mx) * (med[j]! - my);
    }
    const slope = sxx > 1e-9 ? sxy / sxx : 0;
    return my + slope * (x - mx);
  });
}

/**
 * Purpose: fill the gaps of a height series (no data: sea, voids) by straight lines between the known heights,
 * held level beyond the first and last, as the rail profile does. Output: the filled series, or null when no
 * height is known.
 */
export function fillGaps(s: readonly number[], v: ReadonlyArray<number | null>): number[] | null {
  const ks: number[] = [];
  const kv: number[] = [];
  v.forEach((z, i) => {
    if (z !== null && Number.isFinite(z)) {
      ks.push(s[i]!);
      kv.push(z);
    }
  });
  if (!ks.length) return null;
  return s.map((x) => {
    if (x <= ks[0]!) return kv[0]!;
    if (x >= ks[ks.length - 1]!) return kv[kv.length - 1]!;
    const j = upperBound(ks, x);
    const [x0, x1, z0, z1] = [ks[j - 1]!, ks[j]!, kv[j - 1]!, kv[j]!];
    return x1 > x0 ? z0 + ((z1 - z0) * (x - x0)) / (x1 - x0) : z0;
  });
}
