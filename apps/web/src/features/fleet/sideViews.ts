/**
 * Side views of catalogue vehicles (vehicles/_schematics/README.md): one SVG per vehicle, named after its
 * catalogue file, which is also its id in the app. Shapes with class `line-colour` (fill) and
 * `line-colour-stroke` (stroke) take the colour of the line the vehicle runs on. Own vehicles have none.
 */

/** Drawing URLs by vehicle id. */
const URLS: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("../../../../../vehicles/_schematics/*.svg", {
      query: "?url",
      import: "default",
      eager: true,
    }),
  ).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -".svg".length), url]),
);

const HEX = /^#[0-9a-f]{6}$/i;

/** Drawings fetched so far, by URL: each is fetched once however often its line's colour changes. */
const texts = new Map<string, Promise<string>>();

/** Purpose: the URL of a catalogue vehicle's side view, or null when it has none (or is an own vehicle). */
export function sideViewUrl(vehicleId: string | null | undefined): string | null {
  return (vehicleId && URLS[vehicleId]) || null;
}

/**
 * Purpose: a drawing's SVG text with its body in `colour` ("#rrggbb"); the drawing's own colours for any
 * other value. Pure, so it is tested without a browser fetch.
 */
export function recoloured(svg: string, colour: string): string {
  if (!HEX.test(colour)) return svg;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length) return svg;
  doc.querySelectorAll(".line-colour").forEach((el) => el.setAttribute("fill", colour));
  doc.querySelectorAll(".line-colour-stroke").forEach((el) => el.setAttribute("stroke", colour));
  return new XMLSerializer().serializeToString(doc);
}

/**
 * Purpose: an image URL of a vehicle's side view in a line's colour, or null when it has none. The result
 * is shown with <img>, so nothing in the file can run or reach the page.
 */
export async function sideViewImage(vehicleId: string, colour: string): Promise<string | null> {
  const url = sideViewUrl(vehicleId);
  if (!url) return null;
  if (!HEX.test(colour)) return url;
  let text = texts.get(url);
  if (!text) {
    text = fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))));
    texts.set(url, text);
    text.catch(() => texts.delete(url));
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(recoloured(await text, colour))}`;
}
