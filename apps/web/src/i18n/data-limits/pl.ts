import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (pl). */
export const dataLimitsPl = {
  "dl.tab": "Limity danych",
  "dl.intro":
    "Jak duży może być obszar projektu, jego dane mapowe i przesyłane pliki; zmiana działa od razu, bez ponownego uruchomienia. Limity chroniące sam serwer, takie jak pamięć i limity czasu, zostają w ustawieniach serwera.",
  "dl.osmMaxAreaKm2": "Obszar importu OSM",
  "dl.osmPbfMaxMb": "Rozmiar pliku OSM",
  "dl.areaMaxMb": "Dane obszaru projektu",
  "dl.demMaxAreaKm2": "Obszar importu wysokości",
  "dl.demUploadMaxMb": "Rozmiar pliku wysokości",
  "dl.populationMaxAreaKm2": "Obszar importu ludności",
  "dl.populationUploadMb": "Rozmiar pliku ludności",
  "dl.mslabMaxMb": "Rozmiar pliku projektu",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Obowiązuje: {value} {unit}, ustawione tutaj.",
  "dl.inForceDefault": "Obowiązuje: {value} {unit}, domyślna wartość serwera.",
  "dl.serverDefault": "Domyślnie na serwerze: {value} ({env}).",
  "dl.range": "Dozwolone: od {min} do {max}.",
  "dl.emptyHint":
    "Zostaw pole puste, aby użyć wartości domyślnej serwera. Cały kraj w pełnej szczegółowości wymaga dziesiątek gigabajtów: rysuj korytarze jako „Tylko główne drogi i koleje”.",
} satisfies DataLimitsMessages;
