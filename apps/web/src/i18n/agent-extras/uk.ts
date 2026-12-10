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
  "agentx.access.propose": "Пропонувати зміни",
  "agentx.proposeHelp":
    "Пропонувати зміни: те, що агент змінює у збережених частинах проєкту, чекає як пропозиція, яку ви приймаєте або відхиляєте. Інші зміни відхиляються.",
  "agentx.changes": "Зміни",
  "agentx.noChanges": "Цей агент нічого не змінював за останні 30 днів.",
  "agentx.session": "{project}, з {from} до {to}",
  "agentx.sessionParts": "Змінено: {parts}",
  "agentx.undo": "Скасувати",
  "agentx.undone": "Скасовано",
  "agentx.undoConflict":
    "Хтось зберіг {parts} після агента. «Все одно скасувати» замінить і ці пізніші зміни.",
  "agentx.undoAnyway": "Все одно скасувати",
  "agentx.undoDone": "Скасовано: {parts}.",
  "agentx.proposals": "Пропозиції агентів",
  "agentx.proposal": "{client} пропонує зміни в проєкті {project}",
  "agentx.more": "Ще змін не показано: {count}",
  "agentx.partConflict": "Хтось зберіг це відтоді, як агент узяв цю версію за основу.",
  "agentx.accept": "Прийняти",
  "agentx.reject": "Відхилити",
  "agentx.acceptConflict":
    "Хтось зберіг {parts} після початку роботи агента. «Все одно прийняти» замінить ці зміни.",
  "agentx.acceptAnyway": "Все одно прийняти",
  "agentx.acceptDone": "Збережено: {parts}.",
  "agentx.rejected": "Відхилено. Нічого не збережено.",
  "agentx.op.added": "додано",
  "agentx.op.removed": "вилучено",
  "agentx.teams": "Команди в чаті агентів",
  "agentx.teamsHelp":
    "Назви команд цього агента через кому, наприклад tram або depots. Якщо написати @tram у чаті агентів, буде згадано всіх агентів цієї команди.",
} satisfies AgentExtrasMessages;
