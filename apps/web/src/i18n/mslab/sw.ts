import type { MslabMessages } from "./en";

/** .mslab project file messages (sw). */
export const mslabSw = {
  "menu.saveMslab": "Hifadhi kama faili ya .mslab",
  "home.openMslab": "Fungua faili ya .mslab",
  "home.openingMslab": "Inafungua faili…",
  "home.openedMslab": "“{name}” imefunguliwa kama mradi mpya.",
  "home.leftOut": "Haikujumuishwa: {list}",
  "mslab.body":
    "Huhifadhi michoro, mapendeleo, matukio na programu-jalizi za mradi katika faili moja unayoweza kufungua tena katika MobSimLab yoyote.",
  "mslab.runs": "Jumuisha uigaji uliohifadhiwa (faili litakuwa kubwa zaidi)",
  "mslab.map":
    "Jumuisha data ya ramani kwa kitazamaji tuli: barabara, majengo, idadi ya watu na takwimu za nchi za eneo la mradi (faili kubwa zaidi; inaweza kuchukua dakika chache)",
  "static.empty":
    "Tovuti hii bado haina miradi. Weka faili za .mslab kwenye folda yake ya projects na uendeshe tools/add-projects.mjs.",
  "mslab.save": "Hifadhi faili",
  "savedFiles.title": "Faili za mradi zilizohifadhiwa",
  "savedFiles.intro":
    "Chagua kile faili ya .mslab iliyohifadhiwa itakachobeba. Mradi uliofunguliwa kutoka kwenye faili hutumia data hii mara moja. Ukubwa ni kabla ya faili kubanwa.",
  "savedFiles.refresh": "Onyesha upya",
  "savedFiles.loadFailed": "Ukubwa haukuweza kupakiwa.",
  "savedFiles.whenSaving": "Hutengenezwa faili inapohifadhiwa",
  "savedFiles.none": "Bado hakuna",
  "savedFiles.from": "Kutoka {source}",
  "savedFiles.at": "Ilisasishwa mwisho {date}",
  "savedFiles.update": "Sasisha",
  "savedFiles.updateOf": "Sasisha {name}",
  "savedFiles.always": "Huhifadhiwa daima",
  "savedFiles.later": "Bado haihifadhiwi kwenye faili: inakuja katika sasisho la baadaye",
  "savedFiles.include": "Jumuisha {name} kwenye faili zilizohifadhiwa",
  "savedFiles.total": "Inahifadhiwa kwenye faili sasa: {size} kabla ya kubanwa",
  "savedFiles.design": "Michoro na mipangilio",
  "savedFiles.vehicles": "Magari yako na kundi la magari",
  "savedFiles.processed": "Matokeo yaliyokokotolewa (ratiba, majedwali, GIS, mchoro wa mtandao)",
  "savedFiles.runs": "Uigaji na hesabu za mahitaji (pamoja na matriki za OD)",
  "savedFiles.comments": "Maoni na mijadala",
  "savedFiles.history": "Historia ya mabadiliko",
  "savedFiles.osm": "Data ya OpenStreetMap ya eneo la mradi",
  "savedFiles.liveTiles": "Vigae vya ramani vilivyoletwa moja kwa moja na zana",
  "savedFiles.elevation": "Mwinuko",
  "savedFiles.population": "Idadi ya watu",
  "savedFiles.uploads": "Faili zako ulizopakia za ramani, mwinuko na idadi ya watu",
  "savedFiles.facts": "Taarifa za mahali (nchi, sikukuu, hali ya hewa)",
  "savedFiles.economy": "Data ya kiuchumi (Benki ya Dunia)",
  "savedFiles.otherFetched": "Data nyingine iliyoletwa (baiskeli za pamoja, kina cha maji, maeneo)",
  "savedFiles.viewerMap": "Data ya ramani kwa kitazamaji tuli",
  "mslab.results": "Jumuisha matokeo yaliyokokotolewa na zana (mradi unafunguka bila kukokotoa tena)",
  "mslab.vehicles": "Jumuisha magari ya mradi na kundi lake la magari",
  "mslab.fromPrefs": "Chaguo hizi zinaanzia Mapendeleo ya mradi → Faili za mradi zilizohifadhiwa.",
  "mslab.comments": "Jumuisha maoni na mijadala yake",
  "mslab.history": "Jumuisha historia ya thamani zilizobadilishwa",
  "mslab.fetched":
    "Jumuisha data iliyopakuliwa (vigae vya ramani, mwinuko, idadi ya watu, takwimu za hali ya hewa na uchumi), kama ilivyochaguliwa katika mapendeleo ya mradi",
  "mslab.fromFile": "kutoka kwenye faili ya mradi",
  "missingData.title": "Data ambayo faili haikuwa nayo",
  "missingData.body":
    "“{name}” imefunguliwa bila data iliyo hapa chini. Hakuna kinachopakuliwa hadi uombe. Pakua hufungua mradi mahali unapoanzisha upakuaji.",
  "missingData.download": "Pakua",
  "missingData.downloadOf": "Pakua {name}",
  "missingData.later": "Si sasa",
  "missingData.tooLarge":
    "Faili ni kubwa kuliko {max} ambazo MobSimLab hii hufungua, kwa hivyo limefunguliwa bila: {list}.",
} satisfies MslabMessages;
