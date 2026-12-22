/**
 * The fallback side view: a simple drawing per vehicle type, built from the vehicle's own numbers, for catalogue
 * vehicles that have no hand-drawn view yet and for the project's own vehicles. It follows the drawing spec
 * (vehicles/_schematics/README.md: 1 unit = 1 mm, ground at the bottom edge, spec colours, `line-colour` on
 * the body, no text) so the app shows and recolours it like a hand-drawn one. It is a type sketch, not a
 * likeness: the hand-drawn views are what makes a vehicle recognisable.
 */
import type { OwnMode } from "./model";

/** What a fallback drawing is built from; null: the type's usual value. */
export interface SideViewFacts {
  mode: OwnMode;
  lengthM: number;
  heightM: number | null;
  floorMm: number | null;
  /** Cars or body sections. */
  cars: number | null;
  articulations: number | null;
  /** Passenger doors on one side, over the whole unit. */
  doorsPerSide: number | null;
  /** Axle positions from the front, m (road vehicles). */
  axlesM: number[] | null;
  /** Catalogue `energySource` value, such as "overhead-dc", "battery" or "diesel". */
  energy: string | null;
}

const ROAD = new Set<OwnMode>(["bus", "brt", "trolleybus", "intercity_bus"]);

const C = {
  body: "#e8eaed",
  stripe: "#5b6670",
  outline: "#1f2933",
  glass: "#1f2a36",
  door: "#3a4656",
  leaf: "#cfd4d9",
  sill: "#e8b400",
  gear: "#3a3a3a",
  wheel: "#1b1b1b",
  hub: "#8a8a8a",
  roof: "#9aa0a6",
  line: "#222222",
  bellows: "#444444",
};

const DEFAULT_HEIGHT_MM: Record<OwnMode, number> = {
  bus: 3200,
  brt: 3300,
  trolleybus: 3400,
  intercity_bus: 3700,
  tram: 3600,
  light_rail: 3600,
  metro: 3700,
  commuter_rail: 4000,
  regional_rail: 4000,
  long_distance_rail: 4000,
  high_speed_rail: 3900,
};

const DEFAULT_FLOOR_MM: Record<OwnMode, number> = {
  bus: 330,
  brt: 330,
  trolleybus: 340,
  intercity_bus: 1100,
  tram: 350,
  light_rail: 350,
  metro: 1100,
  commuter_rail: 1100,
  regional_rail: 760,
  long_distance_rail: 1200,
  high_speed_rail: 1250,
};

const r = (n: number) => Math.round(n);

/** A rectangle; `cls` marks the body colour the app replaces with the line's. */
function rect(x: number, y: number, w: number, h: number, fill: string, extra = ""): string {
  return `<rect x="${r(x)}" y="${r(y)}" width="${r(Math.max(0, w))}" height="${r(Math.max(0, h))}" fill="${fill}"${extra}/>`;
}

function wheel(cx: number, ground: number, radius: number): string {
  return (
    `<circle cx="${r(cx)}" cy="${r(ground - radius)}" r="${r(radius - 15)}" fill="${C.wheel}" stroke="${C.hub}" stroke-width="30"/>` +
    `<circle cx="${r(cx)}" cy="${r(ground - radius)}" r="${r(radius * 0.4)}" fill="${C.hub}"/>`
  );
}

/** A passenger door from the floor up, `x` its left edge; `double` doors get a centre line. */
function door(x: number, floorY: number, w: number, h: number, double: boolean): string {
  const leaves = double ? [x, x + w / 2] : [x];
  const lw = double ? w / 2 : w;
  return (
    rect(x, floorY - h, w, h, C.door) +
    leaves
      .map((lx) =>
        rect(lx + 40, floorY - h + 40, lw - 80, h - 80, "none", ` stroke="${C.leaf}" stroke-width="40"`),
      )
      .join("") +
    (double
      ? `<line x1="${r(x + w / 2)}" x2="${r(x + w / 2)}" y1="${r(floorY - h)}" y2="${r(floorY)}" stroke="#111111" stroke-width="25"/>`
      : "") +
    rect(x - 60, floorY - 20, w + 120, 40, C.sill)
  );
}

