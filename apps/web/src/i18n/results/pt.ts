import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (pt). */
export const resultsPt = {
  "results.saved": "Guardado com o projeto.",
  "results.savedAt": "Guardado com o projeto, calculado em {when}.",
  "results.stale": "Desatualizado: algo de que depende mudou desde que foi calculado.",
  "results.staleAt": "Desatualizado: algo de que depende mudou desde que foi calculado em {when}.",
  "results.recalculate": "Recalcular",
  "results.recalculating": "A recalcular…",
  "results.saveFailed": "Não foi possível guardar com o projeto: {error}",
  "results.noRun":
    "Ainda não há simulação completa de {scenario}: a procura vem das estimativas por fórmula até que uma seja executada.",
  "results.openSimLab": "Abrir o Sim Lab",
  "results.fromRun": "Procura da simulação completa de {when}.",
  "results.fromOlderRun":
    "Passageiros da simulação completa de {when}, escolhida no Sim Lab (não a mais recente).",
  "results.changedSinceRun":
    "O projeto mudou desde a simulação completa de {when}: execute-a novamente no Sim Lab para atualizar as tabelas.",
  "results.calculating": "A calcular",
  "results.step.railway": "A construir a ferrovia",
  "results.step.service": "A planear o serviço de dia útil",
  "results.step.timetable": "A planear o horário: {day}",
  "results.step.timetables": "A planear os horários",
  "results.step.costs": "A calcular as quantidades para os custos",
  "results.step.benefits": "A calcular os tempos de viagem para os benefícios",
  "results.timeLeft": "faltam cerca de {time}",
  "results.sec": "{n} s",
  "results.min": "{n} min",
  "results.waitingMapData": "A aguardar dados do mapa do OpenStreetMap",
  "results.done": "Concluído",
  "results.staleBar":
    "As tabelas, os custos, os horários e o esquema estão desatualizados: o projeto mudou desde o cálculo.",
  "results.notCalculated": "Ainda não calculado: nada foi calculado a partir desta ferrovia.",
  "results.notCalculatedRun":
    "Ainda não calculado: nada foi calculado a partir desta ferrovia. Execute no Sim Lab para calculá-lo.",
  "results.staleBarRun":
    "As tabelas, os custos, os horários e o esquema estão desatualizados: o projeto mudou desde o cálculo. Execute no Sim Lab para atualizá-los.",
} satisfies ResultsMessages;
