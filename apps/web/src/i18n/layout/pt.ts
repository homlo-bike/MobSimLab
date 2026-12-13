import type { layoutEn } from "./en";

/** pt messages of the reworked project layout; see ./en.ts. */
export const layoutPt: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Modo história",
  "layout.storyExit": "Sair do modo história",
  "layout.street.create": "Criar linha",
  "layout.street.close": "Fechar a linha",
  "layout.rail.split": "Dividir via",
  "layout.rail.join": "Unir vias",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Clique na via selecionada onde deve ser cortada em duas.",
  "layout.rail.joined": "As vias foram unidas na via {a}.",
  "layout.rail.changeoverOnEnd": "Uma mudança de sistema fica numa ponta de via: clique na ponta de uma via.",
  "layout.setup.latchHint":
    "Clique em ruas ou cruzamentos para os selecionar; clique de novo para os retirar.",
  "layout.reg.searchButton": "Pesquisar",
  "layout.reg.searching": "A pesquisar «{query}»…",
  "layout.acc.osmTitle": "Locais do OpenStreetMap",
  "layout.acc.osmHint": "Escolha que tipos de local contam como oportunidades.",
  "layout.acc.pointsTitle": "Os seus pontos no mapa",
  "layout.acc.pointsHint":
    "Adicione locais que os dados do mapa não têm, como uma clínica, uma escola ou um grande empregador, com o que são.",
  "layout.acc.addPoint": "Adicionar um ponto de destino",
  "layout.acc.placing": "Clique no mapa onde fica o local (Esc para parar)",
  "layout.acc.newPoint": "Novo ponto de destino",
  "layout.acc.category": "O que é",
  "layout.acc.description": "Descrição",
  "layout.acc.savePoint": "Adicionar ponto",
  "layout.acc.removePoint": "Remover {name}",
  "layout.acc.cat.health": "Saúde",
  "layout.acc.cat.education": "Educação",
  "layout.acc.cat.work": "Trabalho",
  "layout.acc.cat.shopping": "Compras",
  "layout.acc.cat.leisure": "Lazer",
  "layout.acc.cat.other": "Outro",
};
