import type { MslabMessages } from "./en";

/** .mslab project file messages (kk). */
export const mslabKk = {
  "menu.saveMslab": ".mslab файлы ретінде сақтау",
  "home.openMslab": ".mslab файлын ашу",
  "home.openingMslab": "Файл ашылуда…",
  "home.openedMslab": "«{name}» жаңа жоба ретінде ашылды.",
  "home.leftOut": "Алынбады: {list}",
  "mslab.body":
    "Жобаның сызбаларын, баптауларын, сценарийлерін және плагиндерін кез келген MobSimLab-та қайта ашуға болатын бір файлға сақтайды.",
  "mslab.runs": "Сақталған модельдеу іске қосуларын қосу (файл үлкейеді)",
  "mslab.map":
    "Статикалық көрерменге арналған карта деректерін қосу: жоба аумағының көшелері, ғимараттары, халқы және ел көрсеткіштері (файл үлкейеді; бірнеше минут кетуі мүмкін)",
  "static.empty":
    "Бұл сайтта әзірге жоба жоқ. .mslab файлдарын projects қалтасына салып, tools/add-projects.mjs іске қосыңыз.",
  "mslab.save": "Файлды сақтау",
  "savedFiles.title": "Сақталатын жоба файлдары",
  "savedFiles.intro":
    "Сақталған .mslab файлында не болатынын таңдаңыз. Файлдан ашылған жоба бұл деректерді бірден пайдаланады. Өлшемдер файл сығылғанға дейінгі.",
  "savedFiles.refresh": "Жаңарту",
  "savedFiles.loadFailed": "Өлшемдерді жүктеу мүмкін болмады.",
  "savedFiles.whenSaving": "Файл сақталғанда жасалады",
  "savedFiles.none": "Әзірге жоқ",
  "savedFiles.from": "Дереккөз: {source}",
  "savedFiles.at": "Соңғы жаңарту {date}",
  "savedFiles.update": "Жаңарту",
  "savedFiles.updateOf": "Жаңарту: {name}",
  "savedFiles.always": "Әрдайым сақталады",
  "savedFiles.later": "Әзірге файлдарда сақталмайды: кейінгі жаңартуда келеді",
  "savedFiles.include": "Сақталатын файлдарға қосу: {name}",
  "savedFiles.total": "Қазір файлдарда сақталады: сығуға дейін {size}",
  "savedFiles.design": "Сызбалар мен баптаулар",
  "savedFiles.vehicles": "Өз көліктері мен паркі",
  "savedFiles.processed": "Есептелген нәтижелер (жүру кестелері, кестелер, ГАЖ, сызба)",
  "savedFiles.runs": "Модельдеу және сұраныс есептері (OD матрицаларымен)",
  "savedFiles.comments": "Пікірлер мен талқылаулар",
  "savedFiles.history": "Өзгерістер тарихы",
  "savedFiles.osm": "Жоба аумағының OpenStreetMap деректері",
  "savedFiles.liveTiles": "Құралдар тікелей алған карта тайлдары",
  "savedFiles.elevation": "Биіктік",
  "savedFiles.population": "Халық",
  "savedFiles.uploads": "Сіз жүктеген карта, биіктік және халық файлдары",
  "savedFiles.facts": "Орын туралы мәліметтер (ел, мерекелер, климат)",
  "savedFiles.economy": "Экономикалық деректер (Дүниежүзілік банк)",
  "savedFiles.otherFetched": "Басқа алынған деректер (ортақ велосипедтер, су тереңдігі, орындар)",
  "savedFiles.viewerMap": "Статикалық қарау құралына арналған карта деректері",
  "mslab.results": "Құралдар есептеген нәтижелерді қосу (жоба қайта есептелмей ашылады)",
  "mslab.vehicles": "Жобаның өз көліктері мен паркін қосу",
  "mslab.fromPrefs": "Бұл таңдаулар Жоба баптаулары → Сақталатын жоба файлдары бөлімінен басталады.",
  "mslab.comments": "Пікірлер мен талқылауларды қосу",
  "mslab.history": "Өзгертілген мәндер тарихын қосу",
  "mslab.fetched":
    "Жүктеп алынған деректерді қосу (карта плиткалары, биіктік, халық саны, климат және экономика көрсеткіштері), жоба параметрлерінде таңдалғандай",
  "mslab.fromFile": "жоба файлынан",
  "missingData.title": "Файлда болмаған деректер",
  "missingData.body":
    "«{name}» төмендегі деректерсіз ашылды. Сіз сұрамайынша ештеңе жүктелмейді. «Жүктеу» жобаны жүктеуді бастайтын жерде ашады.",
  "missingData.download": "Жүктеу",
  "missingData.downloadOf": "{name} жүктеу",
  "missingData.later": "Қазір емес",
  "missingData.tooLarge":
    "Файл осы MobSimLab ашатын {max} көлемінен үлкен, сондықтан мыналарсыз ашылды: {list}.",
} satisfies MslabMessages;
