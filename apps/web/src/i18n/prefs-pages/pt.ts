import type { prefsPagesEn } from "./en";

/** pt messages of Project preferences pages; see ./en.ts. */
export const prefsPagesPt: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Importar e exportar",
  "prefs.spareTitle": "Veículos de reserva",
  "prefs.spareIntro":
    "Veículos mantidos em reserva além dos que estão em serviço no pico, como proporção destes, para cada modo. A frota em Tabelas → Horários conta-os.",
  "tt.tbl.blocksText":
    "Cada bloco é o dia de um veículo (um comboio na ferrovia): a saída do depósito, as viagens uma após a outra com a pausa em cada terminal e a recolha. A frota é um veículo por bloco mais os veículos de reserva definidos nas preferências do projeto.",
  "ben.variablesShow": "Mostrar as variáveis",
  "ben.variablesTitle": "Variáveis das fórmulas",
};
