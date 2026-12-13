import type { scenariosUiEn } from "./en";

/** pt messages of project scenarios; see ./en.ts. */
export const scenariosUiPt: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Padrão",
  "scn2.title": "Cenários",
  "scn2.intro":
    "Cada cenário é uma etapa do projeto. Cada objeto pertence a um ou mais cenários, marcados nas suas definições, para nada ser desenhado duas vezes. O mapa, as ferramentas e as tabelas mostram o cenário escolhido em Camadas do mapa, e os novos objetos entram nele.",
  "scn2.nameOf": "Nome de {name}",
  "scn2.up": "Subir {name}",
  "scn2.down": "Descer {name}",
  "scn2.archive": "Arquivar",
  "scn2.unarchive": "Restaurar",
  "scn2.archived": "arquivado",
  "scn2.deleteConfirm": "Eliminar {name}? Os objetos que pertencem só a ele também são eliminados.",
  "scn2.deleteYes": "Eliminar",
  "scn2.lastOne": "Um projeto mantém pelo menos um cenário.",
  "scn2.new": "Novo cenário",
  "scn2.copyFrom": "Começar com os objetos de",
  "scn2.copyNone": "Nenhum objeto",
  "scn2.add": "Adicionar cenário",
  "scn2.field": "Cenários",
  "scn2.mapLabel": "Cenário",
  "scn2.compareIntro":
    "Os valores de cada cenário, calculados a partir dos objetos que lhe pertencem. Crie e gira cenários em Preferências do projeto → Cenários.",
  "scn2.shownTag": "no mapa",
  "scn2.vsShown": "{change} face a {name}",
};
