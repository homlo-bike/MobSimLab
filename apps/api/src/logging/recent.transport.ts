import Transport from "winston-transport";
import { LOG_LINE, type LogLine } from "./logger";

/** Lines kept in memory for the message console; older ones drop off. */
export const RECENT_KEEP = 1000;

/** One kept line with its number, which counts up from 1 while the API runs. */
export interface RecentLine extends LogLine {
  seq: number;
}

/**
 * Purpose: keep the API's latest log lines in memory, so the web app's message console can show them (App
 * settings → Show logs). Takes every line the logger writes at its level; nothing is kept across a restart.
 */
export class RecentLogs extends Transport {
  private lines: RecentLine[] = [];
  private seq = 0;

  override log(info: Record<string | symbol, unknown>, next: () => void): void {
    const line = info[LOG_LINE] as LogLine | undefined;
    if (line) {
      this.lines.push({ ...line, seq: ++this.seq });
      if (this.lines.length > RECENT_KEEP) this.lines.splice(0, this.lines.length - RECENT_KEEP);
    }
    next();
  }

  /** Purpose: the number of the newest line (0 before the first). */
  latest(): number {
    return this.seq;
  }

  /**
   * Purpose: the kept lines after a number, oldest first.
   * Inputs: the number of the last line the caller has (absent: start from the newest `limit` lines), a test
   * that keeps a line, and the most lines to give (the newest of them).
   */
  after(seq: number | undefined, keep: (l: RecentLine) => boolean, limit: number): RecentLine[] {
    const from = seq === undefined ? this.lines : this.lines.filter((l) => l.seq > seq);
    const kept = from.filter(keep);
    return kept.length > limit ? kept.slice(kept.length - limit) : kept;
  }
}
