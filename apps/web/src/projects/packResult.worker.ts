/// <reference lib="webworker" />
/**
 * Packs a saved result for the API (`resultToJson`, then gzip) away from the page: the project's kept answers are
 * up to 40 million characters, and packing them on the page held it for half a second or more a few seconds after
 * every edit of a large railway (Syria, 17 Dec). Each message is one result; the answer is the gzip bytes, or the
 * error.
 */
import { gzip, resultToJson } from "./results";

self.onmessage = (e: MessageEvent<{ id: number; value: unknown }>) => {
  const { id, value } = e.data;
  gzip(resultToJson(value)).then(
    (blob) => self.postMessage({ id, blob }),
    (err: unknown) => self.postMessage({ id, error: err instanceof Error ? err.message : String(err) }),
  );
};
