import type { FitMessages } from "./en";

/** Fit report messages (es). */
export const fitEs = {
  "tnav.demand.fit": "Ajuste del modelo",
  "fit.title": "Ajuste del modelo",
  "fit.intro":
    "Compara las subidas de un día laborable de la simulación completa con las observadas. Un GEH menor que 5 es un buen ajuste; las cifras diarias se reparten en {hours} horas, pues el GEH es para flujos horarios.",
  "fit.noRun": "Ejecute una simulación completa con Demanda de pasajeros en Sim Lab para comparar.",
  "fit.nothing": "Aún no hay observaciones. Suba conteos observados o escriba abajo las subidas por parada.",
  "fit.counts": "Conteos observados",
  "fit.stations": "Subidas escritas",
  "fit.col.set": "Observaciones",
  "fit.col.compared": "Comparados",
  "fit.col.geh": "GEH bajo 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} de {total}",
  "fit.col.item": "Línea o parada",
  "fit.col.observed": "Observado",
  "fit.col.modelled": "Modelado",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Línea",
  "fit.kind.stop": "Parada",
  "fit.notInRun": "No está en la ejecución",
  "fit.rows": "Cada conteo ({n})",
  "fit.rowsTyped": "Cada parada ({n})",
  "fit.shares": "Reparto modal",
  "fit.col.mode": "Modo",
  "fit.mode.transit": "Transporte público",
  "fit.mode.car": "Coche",
  "fit.mode.walk": "A pie",
  "fit.mode.cycle": "Bicicleta",
  "fit.carKm": "Viaje medio en coche",
  "fit.upload": "Subir conteos CSV",
  "fit.uploadHelp":
    "Columnas kind (line o stop), id (un id o nombre) y subidas de un día laborable. Sustituye los conteos guardados, y las ejecuciones de Sim Lab se calibran con ellos.",
  "fit.remove": "Quitar conteos",
} satisfies FitMessages;
