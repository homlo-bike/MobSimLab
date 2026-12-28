import type { FitMessages } from "./en";

/** Fit report messages (pt). */
export const fitPt = {
  "tnav.demand.fit": "Ajuste do modelo",
  "fit.title": "Ajuste do modelo",
  "fit.intro":
    "Compara os embarques de um dia útil da simulação completa com os observados. Um GEH abaixo de 5 é um bom ajuste; os valores diários são repartidos por {hours} horas, pois o GEH é para fluxos horários.",
  "fit.noRun": "Execute uma simulação completa com Passageiros no Sim Lab para comparar.",
  "fit.nothing":
    "Nada observado ainda. Envie contagens observadas ou digite abaixo os embarques por paragem.",
  "fit.counts": "Contagens observadas",
  "fit.stations": "Embarques digitados",
  "fit.col.set": "Observações",
  "fit.col.compared": "Comparados",
  "fit.col.geh": "GEH abaixo de 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} de {total}",
  "fit.col.item": "Linha ou paragem",
  "fit.col.observed": "Observado",
  "fit.col.modelled": "Modelado",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Linha",
  "fit.kind.stop": "Paragem",
  "fit.notInRun": "Fora da execução",
  "fit.rows": "Cada contagem ({n})",
  "fit.rowsTyped": "Cada paragem ({n})",
  "fit.shares": "Repartição modal",
  "fit.col.mode": "Modo",
  "fit.mode.transit": "Transporte público",
  "fit.mode.car": "Carro",
  "fit.mode.walk": "A pé",
  "fit.mode.cycle": "Bicicleta",
  "fit.carKm": "Viagem média de carro",
  "fit.upload": "Enviar contagens CSV",
  "fit.uploadHelp":
    "Colunas kind (line ou stop), id (um id ou nome) e embarques de um dia útil. Substitui as contagens guardadas, e as execuções do Sim Lab calibram-se a elas.",
  "fit.remove": "Remover contagens",
} satisfies FitMessages;
