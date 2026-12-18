/**
 * CSV fields for the files people open in a spreadsheet (the assumptions report, the timetables, the noise
 * tables). Names, reasons and notes there are typed by project members, so a field is written the way OWASP advises
 * against formula injection: text that a spreadsheet would read as a formula gets a leading apostrophe.
 */

/**
 * Text a spreadsheet would run as a formula: one starting with =, +, @, a tab or a carriage return, or with a minus
 * sign that does not start a plain number ("-12.5" stays a number, "-1+2" or "-cmd" does not).
 */
const FORMULA = /^(?:[=+@\t\r]|-(?=[\s\S])(?!\d*\.?\d+(?:[eE][+-]?\d+)?$))/;

/** Purpose: text made safe to open in a spreadsheet: a formula gets a leading apostrophe, anything else is kept. */
export function notFormula(s: string): string {
  return FORMULA.test(s) ? `'${s}` : s;
}

/**
 * Purpose: one CSV field (RFC 4180): text made safe to open in a spreadsheet, then quoted when it holds a comma,
 * quote or line break. Numbers are written as given.
 */
export function csvText(s: string): string {
  const v = notFormula(s);
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
