import type { VersionHistoryMessages } from "./en";

/** Version history messages (pt). */
export const versionHistoryPt = {
  "history.title": "Histórico de versões",
  "history.kept":
    "Cada gravação é mantida: todas das últimas 24 horas, depois uma por hora durante uma semana e depois uma por dia durante 90 dias.",
  "history.part": "Parte",
  "history.version": "Versão {n}",
  "history.current": "Atual",
  "history.agent": "{name} (agente)",
  "history.stations": "Estações: {n}",
  "history.tracks": "Vias: {n}",
  "history.km": "Km de via: {n}",
  "history.lines": "Linhas: {n}",
  "history.restoredFrom": "Restaurada a partir da versão {n}",
  "history.preview": "Ver no mapa",
  "history.restore": "Restaurar",
  "history.restored": "A versão {n} foi restaurada como versão {m}.",
  "history.clash": "Alguém acabou de gravar esta parte. Tente de novo.",
  "history.unsaved": "As suas últimas alterações ainda estão a ser gravadas. Tente de novo daqui a pouco.",
  "history.empty": "Ainda não há versões guardadas.",
  "history.more": "Mostrar versões mais antigas",
  "history.previewing": "A versão {n} de {when} aparece a roxo no mapa. O projeto não é alterado.",
  "history.back": "Voltar ao histórico",
  "history.closePreview": "Fechar pré-visualização",
  "history.bigRemoval":
    "Esta alteração remove {removed} das {total} estações, vias e aparelhos de mudança de via da ferrovia. Só é gravada quando escolher.",
  "history.saveAnyway": "Gravar mesmo assim",
  "history.deleteOlder": "Excluir versões antigas",
  "history.deleteOlderAsk": "Excluir todas as versões, exceto a atual? Isso não pode ser desfeito.",
  "history.deletedOlder": "{n} versões antigas foram excluídas.",
} satisfies VersionHistoryMessages;
