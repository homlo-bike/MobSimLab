import type { MslabMessages } from "./en";

/** .mslab project file messages (uz). */
export const mslabUz = {
  "menu.saveMslab": ".mslab fayli sifatida saqlash",
  "home.openMslab": ".mslab faylini ochish",
  "home.openingMslab": "Fayl ochilmoqda…",
  "home.openedMslab": "“{name}” yangi loyiha sifatida ochildi.",
  "home.leftOut": "Olinmadi: {list}",
  "mslab.body":
    "Loyihaning chizmalari, sozlamalari, ssenariylari va plaginlarini bitta faylga saqlaydi; uni istalgan MobSimLab’da qayta ochish mumkin.",
  "mslab.runs": "Saqlangan simulyatsiya ishga tushirishlarini ham qo‘shish (fayl kattaroq bo‘ladi)",
  "mslab.map":
    "Statik ko‘ruvchi uchun xarita ma’lumotlarini qo‘shish: loyiha hududining ko‘chalari, binolari, aholisi va mamlakat ko‘rsatkichlari (fayl kattaroq bo‘ladi; bir necha daqiqa olishi mumkin)",
  "static.empty":
    "Bu saytda hali loyihalar yo‘q. .mslab fayllarini projects jildiga joylang va tools/add-projects.mjs ni ishga tushiring.",
  "mslab.save": "Faylni saqlash",
  "savedFiles.title": "Saqlanadigan loyiha fayllari",
  "savedFiles.intro":
    "Saqlangan .mslab faylida nima bo‘lishini tanlang. Fayldan ochilgan loyiha bu ma’lumotlardan darhol foydalanadi. Hajmlar fayl siqilishidan oldingi.",
  "savedFiles.refresh": "Yangilash",
  "savedFiles.loadFailed": "Hajmlarni yuklab bo‘lmadi.",
  "savedFiles.whenSaving": "Fayl saqlanganda yaratiladi",
  "savedFiles.none": "Hali yo‘q",
  "savedFiles.from": "Manba: {source}",
  "savedFiles.at": "Oxirgi yangilanish {date}",
  "savedFiles.update": "Yangilash",
  "savedFiles.updateOf": "{name} — yangilash",
  "savedFiles.always": "Doim saqlanadi",
  "savedFiles.later": "Hali fayllarda saqlanmaydi: keyingi yangilanishda keladi",
  "savedFiles.include": "{name} saqlangan fayllarga kiritilsin",
  "savedFiles.total": "Hozir fayllarda saqlanadi: siqishdan oldin {size}",
  "savedFiles.design": "Chizmalar va sozlamalar",
  "savedFiles.vehicles": "O‘z transport vositalari va parki",
  "savedFiles.processed": "Hisoblangan natijalar (harakat jadvallari, jadvallar, GIS, sxema)",
  "savedFiles.runs": "Simulyatsiya va talab hisoblari (OD matritsalari bilan)",
  "savedFiles.comments": "Izohlar va muhokamalar",
  "savedFiles.history": "O‘zgarishlar tarixi",
  "savedFiles.osm": "Loyiha hududining OpenStreetMap ma’lumotlari",
  "savedFiles.liveTiles": "Vositalar bevosita olgan xarita plitkalari",
  "savedFiles.elevation": "Balandlik",
  "savedFiles.population": "Aholi",
  "savedFiles.uploads": "Siz yuklagan xarita, balandlik va aholi fayllari",
  "savedFiles.facts": "Joy haqidagi ma’lumotlar (mamlakat, bayramlar, iqlim)",
  "savedFiles.economy": "Iqtisodiy ma’lumotlar (Jahon banki)",
  "savedFiles.otherFetched": "Boshqa olingan ma’lumotlar (umumiy velosipedlar, suv chuqurligi, joylar)",
  "savedFiles.viewerMap": "Statik ko‘ruvchi uchun xarita ma’lumotlari",
  "mslab.results": "Vositalar hisoblagan natijalarni kiritish (loyiha qayta hisoblamasdan ochiladi)",
  "mslab.vehicles": "Loyihaning o‘z transport vositalari va parkini kiritish",
  "mslab.fromPrefs": "Bu tanlovlar Loyiha sozlamalari → Saqlanadigan loyiha fayllari bo‘limidan boshlanadi.",
  "mslab.comments": "Izohlar va muhokamalarni kiritish",
  "mslab.history": "O‘zgartirilgan qiymatlar tarixini kiritish",
  "mslab.fetched":
    "Yuklab olingan ma’lumotlarni qo‘shish (xarita plitkalari, balandlik, aholi, iqlim va iqtisod ko‘rsatkichlari), loyiha sozlamalarida tanlanganidek",
  "mslab.fromFile": "loyiha faylidan",
  "missingData.title": "Faylda bo‘lmagan ma’lumotlar",
  "missingData.body":
    "“{name}” quyidagi ma’lumotlarsiz ochildi. Siz so‘ramaguningizcha hech narsa yuklab olinmaydi. “Yuklab olish” loyihani yuklashni boshlaydigan joyda ochadi.",
  "missingData.download": "Yuklab olish",
  "missingData.downloadOf": "{name}ni yuklab olish",
  "missingData.later": "Hozir emas",
  "missingData.tooLarge":
    "Fayl ushbu MobSimLab ochadigan {max} dan katta, shuning uchun quyidagilarsiz ochildi: {list}.",
} satisfies MslabMessages;
