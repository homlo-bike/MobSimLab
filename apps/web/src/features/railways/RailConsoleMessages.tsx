import { useConsoleMessage } from "../../shell/messageConsole";

/**
 * Purpose: send what the railway tool shows while it holds (the hint for the tool, the engine starting, an error)
 * to the message console when it changes.
 */
export function RailConsoleMessages({
  source,
  hint,
  starting,
  error,
  streetNote,
}: {
  source: string;
  hint: string;
  starting: string | null;
  error: string | null;
  /** Why the streets around did not load, or where they are missing. */
  streetNote: string | null;
}) {
  useConsoleMessage("tool", source, hint);
  useConsoleMessage("system", source, starting);
  useConsoleMessage("error", source, error);
  useConsoleMessage("warning", source, streetNote);
  return null;
}
