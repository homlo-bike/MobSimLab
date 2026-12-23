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
