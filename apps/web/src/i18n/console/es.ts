import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (es). */
export const consoleEs = {
  "console.tag.log": "Registro",
  "console.tag.serverLog": "Servidor",
  "console.tag.webLog": "Aplicación web",
  "console.resize": "Arrastre para cambiar la altura de la consola",
  "settings.consoleLogs": "Mostrar registros en la consola",
  "settings.consoleLogs.about":
    "Líneas de registro del servidor y de esta aplicación web, para depurar un problema",
  "settings.webLogLevel": "Nivel de registro de la aplicación web",
  "settings.serverLogLevel.adminOnly":
    "El servidor escribe líneas desde su nivel de registro. Solo un administrador puede cambiarlo.",
  "console.source.calculations": "Cálculos",
  "console.run.capacity": "Prueba de capacidad",
  "console.run.sweep": "Barrido de ajustes",
  "console.run.road": "Simulación vial",
  "console.run.calendar": "Ejecución de calendario",
  "console.run.demand": "Modelo de demanda",
  "console.run.queued": "{job} espera al servidor.",
  "console.run.running": "{job} empezó en el servidor.",
  "console.run.progress": "{job}: {percent} % hecho.",
  "console.run.ready": "{job} está listo.",
  "console.run.cancelled": "{job} se canceló.",
  "console.run.deleted": "{job} se eliminó.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
