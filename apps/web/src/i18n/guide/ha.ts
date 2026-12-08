import type { Guide } from "./types";

/** The guide to the whole app in Hausa (see `en.ts`). */
export const guideHa: Guide = [
  {
    id: "start",
    title: "Fara aiki",
    body: [
      "MobSimLab yana ba ka damar tsara sufurin jama'a a kan taswira ta gaske: zana layukan bas, tram, metro da dogo, gwada ko suna tafiya a kan lokaci, da kimanta kuɗin da suke ci da amfanin da suke kawowa.",
      "**Shafin ayyuka** yana lissafa ayyukan da za ka iya buɗewa. **Sabon aiki** yana tambayar suna, yanki, daga ina za a fara (hanyar sadarwa maras komai ko kwafin wani aiki) da hanyoyin sufuri da kake niyyar amfani da su; sannan aikin yana buɗewa a kan **Ƙirƙira**. Buɗe menu na aiki (maɓallin ⋯, danna dama, ko dogon danna a waya) don sake masa suna, rabawa, sarrafa shiga, kwafi, ajiyewa a taskar adana ko share shi, ko zaɓi **Ajiye a matsayin fayil ɗin .mslab**, wanda ke ɗauke da dukan aikin domin ka riƙe kwafi ko ka mayar da shi zuwa wani MobSimLab.",
      "Masu mallaka da masu gyara suna canza aiki; masu sharhi suna ƙara sharhi; masu kallo suna kallo kawai. Matsayinka a kowane aiki yana nunawa a kan katin sa.",
    ],
  },
  {
    id: "top-bar",
    title: "Sandar sama",
    body: [
      "**MSL** yana mayar da kai shafin ayyuka (a waya, kibiyar komawa tana yin haka). A kusa da shi akwai sunan aikin: idan an yarda maka ka canza aikin, danna sunan don canza shi, sannan danna Enter ko ka danna wani wuri don riƙe sabon sunan, ko Escape don barin shi yadda yake.",
      "Alamar bayan suna tana nuna ko an ajiye aikinka. Ana ajiye komai jim kaɗan bayan kowane canji; babu maɓallin Ajiye. **Alamar kore ta daidai** tana nufin an ajiye, **kibiyoyin toka** suna nufin ana ajiyewa, **gargaɗin rawaya** yana nufin haɗin ya katse kuma ana riƙe canje-canjenka a wannan na'ura yayin da MobSimLab ke ci gaba da ƙoƙari, kuma **kuskuren ja** yana nufin sabar ta ƙi canjin: danna shi don sake gwadawa. Nuna alamar da maɓallin linzamin don karanta cikakkun bayanai.",
      "Shafuka suna biyo baya: **Mai kwaikwayo**, **Ƙirƙira**, **Taswirar zane**, **GIS**, **Teburori** da **Zaɓuɓɓuka**, tare da shafi ɗaya ga kowace ƙarin manhaja da aikin ke amfani da ita. A waya suna ƙasan allo.",
      "A dama akwai **Soke** da **Sake yi** (haka kuma ⌘Z ko Ctrl+Z, da ⌘⇧Z ko Ctrl+Y), **ƙararrawa** mai ɗauke da binciken kowace hanyar sufuri, da hotonka, wanda ke buɗe menu naka.",
    ],
  },
  {
    id: "menu",
    title: "Menu naka",
    body: [
      "Danna hotonka a sama dama. Hotonka yana fitowa daga shigar ƙungiyarka (misali Authentik); idan ka canza shi a can, MobSimLab yana nuna sabon cikin awa ɗaya ko a shigarka ta gaba. Idan babu hoto, kana ganin baƙaƙen sunanka na farko.",
      "**Saitunan mai amfani** suna nuna sunanka, adireshin imel ɗinka da matsayinka daga shigar, da harshenka. Shafin **Saitunan manhaja** a ciki yana ɗauke da jigo (haske, duhu ko na na'ura), manyan wuraren taɓawa, rage motsi da dogon dake akwai a taswira. Ana ajiye saitunan a asusunka, don haka suna bin ka zuwa wasu na'urori.",
      "**Wakilan da aka haɗa** suna lissafa manhajojin AI da ka haɗa. Masu mallaka da masu gudanarwa kuma suna ganin **Saitunan gudanarwa**: masu amfani, dokokin yin rajista da rajistar bincike.",
      "**Jagora** yana buɗe wannan rubutu, **Fara rangadi** (a cikin aiki) yana nuna kowane ɓangare na allo bi da bi, kuma **Game da MobSimLab** yana ba da sigar, lasisi da hanyoyin haɗi zuwa lambar tushe da takardun bayani.",
    ],
  },
  {
    id: "map",
    title: "Taswira",
    body: [
      "Ja don motsawa, gungura ko matse yatsu don kusantarwa, kuma ja da maɓallin dama ko da yatsu biyu don juyawa da karkatarwa. Akwatin **bincike** yana samun gari, titi, tasha ko adireshi.",
      "Maɓallin **Yadudduka** yana jera kowane yaduddukan da taswira za ta iya nunawa: hanyoyin jirgi, tashoshi, layukan sabis, tashoshin bas, ɗakunan ajiya, tsarin tituna da yankunan aikin, yaduddukan kayan aikin da aka buɗe, yaduddukan taimako (gine-gine kusa da hanyar sadarwa, titunan da layukan sabis ke amfani da su) da hotuna. Yaduddukan sama ana zanawa a sama: ja yaduddukan ta hannunta don canza jere, kunna ko kashe shi, kuma buɗe saitunansa don haske (kuma ga hotuna, yanayin haɗawa kamar ninkawa don inuwar tsaunuka). A ƙasa da shi, rukunin taswirar tushe yana aiki iri ɗaya, kullum a ƙarƙashin yadudduka: taswirar OpenFreeMap (ana zaɓar salonta a saitunanta), sunayen wurare da tituna, da kowane hoton sama ko na tauraron ɗan adam. Kunna yadda kake buƙata ka jera su, misali hoton sama a kan taswira da sunaye a samansa.",
    ],
  },
  {
    id: "street-lines",
    title: "Ƙirƙira: layukan titi",
    body: [
      "A cikin **Ƙirƙira**, zaɓi **Hanyar titi** don zana layukan bas, BRT, trolleybus da bas na tsakanin birane a kan tituna. Kusantar da hoto zuwa matakin titi; tituna suna lodawa da kansu yayin da kake motsa taswira.",
      "Zaɓi hanyar sufuri ka ba layin suna, sannan ka danna taswira don sanya tashoshi: hanyar tana bin titunan da abin hawa zai iya amfani da su, daga tasha zuwa tasha. Ja tasha don motsa ta. Allon yana nuna tsawon layin, lokacin tafiya, tazarar tashi, jadawali da wurin ajiye motoci, kuma yana lissafa matsaloli.",
      "**Wuraren ajiye motoci** ɓangare ne na kayan aikin hanyar titi: sanya wurin ajiye motoci ka tsara wuraren ajiyarsa da gine-ginensa; layuka suna fara ranarsu su kuma ƙare ta a can.",
    ],
  },
  {
    id: "railways",
    title: "Ƙirƙira: dogo",
    body: [
      "Zaɓi **Hanyar dogo** don tsara layukan tram, ƙaramin dogo, metro, na kewayen gari, na yanki, na tsakanin birane da na gudu mai tsanani bisa ma'auni: tashoshi, dogayen dogo, masu sauya hanya da mahaɗa.",
      "Da farko zaɓi hanyar sufuri: faɗin dogo, tazarar dogayen dogo, radiyon lanƙwasa, gangara, gudu da dandamali duk suna fitowa daga gare ta. Zana tashoshi, sannan dogayen dogo a tsakaninsu, ka ƙara masu sauya hanya a inda layuka ke haɗuwa. Mai gyara yana duba zanen bisa dokokin ƙira na hanyar sufurin yayin da kake aiki kuma yana nuna tsayi da gangara tare da dogon.",
      "Layukan hidima suna gudana a kan dogayen dogo: ba kowanne tashoshinsa, jirginsa da tazarar tashi, sannan **Wallafa jadawali**. Layukan da aka wallafa su ne abin da Mai kwaikwayo, Taswirar zane da Teburori ke karantawa.",
      "Sauran kayan aikin ƙarin manhajojin aikin, kamar motocin igiya, jiragen ruwa ko kekunan ɗaukar kaya, suna bayyana kusa da Hanyar titi da Hanyar dogo.",
    ],
  },
  {
    id: "simulator",
    title: "Mai kwaikwayo",
    body: [
      "**Gwada tsarin** yana gudanar da layukan aikin na tsawon lokacin da ka zaɓa (cunkoson safe, rana, cunkoson yamma, maraice ko wasu lokuta) kuma yana gaya maka ko layukan dogo sun dace da dogayen dogo, ko jiragen ƙasa da bas suna tafiya a kan lokaci, ko ƙananan jinkiri suna ɓacewa, jirage nawa kowane layi zai iya ɗauka kuma ko kowa ya dace. Kalli sake kunnawa a taswira.",
      "**Lokacin tafiya A → B** yana tsara tafiye-tafiye daga ƙofa zuwa ƙofa a hanyar sadarwarka: danna A, sannan B, ka zaɓi **Tashi a** ko **Isa kafin**.",
      "**Kwaikwayon hanya** yana gudanar da layukan titinka cikin cunkoson ababen hawa, tare da motoci da fitilun zirga-zirga, daga wuraren ajiye motocinsu da komawa, a kan sabar. **Shekaru** yana gudanar da rana ɗaya ta al'ada ta kowane nau'in rana yana jimlanta su cikin shekarun ko kwanakin da ka zaɓa.",
      "Ana ajiye sakamakon gudanarwa tare da aikin domin wasu su buɗe su.",
    ],
  },
  {
    id: "schematic",
    title: "Taswirar zane",
    body: [
      "Shafin **Taswirar zane** yana zana dukan layukan aikin a matsayin taswirar sufuri, da sassa madaidaita da na 45° da tashoshin da ake rabawa a matsayin wuraren canza jirgi, da kowane layi shi kaɗai a matsayin taswirar tsiri. Tashoshin layuka daban-daban masu suna ɗaya da suke kusa da juna tasha ɗaya ce. Fitar da taswirori a matsayin hotuna ka zana yankunan kuɗin mota a taswirar hanyar sadarwa don kuɗin yankuna.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Tituna**: taɓa titi don tsara shi da kanka, sashe bayan sashe (hanyar bas, dogon tram, rufe ga motoci), inda OpenStreetMap ya yi kuskure ko don gwada canji. Kayan aikin layi da kwaikwayon hanya suna amfani da tsarinka. Wannan kallo ɗaya yana auna **isa da ƙafa** a kewayen tashoshi, **tazarar tashoshi** tare da kowane layi da **taswirar hayaniya**.",
      "**Yankuna**: zana ko shigo da wurare ka shigar da abin da ka sani game da su (yawan jama'a, ayyuka, ƙimar ƙasa), wanda ke gaba da bayanan buɗe. **Yankunan bukata** su ne yankunan tsarin buƙatar tafiya.",
      "**Yawan jama'a** yana shigo da WorldPop ko GHSL, ko fayilolinka, kuma yana zaɓar matakin da aikin ke amfani da shi. **Bayanan taswira** yana riƙe kwafin OpenStreetMap da tsayin ƙasa tare da aikin, don kayan aiki su yi sauri kuma kowa ya ga bayanai iri ɗaya.",
    ],
  },
  {
    id: "tables",
    title: "Teburori",
    body: [
      "Shafin **Teburori** yana buɗewa da taƙaitaccen bayanin hanyar sadarwa, yawan kayayyakin more rayuwa, da hidima da rundunar motoci. Sannan **teburorin kuɗi** (kuɗin gini da na gudanarwa na shekara, ƙasa, matsakaici da sama), **teburorin amfani** (yawan fasinjoji, GDP, ƙimar ƙasa, kuɗin harajin da ake samu da isa ga ayyuka da hidimomi), **tsarin buƙatar tafiya**, **kuɗin shiga na kuɗin mota** da **kimantawa**, wadda ke auna kuɗi da amfani shekara bayan shekara, da gwajin laushi da nazarin ma'auni da yawa.",
      "Lambobin kimantawa ne masu tunani don sanya aikin a mahallinsa, ba kasafin kuɗi ko hasashe ba. Ana iya canza kowace ƙima a bayansu don aikin, kuma ana nuna tushenta kusa da ita.",
    ],
  },
  {
    id: "preferences",
    title: "Zaɓuɓɓuka",
    body: [
      "Shafin **Zaɓuɓɓuka** yana ɗauke da abin da ya shafi dukan aikin: bayaninsa da yankinsa, kuɗin ƙasa, lokacin tafiya cikin cunkoso, dokokin ƙira ga kowace hanyar sufuri, ababen hawa (ababen hawa na jerin da aikin ke amfani da su, ababen hawanka da rundunar motoci), kalanda da shekaru, ƙimomin tsarin buƙatar tafiya, da ƙarin manhajojin da aikin ke amfani da su. Canje-canje a can suna aiki a duk inda ake amfani da ƙimar; **Yi amfani da ƙimar ɗakin** yana dawo da ƙima.",
    ],
  },
  {
    id: "checks",
    title: "Bincike da sharhi",
    body: [
      "**Ƙararrawa** tana lissafa binciken kowace hanyar sufuri, kurakurai da farko, tare da layukan, dogayen dogo da wuraren ajiye motoci da suka shafa. Zaɓi ɗaya don zuwa gare shi.",
      "Masu sharhi, masu gyara da masu mallaka za su iya barin sharhi a taswira da kan zane-zane; ƙararrawar tana kuma sanar da kai sabbin sharhi a ayyukanka.",
    ],
  },
  {
    id: "agents",
    title: "Wakilan AI",
    body: [
      "Haɗa Claude ko wata manhaja da ke jin Model Context Protocol (MCP) daga **Wakilan da aka haɗa** a menu naka, ka roƙe ta ta gina yanayin tasha da layuka, ta duba su da ƙa'idar tafiya da ƙafa, ta inganta su ta kuma kwatanta su. Wakilin yana amfani da asusun AI naka; MobSimLab ba ya gudanar da samfurin AI ko biyan kuɗinsa ko kaɗan. Za ka iya ganin abin da wakili ya yi ka kuma cire haɗin sa a kowane lokaci.",
    ],
  },
  {
    id: "more",
    title: "Ƙarin taimako",
    body: [
      "Cikakken takardun bayani, tare da kowace ƙima da hanya, an haɗa su daga **Game da MobSimLab** a menu naka. Idan wani abu bai yi aiki kamar yadda aka kwatanta ba, **Kai rahoton matsala** yana nan ma.",
    ],
  },
];
