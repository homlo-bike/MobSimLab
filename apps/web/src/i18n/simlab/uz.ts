import { simlabEn } from "./en";

/** uz messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabUz: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Butun tizimni yoki bitta davrni serverda modellashtiring. Konsol har bir qadamni bajarilayotganda ko‘rsatadi.",
  "simlab.full": "To‘liq simulyatsiya",
  "simlab.period": "Bitta davr",
  "simlab.check.capacity": "Eng katta sig‘imni topish",
  "simlab.check.ridership": "Yo‘lovchilar bahosi",
  "simlab.check.peaks": "Ko‘cha cho‘qqilarini simulyatsiya qilish",
  "simlab.check.conflicts": "Transport to‘qnashuvlarini sanash",
  "simlab.run": "Simulyatsiyani ishga tushirish",
  "simlab.noLines": "Avval yo‘nalishlar qo‘shing",
  "simlab.journeyFirst": "Avval to‘liq simulyatsiyani ishga tushiring.",
  "simlab.step": "{total} qadamdan {n}-qadam: {step}",
  "simlab.step.calendar": "Kun ko‘rsatkichlari",
  "simlab.step.movement": "Harakat, {day}",
  "simlab.step.capacity": "Sig‘im, {period}",
  "simlab.step.road": "Ko‘cha cho‘qqisi, {peak}",
  "simlab.step.ridership": "Yoʻlovchilar oqimi",
  "simlab.step.ferry": "Paromlar, {period}",
  "simlab.ferry.roundTrip": "To‘liq aylanma",
  "simlab.ferry.trips": "Davrda {n} qatnov",
  "simlab.ferry.vessels": "Kemalar",
  "simlab.ferry.berthWaits": "Bandargoh kutishlari",
  "simlab.ferry.berthWaitsHint": "har yurishda, jami {min} daq",
  "simlab.ferry.pierWaits": "{pier}: har yurishda {waits} kutish, jami {min} daq (joylar: {berths}).",
  "simlab.ferry.left":
    "Davrdan keyin kemalar o‘rtacha hali {min} daq kechikmoqda: chekka bekatlardagi to‘xtash yetib olish uchun juda qisqa.",
  "simlab.ferry.method":
    "Har bir parom liniyasi temir yo‘l sinovidagi kechikkan jo‘nashlar bilan {runs} marta yurgizildi; {late}dan ko‘p kechikkan jo‘nash kechikkan hisoblanadi. Pristanning barcha joylari band bo‘lsa, kema tashqarida kutadi. Bir pristanni bo‘lishgan liniyalarning har biri uning joylariga ega.",
  "simlab.ridership.full":
    "Kuniga {trips} ta safar, ulardan {transit} tasi jamoat transportida ({zones} ta hudud).",
  "simlab.ridership.quick":
    "Tezkor baho: kuniga {trips} ta safar, ulardan {transit} tasi jamoat transportida ({zones} ta hudud, tezlik uchun birlashtirilgan).",
  "simlab.ridership.note": "Yoʻlovchilar oqimi modellashtirilmadi: {note}.",
  "simlab.done": "Simulyatsiya yakunlandi.",
  "simlab.paused": "Simulyatsiya pauzada.",
  "simlab.stopped": "Simulyatsiya to‘xtatildi.",
  "simlab.pause": "Pauza",
  "simlab.resume": "Davom ettirish",
  "simlab.saved": "Saqlangan simulyatsiyalar",
  "simlab.showInTables": "Jadvallarda ko'rsatish",
  "simlab.shownInTables": "Jadvallarda ko'rsatilgan",
  "simlab.runRecord": "Ishga tushirish yozuvi",
  "simlab.none": "Saqlangan simulyatsiya hali yo‘q.",
  "simlab.tag": "Ssenariy: {name}",
  "simlab.tagHidden":
    "Xarita bu simulyatsiya ssenariysiga, {name}, o‘ta olmaydi: u arxivlangan yoki o‘chirilgan.",
  "simlab.status.paused": "Pauzada",
  "simlab.stopFirst": "Avval to‘xtating",
  "simlab.replay": "Qayta ijro",
  "simlab.day": "Kun",
  "simlab.time": "Vaqt",
  "simlab.prefs.title": "Simulyatsiya",
};
