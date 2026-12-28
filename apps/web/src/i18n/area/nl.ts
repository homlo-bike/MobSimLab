import type { AreaMessages } from "./en";

/** Project area messages (nl). */
export const areaNl = {
  "aw.title": "Projectgebied",
  "aw.editing": "Gebied van {name} bewerken",
  "aw.search": "Zoek een plaats, zoals Homs, om erheen te gaan en de OSM-gebieden ervan te tonen",
  "aw.tools": "Tekengereedschap",
  "aw.draw": "Polygoon tekenen",
  "aw.osm": "OSM-gebied",
  "aw.hint.draw":
    "Tik om hoekpunten toe te voegen. Tik op het eerste hoekpunt of druk op Enter om de polygoon te sluiten. ‘Laatste hoekpunt verwijderen’ of Backspace haalt het laatste hoekpunt weg.",
  "aw.hint.edit":
    "Tik op een polygoon om hem te selecteren. Sleep een hoekpunt om het te verplaatsen, sleep een middenpunt om een hoekpunt toe te voegen, tik op een hoekpunt en kies ‘Hoekpunt verwijderen’ om het te verwijderen.",
  "aw.removeCorner": "Hoekpunt verwijderen",
  "aw.removeLast": "Laatste hoekpunt verwijderen",
  "aw.statArea": "Oppervlakte",
  "aw.statDownload": "Geschatte download",
  "aw.mb": "{mb} MB",
  "aw.limit": "Grens {mb} MB",
  "aw.overLimit":
    "Het gebied bevat meer kaartgegevens dan de {mb} MB die een project mag hebben. Maak het kleiner, of zet polygonen langs routes op alleen hoofdwegen en spoorlijnen.",
  "aw.polygons": "Polygonen",
  "aw.empty":
    "Nog geen polygonen. Teken er een rond elke plaats die het project beslaat, en een smalle langs elke intercityroute.",
  "aw.detail.full": "Volledig",
  "aw.detail.main": "Alleen hoofdwegen en spoorlijnen",
  "aw.polyLine": "{detail} · {area} km²",
  "aw.name": "Naam",
  "aw.detail": "Detail",
  "aw.fullHelp": "Straten, paden, gebouwen, scholen en ziekenhuizen, bevolking per 100 m, terrein.",
  "aw.mainHelp":
    "Snelwegen, autowegen en hoofdwegen, spoorlijnen, terrein, bevolking per 1 km. Geen gebouwen: teken plaatsen langs de route als Volledig voor de geluidskaart en looptoegang.",
  "aw.delete": "Polygoon verwijderen",
  "aw.newName": "Gebied {n}",
  "aw.save": "Gebied opslaan",
  "aw.confirm.title": "Kaartgegevens voor de nieuwe delen downloaden?",
  "aw.confirm.body":
    "Nieuw of gewijzigd: {list}. Ze hebben ongeveer {mb} MB nodig. Verwijderde delen worden niet meer gebruikt. Er wordt niets gedownload tot u bevestigt.",
  "aw.confirm.item": "{name} ({detail}, {area} km²)",
  "aw.confirm.back": "Terug naar de kaart",
  "aw.confirm.save": "Opslaan en {mb} MB downloaden",
  "aw.confirm.toGeofabrik":
    "Een polygoon is nu groter dan {max} km², dus de kaartgegevens komen van Geofabrik in plaats van Overpass: een download van elk land dat de polygonen raken, bijgesneden op de polygonen.",
  "aw.select": "Gebied kiezen",
  "aw.selectHint":
    "Teken de grenzen van het project op een kaart. Kaartgegevens worden alleen daarbinnen gedownload.",
  "aw.change": "Gebied wijzigen",
  "aw.download": "ongeveer {mb} MB kaartgegevens",
  "aw.downloadNow": "Kaartgegevens nu downloaden",
  "aw.downloadNowHelp":
    "De hulpmiddelen lezen straten, spoorlijnen en gebouwen dan uit de eigen kopie van het project.",
  "aw.liveOnlyHelp":
    "De hulpmiddelen lezen OpenStreetMap dan live: trager, en het kan mislukken als de dienst druk is. U kunt ze later downloaden bij Kaartgegevens.",
  "aw.liveOnly": "kaartgegevens live gelezen",
  "aw.outline": "Omtrek van het projectgebied",
  "aw.prefsIntro":
    "De polygonen rond het project. Kaartgegevens worden alleen daarbinnen gedownload, met het detail van elke polygoon.",
  "aw.dataFrom": "Kaartgegevens van {date}",
  "aw.noData": "Kaartgegevens nog niet gedownload",
  "aw.editArea": "Gebied bewerken",
  "aw.drawArea": "Gebied tekenen",
  "aw.refresh": "Kaartgegevens vernieuwen",
  "aw.refreshHelp":
    "Vernieuwen downloadt de huidige OpenStreetMap-gegevens voor hetzelfde gebied; tot dan houdt het plan de datum van zijn gegevens.",
  "aw.none": "Nog geen projectgebied. Teken er een zodat de gereedschappen kaartgegevens hebben.",
  "aw.saved": "Gebied opgeslagen.",
  "aw.data.noArea": "Teken eerst het projectgebied in Projectvoorkeuren: de imports beslaan het.",
  "aw.data.area": "Projectgebied: {names}. De imports dekken alleen deze polygonen, {area} km².",
  "aw.pop.none": "Nog geen projectgebied. Teken het in Projectvoorkeuren.",
  "aw.pop.box": "De polygonen van het projectgebied: {km2} km². De imports dekken alleen die.",
  "aw.pop.view": "Nog geen projectgebied: de import beslaat de kaart die u ziet.",
  "aw.tiles.one": "{count} kaarttegel",
  "aw.tiles.other": "{count} kaarttegels",
  "aw.count.one": "{count} polygoon",
  "aw.count.other": "{count} polygonen",
  "aw.out.title": "Kaartgegevens buiten het projectgebied downloaden?",
  "aw.out.note":
    "De regio {name} reikt buiten het projectgebied. Het deel daarbuiten heeft nieuwe kaartgegevens nodig.",
  "aw.out.part": "Deel daarbuiten",
  "aw.out.km2": "ongeveer {km2} km²",
  "aw.out.detail": "Detail voor het deel daarbuiten",
  "aw.out.overLimit":
    "Daarmee bevat het projectgebied meer kaartgegevens dan de {mb} MB die een project mag hebben. Kies alleen hoofdwegen en spoorlijnen, of maak het gebied kleiner in de projectvoorkeuren.",
  "aw.out.adds":
    "Downloaden voegt de regio als nieuwe polygoon toe aan het projectgebied; u kunt die later in het gebiedsvenster bewerken.",
  "aw.out.keep": "Regio houden, niet downloaden",
  "aw.out.download": "{mb} MB downloaden",
  "aw.out.downloading": "Bezig met downloaden…",
  "aw.data.regions": "Geofabrik-regio's",
  "aw.data.regionsHelp":
    "Eén download per land dat de polygonen raken, telkens bijgesneden tot de polygonen.",
  "aw.outside.streetLine": "De lijn {name} reikt buiten het projectgebied, waar geen kaartgegevens zijn.",
  "aw.outside.pluginLine": "De lijn {name} reikt buiten het projectgebied, waar geen kaartgegevens zijn.",
  "aw.outside.railway": "De spoorlijn reikt buiten het projectgebied, waar geen kaartgegevens zijn.",
  "aw.outside.depot": "De remise {name} reikt buiten het projectgebied, waar geen kaartgegevens zijn.",
  "aw.outside.cargoBike": "De bakfietsroute reikt buiten het projectgebied, waar geen kaartgegevens zijn.",
  "aw.outside.fix": "Vergroot het gebied in Projectvoorkeuren, Projectgebied.",
  "aw.mode": "Gebied uit",
  "aw.mode.auto": "Mijn tekening volgen",
  "aw.mode.autoHelp":
    "Het gebied wordt bepaald rond uw stations, haltes, remises en lijnen, en volgt ze terwijl u tekent.",
  "aw.mode.drawNow": "Gebied nu tekenen",
  "aw.mode.drawNowHelp": "Teken de randen van het project op een kaart voordat u begint.",
  "aw.mode.keep": "Gebied behouden",
  "aw.mode.keepHelp": "De kopie beslaat hetzelfde gebied als het project waar ze vandaan komt.",
  "aw.mode.drawn": "Getekend gebied",
  "aw.mode.drawnHelp": "De polygonen die u in het gebiedsvenster tekent.",
  "aw.dist.station": "Rond stations (m)",
  "aw.dist.line": "Langs lijnen (m)",
  "aw.dist.help":
    "Haltes en remises tellen als stations. Met gedownloade kaartgegevens beslaat het gebied ook 2 km eromheen.",
  "aw.dist.apply": "Afstanden toepassen",
  "aw.auto.none":
    "Nog niets getekend. Het gebied verschijnt rond het eerste station, de eerste halte, remise of lijn die u tekent.",
  "aw.auto.drawHint": "Als u het gebied zelf tekent, volgt het de tekening niet meer.",
  "aw.updating": "Projectgebied bijwerken",
  "aw.updatingStep": "Volgt de tekening",
} satisfies AreaMessages;
