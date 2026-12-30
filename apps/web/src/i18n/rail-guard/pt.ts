import type { RailGuardMessages } from "./en";

/** Rail guard messages (pt). */
export const railGuardPt = {
  "railGuard.title": "Gravações da ferrovia por agentes",
  "railGuard.help":
    "Regras que todo agente que grava a ferrovia diretamente deve cumprir. As gravações de uma pessoa nunca são retidas, nem as de agentes que propõem alterações para revisão.",
  "railGuard.tracks": "Vias protegidas",
  "railGuard.tracksHelp":
    "Ids de vias que os agentes não podem alterar nem remover, nem adicionar, alterar ou remover um aparelho de mudança de via nelas. Separe com vírgulas; vazio: nenhuma.",
  "railGuard.move": "Deslocamento máximo de um aparelho de mudança de via por gravação, m",
  "railGuard.moveHelp": "Vazio: sem limite.",
  "railGuard.cooldown": "Pausa após a gravação da ferrovia por uma pessoa, minutos",
  "railGuard.cooldownHelp":
    "Durante este tempo após a gravação de uma pessoa, os agentes não podem gravar a ferrovia. Vazio: sem pausa.",
  "railGuard.saved": "Regras gravadas.",
  "railGuard.owners": "Apenas os proprietários do projeto alteram estas regras.",
  "railGuard.badTracks": "Os ids de vias são números inteiros separados por vírgulas.",
} satisfies RailGuardMessages;
