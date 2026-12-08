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
      "Amathebhu alandela: **Isilingisi**, **Dala**, **Imephu yesikimu**, **GIS**, **Amatafula** ne-**Okuthandwayo**, kanye nethebhu eyodwa kwesinye nesinye isengezo iphrojekthi esisebenzisayo. Efonini asezansi kwesikrini.",
      "Ngakwesokudla kukhona **Hlehlisa** ne-**Phinda**, (kanye no-⌘Z noma Ctrl+Z, no-⌘⇧Z noma Ctrl+Y), **insimbi** enokuhlolwa kwayo yonke imizila, kanye nesithombe sakho, esivula imenyu yakho.",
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
      "Imizila yesevisi igijima ngaphezu kwamathrekhi: unike ngayinye iziteshi zayo, izitimela nezikhawu, bese **Shicilela uhlelo lwezikhathi**. Imizila eshicilelwe iyiyona efundwa yisilingisi, imephu yesikimu namatafula.",
      "Amanye amathuluzi ezengezo zephrojekthi, njengesikebhe somshini wentambo, isikebhe noma ibhayisikili lempahla, avela eduze kwe-Umzila womgwaqo ne-Umzila kajantshi.",
    ],
  },
  {
    id: "simulator",
    title: "Isilingisi",
    body: [
      "I-**Hlola uhlelo** igijimisa imizila yephrojekthi isikhathi osikhethile (ukuphithizela kwasekuseni, emini, ukuphithizela kwakusihlwa, kusihlwa noma ezinye) futhi ikutshela ukuthi imizila ihambisana yini namathrekhi, ukuthi izitimela namabhasi ayasebenza ngesikhathi, ukuthi ukulibaziseka okuncane kuyanyamalala, ukuthi izitimela ezingaki umzila ngamunye ongazithwala nokuthi wonke umuntu uyafika yini. Bheka okuphumayo emephini.",
      "I-**Isikhathi sohambo A → B** ihlela uhambo oluvela emnyango luye komunye kunethiwekhi yakho: chofoza u-A, bese u-B, bese ukhetha **Suka ngo-** noma **Fika ngaphambi kuka-**.",
      "I-**Ukulingisa komgwaqo** igijimisa imizila yakho yomgwaqo ekuhambeni kwezimoto, ngezimoto nezibani zomgwaqo, kusukela emadephweni abo futhi libuye, kuseva. I-**Iminyaka** igijimisa usuku olulodwa lomfanekiso lohlobo ngalunye losuku bese ibhekelela ngaphezu kweminyaka noma izinsuku ozikhethile.",
      "Okuphuma ekugijimeni kugcinwa nephrojekthi, ukuze abanye bakwazi ukukuvula.",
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
      "**Imigwaqo**: chofoza umgwaqo ukuwulungiselele ngokwakho, ingxenye ngengxenye (umzila webhasi, ujantshi womahamba-phambili, ovaliwe ezimotweni), lapho i-OpenStreetMap iphutha noma ukuze uhlole ushintsho. Amathuluzi omgwaqo nokulingisa komgwaqo asebenzisa ukulungiselela kwakho. Umbono ofanayo uphinde ukalwe **ibanga lokuhamba** eduze kweziteshi, **ibanga phakathi kweziteshi** ngomzila ngamunye ne-**imephu yomsindo**.",
      "**Izifunda**: dweba noma ungenise izindawo bese wengeza lokho okwaziyo ngazo (inani labantu, imisebenzi, inani lomhlaba), okuza ngaphambi kwedatha evulekile. **Izindawo zesidingo** yizindawo zemodeli yesidingo sohambo.",
      "I-**Inani yabantu** ingenisa i-WorldPop noma i-GHSL, noma amafayela akho, bese ikhetha isendlalelo iphrojekthi esisebenzisayo. I-**Idatha yemephu** igcina ikhophi ye-OpenStreetMap nokuphakama komhlaba nephrojekthi, ukuze amathuluzi asheshe futhi wonke umuntu abone idatha efanayo.",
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
    ],
  },
  {
    id: "checks",
    title: "Ukuhlolwa nezimvo",
    body: [
      "**Insimbi** ibala ukuhlolwa kwayo yonke imizila, amaphutha kuqala, kanye nemizila, izitimela namadepho ethinteke. Khetha owodwa ukuze uye kuwo.",
      "Abaphawuli, abahleli nabanikazi bangashiya izimvo emephini nasemidwebeni; insimbi ikutshela futhi ngezimvo ezintsha emaphrojekthini akho.",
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
