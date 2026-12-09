import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (uk). */
export const agentExtrasUk = {
  "agentx.settings": "Налаштування",
  "agentx.projects": "Проєкти",
  "agentx.accessHelp":
    "Що цей агент може робити у ваших проєктах. Він ніколи не отримує більше, ніж ваша власна роль. Лише читання: читає, але нічого не змінює і не запускає розрахунків. Прихований: не бачить проєкт. Проєкти, які агент створює сам, лишаються для нього відкритими.",
  "agentx.default": "Інші проєкти",
  "agentx.access.write": "Використовувати й змінювати",
  "agentx.access.read": "Лише читання",
  "agentx.access.none": "Прихований",
  "agentx.addProject": "Виберіть проєкт",
  "agentx.add": "Додати",
  "agentx.remove": "Прибрати",
  "agentx.limits": "Денні ліміти",
  "agentx.runsPerDay": "Розрахунків на день",
  "agentx.computePerDay": "Хвилин обробника на день",
  "agentx.noLimit": "Без ліміту",
  "agentx.used": "За останні 24 години: розрахунків {runs}, хвилин обробника {minutes}.",
  "agentx.save": "Зберегти",
  "agentx.saved": "Збережено.",
} satisfies AgentExtrasMessages;
