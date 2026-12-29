/**
 * The railway's findings in pieces, as check_railway gives them: the API pages the findings of one build of the
 * railway, which it keeps for a while, so each piece no longer builds the whole railway again (SYR-B1).
 */

/** How many findings check_railway gives when none were asked for in pieces. */
export const MAX_FINDINGS = 60;

/** What paging needs of a finding (apps/web/src/server/railEdit.ts `RailFinding`). */
export interface PagedFinding {
  severity: string;
  element: number | null;
  at: [number, number] | null;
}

/** Which of a railway's findings to give, and from where (check_railway's findings in pieces). */
export interface FindingsPage {
  /** Position of the first finding to give, in the order errors, warnings, information (default 0). */
  from?: number;
  /** How many to give (default MAX_FINDINGS). */
  count?: number;
  /** Only findings about these stations, tracks or switches. */
  elements?: number[];
  /** Only findings of these severities. */
  severity?: string[];
  /** Only findings within this box: [west, south, east, north] in degrees. */
  within?: [number, number, number, number];
}

/**
 * Purpose: the findings an agent asked for, from all of a railway's findings (errors first): those about the given
 * elements, of the given severities and within the box, from position `from`, `count` of them.
 * Output: the findings, how many match, and where the next piece starts (absent at the end).
 */
export function pageFindings<F extends PagedFinding>(
  all: readonly F[],
  p: FindingsPage,
): { findings: F[]; total: number; from: number; next_from?: number } {
  const elements = p.elements?.length ? new Set(p.elements) : null;
  const severity = p.severity?.length ? new Set(p.severity) : null;
  const box = p.within;
  const match = all.filter(
    (f) =>
      (!elements || (f.element !== null && elements.has(f.element))) &&
      (!severity || severity.has(f.severity)) &&
      (!box || (!!f.at && f.at[0] >= box[0] && f.at[1] >= box[1] && f.at[0] <= box[2] && f.at[1] <= box[3])),
  );
  const from = p.from ?? 0;
  const end = Math.min(match.length, from + (p.count ?? MAX_FINDINGS));
  return {
    findings: match.slice(from, end),
    total: match.length,
    from,
    ...(end < match.length ? { next_from: end } : {}),
  };
}
