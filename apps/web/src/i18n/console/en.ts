/**
 * English messages of the message console's logs and calculation lines (apps/web/src/shell/messageConsole.tsx,
 * apps/web/src/projects/RunsWatcher.tsx): showing the server's and the web app's log lines, the console's height,
 * and what happens to the project's calculations. Merged into each language's dictionary like the editor
 * messages; every language has its own file next to this one.
 */
export const consoleEn = {
  "console.tag.log": "Log",
  "console.tag.serverLog": "Server",
  "console.tag.webLog": "Web app",
  "console.resize": "Drag to change the console's height",
  "settings.consoleLogs": "Show logs in the console",
  "settings.consoleLogs.about": "Log lines of the server and of this web app, to debug a problem",
  "settings.webLogLevel": "Web app log level",
  "settings.serverLogLevel.adminOnly":
    "The server writes lines at its log level. Only an administrator can change it.",
  "console.source.calculations": "Calculations",
  "console.run.capacity": "Capacity test",
  "console.run.sweep": "Settings sweep",
  "console.run.road": "Road simulation",
  "console.run.calendar": "Calendar run",
  "console.run.demand": "Demand model",
  "console.run.queued": "{job} is waiting for the server.",
  "console.run.running": "{job} started on the server.",
  "console.run.progress": "{job}: {percent}% done.",
  "console.run.ready": "{job} is ready.",
  "console.run.cancelled": "{job} was cancelled.",
  "console.run.deleted": "{job} was deleted.",
  "console.calc.step": "{job}: {step}…",
};

export type ConsoleMessages = Record<keyof typeof consoleEn, string>;
