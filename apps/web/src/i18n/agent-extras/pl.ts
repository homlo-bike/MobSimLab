import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (pl). */
export const agentExtrasPl = {
  "agentx.settings": "Ustawienia",
  "agentx.projects": "Projekty",
  "agentx.accessHelp":
    "Co ten agent może robić w Twoich projektach. Nigdy nie dostaje więcej niż Twoja własna rola. Tylko odczyt: czyta, ale niczego nie zmienia i nie uruchamia symulacji. Ukryty: nie widzi projektu. Projekty, które agent sam utworzy, pozostają dla niego otwarte.",
  "agentx.default": "Inne projekty",
  "agentx.access.write": "Używanie i zmiany",
  "agentx.access.read": "Tylko odczyt",
  "agentx.access.none": "Ukryty",
  "agentx.addProject": "Wybierz projekt",
  "agentx.add": "Dodaj",
  "agentx.remove": "Usuń",
  "agentx.limits": "Limity dzienne",
  "agentx.runsPerDay": "Uruchomienia dziennie",
  "agentx.computePerDay": "Minuty workera dziennie",
  "agentx.noLimit": "Bez limitu",
  "agentx.used": "W ostatnich 24 godzinach: {runs} uruchomień, {minutes} minut workera.",
  "agentx.save": "Zapisz",
  "agentx.saved": "Zapisano.",
} satisfies AgentExtrasMessages;
