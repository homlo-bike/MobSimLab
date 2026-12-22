import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (nl). */
export const dataLimitsNl = {
  "dl.tab": "Gegevenslimieten",
  "dl.intro":
    "Hoe groot een projectgebied, de kaartgegevens ervan en geüploade bestanden mogen zijn; een wijziging geldt meteen, zonder herstart. Limieten die de server zelf beschermen, zoals geheugen en time-outs, blijven in de serverinstellingen.",
  "dl.osmMaxAreaKm2": "OSM-importgebied",
  "dl.osmPbfMaxMb": "OSM-bestandsgrootte",
  "dl.areaMaxMb": "Kaartgegevens projectgebied",
  "dl.demMaxAreaKm2": "Hoogte-importgebied",
  "dl.demUploadMaxMb": "Hoogtebestandsgrootte",
  "dl.populationMaxAreaKm2": "Bevolkingsimportgebied",
  "dl.populationUploadMb": "Bevolkingsbestandsgrootte",
  "dl.mslabMaxMb": "Projectbestandsgrootte",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Geldt: {value} {unit}, hier ingesteld.",
  "dl.inForceDefault": "Geldt: {value} {unit}, de serverstandaard.",
  "dl.serverDefault": "Serverstandaard: {value} ({env}).",
  "dl.range": "Toegestaan: {min} tot {max}.",
  "dl.emptyHint":
    "Laat een veld leeg om de serverstandaard te gebruiken. Een heel land in volledig detail vraagt tientallen gigabytes: teken corridors als ‘Alleen hoofdwegen en spoorwegen’.",
} satisfies DataLimitsMessages;