/** Spread `n` items of width `w` evenly over [a, b], at least `gap` apart from the ends. */
function spread(n: number, a: number, b: number, w: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [(a + b) / 2 - w / 2];
  const step = (b - a - w) / (n - 1);
  return Array.from({ length: n }, (_, i) => a + i * step);
}

/** Split `total` over `parts` as evenly as whole numbers allow, the extra ones first. */
function share(total: number, parts: number): number[] {
  return Array.from({ length: parts }, (_, i) => Math.floor(total / parts) + (i < total % parts ? 1 : 0));
}

function roadVehicle(f: SideViewFacts, L: number, H: number): string {
  const floor = f.floorMm ?? DEFAULT_FLOOR_MM[f.mode];
  const coach = f.mode === "intercity_bus";
  const doubleDeck = H >= 4000;
  const joint = 600;
  // No more sections than the length holds at 3 m each, so the shapes cannot turn inside out.
  const sections = Math.max(
    1,
    Math.min((f.articulations ?? 0) + 1, Math.floor((L + joint) / (3000 + joint))),
  );
  const secL = (L - joint * (sections - 1)) / sections;
  const ground = H;
  const bodyBottom = ground - (coach ? 450 : 280);
  const top = H - (f.energy === "battery" || f.energy === "hydrogen" || f.energy === "cng" ? 250 : 120);
  const roofY = ground - top;
  const wr = coach ? 540 : 500;
  const out: string[] = [];
  // Drawn facing right (front at the right edge), from the door side of a right-hand-traffic vehicle.
  for (let i = 0; i < sections; i++) {
    const x0 = i * (secL + joint);
    const x1 = x0 + secL;
    const front = i === sections - 1;
    const rear = i === 0;
    const rr = 250;
    const path =
      `M${r(x0)},${r(bodyBottom)} L${r(x0)},${r(roofY + (rear ? rr : 0))}` +
      (rear ? ` Q${r(x0)},${r(roofY)} ${r(x0 + rr)},${r(roofY)}` : "") +
      ` L${r(x1 - (front ? 400 : 0))},${r(roofY)}` +
      (front ? ` Q${r(x1)},${r(roofY)} ${r(x1)},${r(roofY + 500)}` : "") +
      ` L${r(x1)},${r(bodyBottom)} Z`;
    out.push(
      `<path d="${path}" class="line-colour" fill="${C.body}" stroke="${C.outline}" stroke-width="30"/>`,
    );
    out.push(rect(x0, bodyBottom - 380, secL, 160, C.stripe));
    // Windows: one band, or two on a double-decker; a coach's sit higher.
    const bandTop = doubleDeck ? roofY + 350 : roofY + 350;
    const bandBottom = doubleDeck
      ? roofY + (H - 400) / 2 - 150
      : ground - (coach ? floor + 900 : floor + 800);
    const wx0 = x0 + (rear ? 250 : 150);
    const wx1 = x1 - (front ? 1100 : 150);
    out.push(rect(wx0, bandTop, wx1 - wx0, bandBottom - bandTop, C.glass, ' rx="100"'));
    if (doubleDeck) {
      const lowTop = roofY + (H - 400) / 2 + 150;
      out.push(rect(wx0, lowTop, wx1 - wx0, ground - floor - 800 - lowTop, C.glass, ' rx="100"'));
    }
    const bays = Math.max(1, Math.round((wx1 - wx0) / 1400));
    for (let k = 1; k < bays; k++) {
      const x = wx0 + ((wx1 - wx0) * k) / bays;
      out.push(
        `<line x1="${r(x)}" x2="${r(x)}" y1="${r(bandTop)}" y2="${r(ground - floor - 800)}" class="line-colour-stroke" stroke="${C.body}" stroke-width="80"/>`,
      );
    }
    if (front) {
      // Windscreen, raked a little.
      out.push(
        `<path d="M${r(x1 - 950)},${r(roofY + 250)} L${r(x1 - 120)},${r(roofY + 250)} Q${r(x1 - 20)},${r(roofY + 300)} ${r(x1 - 20)},${r(roofY + 700)} L${r(x1 - 20)},${r(ground - floor - 600)} L${r(x1 - 950)},${r(ground - floor - 600)} Z" fill="${C.glass}"/>`,
      );
    }
  }
  for (let j = 1; j < sections; j++) {
    const x = j * (secL + joint) - joint;
    out.push(rect(x, roofY + 150, joint, bodyBottom - roofY - 150, C.bellows));
  }
  // Doors: the coach's at the front (and the middle), a city bus's spread from front to rear.
  const doors =
    f.doorsPerSide ?? (coach ? (L > 13 ? 2 : 1) : sections === 1 ? (L < 9 ? 2 : 3) : sections + 2);
  const doorH = Math.min(2100, top - floor - 400);
  const dw = coach ? 900 : 1200;
  const xs = coach
    ? [L - 2200 - dw, ...(doors > 1 ? [L / 2 - dw / 2] : [])].slice(0, doors)
    : spread(doors, 1200, L - 1100, dw).reverse();
  for (const x of xs) out.push(door(x, ground - floor, dw, doorH, !coach && x < L - 2000));
  // Axles: the given positions from the front, or the usual ones.
  const axles = f.axlesM?.length
    ? f.axlesM.map((a) => L - a * 1000)
    : sections === 1
      ? coach && L > 13
        ? [L - 2700, 3900, 2500]
        : [L - 2600, Math.max(2600, L * 0.27)]
      : [
          L - 2600,
          ...Array.from({ length: sections - 1 }, (_, i) => (i + 1) * (secL + joint) - joint - 800),
          2700,
        ];
  for (const ax of axles) {
    out.push(rect(ax - wr - 120, bodyBottom - wr - 200, 2 * wr + 240, 200, C.gear, ' rx="200"'));
    out.push(wheel(ax, ground, wr));
  }
  // Roof: trolley poles, or packs for batteries, gas and hydrogen.
  if (f.mode === "trolleybus") {
    out.push(rect(L - 5200, roofY - 60, 1600, 60, C.roof));
    out.push(
      `<path d="M${r(L - 4400)},${r(roofY - 40)} L${r(Math.max(300, L - 9800))},${r(roofY - 40)}" stroke="${C.line}" stroke-width="50"/>`,
    );
  } else if (top === H - 250) {
    out.push(rect(L * 0.3, roofY - 230, L * 0.4, 230, C.roof, ` rx="80" stroke="#555555" stroke-width="20"`));
  }
  return out.join("");
}

