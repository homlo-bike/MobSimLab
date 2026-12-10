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
  "agentx.access.propose": "Предлагать изменения",
  "agentx.proposeHelp":
    "Предлагать изменения: то, что агент меняет в сохранённых частях проекта, ждёт как предложение, которое вы принимаете или отклоняете. Другие изменения отклоняются.",
  "agentx.changes": "Изменения",
  "agentx.noChanges": "Этот агент ничего не менял за последние 30 дней.",
  "agentx.session": "{project}, с {from} до {to}",
  "agentx.sessionParts": "Изменено: {parts}",
  "agentx.undo": "Отменить",
  "agentx.undone": "Отменено",
  "agentx.undoConflict":
    "Кто-то сохранил {parts} после агента. «Всё равно отменить» заменит и эти более поздние изменения.",
  "agentx.undoAnyway": "Всё равно отменить",
  "agentx.undoDone": "Отменено: {parts}.",
  "agentx.proposals": "Предложения агентов",
  "agentx.proposal": "{client} предлагает изменения в проекте {project}",
  "agentx.more": "Ещё изменений не показано: {count}",
  "agentx.partConflict": "Кто-то сохранил это с тех пор, как агент взял эту версию за основу.",
  "agentx.accept": "Принять",
  "agentx.reject": "Отклонить",
  "agentx.acceptConflict":
    "Кто-то сохранил {parts} после начала работы агента. «Всё равно принять» заменит эти изменения.",
  "agentx.acceptAnyway": "Всё равно принять",
  "agentx.acceptDone": "Сохранено: {parts}.",
  "agentx.rejected": "Отклонено. Ничего не сохранено.",
  "agentx.op.added": "добавлено",
  "agentx.op.removed": "удалено",
  "agentx.teams": "Команды в чате агентов",
  "agentx.teamsHelp":
    "Названия команд этого агента через запятую, например tram или depots. Если написать @tram в чате агентов, будут упомянуты все агенты этой команды.",
} satisfies AgentExtrasMessages;
