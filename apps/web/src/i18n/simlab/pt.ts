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
  "simlab.step.ferry": "Ferries, {period}",
  "simlab.ferry.roundTrip": "Volta completa",
  "simlab.ferry.trips": "{n} viagens no período",
  "simlab.ferry.vessels": "Embarcações",
  "simlab.ferry.berthWaits": "Esperas por atracação",
  "simlab.ferry.berthWaitsHint": "por execução, {min} min no total",
  "simlab.ferry.pierWaits":
    "{pier}: {waits} esperas por execução, {min} min no total (atracadouros: {berths}).",
  "simlab.ferry.left":
    "Depois do período, as embarcações ainda estão {min} min atrasadas em média: a escala nos terminais é curta demais para recuperar.",
  "simlab.ferry.method":
    "Cada linha de ferry correu {runs} vezes com as partidas atrasadas do teste ferroviário; uma partida com mais de {late} de atraso conta como atrasada. Uma embarcação espera ao largo enquanto todos os atracadouros do cais estão ocupados. Linhas que partilham um cais têm cada uma os seus atracadouros.",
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
  "simlab.showInTables": "Mostrar em Tabelas",
  "simlab.shownInTables": "Mostrada em Tabelas",
  "simlab.runRecord": "Registro da execução",
  "simlab.none": "Ainda não há simulações guardadas.",
  "simlab.tag": "Cenário: {name}",
  "simlab.tagHidden":
    "O mapa não pode mudar para o cenário desta simulação, {name}: foi arquivado ou eliminado.",
  "simlab.status.paused": "Em pausa",
  "simlab.stopFirst": "Pare-a primeiro",
  "simlab.replay": "Repetição",
  "simlab.day": "Dia",
  "simlab.time": "Hora",
  "simlab.prefs.title": "Simulação",
};
