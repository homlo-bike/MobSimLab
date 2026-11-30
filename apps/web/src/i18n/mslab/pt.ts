import type { MslabMessages } from "./en";

/** .mslab project file messages (pt). */
export const mslabPt = {
  "menu.saveMslab": "Guardar como ficheiro .mslab",
  "home.openMslab": "Abrir ficheiro .mslab",
  "home.openingMslab": "A abrir o ficheiro…",
  "home.openedMslab": "“{name}” aberto como novo projeto.",
  "home.leftOut": "Não incluído: {list}",
  "mslab.body":
    "Guarda os desenhos, preferências, cenários e plugins do projeto num ficheiro que pode voltar a abrir em qualquer MobSimLab.",
  "mslab.runs": "Incluir as simulações guardadas (o ficheiro fica maior)",
  "mslab.map":
    "Incluir dados do mapa para o visualizador estático: ruas, edifícios, população e dados do país da área do projeto (arquivo maior; pode levar alguns minutos)",
  "static.empty":
    "Este site ainda não tem projetos. Coloque arquivos .mslab na pasta projects e execute tools/add-projects.mjs.",
  "mslab.save": "Guardar ficheiro",
  "savedFiles.title": "Arquivos de projeto salvos",
  "savedFiles.intro":
    "Escolha o que um arquivo .mslab salvo contém. Um projeto aberto a partir do arquivo usa esses dados imediatamente. Os tamanhos são antes da compressão do arquivo.",
  "savedFiles.refresh": "Atualizar",
  "savedFiles.loadFailed": "Não foi possível carregar os tamanhos.",
  "savedFiles.whenSaving": "Criado ao salvar o arquivo",
  "savedFiles.none": "Nenhum ainda",
  "savedFiles.from": "De {source}",
  "savedFiles.at": "Última atualização {date}",
  "savedFiles.update": "Atualizar",
  "savedFiles.updateOf": "Atualizar {name}",
  "savedFiles.always": "Sempre salvo",
  "savedFiles.later": "Ainda não salvo nos arquivos: virá numa atualização futura",
  "savedFiles.include": "Incluir {name} nos arquivos salvos",
  "savedFiles.total": "Salvo nos arquivos agora: {size} antes da compressão",
  "savedFiles.design": "Desenhos e configurações",
  "savedFiles.vehicles": "Veículos próprios e frota",
  "savedFiles.processed": "Resultados calculados (horários, tabelas, SIG, esquema)",
  "savedFiles.runs": "Execuções de simulação e de demanda (com matrizes OD)",
  "savedFiles.comments": "Comentários e conversas",
  "savedFiles.history": "Histórico de alterações",
  "savedFiles.osm": "Dados do OpenStreetMap da área do projeto",
  "savedFiles.liveTiles": "Blocos de mapa obtidos ao vivo pelas ferramentas",
  "savedFiles.elevation": "Altitude",
  "savedFiles.population": "População",
  "savedFiles.uploads": "Seus arquivos enviados de mapa, altitude e população",
  "savedFiles.facts": "Dados do local (país, feriados, clima)",
  "savedFiles.economy": "Dados econômicos (Banco Mundial)",
  "savedFiles.otherFetched": "Outros dados obtidos (bicicletas compartilhadas, profundidades, lugares)",
  "savedFiles.viewerMap": "Dados de mapa para o visualizador estático",
  "mslab.results": "Incluir os resultados calculados pelas ferramentas (o projeto abre sem recalculá-los)",
  "mslab.vehicles": "Incluir os veículos próprios e a frota do projeto",
  "mslab.fromPrefs": "Estas escolhas partem de Preferências do projeto → Arquivos de projeto salvos.",
  "mslab.comments": "Incluir os comentários e suas conversas",
  "mslab.history": "Incluir o histórico de valores alterados",
  "mslab.fetched":
    "Incluir os dados baixados (blocos do mapa, elevação, população, números de clima e economia), conforme escolhido nas preferências do projeto",
  "mslab.fromFile": "do arquivo de projeto",
  "missingData.title": "Dados que o ficheiro não trazia",
  "missingData.body":
    "«{name}» foi aberto sem os dados abaixo. Nada é descarregado até o pedir. Descarregar abre o projeto no local onde inicia a descarga.",
  "missingData.download": "Descarregar",
  "missingData.downloadOf": "Descarregar {name}",
  "missingData.later": "Agora não",
  "missingData.tooLarge":
    "O arquivo é maior que os {max} que este MobSimLab abre, então foi aberto sem: {list}.",
} satisfies MslabMessages;
