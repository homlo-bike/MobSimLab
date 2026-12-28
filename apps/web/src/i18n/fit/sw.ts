import type { FitMessages } from "./en";

/** Fit report messages (sw). */
export const fitSw = {
  "tnav.demand.fit": "Ulinganifu wa modeli",
  "fit.title": "Ulinganifu wa modeli",
  "fit.intro":
    "Inalinganisha wanaopanda siku ya kazi katika uigaji kamili na waliozingatiwa. GEH chini ya 5 ni ulinganifu mzuri; takwimu za siku hugawanywa kwa saa {hours}, kwa kuwa GEH ni ya mtiririko wa kila saa.",
  "fit.noRun": "Endesha uigaji kamili wenye Abiria katika Sim Lab ili kulinganisha.",
  "fit.nothing":
    "Bado hakuna kilichozingatiwa. Pakia hesabu zilizozingatiwa au andika hapa chini wanaopanda kwa kila kituo.",
  "fit.counts": "Hesabu zilizozingatiwa",
  "fit.stations": "Wanaopanda walioandikwa",
  "fit.col.set": "Uchunguzi",
  "fit.col.compared": "Vilivyolinganishwa",
  "fit.col.geh": "GEH chini ya 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} kati ya {total}",
  "fit.col.item": "Njia au kituo",
  "fit.col.observed": "Iliyozingatiwa",
  "fit.col.modelled": "Modeli",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Njia",
  "fit.kind.stop": "Kituo",
  "fit.notInRun": "Haipo kwenye uendeshaji",
  "fit.rows": "Kila hesabu ({n})",
  "fit.rowsTyped": "Kila kituo ({n})",
  "fit.shares": "Mgawanyo wa njia",
  "fit.col.mode": "Njia ya usafiri",
  "fit.mode.transit": "Usafiri wa umma",
  "fit.mode.car": "Gari",
  "fit.mode.walk": "Kutembea",
  "fit.mode.cycle": "Baiskeli",
  "fit.carKm": "Wastani wa safari ya gari",
  "fit.upload": "Pakia hesabu CSV",
  "fit.uploadHelp":
    "Safu kind (line au stop), id (kitambulisho au jina) na wanaopanda siku ya kazi. Inachukua nafasi ya hesabu zilizohifadhiwa awali, na uendeshaji wa Sim Lab hujipima kwazo.",
  "fit.remove": "Ondoa hesabu",
} satisfies FitMessages;
