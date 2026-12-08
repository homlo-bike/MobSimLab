import type { Guide } from "./types";

/** The guide to the whole app in Yoruba (see `en.ts`). */
export const guideYo: Guide = [
  {
    id: "start",
    title: "Bíbẹ̀rẹ̀",
    body: [
      "MobSimLab jẹ́ kí o ṣètò ìrìnnà gbogbo ènìyàn lórí máàpù gidi: fa àwọn ọ̀nà bọ́ọ̀sì, tírámù, mẹ́tírò àti ọkọ̀ ojú irin, dán wò bóyá wọ́n ń ṣiṣẹ́ ní àkókò, kí o sì ṣírò iye tí wọ́n ń ná àti ànfààní tí wọ́n ń mú wá.",
      "**Ojú-ìwé àwọn iṣẹ́ àkànṣe** ń ṣe àtòjọ àwọn iṣẹ́ àkànṣe tí o lè ṣí. **Iṣẹ́ àkànṣe tuntun** ń béèrè orúkọ, agbègbè, ibi tí a ó ti bẹ̀rẹ̀ (àwọn ọ̀nà òfìfo tàbí ẹ̀dà iṣẹ́ àkànṣe mìíràn) àti àwọn ọ̀nà ìrìnnà tí o ń gbèrò láti lò; lẹ́yìn náà iṣẹ́ àkànṣe náà á ṣí lórí **Ṣẹ̀dá**. Ṣí àtòjọ iṣẹ́ àkànṣe kan (bọ́tìnì ⋯, títẹ̀ ọ̀tún, tàbí títẹ̀ pẹ́ lórí fóònù) láti yí orúkọ rẹ̀ padà, pín in, ṣàkóso ìwọlé, ṣe ẹ̀dà rẹ̀, tọ́jú rẹ̀ sí ibi ìpamọ́ tàbí pa á rẹ́, tàbí yan **Fi pamọ́ gẹ́gẹ́ bí fáìlì .mslab**, èyí tó ní gbogbo iṣẹ́ àkànṣe náà kí o lè tọ́jú ẹ̀dà tàbí gbé e lọ sí MobSimLab mìíràn.",
      "Àwọn olùní àti àwọn olóòtú ń yí iṣẹ́ àkànṣe padà; àwọn aláròyé ń fi àròyé kún; àwọn olùwò ń wò nìkan. Ipa rẹ nínú iṣẹ́ àkànṣe kọ̀ọ̀kan hàn lórí káàdì rẹ̀.",
    ],
  },
  {
    id: "top-bar",
    title: "Ìlà òkè",
    body: [
      "**MSL** ń mú ọ padà sí ojú-ìwé àwọn iṣẹ́ àkànṣe (lórí fóònù, ọfà ìpadàsẹ́yìn ló ń ṣe é). Lẹ́gbẹ̀ẹ́ rẹ̀ ni orúkọ iṣẹ́ àkànṣe náà wà: tí o bá lè yí iṣẹ́ àkànṣe náà padà, tẹ orúkọ náà láti yí i padà, lẹ́yìn náà tẹ Enter tàbí tẹ ibòmíràn láti pa orúkọ tuntun mọ́, tàbí Escape láti fi sílẹ̀ bí ó ṣe wà.",
      "Àmì tó wà lẹ́yìn orúkọ ń sọ bóyá a ti fi iṣẹ́ rẹ pamọ́. A ń fi ohun gbogbo pamọ́ láìpẹ́ lẹ́yìn àyípadà kọ̀ọ̀kan; kò sí bọ́tìnì Fipamọ́. **Àmì àyẹ̀wò aláwọ̀ ewé** túmọ̀ sí a ti fi pamọ́, **àwọn ọfà aláwọ̀ eérú** túmọ̀ sí à ń fipamọ́, **ìkìlọ̀ aláwọ̀ ofeefee** túmọ̀ sí ìsopọ̀ ti já, a sì ń tọ́jú àwọn àyípadà rẹ sórí ẹ̀rọ yìí nígbà tí MobSimLab ń gbìyànjú síwájú, àti **àṣìṣe pupa** túmọ̀ sí olùpèsè kọ àyípadà náà: tẹ̀ ẹ́ láti tún gbìyànjú. Tọ́ka sí àmì náà láti ka àwọn àlàyé.",
      "Àwọn táàbù ń tẹ̀lé e: **Afarawé**, **Ṣẹ̀dá**, **Àwòrán àtòjọ**, **GIS**, **Àwọn tábìlì** àti **Àwọn àyànfẹ́**, pẹ̀lú táàbù kan fún afikún kọ̀ọ̀kan tí iṣẹ́ àkànṣe náà ń lò. Lórí fóònù wọ́n wà ní ìsàlẹ̀ ojú-ìbòjú.",
      "Ní ọ̀tún ni **Dá padà** àti **Tún ṣe** (àti ⌘Z tàbí Ctrl+Z, àti ⌘⇧Z tàbí Ctrl+Y), **agogo** pẹ̀lú àwọn àyẹ̀wò gbogbo ọ̀nà ìrìnnà, àti àwòrán rẹ, èyí tó ń ṣí àtòjọ rẹ.",
    ],
  },
  {
    id: "menu",
    title: "Àtòjọ rẹ",
    body: [
      "Tẹ àwòrán rẹ ní òkè ọ̀tún. Àwòrán rẹ wá láti ibi ìwọlé ẹgbẹ́ rẹ (fún àpẹẹrẹ Authentik); nígbà tí o bá yí i padà níbẹ̀, MobSimLab á fi tuntun hàn láàrín wákàtí kan tàbí ní ìwọlé rẹ tó kàn. Láìsí àwòrán, o rí àwọn lẹ́tà àkọ́kọ́ orúkọ rẹ.",
      "**Ètò olùlò** ń fi orúkọ rẹ, àdírẹ́sì ímeèlì àti ipa rẹ hàn láti ibi ìwọlé, àti èdè rẹ. Táàbù **Ètò áàpù** inú rẹ̀ ní àkòrí (ìmọ́lẹ̀, dúdú tàbí ti ẹ̀rọ náà), àwọn ibi ìfọwọ́kàn tó tóbi jù, ìgbésẹ̀ tí a dín kù àti àwọn ojú irin tó wà lórí máàpù. A ń fi àwọn ètò pamọ́ sínú àkọọ́lẹ̀ rẹ, nítorí náà wọ́n ń tẹ̀lé ọ lọ sí àwọn ẹ̀rọ mìíràn.",
      "**Àwọn aṣojú tí a so pọ̀** ń ṣe àtòjọ àwọn áàpù AI tí o ti so pọ̀. Àwọn olùní àti àwọn alábòójútó tún rí **Ètò alábòójútó**: àwọn olùlò, àwọn òfin ìforúkọsílẹ̀ àti àkọsílẹ̀ àyẹ̀wò.",
      "**Ìtọ́sọ́nà** ń ṣí ọ̀rọ̀ yìí, **Bẹ̀rẹ̀ ìrìn-ìfihàn** (nínú iṣẹ́ àkànṣe) ń tọ́ka sí apá kọ̀ọ̀kan ojú-ìbòjú ní ìtẹ̀léra, àti **Nípa MobSimLab** ń fúnni ní àtẹ̀jáde, ìwé àṣẹ àti àwọn ọ̀nà ìsopọ̀ sí kóòdù orísun àti ìwé àlàyé.",
    ],
  },
  {
    id: "map",
    title: "Máàpù",
    body: [
      "Fà láti gbé e kiri, yí tàbí fún ìka méjì pọ̀ láti sún mọ́, kí o sì fà pẹ̀lú bọ́tìnì ọ̀tún tàbí ìka méjì láti yí i po àti láti tẹ̀ ẹ́. Àpótí **ìwá** ń rí ìlú, òpópónà, ibùdókọ̀ tàbí àdírẹ́sì.",
      "Bọ́tìnì **Ìpele** ń ṣe àtòjọ gbogbo ìpele tí máàpù lè fihàn: àwọn ojú irin, ibùdókọ̀, àwọn ọ̀nà iṣẹ́, ibùdúró bọ́ọ̀sì, ibùdó ọkọ̀, ìṣètò òpópónà àti àwọn agbègbè iṣẹ́ àkànṣe náà, àwọn ìpele irinṣẹ́ tí a ṣí, àwọn ìpele ìrànwọ́ (àwọn ilé nítòsí ìsopọ̀, àwọn òpópónà tí àwọn ọ̀nà iṣẹ́ ń lò) àti àwòrán. Ìpele òkè pátápátá ni a ń yà sí òkè: fa ìpele kan nípa ọwọ́ rẹ̀ láti yí ìtẹ̀léra padà, tan án tàbí pa á, kí o sì ṣí àwọn ètò rẹ̀ fún ìṣípayá (àti fún àwòrán, ọ̀nà ìdàpọ̀ bíi ìsọdipúpọ̀ fún òjìji òkè). Lábẹ́ rẹ̀, ẹgbẹ́ máàpù ìpìlẹ̀ ń ṣiṣẹ́ bákan náà, nígbà gbogbo lábẹ́ àwọn ìpele: máàpù OpenFreeMap (a yan ọ̀nà rẹ̀ nínú àwọn ètò rẹ̀), àwọn orúkọ ibi àti òpópónà rẹ̀, àti gbogbo àwòrán láti òkè tàbí satẹ́láàtì. Tan bí ó ti pọ̀ tó tí o nílò kí o sì tò wọ́n, fún àpẹẹrẹ àwòrán láti òkè lórí máàpù pẹ̀lú àwọn orúkọ lókè rẹ̀.",
    ],
  },
  {
    id: "street-lines",
    title: "Ṣẹ̀dá: àwọn ọ̀nà òpópónà",
    body: [
      "Nínú **Ṣẹ̀dá**, yan **Ọ̀nà òpópónà** láti fa àwọn ọ̀nà bọ́ọ̀sì, BRT, ọkọ̀ bọ́ọ̀sì oníná àti bọ́ọ̀sì láàárín ìlú sórí àwọn òpópónà. Sún mọ́ dé ìpele òpópónà; àwọn òpópónà ń gbé ara wọn wọlé bí o ṣe ń gbé máàpù náà.",
      "Yan ọ̀nà ìrìnnà kí o sì fún ọ̀nà náà ní orúkọ, lẹ́yìn náà tẹ máàpù láti gbé àwọn ibùdúró sí: ọ̀nà náà ń tẹ̀lé àwọn òpópónà tí ọkọ̀ lè lò, láti ibùdúró dé ibùdúró. Fa ibùdúró kan láti gbé e. Pánẹ́lì náà ń fi gígùn ọ̀nà, àkókò ìrìn, àlàfo ìgbéra, àkókò ìrìn àti ibùdó ọkọ̀ hàn, ó sì ń ṣe àtòjọ àwọn ìṣòro.",
      "**Àwọn ibùdó ọkọ̀** jẹ́ apá irinṣẹ́ ọ̀nà òpópónà: gbé ibùdó ọkọ̀ kan sí, kí o sì ṣètò ibi ìgbọkọ̀sí àti àwọn ilé rẹ̀; àwọn ọ̀nà ń bẹ̀rẹ̀ tí wọ́n sì ń parí ọjọ́ wọn níbẹ̀.",
    ],
  },
  {
    id: "railways",
    title: "Ṣẹ̀dá: àwọn ojú irin",
    body: [
      "Yan **Ọ̀nà ojú irin** láti ṣe àwòrán àwọn ọ̀nà tírámù, ọkọ̀ ojú irin kékeré, mẹ́tírò, ìgbèríko, agbègbè, láàárín ìlú àti ọ̀nà tó yára gan-an ní ìwọ̀n: àwọn ibùdókọ̀, àwọn ojú irin, àwọn ayípadà àti àwọn ìkọjá.",
      "Yan ọ̀nà ìrìnnà ná: ìbú ojú irin, àlàfo ojú irin, ìlà ìkọ̀, àwọn ìtẹ̀sí, ìyára àti àwọn pẹpẹ ń wá láti ibẹ̀. Fa àwọn ibùdókọ̀, lẹ́yìn náà àwọn ojú irin láàárín wọn, kí o sì fi àwọn ayípadà kún ibi tí àwọn ọ̀nà bá ti pàdé. Olóòtú náà ń ṣàyẹ̀wò àwòrán náà pẹ̀lú àwọn òfin àwòrán ọ̀nà ìrìnnà náà bí o ṣe ń ṣiṣẹ́, ó sì ń fi gíga àti ìtẹ̀sí hàn lẹ́gbẹ̀ẹ́ ojú irin.",
      "Àwọn ọ̀nà iṣẹ́ ń ṣiṣẹ́ lórí àwọn ojú irin: fún kọ̀ọ̀kan ní àwọn ibùdúró rẹ̀, ọkọ̀ ojú irin àti àlàfo ìgbéra, lẹ́yìn náà **Tẹ àkókò ìrìn jáde**. Àwọn ọ̀nà tí a tẹ̀ jáde ni Afarawé, Àwòrán àtòjọ àti Àwọn tábìlì ń kà.",
      "Àwọn irinṣẹ́ mìíràn ti àwọn afikún iṣẹ́ àkànṣe, bíi ọkọ̀ okùn, ọkọ̀ ojú omi tàbí kẹ̀kẹ́ ẹrù, ń hàn lẹ́gbẹ̀ẹ́ Ọ̀nà òpópónà àti Ọ̀nà ojú irin.",
    ],
  },
  {
    id: "simulator",
    title: "Afarawé",
    body: [
      "**Dán ètò náà wò** ń ṣiṣẹ́ àwọn ọ̀nà iṣẹ́ àkànṣe náà fún àkókò tí o yàn (ìkún òwúrọ̀, ọ̀sán, ìkún ìrọ̀lẹ́, ìrọ̀lẹ́ tàbí àwọn àkókò mìíràn) ó sì ń sọ fún ọ bóyá àwọn ọ̀nà ojú irin wọ àwọn ojú irin, bóyá àwọn ọkọ̀ ojú irin àti bọ́ọ̀sì ń ṣiṣẹ́ ní àkókò, bóyá àwọn ìdádúró kékeré ń parẹ́, ọkọ̀ ojú irin mélòó ni ọ̀nà kọ̀ọ̀kan lè gbé àti bóyá gbogbo ènìyàn wọlé. Wo ìtúnṣe lórí máàpù.",
      "**Àkókò ìrìn-àjò A → B** ń ṣètò ìrìn láti ẹnu ọ̀nà dé ẹnu ọ̀nà lórí ìsopọ̀ rẹ: tẹ A, lẹ́yìn náà B, kí o sì yan **Gbéra ní** tàbí **Dé kí ó tó**.",
      "**Àfarawé ọ̀nà òpópónà** ń ṣiṣẹ́ àwọn ọ̀nà òpópónà rẹ nínú súnkẹrẹ-fàkẹrẹ, pẹ̀lú àwọn ọkọ̀ àti iná ọ̀nà, láti àwọn ibùdó ọkọ̀ wọn àti padà, lórí olùpèsè. **Ọdún** ń ṣiṣẹ́ ọjọ́ àpẹẹrẹ kan ti irú ọjọ́ kọ̀ọ̀kan ó sì ń kó wọn jọ láàrín àwọn ọdún tàbí ọjọ́ tí o yàn.",
      "A ń fi àwọn ìṣiṣẹ́ pamọ́ pẹ̀lú iṣẹ́ àkànṣe náà kí àwọn ẹlòmíràn lè ṣí wọn.",
    ],
  },
  {
    id: "schematic",
    title: "Àwòrán àtòjọ",
    body: [
      "Táàbù **Àwòrán àtòjọ** ń fa gbogbo àwọn ọ̀nà iṣẹ́ àkànṣe náà gẹ́gẹ́ bí máàpù ìrìnnà, pẹ̀lú àwọn apá títọ́ àti 45° àti àwọn ibùdókọ̀ tí a pín gẹ́gẹ́ bí ibi pàṣípààrọ̀, àti ọ̀nà kọ̀ọ̀kan fúnra rẹ̀ gẹ́gẹ́ bí máàpù ìlà. Àwọn ibùdúró ọ̀nà oríṣiríṣi tó ní orúkọ kan náà tí wọ́n sún mọ́ ara wọn jẹ́ ibùdókọ̀ kan. Kó àwọn máàpù jáde gẹ́gẹ́ bí àwòrán kí o sì fa àwọn agbègbè owó ọkọ̀ sórí máàpù ìsopọ̀ fún owó ọkọ̀ agbègbè.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Àwọn òpópónà**: tẹ òpópónà kan láti ṣètò rẹ̀ fúnra rẹ, apá lẹ́yìn apá (ọ̀nà bọ́ọ̀sì, ojú irin tírámù, tí a ti ti ọ̀nà fún àwọn ọkọ̀), níbi tí OpenStreetMap ti ṣìṣe tàbí láti dán àyípadà wò. Àwọn irinṣẹ́ ọ̀nà àti àfarawé ọ̀nà òpópónà ń lo ìṣètò rẹ. Ìwòye kan náà ń wọn **ibi tí a lè rìn dé** yí àwọn ibùdúró ká, **àlàfo ibùdúró** lẹ́gbẹ̀ẹ́ ọ̀nà kọ̀ọ̀kan àti **máàpù ariwo**.",
      "**Àwọn agbègbè**: fa tàbí kó àwọn àgbègbè wọlé kí o sì tẹ ohun tí o mọ̀ nípa wọn (iye ènìyàn, iṣẹ́, iye ilẹ̀), èyí tó ṣáájú dátà ṣíṣí. **Àwọn agbègbè ìbéèrè** jẹ́ àwọn agbègbè àwòṣe ìbéèrè ìrìn-àjò.",
      "**Iye ènìyàn** ń kó WorldPop tàbí GHSL, tàbí àwọn fáìlì tìrẹ wọlé, ó sì ń yan ìpele tí iṣẹ́ àkànṣe náà ń lò. **Dátà máàpù** ń pa ẹ̀dà OpenStreetMap àti gíga ilẹ̀ mọ́ pẹ̀lú iṣẹ́ àkànṣe náà, kí àwọn irinṣẹ́ lè yára, kí gbogbo ènìyàn sì rí dátà kan náà.",
    ],
  },
  {
    id: "tables",
    title: "Àwọn tábìlì",
    body: [
      "Táàbù **Àwọn tábìlì** ń ṣí pẹ̀lú àkópọ̀ ìsopọ̀ náà, iye àwọn ohun amáyédẹrùn, àti iṣẹ́ àti àkójọ ọkọ̀. Lẹ́yìn náà ni **àwọn tábìlì iye owó** (iye owó ìkọ́lé àti ìṣiṣẹ́ ọdọọdún, kékeré, àárín àti gíga), **àwọn tábìlì ànfààní** (iye arìnrìn-àjò, GDP, iye ilẹ̀, owó orí àti ìwọlé sí iṣẹ́ àti iṣẹ́ ìsìn), **àwòṣe ìbéèrè ìrìn-àjò**, **owó tí ń wọlé láti owó ọkọ̀** àti **ìgbéléwọ̀n**, tó ń wọn iye owó pẹ̀lú ànfààní ọdún lẹ́yìn ọdún, pẹ̀lú àwọn ìdánwò ìmọ̀lára àti ìtúpalẹ̀ ìlànà púpọ̀.",
      "Àwọn nọ́ńbà jẹ́ àwọn ìṣirò tí a ronú lé lórí láti fi iṣẹ́ àkànṣe náà sí ojú ìwòye, kì í ṣe ìṣúná owó tàbí àsọtẹ́lẹ̀. A lè yí gbogbo iye tó wà lẹ́yìn wọn padà fún iṣẹ́ àkànṣe náà, pẹ̀lú orísun rẹ̀ tí a fihàn lẹ́gbẹ̀ẹ́ rẹ̀.",
    ],
  },
  {
    id: "preferences",
    title: "Àwọn àyànfẹ́",
    body: [
      "Táàbù **Àwọn àyànfẹ́** ní ohun tó kan gbogbo iṣẹ́ àkànṣe náà: àpèjúwe rẹ̀ àti agbègbè, owó, àkókò ìrìn nínú súnkẹrẹ-fàkẹrẹ, àwọn òfin àwòrán fún ọ̀nà ìrìnnà kọ̀ọ̀kan, àwọn ọkọ̀ (àwọn ọkọ̀ àtòjọ tí iṣẹ́ àkànṣe náà ń lò, àwọn ọkọ̀ tìrẹ àti àkójọ ọkọ̀), kàlẹ́ńdà àti àwọn ọdún, àwọn iye àwòṣe ìbéèrè ìrìn-àjò àti àwọn afikún tí iṣẹ́ àkànṣe náà ń lò. Àwọn àyípadà níbẹ̀ kan ibikíbi tí a bá ti lo iye náà; **Lo iye ti ilé ìkàwé** ń dá iye kan padà.",
    ],
  },
  {
    id: "checks",
    title: "Àwọn àyẹ̀wò àti àwọn àròyé",
    body: [
      "**Agogo** ń ṣe àtòjọ àwọn àyẹ̀wò gbogbo ọ̀nà ìrìnnà, àwọn àṣìṣe lákọ̀ọ́kọ́, pẹ̀lú àwọn ọ̀nà, ojú irin àti ibùdó ọkọ̀ tí wọ́n kàn. Yan ọ̀kan láti lọ sí ọ̀dọ̀ rẹ̀.",
      "Àwọn aláròyé, àwọn olóòtú àti àwọn olùní lè fi àròyé sílẹ̀ lórí máàpù àti lórí àwọn àwòrán; agogo náà tún ń sọ fún ọ nípa àwọn àròyé tuntun nínú àwọn iṣẹ́ àkànṣe rẹ.",
    ],
  },
  {
    id: "agents",
    title: "Àwọn aṣojú AI",
    body: [
      "So Claude tàbí áàpù mìíràn tó ń sọ Model Context Protocol (MCP) pọ̀ láti **Àwọn aṣojú tí a so pọ̀** nínú àtòjọ rẹ, kí o sì sọ fún un kí ó kọ́ àwọn ìṣẹ̀lẹ̀ ibùdúró àti ọ̀nà, ṣàyẹ̀wò wọn pẹ̀lú òfin ìrìn, mú wọn dára síi kí ó sì fi wọ́n wé ara wọn. Aṣojú náà ń lo àkọọ́lẹ̀ AI tìrẹ; MobSimLab kì í ṣiṣẹ́ tàbí san owó fún àwòṣe AI kankan. O lè rí ohun tí aṣojú ṣe kí o sì ya á kúrò nígbàkigbà.",
    ],
  },
  {
    id: "more",
    title: "Ìrànlọ́wọ́ síi",
    body: [
      "Ìwé àlàyé kíkún, pẹ̀lú gbogbo iye àti ọ̀nà, ni a so mọ́ **Nípa MobSimLab** nínú àtòjọ rẹ. Tí nǹkan kan kò bá ṣiṣẹ́ bí a ti ṣàpèjúwe, **Jábọ̀ ìṣòro** wà níbẹ̀ pẹ̀lú.",
    ],
  },
];
