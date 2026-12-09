import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (ru). */
export const agentExtrasRu = {
  "agentx.settings": "Настройки",
  "agentx.projects": "Проекты",
  "agentx.accessHelp":
    "Что этот агент может делать в ваших проектах. Он никогда не получает больше, чем ваша собственная роль. Только чтение: читает, но ничего не меняет и не запускает расчёты. Скрыт: не видит проект. Проекты, созданные самим агентом, остаются для него открытыми.",
  "agentx.default": "Другие проекты",
  "agentx.access.write": "Использовать и менять",
  "agentx.access.read": "Только чтение",
  "agentx.access.none": "Скрыт",
  "agentx.addProject": "Выберите проект",
  "agentx.add": "Добавить",
  "agentx.remove": "Убрать",
  "agentx.limits": "Дневные лимиты",
  "agentx.runsPerDay": "Расчётов в день",
  "agentx.computePerDay": "Минут обработчика в день",
  "agentx.noLimit": "Без лимита",
  "agentx.used": "За последние 24 часа: расчётов {runs}, минут обработчика {minutes}.",
  "agentx.save": "Сохранить",
  "agentx.saved": "Сохранено.",
} satisfies AgentExtrasMessages;
