import type { otherProjectsEn } from "./en";

/** Polski: messages of the other projects shown as read-only map layers. */
export const otherProjectsPl: Record<keyof typeof otherProjectsEn, string> = {
  "otherProjects.tag": "Inny projekt",
  "otherProjects.unnamed": "Inny projekt",
  "otherProjects.add": "Pokaż inny projekt…",
  "otherProjects.pick": "Projekt do pokazania",
  "otherProjects.choose": "Wybierz projekt",
  "otherProjects.none": "Brak innych projektów, które możesz otworzyć",
  "otherProjects.loading": "Wczytywanie Twoich projektów…",
  "otherProjects.pickHint":
    "Jego sieć pokazuje się jako warstwa tylko do odczytu dla wszystkich w tym projekcie. To migawka: zmiany wprowadzone tam pojawią się tutaj, gdy ktoś ją odświeży.",
  "otherProjects.addThis": "Pokaż",
  "otherProjects.adding": "Robienie migawki…",
  "otherProjects.close": "Zamknij",
  "otherProjects.full": "Można pokazać najwyżej {n} innych projektów.",
  "otherProjects.snapshot": "Migawka z {date}:",
  "otherProjects.counts": "Linie: {lines}, przystanki: {stops}, stacje: {stations}, zajezdnie: {depots}.",
  "otherProjects.readOnly":
    "Tylko do odczytu. Kliknij linię, przystanek, stację, zajezdnię lub tor, aby zobaczyć, co to jest. Nowe przystanki i stacje przyciągają się do jego przystanków i stacji.",
  "otherProjects.show": "Pokaż",
  "otherProjects.element.lines": "Linie",
  "otherProjects.element.stops": "Przystanki i stacje",
  "otherProjects.element.depots": "Zajezdnie",
  "otherProjects.element.tracks": "Tory kolejowe",
  "otherProjects.refresh": "Odśwież migawkę",
  "otherProjects.refreshing": "Odświeżanie…",
  "otherProjects.remove": "Usuń",
  "otherProjects.failed": "Nie udało się zrobić migawki projektu {name}: {error}",
  "otherProjects.tooLarge": "Migawki są za duże, by zapisać je z tym projektem. Najpierw usuń inny projekt.",
  "otherProjects.kind.line": "Linia",
  "otherProjects.kind.stop": "Przystanek",
  "otherProjects.kind.station": "Stacja",
  "otherProjects.kind.depot": "Zajezdnia",
  "otherProjects.kind.track": "Tor",
  "otherProjects.click.lines": "Linie: {lines}",
  "otherProjects.click.note": "Inny projekt, tylko do odczytu (migawka z {date})",
};
