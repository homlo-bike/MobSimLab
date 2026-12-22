import { simlabEn } from "./en";

/** pt messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabPt: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Simule todo o sistema, ou um período, no servidor. A consola mostra cada passo enquanto decorre.",
  "simlab.full": "Simulação completa",
  "simlab.period": "Um período",
  "simlab.check.capacity": "Encontrar a capacidade máxima",
  "simlab.check.ridership": "Estimativas de passageiros",
  "simlab.check.peaks": "Simular picos nas ruas",
  "simlab.check.conflicts": "Contar conflitos de veículos",
  "simlab.run": "Executar simulação",
  "simlab.noLines": "Adicione primeiro linhas",
  "simlab.journeyFirst": "Execute primeiro uma simulação completa.",
  "simlab.step": "Passo {n} de {total}: {step}",
  "simlab.step.calendar": "Números do dia",
  "simlab.step.movement": "Movimento, {day}",
  "simlab.step.capacity": "Capacidade, {period}",
  "simlab.step.road": "Pico nas ruas, {peak}",
  "simlab.step.ridership": "Passageiros",
  "simlab.ridership.full": "{trips} viagens por dia, {transit} delas em transporte público ({zones} zonas).",
  "simlab.ridership.quick":
    "Estimativa rápida: {trips} viagens por dia, {transit} delas em transporte público ({zones} zonas, agrupadas para ir mais rápido).",
  "simlab.ridership.note": "Passageiros não modelados: {note}.",
  "simlab.done": "Simulação concluída.",
  "simlab.paused": "Simulação em pausa.",
  "simlab.stopped": "Simulação parada.",
  "simlab.pause": "Pausa",
  "simlab.resume": "Retomar",
  "simlab.saved": "Simulações guardadas",
  "simlab.none": "Ainda não há simulações guardadas.",
  "simlab.status.paused": "Em pausa",
  "simlab.stopFirst": "Pare-a primeiro",
  "simlab.replay": "Repetição",
  "simlab.day": "Dia",
  "simlab.time": "Hora",
  "simlab.prefs.title": "Simulação",
};
