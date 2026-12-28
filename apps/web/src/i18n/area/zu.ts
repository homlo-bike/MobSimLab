import type { AreaMessages } from "./en";

/** Project area messages (zu). */
export const areaZu = {
  "aw.title": "Indawo yephrojekthi",
  "aw.editing": "Ihlela indawo ka-{name}",
  "aw.search": "Sesha indawo, njenge-Homs, ukuze uye khona futhi ubhale izifunda zayo ze-OSM",
  "aw.tools": "Amathuluzi okudweba",
  "aw.draw": "Dweba i-polygon",
  "aw.osm": "Isifunda se-OSM",
  "aw.hint.draw":
    'Thepha ukuze wengeze amakhona. Thepha ikhona lokuqala noma ucindezele u-Enter ukuze uvale i-polygon. Ithi "Susa ikhona lokugcina" noma u-Backspace ususa ikhona lokugcina.',
  "aw.hint.edit":
    'Thepha i-polygon ukuze uyikhethe. Hudula ikhona ukuze ulihambise, hudula iphoyinti eliphakathi ukuze wengeze ikhona, thepha ikhona bese ukhetha "Susa ikhona" ukuze ulisuse.',
  "aw.removeCorner": "Susa ikhona",
  "aw.removeLast": "Susa ikhona lokugcina",
  "aw.statArea": "Ubukhulu",
  "aw.statDownload": "Ukulanda okulinganisiwe",
  "aw.mb": "{mb} MB",
  "aw.limit": "Umkhawulo {mb} MB",
  "aw.overLimit":
    "Le ndawo inedatha yemephu engaphezu kwe-{mb} MB iphrojekthi engaba nayo. Yenze ibe ncane, noma usethe ama-polygon aseduze nemizila abe imigwaqo emikhulu nezitimela kuphela.",
  "aw.polygons": "Ama-polygon",
  "aw.empty":
    "Awekho ama-polygon okwamanje. Dweba eyodwa uzungeze indawo ngayinye iphrojekthi ehlanganisa yona, neyodwa encane eduze komzila ngamunye ophakathi kwamadolobha.",
  "aw.detail.full": "Ephelele",
  "aw.detail.main": "Imigwaqo emikhulu nezitimela kuphela",
  "aw.polyLine": "{detail} · {area} km²",
  "aw.name": "Igama",
  "aw.detail": "Izinga lemininingwane",
  "aw.fullHelp":
    "Imigwaqo, izindlela, izakhiwo, izikole nezibhedlela, inani labantu ngamamitha ayi-100, ubume bomhlaba.",
  "aw.mainHelp":
    "Imigwaqo emikhulu enejubane, imigwaqo emikhulu neyokuqala, izitimela, ubume bomhlaba, inani labantu nge-km 1. Azikho izakhiwo: dweba amadolobha asemzileni njengaPhelele ukuze uthole imephu yomsindo nokufinyelela ngezinyawo.",
  "aw.delete": "Susa i-polygon",
  "aw.newName": "Indawo {n}",
  "aw.save": "Londoloza indawo",
  "aw.confirm.title": "Landa idatha yemephu yezingxenye ezintsha?",
  "aw.confirm.body":
    "Ezintsha noma ezishintshiwe: {list}. Zidinga cishe u-{mb} MB. Izingxenye ezisusiwe azisasetshenziswa. Akukho okulandwayo uze uqinisekise.",
  "aw.confirm.item": "{name} ({detail}, {area} km²)",
  "aw.confirm.back": "Buyela emephini",
  "aw.confirm.save": "Londoloza bese ulanda u-{mb} MB",
  "aw.confirm.toGeofabrik":
    "Ipholigoni manje inkulu kuno-{max} km², ngakho idatha yemephu iqhamuka eGeofabrik esikhundleni se-Overpass: ukulanda kwezwe ngalinye amapholigoni alifinyelelayo, kunqunywe kuwo.",
  "aw.select": "Khetha indawo",
  "aw.selectHint": "Dweba imingcele yephrojekthi emephini. Idatha yemephu ilandwa ngaphakathi kwayo kuphela.",
  "aw.change": "Shintsha indawo",
  "aw.download": "cishe u-{mb} MB wedatha yemephu",
  "aw.downloadNow": "Landa idatha yemephu manje",
  "aw.downloadNowHelp": "Bese amathuluzi efunda imigwaqo, izitimela nezakhiwo ekhophini yephrojekthi uqobo.",
  "aw.liveOnlyHelp":
    "Esikhundleni salokho amathuluzi afunda i-OpenStreetMap ngqo: kuhamba kancane, futhi kungahluleka uma isevisi imatasa. Ungayilanda kamuva kokuthi Idatha yemephu.",
  "aw.liveOnly": "idatha yemephu ifundwa ngqo",
  "aw.outline": "Uhlaka lwendawo yephrojekthi",
  "aw.prefsIntro":
    "Ama-polygon adwetshwe azungeze iphrojekthi. Idatha yemephu ilandwa ngaphakathi kwawo kuphela, ngezinga lemininingwane le-polygon ngayinye.",
  "aw.dataFrom": "Idatha yemephu ka-{date}",
  "aw.noData": "Idatha yemephu ayikalandwa",
  "aw.editArea": "Hlela indawo",
  "aw.drawArea": "Dweba indawo",
  "aw.refresh": "Vuselela idatha yemephu",
  "aw.refreshHelp":
    "Ukuvuselela kulanda idatha ye-OpenStreetMap yamanje yendawo efanayo; kuze kube yilapho uhlelo lugcina usuku lwedatha yalo.",
  "aw.none": "Ayikho indawo yephrojekthi okwamanje. Dweba eyodwa ukuze amathuluzi abe nedatha yemephu.",
  "aw.saved": "Indawo ilondoloziwe.",
  "aw.data.noArea": "Qala ngokudweba indawo yephrojekthi kokuthandayo kwephrojekthi: ukungenisa kuyayimboza.",
  "aw.data.area": "Indawo yephrojekthi: {names}. Ukungenisa kumboza lezi zipholigoni kuphela, km² {area}.",
  "aw.pop.none": "Ayikho indawo yephrojekthi okwamanje. Yidwebe kokuthandayo kwephrojekthi.",
  "aw.pop.box": "Izipholigoni zendawo yephrojekthi: km² {km2}. Ukungenisa kumboza zona kuphela.",
  "aw.pop.view": "Akukabi khona indawo yephrojekthi: ukungenisa kuzomboza imephu oyibonayo.",
  "aw.tiles.one": "ithayela lemephu elingu-{count}",
  "aw.tiles.other": "amathayela emephu angu-{count}",
  "aw.count.one": "i-polygon engu-{count}",
  "aw.count.other": "ama-polygon angu-{count}",
  "aw.out.title": "Landa idatha yemephu ngaphandle kwendawo yephrojekthi?",
  "aw.out.note":
    "Isifunda {name} sidlulela ngaphandle kwendawo yephrojekthi. Ingxenye yaso engaphandle idinga idatha entsha yemephu.",
  "aw.out.part": "Ingxenye engaphandle",
  "aw.out.km2": "cishe ku-{km2} km²",
  "aw.out.detail": "Izinga lemininingwane lengxenye engaphandle",
  "aw.out.overLimit":
    "Uma kunaso, indawo yephrojekthi inedatha yemephu engaphezu kwe-{mb} MB ephrojekthi engaba nayo. Khetha imigwaqo emikhulu nezitimela kuphela, noma wenze indawo ibe ncane kokuncanyelwayo kwephrojekthi.",
  "aw.out.adds":
    "Ukulanda kwengeza isifunda endaweni yephrojekthi njengepholigoni entsha, ongayihlela kamuva efasiteleni lendawo.",
  "aw.out.keep": "Gcina isifunda, ungalandi",
  "aw.out.download": "Landa u-{mb} MB",
  "aw.out.downloading": "Iyalanda…",
  "aw.data.regions": "Izifunda ze-Geofabrik",
  "aw.data.regionsHelp":
    "Ukulanda okukodwa ezweni ngalinye izipholigoni ezifinyelela kulo, ngalinye lisikwe ngokwezipholigoni.",
  "aw.outside.streetLine":
    "Umzila {name} udlulela ngaphandle kwendawo yephrojekthi, lapho kungekho khona idatha yemephu.",
  "aw.outside.pluginLine":
    "Umzila {name} udlulela ngaphandle kwendawo yephrojekthi, lapho kungekho khona idatha yemephu.",
  "aw.outside.railway":
    "Ujantshi udlulela ngaphandle kwendawo yephrojekthi, lapho kungekho khona idatha yemephu.",
  "aw.outside.depot":
    "Idepho {name} idlulela ngaphandle kwendawo yephrojekthi, lapho kungekho khona idatha yemephu.",
  "aw.outside.cargoBike":
    "Umzila webhayisikili lempahla udlulela ngaphandle kwendawo yephrojekthi, lapho kungekho khona idatha yemephu.",
  "aw.outside.fix": "Khulisa indawo kokuncanyelwayo kwephrojekthi, Indawo yephrojekthi.",
  "aw.mode": "Indawo isuka",
  "aw.mode.auto": "Landela umdwebo wami",
  "aw.mode.autoHelp":
    "Indawo yakhiwa ezungeze iziteshi, izitobhi, amadepho nemizila yakho, futhi iyilandela njengoba udweba.",
  "aw.mode.drawNow": "Dweba indawo manje",
  "aw.mode.drawNowHelp": "Dweba imingcele yephrojekthi emephini ngaphambi kokuqala.",
  "aw.mode.keep": "Gcina indawo yayo",
  "aw.mode.keepHelp": "Ikhophi imboza indawo efanayo nephrojekthi evela kuyo.",
  "aw.mode.drawn": "Indawo edwetshiwe",
  "aw.mode.drawnHelp": "Ama-polygon owadweba efasiteleni lendawo.",
  "aw.dist.station": "Ezungeze iziteshi (m)",
  "aw.dist.line": "Eduze nemizila (m)",
  "aw.dist.help":
    "Izitobhi namadepho kubalwa njengeziteshi. Uma idatha yemephu ilandiwe, indawo iphinde imboze u-2 km ozungeze zona.",
  "aw.dist.apply": "Sebenzisa amabanga",
  "aw.auto.none":
    "Akukho okudwetshiwe okwamanje. Indawo izovela ezungeze isiteshi, isitobhi, idepho noma umzila wokuqala owudwebayo.",
  "aw.auto.drawHint": "Uma udweba indawo ngokwakho, ayisayilandeli umdwebo.",
  "aw.updating": "Kubuyekezwa indawo yephrojekthi",
  "aw.updatingStep": "Ilandela umdwebo",
} satisfies AreaMessages;
