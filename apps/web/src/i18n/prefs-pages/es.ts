import type { prefsPagesEn } from "./en";

/** es messages of Project preferences pages; see ./en.ts. */
export const prefsPagesEs: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Importar y exportar",
  "prefs.spareTitle": "Vehículos de reserva",
  "prefs.spareIntro":
    "Vehículos que se mantienen en reserva además de los que prestan servicio en la hora punta, como proporción de estos, para cada modo. La flota en Tablas → Horarios los cuenta.",
  "tt.tbl.blocksText":
    "Cada servicio es la jornada de un vehículo (un tren en ferrocarril): su salida del depósito, sus viajes uno tras otro con el tiempo de regulación en cada extremo y su entrada. La flota es un vehículo por servicio más los vehículos de reserva definidos en las preferencias del proyecto.",
  "ben.variablesShow": "Mostrar las variables",
  "ben.variablesTitle": "Variables de las fórmulas",
};
