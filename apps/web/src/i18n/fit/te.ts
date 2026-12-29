import type { FitMessages } from "./en";

/** Fit report messages (te). */
export const fitTe = {
  "tnav.demand.fit": "మోడల్ సరిపోలిక",
  "fit.title": "మోడల్ సరిపోలిక",
  "fit.intro":
    "పూర్తి సిమ్యులేషన్ పనిదిన ఎక్కింపులను గమనించిన వాటితో పోలుస్తుంది. 5 కంటే తక్కువ GEH మంచి సరిపోలిక; GEH గంటవారీ ప్రవాహాల కోసం కాబట్టి పనిదిన సంఖ్యలు {hours} గంటలకు పంచబడతాయి.",
  "fit.noRun": "పోల్చడానికి Sim Lab లో ప్రయాణికుల సంఖ్యతో పూర్తి సిమ్యులేషన్ నడపండి.",
  "fit.nothing": "ఇంకా ఏదీ గమనించలేదు. కింద ప్రతి స్టాప్ ఎక్కేవారిని రాయండి.",
  "fit.counts": "గమనించిన లెక్కలు",
  "fit.stations": "నమోదు చేసిన ఎక్కింపులు",
  "fit.col.set": "గమనికలు",
  "fit.col.compared": "పోల్చినవి",
  "fit.col.geh": "GEH 5 లోపు",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{total} లో {matched}",
  "fit.col.item": "లైన్ లేదా స్టాప్",
  "fit.col.observed": "గమనించినది",
  "fit.col.modelled": "మోడల్",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "లైన్",
  "fit.kind.stop": "స్టాప్",
  "fit.notInRun": "రన్‌లో లేదు",
  "fit.rows": "ప్రతి లెక్క ({n})",
  "fit.rowsTyped": "ప్రతి స్టాప్ ({n})",
  "fit.shares": "సాధన వాటాలు",
  "fit.col.mode": "సాధనం",
  "fit.mode.transit": "ప్రజా రవాణా",
  "fit.mode.car": "కారు",
  "fit.mode.walk": "నడక",
  "fit.mode.cycle": "సైకిల్",
  "fit.carKm": "సగటు కారు ప్రయాణం",
  "fit.typedHelp": "Sim Lab రన్‌లు ప్రతి స్టాప్‌కు రాసిన ఎక్కేవారికి క్యాలిబ్రేట్ అవుతాయి.",
  "fit.remove": "లెక్కలు తొలగించు",
  "fit.removeConfirm":
    "దిగుమతి చేసిన మొత్తం {count} గణనలను తీసివేయాలా? AI ఏజెంట్ మాత్రమే వాటిని మళ్లీ దిగుమతి చేయగలదు.",
} satisfies FitMessages;
