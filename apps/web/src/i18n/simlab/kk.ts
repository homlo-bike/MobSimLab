import { simlabEn } from "./en";

/** kk messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabKk: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Бүкіл жүйені немесе бір кезеңді серверде модельдеңіз. Консоль әр қадамды орындалу кезінде көрсетеді.",
  "simlab.full": "Толық модельдеу",
  "simlab.period": "Бір кезең",
  "simlab.check.capacity": "Ең үлкен сыйымдылықты табу",
  "simlab.check.ridership": "Жолаушылар бағасы",
  "simlab.check.peaks": "Көше шыңдарын модельдеу",
  "simlab.check.conflicts": "Көлік қақтығыстарын санау",
  "simlab.run": "Модельдеуді іске қосу",
  "simlab.noLines": "Алдымен бағыттар қосыңыз",
  "simlab.journeyFirst": "Алдымен толық модельдеуді іске қосыңыз.",
  "simlab.step": "{total} қадамның {n}-і: {step}",
  "simlab.step.calendar": "Күн көрсеткіштері",
  "simlab.step.movement": "Қозғалыс, {day}",
  "simlab.step.capacity": "Сыйымдылық, {period}",
  "simlab.step.road": "Көше шыңы, {peak}",
  "simlab.step.ridership": "Жолаушылар ағыны",
  "simlab.step.ferry": "Паромдар, {period}",
  "simlab.ferry.roundTrip": "Толық айналым",
  "simlab.ferry.trips": "Кезеңде {n} рейс",
  "simlab.ferry.vessels": "Кемелер",
  "simlab.ferry.berthWaits": "Айлақты күту",
  "simlab.ferry.berthWaitsHint": "әр жүрісте, барлығы {min} мин",
  "simlab.ferry.pierWaits": "{pier}: әр жүрісте {waits} күту, барлығы {min} мин (айлақ орындары: {berths}).",
  "simlab.ferry.left":
    "Кезеңнен кейін кемелер орта есеппен әлі {min} мин кешігеді: соңғы аялдамалардағы тұрақ қуып жетуге тым қысқа.",
  "simlab.ferry.method":
    "Әр паром желісі теміржол сынағының кешіккен жөнелтілімдерімен {runs} рет жүргізілді; {late}-тан көп кешіккен жөнелтілім кешіккен деп саналады. Айлақтың барлық орындары бос болмаған кезде кеме сыртта күтеді. Ортақ айлақты пайдаланатын желілердің әрқайсысына оның орындары тиесілі.",
  "simlab.ridership.full": "Күніне {trips} сапар, оның {transit} қоғамдық көлікпен (аймақтар: {zones}).",
  "simlab.ridership.quick":
    "Жылдам бағалау: күніне {trips} сапар, оның {transit} қоғамдық көлікпен (аймақтар: {zones}, жылдамдық үшін біріктірілген).",
  "simlab.ridership.note": "Жолаушылар ағыны модельденбеді: {note}.",
  "simlab.done": "Модельдеу аяқталды.",
  "simlab.paused": "Модельдеу кідіртілді.",
  "simlab.stopped": "Модельдеу тоқтатылды.",
  "simlab.pause": "Кідірту",
  "simlab.resume": "Жалғастыру",
  "simlab.saved": "Сақталған модельдеулер",
  "simlab.none": "Сақталған модельдеу әзірге жоқ.",
  "simlab.tag": "Сценарий: {name}",
  "simlab.tagHidden":
    "Карта бұл симуляцияның сценарийіне ауыса алмайды, {name}: ол мұрағатталған немесе жойылған.",
  "simlab.status.paused": "Кідіртілген",
  "simlab.stopFirst": "Алдымен тоқтатыңыз",
  "simlab.replay": "Қайта ойнату",
  "simlab.day": "Күн",
  "simlab.time": "Уақыт",
  "simlab.prefs.title": "Модельдеу",
};
