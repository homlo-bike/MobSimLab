/**
 * Purpose: let browsers keep the built files whose names carry a hash of their contents (/assets/<name>-<hash>.js)
 * for a year without asking again: a new build gives a changed file a new name, and index.html, which names them,
 * is never kept. They were kept an hour, so a phone downloaded or re-checked the app's 2.3 MB every hour
 * (resource review, 23 Dec). Other files (icons, the manifest) keep the hour.
 */
export function cacheHashedAssets(
  res: { setHeader(name: string, value: string): unknown },
  path: string,
): void {
  if (/[\\/]assets[\\/][^\\/]+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/.test(path))
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
}

/** The paths the API serves itself; everything else that is a GET goes to the web app. */
const API_PATHS = ["/api/", "/mcp", "/oauth/", "/.well-known/"];

/**
 * Purpose: what a GET the built files did not answer gets: `next` for the API's paths, 404 for a missing built
 * file, and the web app's index.html for any other path (the app's own routes). A missing file under /assets/ is
 * one of an earlier build, asked for by a page opened before an update: answered with index.html, the browser
 * refused it as "'text/html' is not a valid JavaScript MIME type" (23 Dec 2026), which hid what had happened.
 * The page shows its reload notice either way.
 */
export function spaFallback(
  req: { method: string; path: string },
  res: { status(code: number): { end(): unknown }; sendFile(path: string): unknown },
  next: () => void,
  indexHtml: string,
): void {
  if (req.method !== "GET" || API_PATHS.some((p) => req.path.startsWith(p))) return next();
  if (req.path.startsWith("/assets/")) {
    res.status(404).end();
    return;
  }
  res.sendFile(indexHtml);
}