function railVehicle(f: SideViewFacts, L: number, H: number): string {
  const floor = f.floorMm ?? DEFAULT_FLOOR_MM[f.mode];
  const urban = f.mode === "tram" || f.mode === "light_rail";
  const gap = urban ? 400 : 700;
  // No more cars than the length holds at 2 m each, so the shapes cannot turn inside out.
  const cars = Math.max(
    1,
    Math.min(
      f.cars ?? (urban ? 3 : f.mode === "metro" ? 6 : f.mode === "high_speed_rail" ? 8 : 4),
      Math.floor((L + gap) / (2000 + gap)),
    ),
  );
  const carL = (L - gap * (cars - 1)) / cars;
  const ground = H;
  const roofH = urban ? H - 250 : H - 350;
  const roofY = ground - roofH;
  const wr = urban ? 300 : 450;
  const bodyBottom = urban ? ground - 250 : ground - wr * 2 - 250;
  const nose = f.mode === "high_speed_rail" ? Math.min(9000, carL * 0.4) : urban ? 700 : 1200;
  const electric = !!f.energy && f.energy.startsWith("overhead");
  const dual = f.energy === "dual";
  const thirdRail = f.energy === "third-rail";
  const diesel = !!f.energy && ["diesel", "diesel-hybrid", "hvo", "cng", "hydrogen"].includes(f.energy);
  const defaultDoors =
    f.mode === "metro"
      ? cars * 3
      : f.mode === "commuter_rail"
        ? cars * 2
        : urban
          ? cars * 2
          : f.mode === "regional_rail"
            ? cars * 2
            : cars;
  const perCar = share(f.doorsPerSide ?? defaultDoors, cars);
  const doubleDoors = urban || f.mode === "metro" || f.mode === "commuter_rail";
  const dw = doubleDoors ? 1300 : 900;
  const doorH = Math.min(2000, roofH - floor - 350);
  const out: string[] = [];
  for (let i = 0; i < cars; i++) {
    const x0 = i * (carL + gap);
    const x1 = x0 + carL;
    const cabA = i === 0;
    const cabB = i === cars - 1;
    const n0 = cabA ? nose : 0;
    const n1 = cabB ? nose : 0;
    const p = [
      `M${r(x0 + (cabA ? 200 : 0))},${r(bodyBottom)}`,
      cabA
        ? `L${r(x0)},${r(bodyBottom - 600)} C${r(x0 + n0 * 0.15)},${r(roofY + roofH * 0.35)} ${r(x0 + n0 * 0.55)},${r(roofY)} ${r(x0 + n0)},${r(roofY)}`
        : `L${r(x0)},${r(roofY + 150)} L${r(x0 + 150)},${r(roofY)}`,
      `L${r(x1 - (cabB ? n1 : 150))},${r(roofY)}`,
      cabB
        ? `C${r(x1 - n1 * 0.55)},${r(roofY)} ${r(x1 - n1 * 0.15)},${r(roofY + roofH * 0.35)} ${r(x1)},${r(bodyBottom - 600)} L${r(x1 - 200)},${r(bodyBottom)}`
        : `L${r(x1)},${r(roofY + 150)} L${r(x1)},${r(bodyBottom)}`,
      "Z",
    ].join(" ");
    out.push(`<path d="${p}" class="line-colour" fill="${C.body}" stroke="${C.outline}" stroke-width="30"/>`);
    out.push(rect(x0 + n0 * 0.6, bodyBottom - 420, carL - (n0 + n1) * 0.6, 160, C.stripe));
    const bandTop = ground - floor - 1950;
    const bandBottom = ground - floor - 850;
    const wx0 = x0 + n0 + 300;
    const wx1 = x1 - n1 - 300;
    out.push(
      rect(
        wx0,
        Math.max(roofY + 250, bandTop),
        wx1 - wx0,
        bandBottom - Math.max(roofY + 250, bandTop),
        C.glass,
        ' rx="100"',
      ),
    );
    const bays = Math.max(1, Math.round((wx1 - wx0) / 1600));
    for (let k = 1; k < bays; k++) {
      const x = wx0 + ((wx1 - wx0) * k) / bays;
      out.push(
        `<line x1="${r(x)}" x2="${r(x)}" y1="${r(Math.max(roofY + 250, bandTop))}" y2="${r(bandBottom)}" class="line-colour-stroke" stroke="${C.body}" stroke-width="90"/>`,
      );
    }
    // Windscreens.
    if (cabA)
      out.push(
        `<path d="M${r(x0 + 80)},${r(bodyBottom - 700)} C${r(x0 + n0 * 0.2)},${r(roofY + roofH * 0.4)} ${r(x0 + n0 * 0.5)},${r(roofY + 120)} ${r(x0 + n0 * 0.85)},${r(roofY + 120)} L${r(x0 + n0 * 0.85)},${r(bandBottom)} Z" fill="${C.glass}"/>`,
      );
    if (cabB)
      out.push(
        `<path d="M${r(x1 - 80)},${r(bodyBottom - 700)} C${r(x1 - n1 * 0.2)},${r(roofY + roofH * 0.4)} ${r(x1 - n1 * 0.5)},${r(roofY + 120)} ${r(x1 - n1 * 0.85)},${r(roofY + 120)} L${r(x1 - n1 * 0.85)},${r(bandBottom)} Z" fill="${C.glass}"/>`,
      );
    // Doors: urban vehicles spread them along the car; main-line coaches have them near the ends.
    const n = perCar[i] ?? 0;
    const xs =
      urban || f.mode === "metro" || f.mode === "commuter_rail"
        ? spread(n, x0 + n0 + 900, x1 - n1 - 900, dw)
        : n === 1
          ? [cabA ? x1 - 1600 - dw : x0 + 1600]
          : spread(n, x0 + n0 + 1300, x1 - n1 - 1300, dw);
    for (const x of xs) out.push(door(x, ground - floor, dw, doorH, doubleDoors));
    // Running gear: a bogie under each end of a car, or one under each joint of a tram.
    const bogies = urban
      ? [
          ...(cabA ? [x0 + carL * 0.3] : []),
          ...(cabB ? [x1 - carL * 0.3] : []),
          ...(i < cars - 1 ? [x1 + gap / 2] : []),
        ]
      : [x0 + Math.max(n0 * 0.6, carL * 0.13), x1 - Math.max(n1 * 0.6, carL * 0.13)];
    const wb = urban ? 1800 : 2500;
    for (const b of bogies) {
      out.push(
        rect(
          b - wb / 2 - 450,
          ground - wr * 2 - 120,
          wb + 900,
          wr + 40,
          C.gear,
          ` stroke="${C.hub}" stroke-width="25"`,
        ),
      );
      out.push(wheel(b - wb / 2, ground, wr) + wheel(b + wb / 2, ground, wr));
      if (thirdRail) out.push(rect(b - 300, ground - 150, 600, 90, "#c77700"));
    }
  }
  for (let j = 1; j < cars; j++) {
    const x = j * (carL + gap) - gap;
    out.push(rect(x, roofY + 200, gap, bodyBottom - roofY - 400, C.bellows));
  }
  // Roof: a lowered pantograph for overhead supply (two on long trains); an exhaust for diesel.
  const pantoCars = electric || dual ? (cars >= 8 ? [1, cars - 2] : [Math.floor(cars / 2)]) : [];
  for (const c of pantoCars) {
    const px = c * (carL + gap) + carL / 2;
    out.push(rect(px - 700, roofY - 140, 1400, 140, C.roof));
    out.push(
      `<path d="M${r(px - 600)},${r(roofY - 140)} L${r(px + 400)},${r(roofY - 210)} L${r(px)},${r(roofY - 230)}" stroke="${C.line}" stroke-width="50" fill="none"/>`,
    );
    out.push(
      `<line x1="${r(px - 200)}" x2="${r(px + 200)}" y1="${r(roofY - 220)}" y2="${r(roofY - 220)}" stroke="${C.line}" stroke-width="50"/>`,
    );
  }
  if (diesel || dual) {
    for (let i = 0; i < cars; i++) {
      const x = i * (carL + gap) + carL * 0.7;
      out.push(rect(x, roofY - 200, 250, 200, C.line));
    }
  }
  return out.join("");
}

/** Purpose: the fallback side view of a vehicle as SVG text, to the drawing spec. */
export function fallbackSideView(f: SideViewFacts): string {
  const L = r(Math.max(1, f.lengthM) * 1000);
  const H = r(f.heightM && f.heightM > 1 ? f.heightM * 1000 : DEFAULT_HEIGHT_MM[f.mode]);
  const body = ROAD.has(f.mode) ? roadVehicle(f, L, H) : railVehicle(f, L, H);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${L} ${H}">${body}</svg>`;
}
