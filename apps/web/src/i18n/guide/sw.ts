import type { Guide } from "./types";

/** The guide to the whole app in Swahili (see `en.ts`). */
export const guideSw: Guide = [
  {
    id: "start",
    title: "Kuanza",
    body: [
      "MobSimLab hukuruhusu kupanga usafiri wa umma kwenye ramani halisi: chora njia za mabasi, tramu, metro na reli, jaribu kama zinaendeshwa kwa wakati, na kadiria gharama zake na faida zake.",
      "**Ukurasa wa miradi** huorodhesha miradi unayoweza kufungua. **Mradi mpya** huuliza jina, eneo, unaanzia wapi (mtandao mtupu au nakala ya mradi mwingine) na njia za usafiri unazopanga kutumia; kisha mradi hufunguka kwenye **Unda**. Fungua menyu ya mradi (kitufe cha ⋯, kubofya kulia, au kubonyeza kwa muda kwenye simu) ili kubadilisha jina, kushiriki, kusimamia ufikiaji, kunakili, kuhifadhi kwenye kumbukumbu au kufuta, au chagua **Hifadhi kama faili ya .mslab**, ambayo ina mradi mzima ili uweke nakala au uhamishe kwenda MobSimLab nyingine.",
      "Wamiliki na wahariri hubadilisha mradi; watoa maoni huongeza maoni; watazamaji hutazama tu. Jukumu lako katika kila mradi huonekana kwenye kadi yake.",
    ],
  },
  {
    id: "top-bar",
    title: "Upau wa juu",
    body: [
      "**MSL** hukurudisha kwenye ukurasa wa miradi (kwenye simu, mshale wa kurudi hufanya hivyo). Kando yake ni jina la mradi: ikiwa unaruhusiwa kubadilisha mradi, bofya jina ili kulibadilisha, kisha bonyeza Enter au bofya mahali pengine ili kuweka jina jipya, au Escape ili kuliacha kama lilivyokuwa.",
      "Alama baada ya jina inaonyesha kama kazi yako imehifadhiwa. Kila kitu huhifadhiwa muda mfupi baada ya kila badiliko; hakuna kitufe cha Hifadhi. **Alama ya kuteua ya kijani** inamaanisha imehifadhiwa, **mishale ya kijivu** inamaanisha inahifadhiwa, **onyo la njano** linamaanisha muunganisho umekatika na mabadiliko yako yamewekwa kwenye kifaa hiki huku MobSimLab ikiendelea kujaribu, na **hitilafu nyekundu** inamaanisha seva imekataa badiliko: bofya ili ujaribu tena. Elekeza kielekezi kwenye alama ili kusoma maelezo.",
      "Vichupo vinafuata: **Sim Lab**, **Unda**, **Mchoro**, **GIS**, **Majedwali** na **Mapendeleo**, pamoja na kichupo kwa kila programu-jalizi ambayo mradi unatumia. Kwenye simu viko chini ya skrini.",
      "Upande wa kulia kuna **Tendua** na **Rudia** (pia ⌘Z au Ctrl+Z, na ⌘⇧Z au Ctrl+Y), **Historia ya matoleo**, watu walio na mradi wazi, na picha yako, inayofungua menyu yako.",
    ],
  },
  {
    id: "menu",
    title: "Menyu yako",
    body: [
      "Bofya picha yako juu kulia. Picha yako inatoka kwenye kuingia kwa shirika lako (kwa mfano Authentik); unapoibadilisha huko, MobSimLab huonyesha mpya ndani ya saa moja au unapoingia tena. Bila picha unaona herufi za kwanza za jina lako.",
      "**Mipangilio ya mtumiaji** inaonyesha jina lako, anwani ya barua pepe na jukumu lako kutoka kwenye kuingia, na lugha yako. Kichupo chake cha **Mipangilio ya programu** kina mandhari (nyepesi, nyeusi au ya kifaa), maeneo makubwa ya kugusa, mwendo uliopunguzwa na reli zilizopo kwenye ramani. Mipangilio huhifadhiwa kwenye akaunti yako, kwa hivyo inakufuata kwenye vifaa vingine.",
      "**Mawakala waliounganishwa** huorodhesha programu za AI ulizounganisha. Wamiliki na wasimamizi pia huona **Mipangilio ya msimamizi**: watumiaji, sheria za kujisajili na kumbukumbu ya ukaguzi.",
      "**Mwongozo** hufungua maandishi haya, **Anza ziara** (ndani ya mradi) huonyesha kila sehemu ya skrini kwa zamu, na **Kuhusu MobSimLab** hutoa toleo, leseni na viungo vya msimbo chanzo na nyaraka.",
    ],
  },
  {
    id: "map",
    title: "Ramani",
    body: [
      "Buruta ili kusogeza, tembeza au finya ili kukuza, na buruta kwa kitufe cha kulia au kwa vidole viwili ili kuzungusha na kuinamisha. Kisanduku cha **kutafuta** hupata mji, barabara, stesheni au anwani.",
      "Kitufe cha **Tabaka** huorodhesha kila tabaka ambalo ramani inaweza kuonyesha: njia, vituo, njia za huduma, vituo vya mabasi, kambi, mipangilio ya barabara na kanda za mradi, tabaka za zana iliyofunguliwa, tabaka saidizi (majengo karibu na mtandao, barabara zinazotumiwa na njia za huduma) na picha. Tabaka la juu huchorwa juu: buruta tabaka kwa mpini wake kubadilisha mpangilio, liwashe au lizime, na ufungue mipangilio yake kwa uwazi (na, kwa picha, hali ya mchanganyiko kama kuzidisha kwa kivuli cha milima). Chini yake, kundi la ramani msingi hufanya kazi vivyo hivyo, daima chini ya tabaka: ramani ya OpenFreeMap (mtindo wake huchaguliwa kwenye mipangilio yake), majina yake ya mahali na barabara, na kila picha ya angani au ya satelaiti. Washa nyingi kadri unavyohitaji na uzipange, kwa mfano picha ya angani juu ya ramani na majina juu yake.",
    ],
  },
  {
    id: "street-lines",
    title: "Unda: njia za barabarani",
    body: [
      "Katika **Unda**, chagua **Njia ya barabarani** ili kuchora njia za mabasi, BRT, mabasi ya umeme ya nyaya (trolleybus) na mabasi ya mikoani kwenye barabara. Kuza hadi kiwango cha barabara; barabara hupakiwa zenyewe unaposogeza ramani.",
      "Chagua njia ya usafiri na uipe njia jina, kisha bofya ramani kuweka vituo: njia hufuata barabara ambazo gari linaruhusiwa kutumia, kutoka kituo hadi kituo. Buruta kituo ili kukisogeza. Paneli inaonyesha urefu wa njia, muda wa kuendesha, muda kati ya safari, ratiba na karakana, na huorodhesha matatizo.",
      "**Karakana** ni sehemu ya zana ya njia ya barabarani: weka karakana na panga maegesho yake na majengo; njia huanza na kumaliza siku yake hapo.",
    ],
  },
  {
    id: "railways",
    title: "Unda: reli",
    body: [
      "Chagua **Njia ya reli** ili kubuni kwa kipimo njia za tramu, reli nyepesi, metro, abiria wa mijini, za kanda, za mikoani na za kasi kubwa: stesheni, njia za reli, vibadilishio na vivuko.",
      "Chagua njia ya usafiri kwanza: upana wa reli, umbali kati ya njia, kipenyo cha mikunjo, miteremko, kasi na majukwaa vinatokana nayo. Chora stesheni, kisha njia za reli kati yake, na ongeza vibadilishio mahali njia zinapokutana. Mhariri hukagua mchoro dhidi ya sheria za usanifu za njia ya usafiri unapofanya kazi na kuonyesha urefu na miteremko kando ya reli.",
      "Njia za huduma hupita juu ya reli: ipe kila moja vituo, treni na muda kati ya treni, kisha bonyeza **Endesha uigaji** katika Sim Lab, inayopanga ratiba yao. Sim Lab, Mchoro na Majedwali husoma njia zilizopangwa.",
      "Zana nyingine za programu-jalizi za mradi, kama magari ya kebo, vivuko au baiskeli za mizigo, huonekana kando ya Njia ya barabarani na Njia ya reli.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Jaribu mfumo** huendesha mradi kwenye seva: **Uigaji kamili** kwa miaka ya uigaji, au **Kipindi kimoja** cha siku moja. Weka alama kwenye kinachopaswa kukokotolewa: **Tafuta uwezo wa juu zaidi**, **Makadirio ya abiria**, **Iga kilele cha barabara** (njia za barabarani katika msongamano, kutoka depo na kurudi) na **Hesabu migongano ya magari**.",
      "Kiweko cha ujumbe huonyesha kila hatua inapoendeshwa; kisha tazama marudio kwenye ramani. Miaka ya uigaji huwekwa katika **Mapendeleo**, **Kalenda na miaka**.",
      "**Muda wa safari A → B** hupanga safari za mlango hadi mlango kwenye mtandao wako baada ya uigaji kamili kuendeshwa: bofya A, kisha B, na uchague **Ondoka saa** au **Fika kabla ya**.",
      "Uendeshaji huhifadhiwa chini ya **Uigaji uliohifadhiwa** pamoja na hali iliyoendeshwa, ili wengine waweze kuufungua. Majedwali huchukua idadi ya abiria kutoka uigaji kamili wa mwisho wenye **Makadirio ya abiria**. Kutumia wa zamani zaidi, bonyeza **Onyesha katika Majedwali** chini yake.",
    ],
  },
  {
    id: "schematic",
    title: "Mchoro",
    body: [
      "Kichupo cha **Mchoro** huchora njia zote za mradi kama ramani ya usafiri, kwa sehemu zilizonyooka na za 45° na stesheni zinazoshirikiwa kama vituo vya kubadilishia, na kila njia peke yake kama ramani ya mstari. Vituo vya njia tofauti vyenye jina moja vilivyo karibu ni stesheni moja. Hamisha ramani kama picha na uchore kanda za nauli kwenye ramani ya mtandao kwa nauli za kanda.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Barabara**: gusa barabara ili uipange mwenyewe, sehemu kwa sehemu (njia za mabasi, baiskeli na tramu, kasi, nyaya za juu), pale OpenStreetMap ilipokosea au kujaribu mabadiliko. Zana za njia na uigaji wa barabara hutumia mpangilio wako.",
      "**Maeneo**: chora au leta maeneo na uweke unachojua kuyahusu (idadi ya watu, ajira, thamani ya ardhi), ambayo hutangulia data wazi. Chini yake, **Idadi ya watu** huleta WorldPop au GHSL, au faili zako, na huchagua tabaka ambalo mradi hutumia.",
      "**Kanda za mahitaji** ni kanda za modeli ya mahitaji. Chini yake, **Kutembea hadi kituo** hupima ufikiaji kwa miguu na umbali wa vituo, na **Kufikia maeneo** hupima mahali watu wanapoweza kufika. Ramani ya kelele ni tabaka: iwashe kwenye kitufe cha tabaka.",
    ],
  },
  {
    id: "tables",
    title: "Majedwali",
    body: [
      "Kichupo cha **Majedwali** hufunguka na muhtasari wa mtandao, kiasi cha miundombinu, na huduma na kundi la magari. Kisha huja **majedwali ya gharama** (gharama za ujenzi na za uendeshaji za kila mwaka, chini, kati na juu), **majedwali ya faida** (idadi ya abiria, Pato la Taifa, thamani ya ardhi, mapato ya kodi na ufikiaji wa ajira na huduma), **muundo wa mahitaji**, **mapato ya nauli** na **tathmini**, inayopima gharama dhidi ya faida mwaka kwa mwaka, kwa majaribio ya unyeti na uchambuzi wa vigezo vingi.",
      "Takwimu ni makadirio yaliyofikiriwa ili kuuweka mradi katika mtazamo, si bajeti wala utabiri. Kila thamani nyuma yake inaweza kubadilishwa kwa mradi, na chanzo chake huonyeshwa kando yake.",
    ],
  },
  {
    id: "preferences",
    title: "Mapendeleo",
    body: [
      "Kichupo cha **Mapendeleo** kina yale yanayotumika kwa mradi mzima: maelezo yake na eneo, sarafu, muda wa kuendesha kwenye msongamano, sheria za usanifu kwa kila njia ya usafiri, magari (magari ya orodha ambayo mradi unatumia, magari yako mwenyewe na kundi la magari), kalenda na miaka, thamani za muundo wa mahitaji, na programu-jalizi ambazo mradi unatumia. Mabadiliko huko hutumika popote thamani inapotumiwa; **Tumia thamani ya maktaba** hurudisha thamani moja.",
      "**Eneo la mradi** na **Data za ramani** (iwapo OpenStreetMap na miinuko ya ardhi hupakuliwa au husomwa moja kwa moja) viko juu ya kichupo.",
    ],
  },
  {
    id: "checks",
    title: "Ukaguzi na maoni",
    body: [
      "Kichupo cha **Ukaguzi** cha kiweko cha ujumbe, chini ya skrini, huorodhesha ukaguzi wa kila njia ya usafiri, makosa kwanza, pamoja na njia, reli na depo zinazohusika. Chagua mmoja ili uende huko.",
      "Watoa maoni, Wahariri na Wamiliki wanaweza kuacha maoni kwenye ramani na kwenye michoro. Kichupo cha **Maoni** cha kiweko cha ujumbe huyaorodhesha.",
    ],
  },
  {
    id: "agents",
    title: "Mawakala wa AI",
    body: [
      "Unganisha Claude au programu nyingine inayozungumza Model Context Protocol (MCP) kutoka **Mawakala waliounganishwa** kwenye menyu yako, na uiombe ijenge matukio ya vituo na njia, iyakague kwa kanuni ya kutembea, iyaboreshe na iyalinganishe. Wakala hutumia akaunti yako mwenyewe ya AI; MobSimLab haiendeshi wala kulipia modeli ya AI kamwe. Unaweza kuona wakala alichofanya na kumtenganisha wakati wowote.",
    ],
  },
  {
    id: "more",
    title: "Msaada zaidi",
    body: [
      "Nyaraka kamili, zenye kila thamani na mbinu, zimeunganishwa kutoka **Kuhusu MobSimLab** kwenye menyu yako. Kama kitu hakifanyi kazi kama ilivyoelezwa, **Ripoti tatizo** pia iko hapo.",
    ],
  },
];
