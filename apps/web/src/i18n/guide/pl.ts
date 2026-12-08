import type { Guide } from "./types";

/** The guide to the whole app in Polish (see `en.ts`). */
export const guidePl: Guide = [
  {
    id: "start",
    title: "Pierwsze kroki",
    body: [
      "MobSimLab pozwala planować transport publiczny na prawdziwej mapie: rysuj linie autobusowe, tramwajowe, metra i kolejowe, sprawdzaj, czy kursują punktualnie, i szacuj, ile kosztują oraz co przynoszą.",
      "**Strona projektów** wyświetla projekty, które możesz otworzyć. **Nowy projekt** pyta o nazwę, obszar, punkt wyjścia (pusta sieć lub kopia innego projektu) i rodzaje transportu, których zamierzasz użyć; potem projekt otwiera się na karcie **Tworzenie**. Otwórz menu projektu (przycisk ⋯, kliknięcie prawym przyciskiem lub długie dotknięcie na telefonie), aby zmienić nazwę, udostępnić, zarządzać dostępem, zduplikować, zarchiwizować lub usunąć projekt, albo wybierz **Zapisz jako plik .mslab**: zawiera on cały projekt, więc możesz zachować kopię lub przenieść go do innego MobSimLab.",
      "Właściciele i edytorzy zmieniają projekt; komentujący dodają komentarze; przeglądający tylko oglądają. Twoja rola w każdym projekcie jest widoczna na jego karcie.",
    ],
  },
  {
    id: "top-bar",
    title: "Górny pasek",
    body: [
      "**MSL** wraca do strony projektów (na telefonie robi to strzałka wstecz). Obok jest nazwa projektu: jeśli możesz zmieniać projekt, kliknij nazwę, aby ją zmienić, potem naciśnij Enter lub kliknij gdzie indziej, aby zachować nową nazwę, albo Escape, aby zostawić poprzednią.",
      "Symbol po nazwie mówi, czy Twoja praca jest zapisana. Wszystko zapisuje się chwilę po każdej zmianie; nie ma przycisku Zapisz. **Zielony znacznik** oznacza zapisane, **szare strzałki** oznaczają zapisywanie, **żółte ostrzeżenie** oznacza, że połączenie zostało przerwane, a zmiany pozostają na tym urządzeniu, podczas gdy MobSimLab próbuje dalej, a **czerwony błąd** oznacza, że serwer odrzucił zmianę: kliknij go, aby spróbować ponownie. Najedź na symbol, aby przeczytać szczegóły.",
      "Dalej są karty: **Symulator**, **Tworzenie**, **Schemat**, **GIS**, **Tabele** i **Preferencje**, plus karta dla każdej wtyczki używanej w projekcie. Na telefonie znajdują się na dole ekranu.",
      "Po prawej są **Cofnij** i **Ponów** (także ⌘Z lub Ctrl+Z oraz ⌘⇧Z lub Ctrl+Y), **dzwonek** z kontrolami wszystkich rodzajów transportu oraz Twoje zdjęcie, które otwiera Twoje menu.",
    ],
  },
  {
    id: "menu",
    title: "Twoje menu",
    body: [
      "Kliknij swoje zdjęcie w prawym górnym rogu. Zdjęcie pochodzi z logowania Twojej organizacji (na przykład Authentik); gdy zmienisz je tam, MobSimLab pokaże nowe w ciągu godziny lub przy następnym logowaniu. Bez zdjęcia widzisz swoje inicjały.",
      "**Ustawienia użytkownika** pokazują Twoje imię i nazwisko, adres e-mail i rolę z logowania oraz Twój język. Karta **Ustawienia aplikacji** zawiera motyw (jasny, ciemny lub systemowy), większe obszary dotyku, ograniczony ruch i istniejące koleje na mapie. Ustawienia zapisują się na Twoim koncie, więc podążają za Tobą na inne urządzenia.",
      "**Połączeni agenci** wymieniają aplikacje AI, które podłączyłeś. Właściciele i administratorzy widzą też **Ustawienia administratora**: użytkownicy, zasady rejestracji i dziennik audytu.",
      "**Przewodnik** otwiera ten tekst, **Rozpocznij przewodnik** (w projekcie) wskazuje po kolei każdą część ekranu, a **O MobSimLab** podaje wersję, licencję i linki do kodu źródłowego i dokumentacji.",
    ],
  },
  {
    id: "map",
    title: "Mapa",
    body: [
      "Przeciągnij, aby przesunąć, przewiń lub ściągnij palce, aby przybliżyć, a przeciągnięcie prawym przyciskiem lub dwoma palcami obraca i pochyla mapę. Pole **wyszukiwania** znajduje miasto, ulicę, stację lub adres.",
      "Przycisk **Warstwy** wyświetla wszystkie warstwy, które mapa może pokazać: tory, stacje, linie, przystanki autobusowe, zajezdnie, układy ulic i regiony projektu, warstwy otwartego narzędzia, warstwy pomocnicze (budynki w pobliżu sieci, ulice używane przez linie) oraz obrazy. Górna warstwa jest rysowana na wierzchu: przeciągnij warstwę za uchwyt, aby zmienić kolejność, włącz ją lub wyłącz i otwórz jej ustawienia, aby zmienić przezroczystość (a dla obrazów także tryb mieszania, na przykład mnożenie dla cieniowania rzeźby terenu). Poniżej grupa map podkładowych działa tak samo i zawsze leży pod warstwami: mapa OpenFreeMap (jej styl wybiera się w ustawieniach), jej nazwy miejsc i ulic oraz każdy obraz lotniczy lub satelitarny. Włącz tyle, ile potrzeba, i uporządkuj je, na przykład zdjęcia lotnicze pod mapą z nazwami na wierzchu.",
    ],
  },
  {
    id: "street-lines",
    title: "Tworzenie: linie drogowe",
    body: [
      "Na karcie **Tworzenie** wybierz **Linie drogowe**, aby rysować na ulicach linie autobusowe, BRT, trolejbusowe i autobusów międzymiastowych. Przybliż do poziomu ulic; ulice ładują się same, gdy przesuwasz mapę.",
      "Wybierz rodzaj transportu i nazwij linię, potem klikaj mapę, aby ustawiać przystanki: trasa biegnie ulicami, którymi może jechać pojazd, od przystanku do przystanku. Przeciągnij przystanek, aby go przesunąć. Panel pokazuje długość linii, czas przejazdu, częstotliwość, rozkład i zajezdnię oraz wymienia problemy.",
      "**Zajezdnie** są częścią narzędzia linii drogowych: ustaw zajezdnię i rozplanuj jej parkingi i budynki; linie zaczynają i kończą tam dzień.",
    ],
  },
  {
    id: "railways",
    title: "Tworzenie: koleje",
    body: [
      "Wybierz **Linie szynowe**, aby w skali projektować linie tramwajowe, szybkiego tramwaju, metra, podmiejskie, regionalne, międzymiastowe i dużych prędkości: stacje, tory, rozjazdy i skrzyżowania.",
      "Najpierw wybierz rodzaj transportu: rozstaw szyn, odstęp między torami, promienie łuków, nachylenia, prędkości i perony wynikają z niego. Rysuj stacje, potem tory między nimi, i dodawaj rozjazdy tam, gdzie linie się spotykają. Edytor na bieżąco sprawdza rysunek według zasad projektowych rodzaju transportu i pokazuje wysokości i nachylenia wzdłuż toru.",
      "Linie kursowe jeżdżą po torach: nadaj każdej przystanki, pociąg i częstotliwość, potem **Opublikuj rozkład**. Opublikowane linie to to, co czytają Symulator, Schemat i Tabele.",
      "Inne narzędzia z wtyczek projektu, takie jak kolejki linowe, promy czy rowery towarowe, pojawiają się obok Linii drogowych i Linii szynowych.",
    ],
  },
  {
    id: "simulator",
    title: "Symulator",
    body: [
      "**Testuj system** uruchamia linie projektu przez wybrany okres (szczyt poranny, południe, szczyt popołudniowy, wieczór lub inne pory) i mówi, czy linie szynowe mieszczą się na torach, czy pociągi i autobusy jeżdżą punktualnie, czy drobne opóźnienia wygasają, ile pociągów mogłaby przewieźć każda linia i czy wszyscy się mieszczą. Obejrzyj powtórkę na mapie.",
      "**Czas podróży A → B** planuje podróże od drzwi do drzwi po Twojej sieci: kliknij A, potem B i wybierz **Odjazd o** lub **Przyjazd do**.",
      "**Symulacja drogowa** uruchamia Twoje linie drogowe w ruchu ulicznym, z samochodami i sygnalizacją, z zajezdni i z powrotem, na serwerze. **Lata** symuluje jeden typowy dzień każdego rodzaju dnia i sumuje je za wybrane lata lub daty.",
      "Przebiegi są zapisywane z projektem, żeby inni mogli je otworzyć.",
    ],
  },
  {
    id: "schematic",
    title: "Schemat",
    body: [
      "Karta **Schemat** rysuje wszystkie linie projektu jako mapę transportową, z odcinkami prostymi i pod kątem 45° oraz wspólnymi stacjami jako przesiadkami, a każdą linię osobno jako mapę paskową. Przystanki różnych linii o tej samej nazwie położone blisko siebie to jedna stacja. Eksportuj mapy jako obrazy i rysuj strefy taryfowe na mapie sieci dla biletów strefowych.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Ulice**: dotknij ulicy, aby samodzielnie ją rozplanować, odcinek po odcinku (buspasy, torowiska tramwajowe, zamknięcie dla samochodów), tam gdzie OpenStreetMap się myli lub aby przetestować zmianę. Twój układ jest używany przez narzędzia linii i symulację drogową. Ten sam widok mierzy **zasięg pieszy** wokół przystanków, **odległości między przystankami** wzdłuż każdej linii i **mapę hałasu**.",
      "**Obszary**: rysuj lub importuj obszary i wpisuj to, co o nich wiesz (ludność, miejsca pracy, wartość gruntów); ma to pierwszeństwo przed danymi otwartymi. **Strefy popytu** to strefy modelu popytu.",
      "**Ludność** importuje WorldPop lub GHSL albo Twoje pliki i wybiera warstwę używaną przez projekt. **Dane mapy** przechowują z projektem kopię OpenStreetMap i wysokości terenu, dzięki czemu narzędzia są szybsze, a wszyscy widzą te same dane.",
    ],
  },
  {
    id: "tables",
    title: "Tabele",
    body: [
      "Karta **Tabele** zaczyna się od podsumowania sieci, ilości infrastruktury oraz obsługi i taboru. Potem są **tabele kosztów** (koszty budowy i roczne koszty eksploatacji, niski, średni i wysoki), **tabele korzyści** (liczba pasażerów, PKB, wartość gruntów, wpływy podatkowe i dostęp do pracy i usług), **model popytu**, **przychody z biletów** i **ocena**, która waży koszty i korzyści rok po roku, z testami wrażliwości i analizą wielokryterialną.",
      "Liczby to uzasadnione szacunki, które mają pomóc ocenić projekt, a nie budżet ani prognoza. Każdą wartość za nimi można zmienić dla projektu, a jej źródło jest pokazane obok.",
    ],
  },
  {
    id: "preferences",
    title: "Preferencje",
    body: [
      "Karta **Preferencje** zawiera to, co dotyczy całego projektu: opis i obszar, walutę, czas przejazdu w ruchu, zasady projektowe dla każdego rodzaju transportu, pojazdy (pojazdy z katalogu używane w projekcie, Twoje własne i tabor), kalendarz i lata, wartości modelu popytu oraz wtyczki używane w projekcie. Zmiany tam obowiązują wszędzie, gdzie wartość jest używana; **Użyj wartości z biblioteki** przywraca wartość.",
    ],
  },
  {
    id: "checks",
    title: "Kontrole i komentarze",
    body: [
      "**Dzwonek** wymienia kontrole wszystkich rodzajów transportu, najpierw błędy, razem z liniami, kolejami i zajezdniami, których dotyczą. Wybierz jedną, aby do niej przejść.",
      "Komentujący, edytorzy i właściciele mogą zostawiać komentarze na mapie i na rysunkach; dzwonek informuje też o nowych komentarzach w Twoich projektach.",
    ],
  },
  {
    id: "agents",
    title: "Agenci AI",
    body: [
      "Podłącz Claude'a lub inną aplikację obsługującą Model Context Protocol (MCP) w sekcji **Połączeni agenci** w swoim menu i poproś ją o zbudowanie scenariuszy przystanków i linii, sprawdzenie ich regułą pieszego dojścia, ulepszenie i porównanie. Agent korzysta z Twojego własnego konta AI; MobSimLab nigdy nie uruchamia ani nie opłaca modelu AI. Możesz zobaczyć, co zrobił agent, i w każdej chwili go odłączyć.",
    ],
  },
  {
    id: "more",
    title: "Więcej pomocy",
    body: [
      "Pełna dokumentacja, z każdą wartością i metodą, jest podlinkowana w **O MobSimLab** w Twoim menu. Jeśli coś nie działa tak, jak opisano, znajdziesz tam także **Zgłoś problem**.",
    ],
  },
];
