import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (ig). */
export const workspaceUiIg = {
  "checks.menu": "Nlele",
  "checks.menuCount": "Nlele: njehie {errors}, ịdọ aka na ntị {warnings}",
  "checks.title": "Nlele ụzọ niile",
  "checks.none":
    "Ọ dịbeghị ihe a ga-enyocha. See ahịrị, ụzọ ụgbọ oloko ma ọ bụ ebe nchekwa ụgbọ, nlele ya ga-apụta ebe a.",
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
  "checks.lastOpened": "dịka ọ dị mgbe e mepere ya ikpeazụ",
  "checks.ruleDetail": "Iwu: {rule} · {cite}",
  "checkRule.stop_spacing": "Oghere n'etiti ebe nkwụsị",
  "checkRule.stop_near_junction": "Ebe nkwụsị dị nso nkwụkọ ụzọ",
  "checks.customGroup": "Iwu nke gị",
  "checks.customMin": "{rule}: {what} bụ {value}, dị ala karịa nke kacha nta {limit}.",
  "checks.customMax": "{rule}: {what} bụ {value}, karịrị nke kacha elu {limit}.",
  "checkRule.brt_corridor": "Nhazi okporo BRT",
  "checks.brtSide":
    "{line}: ụzọ bọs na-agafe n'akụkụ nsọtụ, ebe ụgbọ na-atụgharị, na-adọba na nnyefe ibu na-egbochi. BRT Standard na-enye ụzọ bọs dị n'etiti okporo ámá akara kachasị elu.",
  "checks.brtNoPassing":
    "{line}: ọdụ enweghị ụzọ ngafe, ya mere bọs nọ n'ikpo okwu na-egbochi ndị dị n'azụ ya, ọrụ ngwa ngwa enweghịkwa ike ịgafe. BRT Standard na-atụ aro ụzọ ngafe n'ọdụ.",
  "checkRule.stop_length": "Ogologo ebe nkwụsị maka ebe ịbanye ya",
  "checkRule.step_free_stops": "Ịbanye n'enweghị steepụ n'ebe nkwụsị",
  "checks.stopShort":
    "{line}: ebe nkwụsị {stop} dị ogologo {length}, mana ebe ịbanye {areas} maka ụgbọ dị {vehicle} chọrọ {need}. Bọs na-eche n'ụzọ n'azụ ebe nkwụsị.",
  "checks.stopStepUp":
    "{line}: ebe nkwụsị {stop}: nsọtụ dị elu {kerb}, ala ụgbọ {floor}, steepụ ịrị elu nke {step}, karịa {limit}. Welie nsọtụ maka ịbanye n'enweghị steepụ.",
  "checks.stopStepDown":
    "{line}: ebe nkwụsị {stop}: nsọtụ dị elu {kerb}, {step} karịa ala ụgbọ nke {floor}, karịa {limit}. Wedata nsọtụ, ma ọ bụghị ya ọnụ ụzọ agaghị emeghe n'elu ya.",
  "checkRule.platform_width": "Obosara ikpo okwu",
  "checkRule.platform_alignment": "Ikpo okwu n'ebe ehulata ma ọ bụ mgbada",
  "checks.platformWidthSide":
    "{mode}: ikpo okwu n'akụkụ sara {width}, dị warara karịa nke kacha nta {min} ({stations}). Ndị na-eche na-agbakọ n'ebe ihe ize ndụ dị na nsọtụ. Mee ka ha saa mbara na Iwu nhazi.",
  "checks.platformWidthIsland":
    "{mode}: ikpo okwu agwaetiti sara {width}, dị warara karịa nke kacha nta {min} ({stations}). Ndị na-eche na-agbakọ n'ebe ihe ize ndụ dị na nsọtụ. Mee ka ha saa mbara na Iwu nhazi.",
  "checkRule.transfer_walk": "Ije ụkwụ mgbanwe ụgbọ",
  "checks.transferWalk":
    "{a} na {b} na-agafe onwe ha, mana ebe nkwụsị ha kacha nso, {from} na {to}, dị {distance}, karịa {limit}: ndị na-agbanwe ụzọ na-eje ije ogologo. Tinye ebe nkwụsị nke ụzọ ọ bụla n'akụkụ ebe ha gafere.",
  "checks.spacingShort":
    "{line}: ebe nkwụsị {from} na {to} dị {distance} iche, ha dị nso karịa oghere kacha nso nke {limit}.",
  "checks.spacingLong":
    "{line}: ebe nkwụsị {from} na {to} dị {distance} iche, ha dị anya karịa oghere kacha anya nke {limit}.",
  "checkRule.curve_radius": "Radiọs nke ngbanwe",
  "checkRule.gradient": "Mkpọda kachasị",
  "checkRule.platform_length": "Ogologo ikpo okwu maka ụgbọ okporo ígwè kacha ogologo",
  "checkRule.track_clearance": "Anya dị n'etiti okporo ígwè",
  "checkRule.switch_placement": "Swịch n'okporo ígwè kwụ ọtọ ma dị larịị",
  "checkRule.signal_spacing": "Oghere mgbaama na anya nkwụsị",
  "checkRule.level_crossings": "Ebe okporo ígwè gafere okporo ụzọ",
  "checkRule.terminus_turnback": "Ntụgharị na njedebe ahịrị",
  "checkRule.stabling_length": "Ogologo okporo ígwè nchekwa",
  "checkRule.street_running": "Tram n'okporo ụzọ jupụtara",
  "checkRule.cycling_and_rails": "Ndị na-agba igwe kwụ otu ebe na okporo ígwè tram",
  "checkRule.dedicated_lanes": "Bọs n'okporo ụzọ jupụtara",
  "checkRule.line_directness": "Ụzọ kpọmkwem",
  "checkRule.swept_path": "Ụzọ ihicha na ntụgharị na ebe nkwụsị",
  "checks.streetLine": "Ahịrị okporo ụzọ · {name}",
  "checks.railway": "Ụzọ ụgbọ oloko",
  "checks.depot": "Ebe nchekwa ụgbọ · {name}",
  "undo.undo": "Mebie",
  "undo.redo": "Mee ọzọ",
  "tour.checks.title": "Nlele",
  "tour.checks.body":
    "Mgbịrịgba ahụ na-edepụta nlele ụzọ niile, njehie na mbụ: ahịrị okporo ụzọ, ụzọ ụgbọ oloko, ebe nchekwa ụgbọ na ahịrị ngwa mgbakwunye. Họrọ otu iji hụ ebe ọ dị.",
  "settings.serverTab": "Sava",
  "settings.server.local":
    "MobSimLab na-arụ ọrụ na kọmputa a. Kama nke ahụ, ị nwere ike jikọọ ngwa a na sava MobSimLab na-arụ ọrụ n'azụ, dịka sava Docker.",
  "settings.server.address": "Adreesị sava",
  "settings.server.connect": "Jikọọ",
  "settings.server.note":
    "Ngwa ahụ na-enyocha sava ahụ ma jụọ tupu ọ gbanwee. Ọrụ ndị dị na kọmputa a na-anọ ebe a: bufee ha site n'ichekwa ha dịka faịlụ .mslab. Ị nwere ike ịlaghachi na Ntọala ngwa ahụ (⌘, ma ọ bụ Ctrl+,).",
} satisfies WorkspaceUiMessages;
