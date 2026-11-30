import type { MslabMessages } from "./en";

/** .mslab project file messages (pl). */
export const mslabPl = {
  "menu.saveMslab": "Zapisz jako plik .mslab",
  "home.openMslab": "Otwórz plik .mslab",
  "home.openingMslab": "Otwieranie pliku…",
  "home.openedMslab": "Otwarto „{name}” jako nowy projekt.",
  "home.leftOut": "Pominięto: {list}",
  "mslab.body":
    "Zapisuje rysunki, ustawienia, scenariusze i wtyczki projektu w jednym pliku, który można ponownie otworzyć w dowolnym MobSimLab.",
  "mslab.runs": "Dołącz zapisane symulacje (plik będzie większy)",
  "mslab.map":
    "Dołącz dane mapy dla statycznej przeglądarki: ulice, budynki, ludność i dane kraju z obszaru projektu (większy plik; może potrwać kilka minut)",
  "static.empty":
    "Ta witryna nie ma jeszcze projektów. Umieść pliki .mslab w folderze projects i uruchom tools/add-projects.mjs.",
  "mslab.save": "Zapisz plik",
  "savedFiles.title": "Zapisane pliki projektu",
  "savedFiles.intro":
    "Wybierz, co zawiera zapisany plik .mslab. Projekt otwarty z pliku od razu korzysta z tych danych. Rozmiary podano przed kompresją pliku.",
  "savedFiles.refresh": "Odśwież",
  "savedFiles.loadFailed": "Nie udało się wczytać rozmiarów.",
  "savedFiles.whenSaving": "Tworzone przy zapisie pliku",
  "savedFiles.none": "Jeszcze brak",
  "savedFiles.from": "Źródło: {source}",
  "savedFiles.at": "Ostatnia aktualizacja {date}",
  "savedFiles.update": "Aktualizuj",
  "savedFiles.updateOf": "Aktualizuj: {name}",
  "savedFiles.always": "Zawsze zapisywane",
  "savedFiles.later": "Jeszcze nie zapisywane w plikach: pojawi się w późniejszej aktualizacji",
  "savedFiles.include": "Dołącz do zapisanych plików: {name}",
  "savedFiles.total": "Teraz zapisywane w plikach: {size} przed kompresją",
  "savedFiles.design": "Rysunki i ustawienia",
  "savedFiles.vehicles": "Własne pojazdy i tabor",
  "savedFiles.processed": "Obliczone wyniki (rozkłady, tabele, GIS, schemat)",
  "savedFiles.runs": "Symulacje i obliczenia popytu (z macierzami OD)",
  "savedFiles.comments": "Komentarze i wątki",
  "savedFiles.history": "Historia zmian",
  "savedFiles.osm": "Dane OpenStreetMap obszaru projektu",
  "savedFiles.liveTiles": "Kafelki mapy pobrane na bieżąco przez narzędzia",
  "savedFiles.elevation": "Wysokość terenu",
  "savedFiles.population": "Ludność",
  "savedFiles.uploads": "Twoje przesłane pliki mapy, wysokości i ludności",
  "savedFiles.facts": "Dane o lokalizacji (kraj, święta, klimat)",
  "savedFiles.economy": "Dane ekonomiczne (Bank Światowy)",
  "savedFiles.otherFetched": "Inne pobrane dane (rowery miejskie, głębokości wody, miejsca)",
  "savedFiles.viewerMap": "Dane mapy dla przeglądarki statycznej",
  "mslab.results": "Dołącz wyniki obliczone przez narzędzia (projekt otworzy się bez ponownego obliczania)",
  "mslab.vehicles": "Dołącz własne pojazdy i tabor projektu",
  "mslab.fromPrefs": "Te wybory pochodzą z Ustawień projektu → Zapisane pliki projektu.",
  "mslab.comments": "Dołącz komentarze i wątki",
  "mslab.history": "Dołącz historię zmienionych wartości",
  "mslab.fetched":
    "Dołącz pobrane dane (kafelki mapy, wysokości, ludność, dane o klimacie i gospodarce), zgodnie z wyborem w preferencjach projektu",
  "mslab.fromFile": "z pliku projektu",
  "missingData.title": "Dane, których plik nie zawierał",
  "missingData.body":
    "Projekt „{name}” został otwarty bez poniższych danych. Nic nie jest pobierane, dopóki o to nie poprosisz. Pobierz otwiera projekt w miejscu, w którym rozpoczynasz pobieranie.",
  "missingData.download": "Pobierz",
  "missingData.downloadOf": "Pobierz: {name}",
  "missingData.later": "Nie teraz",
  "missingData.tooLarge":
    "Plik jest większy niż {max}, które otwiera ten MobSimLab, więc otwarto go bez: {list}.",
} satisfies MslabMessages;
