import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (pt). */
export const consolePt = {
  "console.tag.log": "Registo",
  "console.tag.serverLog": "Servidor",
  "console.tag.webLog": "Aplicação web",
  "console.resize": "Arraste para mudar a altura da consola",
  "settings.consoleLogs": "Mostrar registos na consola",
  "settings.consoleLogs.about":
    "Linhas de registo do servidor e desta aplicação web, para depurar um problema",
  "settings.webLogLevel": "Nível de registo da aplicação web",
  "settings.serverLogLevel.adminOnly":
    "O servidor escreve linhas a partir do seu nível de registo. Só um administrador o pode mudar.",
  "console.source.calculations": "Cálculos",
  "console.run.capacity": "Teste de capacidade",
  "console.run.sweep": "Varrimento de definições",
  "console.run.road": "Simulação rodoviária",
  "console.run.calendar": "Execução do calendário",
  "console.run.demand": "Modelo de procura",
  "console.run.queued": "{job} está à espera do servidor.",
  "console.run.running": "{job} começou no servidor.",
  "console.run.progress": "{job}: {percent}% feito.",
  "console.run.ready": "{job} está pronto.",
  "console.run.cancelled": "{job} foi cancelado.",
  "console.run.deleted": "{job} foi eliminado.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
