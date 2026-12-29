import type { Guide } from "./types";

/** The guide to the whole app in Zulu (see `en.ts`). */
export const guideZu: Guide = [
  {
    id: "start",
    title: "Ukuqala",
    body: [
      "I-MobSimLab ikuvumela ukuhlela ezokuthutha zomphakathi emephini yangempela: dweba imizila yamabhasi, omahamba-phambili, isitimela sangaphansi komhlaba nojantshi, hlola ukuthi iyasebenza ngesikhathi, bese ubala izindleko nenzuzo yayo.",
      "Ikhasi **Amaphrojekthi** libala amaphrojekthi ongawavula. **Iphrojekthi entsha** ibuza igama, isifunda, lapho uqala khona (inethiwekhi engenalutho noma ikhophi yenye iphrojekthi) nezindlela zokuthutha ozihlelayo; bese iphrojekthi ivulwa ku-**Dala**. Vula imenyu yephrojekthi (inkinobho ⋯, ukuchofoza kwesokudla, noma ukucindezela isikhathi eside efonini) ukuze uqambe kabusha, wabelane, uphathe ukufinyelela, uphinde, ugcine kungobo yomlando noma ususe, noma ukhethe **Londoloza njengefayela le-.mslab**, equkethe yonke iphrojekthi ukuze ugcine ikhophi noma uyidlulisele kwenye i-MobSimLab.",
      "Abanikazi nabahleli bashintsha iphrojekthi; abaphawuli bengeza izimvo; izibukeli zibuka kuphela. Indima yakho kuphrojekthi ngayinye iboniswa ekhadini layo.",
    ],
  },
  {
    id: "top-bar",
    title: "Ibha ephezulu",
    body: [
      "I-**MSL** ikubuyisela ekhasini lamaphrojekthi (efonini, umcibisholo wokubuyela emuva wenza lokho). Eduze kwayo kunegama lephrojekthi: uma ungashintsha iphrojekthi, chofoza igama ukulihlele, bese ucindezela u-Enter noma uchofoze kwenye indawo ukuze ulondoloze igama elisha, noma u-Escape ukuze lihlale njengoba linjalo.",
      "Uphawu olulandela igama lukutshela ukuthi umsebenzi wakho ulondoloziwe yini. Konke kulondolozwa ngokuzenzakalelayo ngemva kwesikhashana kuguquko ngalunye; asikho isikhinkhi sokulondoloza. **Uphawu oluluhlaza** lusho ukuthi kulondoloziwe, **imicibisholo empunga** isho ukuthi kuyalondolozwa, **isexwayiso esiphuzi** sisho ukuthi uxhumano lunqamukile futhi izinguquko zakho zigcinwe kule divayisi ngenkathi i-MobSimLab izama futhi, kanti **iphutha elibomvu** lisho ukuthi iseva yala inguquko: lichofoze ukuze uzame futhi. Beka isikhombi phezu kophawu ukuze ufunde imininingwane.",
      "Amathebhu alandela: **Sim Lab**, **Dala**, **Imephu yesikimu**, **GIS**, **Amatafula** ne-**Okuthandwayo**, kanye nethebhu eyodwa kwesinye nesinye isengezo iphrojekthi esisebenzisayo. Efonini asezansi kwesikrini.",
      "Ngakwesokudla kukhona **Hlehlisa** no-**Phinda** (futhi ⌘Z noma Ctrl+Z, no-⌘⇧Z noma Ctrl+Y), **Umlando wezinguqulo**, abantu abavule iphrojekthi, nesithombe sakho, esivula imenyu yakho.",
    ],
  },
  {
    id: "menu",
    title: "Imenyu yakho",
    body: [
      "Chofoza isithombe sakho phezulu ngakwesokudla. Isithombe sakho siphuma ohlelweni lokungena lwenhlangano yakho (isibonelo i-Authentik); uma usishintsha lapho, i-MobSimLab ibonisa esisha ngaphakathi kwehora noma lapho ungena kwesilandelayo. Uma kungekho sithombe, ubona onhlamvukazi bokuqala begama lakho.",
      "**Izilungiselelo zomsebenzisi** ziveza igama lakho, ikheli le-imeyili nendima yakho evela ohlelweni lokungena, kanye nolimi lwakho. Ithebhu ye-**Izilungiselelo zohlelo lokusebenza** ngaphakathi inesihloko (esikhanyayo, esimnyama noma sedivayisi), izindawo zokuthinta ezinkulu, ukunyakaza okuncishisiwe nemizila kajantshi emephini. Izilungiselelo zigcinwa ku-akhawunti yakho, ngakho zikulandela kwamanye amadivayisi.",
      "**Ama-ejenti axhunyiwe** abala izinhlelo zokusebenza ze-AI ozixhumile. Abanikazi nabaphathi babona nama-**Izilungiselelo zomlawuli**: abasebenzisi, imithetho yokubhalisa nelogi yokucwaninga.",
      "**Umhlahlandlela** uvula lo mbhalo, **Qala uhambo** (ngaphakathi kwephrojekthi) ukhombisa ingxenye ngayinye yesikrini ngokulandelana, futhi **Mayelana ne-MobSimLab** inikeza inguqulo, ilayisense nezixhumanisi zekhodi yomthombo nemibhalo.",
    ],
  },
  {
    id: "map",
    title: "Imephu",
    body: [
      "Hudula ukuze unyakazise, jikisa noma ucindezele ngeminwe emibili ukuze usondeze, bese uhudula ngenkinobho yesokudla noma ngeminwe emibili ukuze ujikise futhi ukhothame. Ibhokisi le-**sesha** litholela idolobha, umgwaqo, isiteshi noma ikheli.",
      "Inkinobho ye-**Izendlalelo** ibala sonke isendlalelo imephu engasibonisa: amathrekhi, iziteshi, imizila yesevisi, iziteshi zamabhasi, amadepho, ukwakheka kwemigwaqo nezifunda zephrojekthi, izendlalelo zethuluzi elivuliwe, izendlalelo zokusiza (izakhiwo eziseduze nenethiwekhi, imigwaqo esetshenziswa yimizila yesevisi) nezithombe. Isendlalelo esiphezulu sidwetshwa phezulu: hudula isendlalelo ngesibambo saso ukushintsha ukulandelana, siphendule sivuliwe noma sivaliwe, uphinde uvule izilungiselelo zaso zokungabonakali (futhi ezithombeni, imodi yokuhlanganisa efana nokuphindaphinda yomthunzi wezintaba). Ngezansi kwaso, iqembu lemephu eyisisekelo lisebenza ngendlela efanayo, njalo ngaphansi kwezendlalelo: imephu ye-OpenFreeMap (isitayela sayo sikhethwa ezilungiselelweni zayo), amagama ayo ezindawo nemigwaqo, nesithombe ngasinye sasemoyeni noma sesathelayithi. Vula ngezinga olidingayo uphinde uzihlele, isibonelo isithombe sasemoyeni ngaphezu kwemephu namagama phezulu.",
    ],
  },
  {
    id: "street-lines",
    title: "Dala: imizila yomgwaqo",
    body: [
      "Ku-**Dala**, khetha **Umzila womgwaqo** ukudweba imizila yamabhasi, i-BRT, amabhasi kagesi nabhasi bezifunda emigwaqweni. Sondeza kuze kufike ezingeni lomgwaqo; imigwaqo ziyazilayisha ngenkathi unyakazisa imephu.",
      "Khetha indlela yokuthutha uphinde unikeze umzila igama, bese uchofoza imephu ukuze ubeke iziteshi: umzila landela imigwaqo imoto engayisebenzisa, kusuka esiteshini kuya kwesinye. Hudula isiteshi ukuze usinyakazise. Iphaneli ibonisa ubude bomzila, isikhathi sohambo, izikhawu, uhlelo lwezikhathi nedepho, futhi ibale izinkinga.",
      "**Amadepho** uyingxenye yamathuluzi emigwaqo: beka idepho uphinde ulungiselele indawo yokupaka nezakhiwo zayo; imizila iqala futhi iqede usuku lwayo lapho.",
    ],
  },
  {
    id: "railways",
    title: "Dala: imizila kajantshi",
    body: [
      "Khetha **Umzila kajantshi** ukudweba imizila yomahamba-phambili, ujantshi olula, isitimela sangaphansi komhlaba, sasemakhaya, sezifunda, sasemadolobheni nesisheshayo kakhulu ngesilinganiso: iziteshi, izitimela, izishintshi nezindawo zokuweqa.",
      "Qala ngokukhetha indlela yokuthutha: ububanzi bethrekhi, ibanga phakathi kwamathrekhi, ibanga lokugoba, izimambuka, isivinini namapulatifomu kuphuma lapho. Dweba iziteshi, bese ojantshi phakathi kwazo, uphinde wengeze izishintshi lapho imizila ihlangana khona. Umhleli ucwaninga umdwebo ngemithetho yokuklama yendlela yokuthutha ngenkathi usebenza futhi ukhombisa ubude nomthambeka eduze kwesitimela.",
      "Imizila yesevisi ihamba phezu komzila wesitimela: nika ngamunye izitobhi, isitimela nesikhawu, bese ucindezela **Qalisa ukulingisa** ku-Sim Lab, ehlela isimiso sayo. I-Sim Lab, Uhlelo namaThebula kufunda imizila ehleliwe.",
      "Amanye amathuluzi ezengezo zephrojekthi, njengesikebhe somshini wentambo, isikebhe noma ibhayisikili lempahla, avela eduze kwe-Umzila womgwaqo ne-Umzila kajantshi.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Hlola uhlelo** iqhuba iphrojekthi kuseva: **Ukulingisa okuphelele** kuyo yonke iminyaka yokulingisa, noma **Isikhathi esisodwa** losuku. Maka okufanele kubalwe: **Thola umthamo omkhulu**, **Ukulinganisa kwabagibeli**, **Lingisa izikhathi eziphezulu zomgwaqo** (imigqa yasemigwaqweni ethrafikini, isuka emadepho futhi ibuyele) kanye no-**Bala ukungqubuzana kwezimoto**.",
      "Ikhonsoli yemilayezo ibonisa isinyathelo ngasinye njengoba siqhuba; bese ubuka ukudlalwa kabusha ebalazweni. Iminyaka yokulingisa isethwa ku-**Okuthandwayo**, **Ikhalenda neminyaka**.",
      "**Isikhathi sohambo A → B** ihlela uhambo olusuka emnyango kuya emnyango kunethiwekhi yakho ngemva kokuthi ukulingisa okugcwele sekuqhubile: chofoza u-A, bese u-B, ukhethe **Suka ngo-** noma **Fika ngaphambi kuka-**.",
      "Ukuqhuba kugcinwa ngaphansi kwe-**Ukulingisa okugciniwe** kanye nesimo esikuqhubile, ukuze abanye bakuvule. AmaThebula athatha inani labagibeli ekulingiseni okugcwele kokugcina okune-**Ukulinganisa kwabagibeli**. Ukuze usebenzise okudala, cindezela **Bonisa kumaThebula** ngaphansi kwakho.",
    ],
  },
  {
    id: "schematic",
    title: "Imephu yesikimu",
    body: [
      "Ithebhu ye-**Imephu yesikimu** idweba yonke imizila yephrojekthi njengemephu yezokuthutha, enezingxenye eziqondile nezingu-45° neziteshi ezihlanganisiwe njengezindawo zokushintsha, kanye nomzila ngamunye uwodwa njengemephu yomugqa. Iziteshi zemizila ehlukene ezinegama elifanayo eziseduze zingesiteshi esisodwa. Layisha imephu njengezithombe futhi udwebe izindawo zemali yokugibela emephini yenethiwekhi yemali yokugibela yesifunda.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Imigwaqo**: thepha umgwaqo ukuze uwuhlele ngokwakho, isigaba ngesigaba (imizila yamabhasi, amabhayisikili namathilamu, isivinini, izintambo ezingaphezulu), lapho i-OpenStreetMap inephutha khona noma ukuhlola ushintsho. Amathuluzi emigqa nokulingisa umgwaqo kusebenzisa uhlelo lwakho.",
      "**Izifunda**: dweba noma ungenise izindawo bese ufaka okwaziyo ngazo (inani labantu, imisebenzi, inani lomhlaba), okuqala ngaphambi kwedatha evulekile. Ngaphansi kwazo, **Inani yabantu** ingenisa i-WorldPop noma i-GHSL, noma amafayela akho, futhi ikhethe isendlalelo esisetshenziswa yiphrojekthi.",
      "**Izindawo zesidingo** yizindawo zemodeli yesidingo. Ngaphansi kwazo, **Ukuhamba uye esitobhini** ilinganisa ukufinyelela ngokuhamba ngezinyawo nebanga phakathi kwezitobhi, kanti **Ukufinyelela ezindaweni** ilinganisa lapho abantu bangafinyelela khona. Ibalazwe lomsindo liyisendlalelo: livule enkinobheni yezendlalelo.",
    ],
  },
  {
    id: "tables",
    title: "Amatafula",
    body: [
      "Ithebhu ye-**Amatafula** ivula ngesifinyezo senethiwekhi, izinombolo zezinto nezinsizakalo nenqwaba yezimoto. Ngemva kwalokho kuza **amathebula ezindleko** (izindleko zokwakha nezokusebenza ngonyaka, ezephansi, ezimaphakathi nezphezulu), **amathebula enzuzo** (inani labagibeli, i-GDP, inani lomhlaba, imali yentela nokufinyelela emisebenzini nezinsizakalweni), **imodeli yesidingo sohambo**, **imali engenayo yemali yokugibela** kanye ne-**Ukuhlola**, okuqhathanisa izindleko nenzuzo ngonyaka nonyaka, kanye nokuhlolwa kokuzwela nokuhlaziya izimo eziningi.",
      "Izinombolo ziyizilinganiso ezicatshangelwe kahle zokubeka iphrojekthi esimweni, hhayi isabelomali noma isibikezelo. Noma yiliphi inani elingemuva kwazo lingashintshwa kuphrojekthi, nomthombo walo ubonisiwe eduze kwalo.",
    ],
  },
  {
    id: "preferences",
    title: "Okuthandwayo",
    body: [
      "Ithebhu ye-**Okuthandwayo** iqukethe okuthinta yonke iphrojekthi: incazelo yayo nesifunda, imali, isikhathi sohambo ezimotweni, imithetho yokuklama yendlela yokuthutha ngayinye, izimoto (izimoto zekhathalogi iphrojekthi esizisebenzisayo, ezakho nenqwaba), ikhalenda neminyaka, amanani emodeli yesidingo sohambo nezengezo iphrojekthi esizisebenzisayo. Izinguquko lapho zithinta noma ikuphi lapho inani lisetshenziswa khona; **Sebenzisa inani lomtapo wolwazi** libuyisela inani elilodwa.",
      "**Indawo yephrojekthi** kanye ne-**Idatha yemephu** (ukuthi i-OpenStreetMap nokuphakama komhlaba kuyalandwa noma kufundwa ngqo) kuphezulu kwethebhu.",
    ],
  },
  {
    id: "checks",
    title: "Ukuhlolwa nezimvo",
    body: [
      "Ithebhu ethi **Ukuhlola** yekhonsoli yemilayezo, ngezansi kwesikrini, ibala ukuhlolwa kwayo yonke imodi, amaphutha kuqala, nemigqa, ojantshi namadepho ahlobene nawo. Khetha okukodwa ukuze uye kukho.",
      "Abaphawuli, Abahleli Nabanikazi bangashiya amazwana ebalazweni nasemidwebeni. Ithebhu ethi **Ukuphawula** yekhonsoli yemilayezo iyawabala.",
    ],
  },
  {
    id: "agents",
    title: "Ama-ejenti e-AI",
    body: [
      "Xhuma i-Claude noma olunye uhlelo lokusebenza olukhuluma i-Model Context Protocol (MCP) kusukela ku-**Ama-ejenti axhunyiwe** kumenyu yakho, bese uyayicela ukuthi yakhe izimo zeziteshi nemizila, izihlole ngemithetho yohambo, izithuthukise futhi iziqhathanise. I-ejenti isebenzisa i-akhawunti yakho ye-AI; i-MobSimLab ayigijimisi noma ikhokhele imodeli ye-AI. Ungabona okwenziwe yi-ejenti futhi uyinqamule noma nini.",
    ],
  },
  {
    id: "more",
    title: "Usizo olwengeziwe",
    body: [
      "Imibhalo egcwele, enawo wonke amanani nezindlela, ixhunywe ku-**Mayelana ne-MobSimLab** kumenyu yakho. Uma okuthile kungasebenzi njengoba kuchaziwe, **Bika inkinga** nayo ifinyeleleka lapho.",
    ],
  },
];
