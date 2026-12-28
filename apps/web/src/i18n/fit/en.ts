/**
 * English messages of the fit report section of the Tables tab (apps/web/src/features/fit, batch 8).
 * Merged into each language's dictionary; every language has its own file next to this one.
 */
export const fitEn = {
  "tnav.demand.fit": "Model fit",
  "fit.title": "Model fit",
  "fit.intro":
    "Compares the full simulation's weekday boardings with what was observed. A GEH under 5 is a good match; weekday figures are spread over {hours} hours for it, as GEH is meant for hourly flows.",
  "fit.noRun": "Run a full simulation with Ridership in Sim Lab to compare.",
  "fit.nothing": "Nothing observed yet. Upload observed counts or type boardings per stop below.",
  "fit.counts": "Observed counts",
  "fit.stations": "Typed boardings",
  "fit.col.set": "Observations",
  "fit.col.compared": "Compared",
  "fit.col.geh": "GEH under 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} of {total}",
  "fit.col.item": "Line or stop",
  "fit.col.observed": "Observed",
  "fit.col.modelled": "Modelled",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Line",
  "fit.kind.stop": "Stop",
  "fit.notInRun": "Not in run",
  "fit.rows": "Each count ({n})",
  "fit.rowsTyped": "Each stop ({n})",
  "fit.shares": "Mode shares",
  "fit.col.mode": "Mode",
  "fit.mode.transit": "Public transport",
  "fit.mode.car": "Car",
  "fit.mode.walk": "Walking",
  "fit.mode.cycle": "Cycling",
  "fit.carKm": "Mean car trip",
  "fit.upload": "Upload counts CSV",
  "fit.uploadHelp":
    "Columns kind (line or stop), id (an id or name) and weekday boardings. It replaces the counts saved before, and Sim Lab's runs calibrate to them.",
  "fit.remove": "Remove counts",
};

/** A language's fit report messages: every key of the English ones. */
export type FitMessages = Record<keyof typeof fitEn, string>;
