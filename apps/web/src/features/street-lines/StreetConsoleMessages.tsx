import { useConsoleMessage } from "../../shell/messageConsole";

/**
 * Purpose: send what the street line tool shows while it holds (the hint for the tool, zoom in to load streets,
 * the engine starting or streets loading, streets that failed to load, an error) to the message console when it
 * changes.
 */
export function StreetConsoleMessages({
  source,
  hint,
  zoom,
  status,
  statusFailed,
  error,
}: {
  source: string;
  hint: string;
  zoom: string | null;
  status: string | null;
  statusFailed: boolean;
  error: string | null;
}) {
  useConsoleMessage("tool", source, hint);
  useConsoleMessage("suggestion", source, zoom);
  useConsoleMessage("system", source, statusFailed ? null : status);
  useConsoleMessage("error", source, statusFailed ? status : null);
  useConsoleMessage("error", source, error);
  return null;
}
