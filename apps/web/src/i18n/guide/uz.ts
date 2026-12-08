import type { Guide } from "./types";

/** The guide to the whole app in Uzbek (see `en.ts`). */
export const guideUz: Guide = [
  {
    id: "start",
    title: "Boshlash",
    body: [
      "MobSimLab jamoat transportini haqiqiy xaritada rejalashtirish imkonini beradi: avtobus, tramvay, metro va poyezd yoʻnalishlarini chizing, ularning oʻz vaqtida qatnashini tekshiring, narxi va foydasini hisoblang.",
      "**Loyihalar** sahifasi ochish mumkin boʻlgan loyihalar roʻyxatini koʻrsatadi. **Yangi loyiha** nomini, hududini, boshlangʻich nuqtasini (boʻsh tarmoq yoki boshqa loyiha nusxasi) va rejalashtirayotgan transport turlarini soʻraydi; keyin loyiha **Yaratish** boʻlimida ochiladi. Loyiha menyusini oching (⋯ tugmasi, sichqonchaning oʻng tugmasi yoki telefonda uzoq bosish): nomini oʻzgartirish, ulashish, kirishni boshqarish, nusxa olish, arxivlash yoki oʻchirish mumkin, yoki butun loyihani oʻz ichiga olgan **.mslab fayli sifatida saqlash** ni tanlang — shu bilan nusxasini saqlab qoʻyish yoki boshqa MobSimLab ga koʻchirish mumkin.",
      "Egalar va muharrirlar loyihani oʻzgartiradi; izohlovchilar izoh qoʻshadi; kuzatuvchilar faqat koʻradi. Har bir loyihadagi rolingiz uning kartochkasida koʻrsatiladi.",
    ],
  },
  {
    id: "top-bar",
    title: "Yuqori qator",
    body: [
      "**MSL** sizni loyihalar sahifasiga qaytaradi (telefonda buni orqaga strelkasi bajaradi). Yonida loyiha nomi turadi: loyihani oʻzgartira olsangiz, nomni bosib tahrirlang, soʻng Enter bosing yoki boshqa joyni bosib saqlang, yoki Escape bilan avvalgicha qoldiring.",
      "Nomdan keyingi belgi ishingiz saqlanganini koʻrsatadi. Hammasi har bir oʻzgarishdan biroz keyin avtomatik saqlanadi; «Saqlash» tugmasi yoʻq. **Yashil belgi** — saqlandi, **kulrang strelkalar** — saqlanmoqda, **sariq ogohlantirish** — ulanish uzildi va oʻzgarishlar shu qurilmada saqlanib turibdi, MobSimLab qayta ulanishga urinmoqda, **qizil xato** — server oʻzgarishni rad etdi: qayta urinish uchun bosing. Tafsilotni oʻqish uchun belgi ustiga kursorni olib boring.",
      "Boʻlimlar: **Simulyator**, **Yaratish**, **Sxema**, **GIS**, **Jadvallar** va **Sozlamalar**, shuningdek loyiha ishlatadigan har bir qoʻshimcha uchun bittadan boʻlim. Telefonda ular ekran pastida joylashgan.",
      "Oʻng tomonda **Bekor qilish** va **Qaytarish** (⌘Z yoki Ctrl+Z, ⌘⇧Z yoki Ctrl+Y), barcha yoʻnalishlar tekshiruvlari bilan **qoʻngʻiroq** va menyuni ochadigan rasmingiz turadi.",
    ],
  },
  {
    id: "menu",
    title: "Menyuingiz",
    body: [
      "Yuqori oʻngdagi rasmingizni bosing. Rasm tashkilotingizning kirish tizimidan (masalan, Authentik) olinadi; u yerda oʻzgartirsangiz, MobSimLab yangisini bir soat ichida yoki keyingi kirishingizda koʻrsatadi. Rasm boʻlmasa, ismingizning bosh harflari koʻrinadi.",
      "**Foydalanuvchi sozlamalari** kirish tizimidan olingan ismingiz, elektron pochta manzilingiz va rolingizni, shuningdek tilingizni koʻrsatadi. Uning ichidagi **Ilova sozlamalari** boʻlimida mavzu (yorugʻ, qorongʻi yoki qurilma kabi), kattaroq bosish joylari, kamaytirilgan harakat va xaritadagi temir yoʻl izlari bor. Sozlamalar hisobingizda saqlanadi, shuning uchun boshqa qurilmalarda ham amal qiladi.",
      "**Ulangan agentlar** ulangan sunʼiy intellekt ilovalarini roʻyxatlaydi. Egalar va administratorlar **Administrator sozlamalari** ni ham koʻradi: foydalanuvchilar, roʻyxatdan oʻtish qoidalari va audit jurnali.",
      "**Qoʻllanma** shu matnni ochadi, **Tanishuv sayohati** (loyiha ichida) ekranning har bir qismini navbat bilan koʻrsatadi, **MobSimLab haqida** esa versiya, litsenziya va manba kodi hamda hujjatlarga havolalarni beradi.",
    ],
  },
  {
    id: "map",
    title: "Xarita",
    body: [
      "Surish uchun sudrang, yaqinlashtirish uchun aylantiring yoki ikki barmoq bilan siqing, burish va egish uchun oʻng tugma yoki ikki barmoq bilan sudrang. **Qidiruv** maydoni shahar, koʻcha, bekat yoki manzilni topadi.",
      "**Qatlamlar** tugmasi xarita koʻrsata oladigan har bir qatlamni roʻyxatlaydi: loyihaning relslari, bekatlari, qatnov yoʻnalishlari, avtobus toʻxtash joylari, depolari, koʻcha joylashuvlari va hududlari, ochiq vositaning qatlamlari, yordamchi qatlamlar (tarmoq yaqinidagi binolar, yoʻnalishlar foydalanadigan koʻchalar) va tasvirlar. Eng yuqori qatlam tepada chiziladi: tartibni oʻzgartirish uchun qatlamni tutqichidan sudrang, uni yoqing yoki oʻchiring va shaffoflik uchun sozlamalarini oching (tasvirlar uchun relef soyasi uchun koʻpaytirish kabi aralashtirish rejimi ham bor). Uning ostida asosiy xaritalar guruhi xuddi shunday ishlaydi va doim qatlamlar ostida turadi: OpenFreeMap xaritasi (uslubi sozlamalarida tanlanadi), joy va koʻcha nomlari hamda har bir aerofoto yoki sunʼiy yoʻldosh tasviri. Kerakli miqdorda yoqing va tartiblang, masalan xarita ustida aerofoto, uning ustida nomlar.",
    ],
  },
  {
    id: "street-lines",
    title: "Yaratish: koʻcha yoʻnalishlari",
    body: [
      "**Yaratish** boʻlimida **Koʻcha yoʻnalishi** ni tanlab, avtobus, BRT, trolleybus va shaharlararo avtobus yoʻnalishlarini koʻchalar boʻylab chizing. Koʻcha darajasigacha yaqinlashtiring; xarita surilganda koʻchalar oʻzi yuklanadi.",
      "Transport turini tanlab, yoʻnalishga nom bering, soʻng bekatlarni qoʻyish uchun xaritani bosing: yoʻnalish transport yura oladigan koʻchalar boʻylab bekatdan bekatga boradi. Bekatni siljitish uchun sudrang. Panel yoʻnalish uzunligi, yoʻl vaqti, qatnov oraligʻi, jadval va depoga oid maʼlumotni koʻrsatib, muammolarni roʻyxatlaydi.",
      "**Depolar** koʻcha vositalarining bir qismi: depo qoʻying va uning turargohi hamda binolarini sozlang; yoʻnalishlar kunini shu yerda boshlab, shu yerda tugatadi.",
    ],
  },
  {
    id: "railways",
    title: "Yaratish: relsli yoʻnalishlar",
    body: [
      "**Relsli yoʻnalish** ni tanlab, tramvay, yengil temir yoʻl, metro, shahar atrofi, mintaqaviy, shaharlararo va yuqori tezlikli yoʻnalishlarni masshtabda chizing: bekatlar, relslar, strelkalar va kesishmalar.",
      "Avval transport turini tanlang: izning kengligi, yoʻllar oraligʻi, burilish radiusi, qiyalik, tezlik va platformalar undan olinadi. Bekatlarni, soʻng ular orasidagi relslarni chizing va yoʻnalishlar kesishgan joyga strelkalar qoʻshing. Muharrir siz ishlayotganingizda chizmani transport turining loyihalash qoidalari bilan tekshiradi va rels boʻylab balandlik hamda qiyalikni koʻrsatadi.",
      "Qatnov yoʻnalishlari relslar boʻylab yuradi: har biriga toʻxtash joylari, poyezdlar va qatnov oraligʻini bering, soʻng **Jadvalni eʼlon qilish** ni bosing. Eʼlon qilingan yoʻnalishlarni Simulyator, Sxema va Jadvallar oʻqiydi.",
      "Loyiha qoʻshimchalarining boshqa vositalari, masalan arqonli yoʻl, parom yoki yuk velosipedi, Koʻcha yoʻnalishi va Relsli yoʻnalish yonida paydo boʻladi.",
    ],
  },
  {
    id: "simulator",
    title: "Simulyator",
    body: [
      "**Tizimni sinash** loyiha yoʻnalishlarini siz tanlagan davr (ertalabki gavjumlik, kunduz, kechki gavjumlik, kech yoki boshqalar) uchun ishga tushiradi va yoʻnalishlar relslarga sigʻishini, poyezd va avtobuslar oʻz vaqtida yurishini, kichik kechikishlar yoʻqolishini, har bir yoʻnalish nechta poyezdni sigʻdira olishini va hamma yetib borishini aytadi. Xaritada natijani koʻring.",
      "**Safar vaqti A → B** tarmogʻingiz boʻylab eshikdan eshikkacha safarni rejalashtiradi: A, soʻng B ni bosing va **Joʻnash vaqti** yoki **Yetib kelish vaqti** ni tanlang.",
      "**Yoʻl simulyatsiyasi** koʻcha yoʻnalishlaringizni avtomobillar va svetoforlari bor harakat oqimida depolaridan qaytguncha serverda ishga tushiradi. **Yillar** har bir kun turining bitta namunaviy kunini ishga tushirib, ularni tanlangan yillar yoki kunlar boʻyicha jamlaydi.",
      "Ishga tushirish natijalari loyiha bilan birga saqlanadi, shuning uchun boshqalar ularni ocha oladi.",
    ],
  },
  {
    id: "schematic",
    title: "Sxema",
    body: [
      "**Sxema** boʻlimi loyihaning barcha yoʻnalishlarini transport sxemasi sifatida chizadi: vertikal va 45° qismlar bilan, almashish joyi sifatida birlashtirilgan bekatlar bilan, shuningdek har bir yoʻnalishni alohida chiziq xaritasi sifatida koʻrsatadi. Bir-biriga yaqin joylashgan bir xil nomli turli yoʻnalishlar bekatlari bitta bekat boʻladi. Xaritalarni rasm sifatida eksport qiling va hududiy yoʻl haqi uchun tarmoq xaritasiga yoʻl haqi zonalarini chizing.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Koʻchalar**: OpenStreetMap xato qilgan joyda yoki oʻzgarishni sinash uchun koʻchani bosib, uni segmentma-segment oʻzingiz sozlang (avtobus qatori, tramvay izi, avtomobillar uchun yopiq). Yoʻl vositalari va yoʻl simulyatsiyasi sizning sozlamalaringizdan foydalanadi. Shu koʻrinishning oʻzi bekatlar atrofida **piyoda yetib borish masofasi**, har bir yoʻnalish boʻylab **bekatlar orasidagi masofa** va **shovqin xaritasi** ni oʻlchaydi.",
      "**Hududlar**: hududlarni chizing yoki import qiling va ular haqidagi bilganingizni (aholi, ish oʻrinlari, yer qiymati) kiriting; bu ochiq maʼlumotlardan ustun turadi. **Talab zonalari** — safar talabi modelining hududlari.",
      "**Aholi** WorldPop yoki GHSL maʼlumotlarini yoki oʻz fayllaringizni import qilib, loyiha ishlatadigan qatlamni tanlaydi. **Xarita maʼlumotlari** OpenStreetMap nusxasi va relef balandligini loyiha bilan birga saqlaydi, shuning uchun vositalar tez ishlaydi va hamma bir xil maʼlumotni koʻradi.",
    ],
  },
  {
    id: "tables",
    title: "Jadvallar",
    body: [
      "**Jadvallar** boʻlimi tarmoq qisqacha mazmuni, obyektlar soni hamda qatnovlar va park bilan ochiladi. Undan keyin **xarajat jadvallari** (qurilish va yillik ekspluatatsiya xarajatlari, past, oʻrta va yuqori), **foyda jadvallari** (yoʻlovchilar soni, YaIM, yer qiymati, soliq tushumlari va ish hamda xizmatlarga kirish), **safar talabi modeli**, **yoʻl haqidan daromad** va xarajatni yildan yilga foyda bilan solishtiradigan **baholash**, shuningdek sezgirlik sinovlari va koʻp stsenariyli tahlil keladi.",
      "Raqamlar loyihani kontekstga qoʻyish uchun oʻylab topilgan baholar, byudjet yoki bashorat emas. Ularning ortidagi har qanday qiymatni loyiha uchun oʻzgartirish mumkin, manbasi yonida koʻrsatiladi.",
    ],
  },
  {
    id: "preferences",
    title: "Sozlamalar",
    body: [
      "**Sozlamalar** boʻlimida butun loyihaga tegishli narsalar bor: taʼrifi va hududi, valyuta, transportdagi yoʻl vaqti, har bir transport turining loyihalash qoidalari, transport vositalari (loyiha ishlatadigan katalog vositalari, oʻz vositalaringiz va park), kalendar va yillar, safar talabi modeli qiymatlari hamda loyiha ishlatadigan qoʻshimchalar. Bu yerdagi oʻzgarishlar qiymat ishlatilgan hamma joyga taʼsir qiladi; **Kutubxona qiymatidan foydalanish** bitta qiymatni asliga qaytaradi.",
    ],
  },
  {
    id: "checks",
    title: "Tekshiruvlar va izohlar",
    body: [
      "**Qoʻngʻiroq** barcha yoʻnalishlar tekshiruvlarini, avval xatolarni, shuningdek ularga tegishli yoʻnalishlar, relslar va depolarni roʻyxatlaydi. Biriga oʻtish uchun uni tanlang.",
      "Izohlovchilar, muharrirlar va egalar xarita va sxemalarga izoh qoldira oladi; qoʻngʻiroq loyihalaringizdagi yangi izohlar haqida ham xabar beradi.",
    ],
  },
  {
    id: "agents",
    title: "Sunʼiy intellekt agentlari",
    body: [
      "Menyudagi **Ulangan agentlar** orqali Claude yoki Model Context Protocol (MCP) tilini biladigan boshqa ilovani ulang va undan bekatlar hamda yoʻnalishlar stsenariylarini qurishni, ularni qatnov qoidalari bilan tekshirishni, yaxshilashni va solishtirishni soʻrang. Agent oʻzingizning sunʼiy intellekt hisobingizdan foydalanadi; MobSimLab hech qanday sunʼiy intellekt modelini ishga tushirmaydi va uning uchun toʻlamaydi. Agent nima qilganini koʻrishingiz va uni istalgan vaqtda uzishingiz mumkin.",
    ],
  },
  {
    id: "more",
    title: "Qoʻshimcha yordam",
    body: [
      "Har bir qiymat va usulni oʻz ichiga olgan toʻliq hujjatlarga menyudagi **MobSimLab haqida** orqali oʻtish mumkin. Biror narsa tavsiflangandek ishlamasa, **Muammo haqida xabar berish** ham oʻsha yerda.",
    ],
  },
];
