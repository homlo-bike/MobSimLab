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
      "Shafuka suna biyo baya: **Sim Lab**, **Ƙirƙira**, **Taswirar zane**, **GIS**, **Teburori** da **Zaɓuɓɓuka**, tare da shafi ɗaya ga kowace ƙarin manhaja da aikin ke amfani da ita. A waya suna ƙasan allo.",
      "A dama akwai **Soke** da **Maimaita** (haka kuma ⌘Z ko Ctrl+Z, da ⌘⇧Z ko Ctrl+Y), **Tarihin sigogi**, mutanen da suka buɗe aikin, da hotonka, wanda ke buɗe menu ɗinka.",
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
      "Layukan sabis suna tafiya a kan dogo: ba kowanne tashoshi, jirgi da tazara, sannan danna **Gudanar da kwaikwayo** a Sim Lab, wanda ke tsara jadawalinsu. Sim Lab, Zane da Teburori suna karanta layukan da aka tsara.",
      "Sauran kayan aikin ƙarin manhajojin aikin, kamar motocin igiya, jiragen ruwa ko kekunan ɗaukar kaya, suna bayyana kusa da Hanyar titi da Hanyar dogo.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Gwada tsarin** yana gudanar da aikin a kan sabar: **Cikakken kwaikwayo** a tsawon shekarun kwaikwayo, ko **Lokaci ɗaya** na rana ɗaya. Yi alama kan abin da za a lissafa: **Nemo mafi girman iya ɗauka**, **Kiyasin fasinjoji**, **Kwaikwayon kololuwar titi** (layukan titi cikin cunkoso, daga ma'ajiyarsu da komawa) da **Ƙidaya karo na ababen hawa**.",
      "Allon saƙonni yana nuna kowane mataki yayin da yake gudana; sannan ka kalli maimaitawar a taswira. Ana saita shekarun kwaikwayo a **Zaɓuɓɓuka**, **Kalanda da shekaru**.",
      "**Lokacin tafiya A → B** yana tsara tafiye-tafiye daga ƙofa zuwa ƙofa a kan hanyar sadarwarka bayan an gudanar da cikakken kwaikwayo: danna A, sannan B, ka zaɓi **Tashi a** ko **Isa kafin**.",
      "Ana adana gudanarwa a **Kwaikwayon da aka adana** tare da yanayin da suka gudanar, don wasu su iya buɗe su. Teburori suna ɗaukar adadin fasinjoji daga cikakken kwaikwayo na ƙarshe mai **Kiyasin fasinjoji**. Don amfani da wani na baya, danna **Nuna a Teburori** a ƙarƙashinsa.",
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
      "**Tituna**: taɓa titi don ka tsara shi da kanka, sashe bayan sashe (hanyoyin bas, keke da tram, gudu, wayoyin sama), inda OpenStreetMap ya yi kuskure ko don gwada canji. Kayan aikin layi da kwaikwayon hanya suna amfani da tsarinka.",
      "**Yankuna**: zana ko shigo da yankuna ka shigar da abin da ka sani game da su (yawan jama'a, ayyuka, darajar ƙasa), wanda ke da fifiko kan bayanan buɗe. A ƙasansu, **Yawan jama'a** yana shigo da WorldPop ko GHSL, ko fayilolinka, kuma yana zaɓar layin da aikin ke amfani da shi.",
      "**Yankunan bukata** su ne yankunan tsarin buƙata. A ƙasansu, **Tafiya zuwa tasha** yana auna isar tafiya da ƙafa da tazarar tashoshi, **Isa ga wurare** kuma yana auna inda mutane za su iya isa. Taswirar hayaniya layi ce: kunna ta daga maɓallin layuka.",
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
      "**Yankin aiki** da **Bayanan taswira** (ko ana sauke OpenStreetMap da tsayin ƙasa ko ana karanta su kai tsaye) suna saman shafin.",
    ],
  },
  {
    id: "checks",
    title: "Bincike da sharhi",
    body: [
      "Shafin **Bincike** na allon saƙonni, a ƙasan allo, yana jera binciken kowace hanyar sufuri, kurakurai da farko, tare da layuka, hanyoyin jirgin ƙasa da ma'ajiyar da suka shafa. Zaɓi ɗaya don zuwa can.",
      "Masu sharhi, Masu gyara da Masu shi za su iya barin sharhi a taswira da kan zane-zane. Shafin **Sharhi** na allon saƙonni yana jera su.",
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
