import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (zu). */
export const workspaceUiZu = {
  "checks.menu": "Ukuhlola",
  "checks.menuCount": "Ukuhlola: amaphutha angu-{errors}, izexwayiso ezingu-{warnings}",
  "checks.title": "Ukuhlola kwazo zonke izindlela",
  "checks.none":
    "Akukho okokuhlola okwamanje. Dweba ulayini, ujantshi noma idepho, ukuhlola kwakho kuzovela lapha.",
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
  "checks.lastOpened": "njengoba bekunjalo ekuvulweni kokugcina",
  "checks.ruleDetail": "Umthetho: {rule} · {cite}",
  "checkRule.stop_spacing": "Ibanga phakathi kwezitobhi",
  "checkRule.stop_near_junction": "Isitobhi esiseduze nempambanompilo",
  "checks.customGroup": "Imithetho yakho",
  "checks.customMin": "{rule}: {what} ngu-{value}, ngaphansi kobuncane obungu-{limit}.",
  "checks.customMax": "{rule}: {what} ngu-{value}, ngaphezu kobukhulu obungu-{limit}.",
  "checkRule.brt_corridor": "Ukwakheka kwendlela ye-BRT",
  "checks.brtSide":
    "{line}: umzila wamabhasi uhamba eceleni konqenqema, lapho izimoto ezijikayo nezimisiwe nokulethwa kwempahla kuphazamisa khona. I-BRT Standard inika umzila ophakathi nomgwaqo amaphuzu aphezulu.",
  "checks.brtNoPassing":
    "{line}: iziteshi azinawo umzila wokudlula, ngakho ibhasi eliseplatifomu libambezela amabhasi angemuva futhi izinsizakalo ezisheshayo azikwazi ukudlula. I-BRT Standard incoma imizila yokudlula eziteshini.",
  "checkRule.stop_length": "Ubude besitobhi bezindawo zaso zokulayisha",
  "checkRule.step_free_stops": "Ukungena ngaphandle kwesitebhisi ezitobhini",
  "checks.stopShort":
    "{line}: isitobhi {stop} singu-{length} ubude, kodwa izindawo zokulayisha ezingu-{areas} zezimoto ezingu-{vehicle} zidinga u-{need}. Amabhasi alinda emzileni ngemuva kwesitobhi.",
  "checks.stopStepUp":
    "{line}: isitobhi {stop}: unqenqema luphakeme ngo-{kerb}, phansi emotweni ngu-{floor}, isinyathelo esikhuphukayo esingu-{step}, ngaphezu kuka-{limit}. Phakamisa unqenqema ukuze kungenwe ngaphandle kwesitebhisi.",
  "checks.stopStepDown":
    "{line}: isitobhi {stop}: unqenqema luphakeme ngo-{kerb}, ngo-{step} ngaphezu kwaphansi emotweni okungu-{floor}, ngaphezu kuka-{limit}. Yehlisa unqenqema, kungenjalo iminyango ngeke ivuleke phezu kwalo.",
  "checkRule.platform_width": "Ububanzi beplatifomu",
  "checkRule.platform_alignment": "Amaplatifomu emagobeni noma emithambekweni",
  "checks.platformWidthSide":
    "{mode}: amaplatifomu aseceleni abanzi ngo-{width}, mancane kunobuncane obungu-{min} ({stations}). Abalindile bayaminyana endaweni eyingozi onqenqemeni. Wandise kuMithetho yokuklama.",
  "checks.platformWidthIsland":
    "{mode}: amaplatifomu esiqhingi abanzi ngo-{width}, mancane kunobuncane obungu-{min} ({stations}). Abalindile bayaminyana ezindaweni eziyingozi emaphethelweni. Wandise kuMithetho yokuklama.",
  "checkRule.transfer_walk": "Ukuhamba ngezinyawo ukushintsha",
  "checks.transferWalk":
    "I-{a} ne-{b} ziyaphambana, kodwa izitobhi zazo eziseduze, {from} no-{to}, zihlukene ngo-{distance}, ngaphezu kuka-{limit}: abashintsha imizila bahamba kude. Beka isitobhi somzila ngamunye eduze kwendawo ezihlangana kuyo.",
  "checks.spacingShort":
    "{line}: izitobhi {from} no-{to} ziqhelelene ngo-{distance}, zisondelene kunebanga elifushane kakhulu lika-{limit}.",
  "checks.spacingLong":
    "{line}: izitobhi {from} no-{to} ziqhelelene ngo-{distance}, zikude kunebanga elide kakhulu lika-{limit}.",
  "checkRule.curve_radius": "Irediyasi yejika",
  "checkRule.gradient": "Ukuthambeka okukhulu",
  "checkRule.platform_length": "Ubude benkundla yesitimela eside kakhulu",
  "checkRule.track_clearance": "Ibanga phakathi kwemizila",
  "checkRule.switch_placement": "Amaswishi emzileni oqondile nolinganayo",
  "checkRule.signal_spacing": "Ibanga lezimpawu nebanga lokubhuleka",
  "checkRule.level_crossings": "Ukuwela kukaloliwe emgwaqweni",
  "checkRule.terminus_turnback": "Ukujika ekugcineni komugqa",
  "checkRule.stabling_length": "Ubude bemizila yokugcina",
  "checkRule.street_running": "Amathilamu ethrafikhini yomgwaqo",
  "checkRule.cycling_and_rails": "Abagibeli bamabhayisikili nojantshi bethilamu",
  "checkRule.dedicated_lanes": "Amabhasi ethrafikhini yomgwaqo",
  "checkRule.line_directness": "Umzila oqondile",
  "checkRule.swept_path": "Indlela ekhukhulwayo emajikweni nasezitobhini",
  "checks.streetLine": "Ulayini womgwaqo · {name}",
  "checks.railway": "Ujantshi",
  "checks.depot": "Idepho · {name}",
  "undo.undo": "Hlehlisa",
  "undo.redo": "Phinda",
  "tour.checks.title": "Ukuhlola",
  "tour.checks.body":
    "Insimbi ibala ukuhlola kwazo zonke izindlela, amaphutha kuqala: olayini bomgwaqo, ujantshi, amadepho nolayini bama-plugin. Khetha okukodwa ukuze ubone ukuthi kukuphi.",
  "settings.serverTab": "Iseva",
  "settings.server.local":
    "I-MobSimLab isebenza kule khompyutha. Esikhundleni salokho ungaxhuma lolu hlelo neseva ye-MobSimLab esebenza ngemuva, njengeseva ye-Docker.",
  "settings.server.address": "Ikheli leseva",
  "settings.server.connect": "Xhuma",
  "settings.server.note":
    "Uhlelo luhlola iseva futhi lubuze ngaphambi kokushintsha. Amaphrojekthi akule khompyutha ahlala lapha: wahambise ngokuwagcina njengamafayela e-.mslab. Ungabuyela kuZilungiselelo zohlelo (⌘, noma Ctrl+,).",
} satisfies WorkspaceUiMessages;
