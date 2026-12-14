import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (te). */
export const workspaceUiTe = {
  "checks.menu": "తనిఖీలు",
  "checks.menuCount": "తనిఖీలు: {errors} లోపాలు, {warnings} హెచ్చరికలు",
  "checks.title": "అన్ని మోడ్‌ల తనిఖీలు",
  "checks.none":
    "ఇంకా తనిఖీ చేయడానికి ఏమీ లేదు. ఒక లైన్, రైల్వే లేదా డిపో గీయండి, దాని తనిఖీలు ఇక్కడ కనిపిస్తాయి.",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "చివరిసారి తెరిచినప్పటిలా",
  "checks.ruleDetail": "నియమం: {rule} · {cite}",
  "checkRule.stop_spacing": "స్టాప్‌ల మధ్య దూరం",
  "checkRule.stop_near_junction": "కూడలికి ముందే ఉన్న స్టాప్",
  "checks.customGroup": "మీ సొంత నియమాలు",
  "checks.customMin": "{rule}: {what} {value}, కనిష్ఠం {limit} కంటే తక్కువ.",
  "checks.customMax": "{rule}: {what} {value}, గరిష్ఠం {limit} కంటే ఎక్కువ.",
  "checkRule.brt_corridor": "BRT కారిడార్ అమరిక",
  "checks.brtSide":
    "{line}: బస్‌వే కర్బ్‌ల వెంట వెళ్తుంది, అక్కడ మలుపు తిరిగే, నిలిపిన వాహనాలు, డెలివరీలు అడ్డుపడతాయి. BRT Standard రోడ్డు మధ్యలో ఉన్న బస్‌వేకు అత్యధిక మార్కులు ఇస్తుంది.",
  "checks.brtNoPassing":
    "{line}: స్టేషన్లకు దాటే లేన్ లేదు, కాబట్టి ప్లాట్‌ఫామ్ వద్ద ఉన్న బస్సు వెనుక బస్సులను ఆపుతుంది, ఎక్స్‌ప్రెస్ సేవలు దాటలేవు. BRT Standard స్టేషన్ల వద్ద దాటే లేన్లను సిఫార్సు చేస్తుంది.",
  "checkRule.stop_length": "లోడింగ్ ప్రాంతాలకు స్టాప్ పొడవు",
  "checkRule.step_free_stops": "స్టాప్‌ల వద్ద మెట్టు లేకుండా ఎక్కడం",
  "checks.stopShort":
    "{line}: స్టాప్ {stop} పొడవు {length}, కానీ {vehicle} వాహనాల {areas} లోడింగ్ ప్రాంతాలకు {need} కావాలి. బస్సులు స్టాప్ వెనుక లేన్‌లో వరుసగా నిలుస్తాయి.",
  "checks.stopStepUp":
    "{line}: స్టాప్ {stop}: కర్బ్ ఎత్తు {kerb}, వాహన నేల {floor}, పైకి మెట్టు {step}, {limit} కంటే ఎక్కువ. మెట్టు లేకుండా ఎక్కడానికి కర్బ్‌ను ఎత్తండి.",
  "checks.stopStepDown":
    "{line}: స్టాప్ {stop}: కర్బ్ ఎత్తు {kerb}, వాహన నేల {floor} కంటే {step} పైన, {limit} కంటే ఎక్కువ. కర్బ్‌ను తగ్గించండి, లేకపోతే తలుపులు దానిపై తెరుచుకోవు.",
  "checkRule.platform_width": "ప్లాట్‌ఫామ్ వెడల్పు",
  "checkRule.platform_alignment": "వంపు లేదా వాలుపై ప్లాట్‌ఫామ్‌లు",
  "checks.platformWidthSide":
    "{mode}: పక్క ప్లాట్‌ఫామ్‌ల వెడల్పు {width}, కనీసం {min} కంటే తక్కువ ({stations}). వేచి ఉన్నవారు అంచు వద్ద ప్రమాద ప్రాంతంలో గుమికూడతారు. డిజైన్ నియమాల్లో వెడల్పు పెంచండి.",
  "checks.platformWidthIsland":
    "{mode}: ఐలాండ్ ప్లాట్‌ఫామ్‌ల వెడల్పు {width}, కనీసం {min} కంటే తక్కువ ({stations}). వేచి ఉన్నవారు అంచుల వద్ద ప్రమాద ప్రాంతాల్లో గుమికూడతారు. డిజైన్ నియమాల్లో వెడల్పు పెంచండి.",
  "checkRule.transfer_walk": "మార్పు కోసం నడక",
  "checks.transferWalk":
    "{a} మరియు {b} ఒకదానినొకటి దాటుతాయి, కానీ వాటి దగ్గరి స్టాప్‌లు {from} మరియు {to} {distance} దూరంలో ఉన్నాయి, {limit} కంటే ఎక్కువ: లైన్ మారేవారు చాలా నడవాలి. దాటే చోట దగ్గర ప్రతి లైన్‌కు ఒక స్టాప్ పెట్టండి.",
  "checks.spacingShort":
    "{line}: స్టాప్‌లు {from}, {to} మధ్య {distance} దూరం ఉంది, ఇది కనిష్ఠ దూరం {limit} కంటే తక్కువ.",
  "checks.spacingLong":
    "{line}: స్టాప్‌లు {from}, {to} మధ్య {distance} దూరం ఉంది, ఇది గరిష్ఠ దూరం {limit} కంటే ఎక్కువ.",
  "checkRule.curve_radius": "వంపు వ్యాసార్ధం",
  "checkRule.gradient": "గరిష్ఠ వాలు",
  "checkRule.platform_length": "పొడవైన రైలుకు ప్లాట్‌ఫాం పొడవు",
  "checkRule.track_clearance": "పట్టాల మధ్య దూరం",
  "checkRule.switch_placement": "నేరుగా, సమతలంగా ఉన్న పట్టాపై పాయింట్లు",
  "checkRule.signal_spacing": "సిగ్నళ్ల మధ్య దూరం మరియు బ్రేకింగ్ దూరం",
  "checkRule.level_crossings": "లెవెల్ క్రాసింగ్‌లు",
  "checkRule.terminus_turnback": "మార్గం చివరల్లో తిరిగి వెళ్లడం",
  "checkRule.stabling_length": "నిల్వ పట్టా పొడవు",
  "checkRule.street_running": "రోడ్డు ట్రాఫిక్‌లో ట్రాములు",
  "checkRule.cycling_and_rails": "సైకిలిస్టులు మరియు ట్రామ్ పట్టాలు",
  "checkRule.dedicated_lanes": "రోడ్డు ట్రాఫిక్‌లో బస్సులు",
  "checkRule.line_directness": "నేరు మార్గం",
  "checkRule.swept_path": "మలుపులు, స్టాప్‌ల వద్ద స్వెప్ట్ పాత్",
  "checks.streetLine": "వీధి లైన్ · {name}",
  "checks.railway": "రైల్వే",
  "checks.depot": "డిపో · {name}",
  "undo.undo": "రద్దుచేయి",
  "undo.redo": "మళ్లీ చేయి",
  "tour.checks.title": "తనిఖీలు",
  "tour.checks.body":
    "గంట అన్ని మోడ్‌ల తనిఖీలను చూపుతుంది, ముందుగా లోపాలు: వీధి లైన్‌లు, రైల్వే, డిపోలు మరియు ప్లగిన్‌ల లైన్‌లు. అది ఎక్కడ ఉందో చూడటానికి ఒకదాన్ని ఎంచుకోండి.",
  "settings.serverTab": "సర్వర్",
  "settings.server.local":
    "MobSimLab ఈ కంప్యూటర్‌లో నడుస్తోంది. దానికి బదులుగా ఈ యాప్‌ను నేపథ్యంలో నడిచే MobSimLab సర్వర్‌కు, ఉదా. Docker సర్వర్‌కు కనెక్ట్ చేయవచ్చు.",
  "settings.server.address": "సర్వర్ చిరునామా",
  "settings.server.connect": "కనెక్ట్ చేయి",
  "settings.server.note":
    "యాప్ సర్వర్‌ను తనిఖీ చేసి, మారే ముందు అడుగుతుంది. ఈ కంప్యూటర్‌లోని ప్రాజెక్ట్‌లు ఇక్కడే ఉంటాయి: వాటిని .mslab ఫైల్‌లుగా సేవ్ చేసి తరలించండి. యాప్ సెట్టింగ్‌లలో (⌘, లేదా Ctrl+,) తిరిగి మారవచ్చు.",
} satisfies WorkspaceUiMessages;
