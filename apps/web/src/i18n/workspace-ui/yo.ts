import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (yo). */
export const workspaceUiYo = {
  "checks.menu": "Àyẹ̀wò",
  "checks.menuCount": "Àyẹ̀wò: àṣìṣe {errors}, ìkìlọ̀ {warnings}",
  "checks.title": "Àyẹ̀wò gbogbo ọ̀nà",
  "checks.none": "Kò sí nǹkan láti yẹ̀wò síbẹ̀. Ya ìlà kan, ojú irin tàbí ibùdó ọkọ̀, àyẹ̀wò rẹ̀ yóò hàn níbí.",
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
  "checks.lastOpened": "bí ó ṣe wà nígbà tí a ṣí i kẹ́yìn",
  "checks.ruleDetail": "Òfin: {rule} · {cite}",
  "checkRule.stop_spacing": "Àyè láàrin ibùdó",
  "checkRule.stop_near_junction": "Ibùdó tó súnmọ́ ìkóríta",
  "checks.customGroup": "Àwọn òfin tirẹ",
  "checks.customMin": "{rule}: {what} jẹ́ {value}, ó kéré ju ìwọ̀n tó kéré jùlọ ti {limit} lọ.",
  "checks.customMax": "{rule}: {what} jẹ́ {value}, ó ju ìwọ̀n tó ga jùlọ ti {limit} lọ.",
  "checkRule.brt_corridor": "Ìṣètò ọ̀nà BRT",
  "checks.brtSide":
    "{line}: ọ̀nà bọ́ọ̀sì ń lọ lẹ́gbẹ̀ẹ́ etí ọ̀nà, níbi tí ọkọ̀ tó ń yípo, tó ń dúró àti ìfijíṣẹ́ ń dí i lọ́wọ́. BRT Standard ń fún ọ̀nà bọ́ọ̀sì ní àárín ọ̀nà ní àmì tó ga jùlọ.",
  "checks.brtNoPassing":
    "{line}: àwọn ibùdó kò ní ọ̀nà ìkọjá, nítorí náà bọ́ọ̀sì ní pèpéle ń dá àwọn tó wà lẹ́yìn dúró, àwọn iṣẹ́ kíákíá kò sì lè kọjá. BRT Standard ń dámọ̀ràn ọ̀nà ìkọjá ní àwọn ibùdó.",
  "checkRule.stop_length": "Gígùn ibùdó fún àwọn ààyè ìwọlé rẹ̀",
  "checkRule.step_free_stops": "Wíwọlé láìsí àtẹ̀gùn ní ibùdó",
  "checks.stopShort":
    "{line}: ibùdó {stop} gùn ní {length}, ṣùgbọ́n ààyè ìwọlé {areas} fún ọkọ̀ tó gùn ní {vehicle} nílò {need}. Àwọn bọ́ọ̀sì ń dúró ní ọ̀nà lẹ́yìn ibùdó.",
  "checks.stopStepUp":
    "{line}: ibùdó {stop}: etí ọ̀nà ga ní {kerb}, ilẹ̀ ọkọ̀ {floor}, àtẹ̀gùn sókè ti {step}, ju {limit} lọ. Gbé etí ọ̀nà sókè fún wíwọlé láìsí àtẹ̀gùn.",
  "checks.stopStepDown":
    "{line}: ibùdó {stop}: etí ọ̀nà ga ní {kerb}, {step} lókè ilẹ̀ ọkọ̀ ti {floor}, ju {limit} lọ. Rẹ etí ọ̀nà sílẹ̀, bí bẹ́ẹ̀ kọ́ ilẹ̀kùn kò ní ṣí lórí rẹ̀.",
  "checkRule.platform_width": "Fífẹ̀ pèpéle",
  "checkRule.platform_alignment": "Pèpéle lórí ìyípo tàbí ìtẹ̀sí",
  "checks.platformWidthSide":
    "{mode}: fífẹ̀ àwọn pèpéle ẹ̀gbẹ́ jẹ́ {width}, ó kéré ju {min} tó kéré jùlọ ({stations}). Àwọn tó ń dúró ń kó ara jọ sí agbègbè ewu ní etí. Fẹ̀ wọ́n nínú Àwọn òfin àpẹẹrẹ.",
  "checks.platformWidthIsland":
    "{mode}: fífẹ̀ àwọn pèpéle àárín jẹ́ {width}, ó kéré ju {min} tó kéré jùlọ ({stations}). Àwọn tó ń dúró ń kó ara jọ sí àwọn agbègbè ewu ní etí. Fẹ̀ wọ́n nínú Àwọn òfin àpẹẹrẹ.",
  "checkRule.transfer_walk": "Ìrìn láti pààrọ̀ ọkọ̀",
  "checks.transferWalk":
    "{a} àti {b} pàdé, ṣùgbọ́n àwọn ibùdó wọn tó súnmọ́ jùlọ, {from} àti {to}, jìnnà ní {distance}, ju {limit} lọ: àwọn tó ń pààrọ̀ ọkọ̀ ń rìn jìnnà. Fi ibùdó ọ̀nà kọ̀ọ̀kan sí ẹ̀gbẹ́ ibi tí wọ́n ti pàdé.",
  "checks.spacingShort":
    "{line}: ibùdó {from} àti {to} jìnnà sí ara wọn ní {distance}, wọ́n súnmọ́ ju àyè tó kúrú jù lọ ti {limit}.",
  "checks.spacingLong":
    "{line}: ibùdó {from} àti {to} jìnnà sí ara wọn ní {distance}, wọ́n jìnnà ju àyè tó gùn jù lọ ti {limit}.",
  "checkRule.curve_radius": "Rédíọ̀sì ìtẹ̀",
  "checkRule.gradient": "Ìtẹ̀sí tó pọ̀ jù",
  "checkRule.platform_length": "Gígùn pèpéle fún ọkọ̀ ojú irin tó gùn jù",
  "checkRule.track_clearance": "Àyè láàrin àwọn ojú irin",
  "checkRule.switch_placement": "Àwọn swítṣì lórí ojú irin tó tọ́ tó sì tẹ́jú",
  "checkRule.signal_spacing": "Àyè àmì àti ìjìnnà ìdádúró",
  "checkRule.level_crossings": "Àwọn ìkọjá ojú irin",
  "checkRule.terminus_turnback": "Yíyí padà ní òpin ìlà",
  "checkRule.stabling_length": "Gígùn ojú irin ìpamọ́",
  "checkRule.street_running": "Àwọn tram nínú ìrìnnà ojú ọ̀nà",
  "checkRule.cycling_and_rails": "Àwọn akẹ́kẹ́ àti ojú irin tram",
  "checkRule.dedicated_lanes": "Àwọn bọ́ọ̀sì nínú ìrìnnà ojú ọ̀nà",
  "checkRule.line_directness": "Ọ̀nà tààrà",
  "checkRule.swept_path": "Ipa ọ̀nà gbígbá ní àwọn ìyípo àti ibùdó",
  "checks.streetLine": "Ìlà òpópónà · {name}",
  "checks.railway": "Ojú irin",
  "checks.depot": "Ibùdó ọkọ̀ · {name}",
  "undo.undo": "Ṣàtúnṣe padà",
  "undo.redo": "Ṣe é lẹ́ẹ̀kan sí i",
  "tour.checks.title": "Àyẹ̀wò",
  "tour.checks.body":
    "Agogo náà ń ṣe àkójọ àyẹ̀wò gbogbo ọ̀nà, àṣìṣe kọ́kọ́: ìlà òpópónà, ojú irin, ibùdó ọkọ̀ àti ìlà àwọn àfikún. Yan ọ̀kan láti rí ibi tí ó wà.",
  "settings.serverTab": "Olupin",
  "settings.server.local":
    "MobSimLab ń ṣiṣẹ́ lórí kọ̀ǹpútà yìí. Dípò bẹ́ẹ̀, o lè so ìṣàfilọ́lẹ̀ yìí mọ́ olupin MobSimLab tí ń ṣiṣẹ́ lẹ́yìn, bíi olupin Docker.",
  "settings.server.address": "Àdírẹ́sì olupin",
  "settings.server.connect": "Sopọ̀",
  "settings.server.note":
    "Ìṣàfilọ́lẹ̀ náà ń yẹ olupin wò, ó sì ń béèrè kí ó tó yí padà. Àwọn iṣẹ́ àkànṣe tí ó wà lórí kọ̀ǹpútà yìí yóò wà níbí: gbé wọn nípa fífi wọ́n pamọ́ bí fáìlì .mslab. O lè padà sí i nínú Ètò ìṣàfilọ́lẹ̀ náà (⌘, tàbí Ctrl+,).",
} satisfies WorkspaceUiMessages;
