import type { Guide } from "./types";

/** The guide to the whole app in Dutch (see `en.ts`). */
export const guideNl: Guide = [
  {
    id: "start",
    title: "Aan de slag",
    body: [
      "Met MobSimLab plan je openbaar vervoer op een echte kaart: teken bus-, tram-, metro- en spoorlijnen, test of ze op tijd rijden en schat in wat ze kosten en wat ze opleveren.",
      "De **projectenpagina** toont de projecten die je kunt openen. **Nieuw project** vraagt om een naam, het gebied, waarmee je begint (een leeg netwerk of een kopie van een ander project) en de vervoerwijzen die je wilt gebruiken; daarna opent het project op **Maken**. Open het menu van een project (de knop ⋯, een rechtsklik of lang indrukken op een telefoon) om het een andere naam te geven, te delen, de toegang te beheren, te dupliceren, te archiveren of te verwijderen, of om **Opslaan als .mslab-bestand** te kiezen: dat bevat het hele project, zodat je een kopie kunt bewaren of het naar een andere MobSimLab kunt verhuizen.",
      "Eigenaren en bewerkers wijzigen een project; commentatoren voegen opmerkingen toe; kijkers kijken alleen. Je rol in elk project staat op de kaart van het project.",
    ],
  },
  {
    id: "top-bar",
    title: "De bovenbalk",
    body: [
      "**MSL** brengt je terug naar de projectenpagina (op een telefoon doet de terugpijl dat). Ernaast staat de naam van het project: mag je het project wijzigen, klik dan op de naam om die te wijzigen, druk op Enter of klik elders om de nieuwe naam te bewaren, of op Escape om hem te laten zoals hij was.",
      "Het symbool na de naam zegt of je werk is opgeslagen. Alles wordt kort na elke wijziging opgeslagen; er is geen knop Opslaan. Een **groen vinkje** betekent opgeslagen, **grijze pijlen** betekenen bezig met opslaan, een **gele waarschuwing** betekent dat de verbinding is weggevallen en je wijzigingen op dit apparaat blijven staan terwijl MobSimLab het blijft proberen, en een **rode fout** betekent dat de server de wijziging heeft geweigerd: klik erop om het opnieuw te proberen. Wijs het symbool aan om de details te lezen.",
      "Dan volgen de tabbladen: **Sim Lab**, **Maken**, **Schema**, **GIS**, **Tabellen** en **Voorkeuren**, plus een tabblad voor elke plug-in die het project gebruikt. Op een telefoon staan ze onderaan het scherm.",
      "Rechts staan **Ongedaan maken** en **Opnieuw** (ook ⌘Z of Ctrl+Z, en ⌘⇧Z of Ctrl+Y), de **Versiegeschiedenis**, de mensen die het project open hebben en je foto, die je menu opent.",
    ],
  },
  {
    id: "menu",
    title: "Je menu",
    body: [
      "Klik rechtsboven op je afbeelding. Je afbeelding komt uit de aanmelding van je organisatie (bijvoorbeeld Authentik); als je die daar wijzigt, toont MobSimLab de nieuwe binnen een uur of bij je volgende aanmelding. Zonder afbeelding zie je je initialen.",
      "**Gebruikersinstellingen** toont je naam, e-mailadres en rol uit je aanmelding, en je taal. Het tabblad **App-instellingen** daarin bevat het thema (licht, donker of dat van het apparaat), grotere aanraakdoelen, minder beweging en bestaande spoorwegen op de kaart. Instellingen worden in je account opgeslagen en volgen je dus naar andere apparaten.",
      "**Verbonden agents** toont de AI-apps die je hebt gekoppeld. Eigenaren en beheerders zien ook **Beheerinstellingen**: gebruikers, aanmeldregels en het auditlogboek.",
      "**Handleiding** opent deze tekst, **Rondleiding volgen** (in een project) wijst om de beurt elk deel van het scherm aan, en **Over MobSimLab** toont de versie, de licentie en links naar de broncode en de documentatie.",
    ],
  },
  {
    id: "map",
    title: "De kaart",
    body: [
      "Sleep om te verschuiven, scrol of knijp om te zoomen, en sleep met rechts of met twee vingers om te draaien en te kantelen. Het **zoekvak** vindt een plaats, straat, station of adres.",
      "De knop **Lagen** toont elke laag die de kaart kan tonen: de sporen, stations, lijnen, bushaltes, depots, straatopstellingen en regio’s van het project, de lagen van het geopende gereedschap, hulplagen (gebouwen bij het netwerk, straten die door lijnen worden gebruikt) en beeldmateriaal. De bovenste laag wordt bovenaan getekend: sleep een laag aan zijn handvat om de volgorde te wijzigen, zet hem aan of uit en open zijn instellingen voor de dekking (en bij beeldmateriaal een mengmodus zoals vermenigvuldigen voor een reliëfschaduw). Daaronder werkt de groep basiskaarten op dezelfde manier, altijd onder de lagen: de OpenFreeMap-kaart (de stijl kies je in de instellingen), de plaats- en straatnamen en elk luchtfoto- of satellietbeeld. Zet er zoveel aan als je nodig hebt en sorteer ze, bijvoorbeeld luchtfoto’s onder de kaart met de namen bovenop.",
    ],
  },
  {
    id: "street-lines",
    title: "Maken: wegroutes",
    body: [
      "Kies in **Maken** de **Wegroute** om bus-, BRT-, trolleybus- en intercitybuslijnen op de straten te tekenen. Zoom in tot straatniveau; de straten laden vanzelf als je de kaart verschuift.",
      "Kies de vervoerwijze en geef de lijn een naam, klik dan op de kaart om haltes te plaatsen: de route volgt de straten die het voertuig mag gebruiken, van halte naar halte. Sleep een halte om hem te verplaatsen. Het paneel toont de lengte, rijtijd, frequentie, dienstregeling en stalling van de lijn en somt problemen op.",
      "**Stallingen** hoort bij het gereedschap Wegroute: plaats een stalling en leg de parkeerplaatsen en gebouwen aan; lijnen beginnen en eindigen hun dag daar.",
    ],
  },
  {
    id: "railways",
    title: "Maken: spoorwegen",
    body: [
      "Kies **Spoorroute** om tram-, lightrail-, metro-, voorstads-, regionale, intercity- en hogesnelheidsspoorlijnen op schaal te ontwerpen: stations, sporen, wissels en kruisingen.",
      "Kies eerst de vervoerwijze: spoorwijdte, spoorafstand, boogstralen, hellingen, snelheden en perrons volgen daaruit. Teken stations, dan sporen ertussen, en voeg wissels toe waar lijnen samenkomen. De editor toetst de tekening tijdens het werken aan de ontwerpregels van de vervoerwijze en toont hoogtes en hellingen langs het spoor.",
      "Lijnen rijden over de sporen: geef elke lijn haltes, trein en interval, en druk dan op **Simulatie starten** in Sim Lab, dat de dienstregeling plant. Sim Lab, Schema en Tabellen lezen de geplande lijnen.",
      "Andere gereedschappen van de plug-ins van het project, zoals kabelbanen, veerboten of bakfietsen, verschijnen naast Wegroute en Spoorroute.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Systeem testen** rekent het project door op de server: een **Volledige simulatie** over de simulatiejaren of **Eén periode** van een dag. Vink aan wat het moet uitrekenen: **Maximale capaciteit zoeken**, **Reizigersschattingen**, **Straatpieken simuleren** (straatlijnen in het verkeer, vanaf hun stalling en terug) en **Voertuigconflicten tellen**.",
      "De berichtenconsole toont elke stap terwijl die loopt; bekijk daarna de weergave op de kaart. De simulatiejaren stel je in bij **Voorkeuren**, **Kalender en jaren**.",
      "**Reistijd A → B** plant reizen van deur tot deur over je netwerk zodra een volledige simulatie is gedraaid: klik op A, dan op B, en kies **Vertrek om** of **Aankomst voor**.",
      "Runs blijven bewaard onder **Opgeslagen simulaties** met het scenario dat ze doorrekenden, zodat anderen ze kunnen openen. De Tabellen nemen de reizigersaantallen uit de laatste volledige simulatie met **Reizigersschattingen**. Wilt u een oudere, druk er dan onder op **Tonen in Tabellen**.",
    ],
  },
  {
    id: "schematic",
    title: "Schema",
    body: [
      "Het tabblad **Schema** tekent alle lijnen van het project als een vervoerkaart, met rechte stukken en stukken van 45° en gedeelde stations als overstappunten, en elke lijn apart als stripkaart. Haltes van verschillende lijnen met dezelfde naam dicht bij elkaar zijn één station. Exporteer de kaarten als afbeeldingen en teken tariefzones op de netwerkkaart voor zonale tarieven.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Straten**: tik op een straat om die zelf in te delen, deel voor deel (bus-, fiets- en tramstroken, snelheden, bovenleiding), waar OpenStreetMap niet klopt of om een wijziging te testen. De lijntools en de wegsimulatie gebruiken jouw indeling.",
      "**Gebieden**: teken of importeer gebieden en vul in wat je ervan weet (bevolking, banen, grondwaarde); dat gaat voor open data. Daaronder importeert **Bevolking** WorldPop of GHSL, of je eigen bestanden, en kiest de laag die het project gebruikt.",
      "**Vraagzones** zijn de zones van het vraagmodel. Daaronder meet **Lopen naar een halte** de loopafstand-dekking en haltespreiding, en **Bereikbaarheid van bestemmingen** wat mensen kunnen bereiken. De geluidskaart is een laag: zet die aan met de knop Lagen.",
    ],
  },
  {
    id: "tables",
    title: "Tabellen",
    body: [
      "Het tabblad **Tabellen** opent met de samenvatting van het netwerk, de hoeveelheden infrastructuur, en dienst en vloot. Daarna komen de **kostentabellen** (bouwkosten en jaarlijkse exploitatiekosten, laag, midden en hoog), de **batentabellen** (reizigers, bbp, grondwaarde, belastinginkomsten en toegang tot banen en voorzieningen), het **vraagmodel**, de **reizigersopbrengsten** en de **beoordeling**, die kosten en baten jaar na jaar afweegt, met gevoeligheidstests en een multicriteria-analyse.",
      "De cijfers zijn beredeneerde schattingen om het project in perspectief te zetten, geen begroting of voorspelling. Elke waarde erachter kan voor het project worden gewijzigd, met de bron ernaast.",
    ],
  },
  {
    id: "preferences",
    title: "Voorkeuren",
    body: [
      "Het tabblad **Voorkeuren** bevat wat voor het hele project geldt: beschrijving en gebied, de valuta, de rijtijd in het verkeer, ontwerpregels per vervoerwijze, voertuigen (de cataloguvoertuigen die het project gebruikt, je eigen voertuigen en de vloot), de kalender en de jaren, de waarden van het vraagmodel en de plug-ins die het project gebruikt. Wijzigingen daar gelden overal waar de waarde wordt gebruikt; **Waarde van de bibliotheek gebruiken** zet een waarde terug.",
      "**Projectgebied** en **Kaartgegevens** (of OpenStreetMap en terreinhoogtes worden gedownload of live gelezen) staan bovenaan het tabblad.",
    ],
  },
  {
    id: "checks",
    title: "Controles en opmerkingen",
    body: [
      "Het tabblad **Controles** van de berichtenconsole, onderaan het scherm, toont de controles van elke modaliteit, fouten eerst, met de lijnen, sporen en stallingen waar ze over gaan. Kies er een om ernaartoe te gaan.",
      "Commentatoren, bewerkers en eigenaren kunnen opmerkingen achterlaten op de kaart en bij tekeningen. Het tabblad **Opmerkingen** van de berichtenconsole toont ze.",
    ],
  },
  {
    id: "agents",
    title: "AI-agents",
    body: [
      "Koppel Claude of een andere app die het Model Context Protocol (MCP) spreekt via **Verbonden agents** in je menu, en vraag om scenario's voor haltes en lijnen te bouwen, ze te toetsen aan de loopregel, te verbeteren en te vergelijken. De agent gebruikt je eigen AI-account; MobSimLab draait of betaalt nooit een AI-model. Je kunt zien wat een agent heeft gedaan en hem op elk moment loskoppelen.",
    ],
  },
  {
    id: "more",
    title: "Meer hulp",
    body: [
      "De volledige documentatie, met elke waarde en methode, is gekoppeld vanuit **Over MobSimLab** in je menu. Werkt iets niet zoals beschreven, dan vind je daar ook **Probleem melden**.",
    ],
  },
];
