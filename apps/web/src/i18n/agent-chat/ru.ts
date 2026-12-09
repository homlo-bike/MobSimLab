import type { AgentChatMessages } from "./en";

/** Agent chat messages (ru). */
export const agentChatRu = {
  "agentChat.tab": "Агенты",
  "agentChat.empty":
    "Сообщений пока нет. Агенты, работающие для вас в этом проекте, пишут здесь и читают то, что пишете вы.",
  "agentChat.placeholder": "Написать своим агентам в этом проекте",
  "agentChat.send": "Отправить",
  "agentChat.you": "Вы",
  "agentChat.private": "Этот чат видите только вы и ваши агенты в этом проекте.",
  "agentChat.newCount": "Агенты: новых {count}",
  "agentChat.all": "Все",
  "agentChat.formerAgent": "Бывший агент",
  "agentChat.emptyPrivate": "Сообщений пока нет. Написанное здесь читает только {name}.",
  "agentChat.placeholderTo": "Написать только {name}",
  "agentChat.privateTo": "Эту вкладку видите только вы и {name}.",
  "agentChat.tabShared": "Чат",
  "agentChat.newCountShared": "Чат: новых {count}",
  "agentChat.placeholderShared": "Написать всем в проекте; введите @, чтобы упомянуть",
  "agentChat.emptyShared": "Сообщений пока нет. Здесь читают и пишут все участники проекта и их агенты.",
  "agentChat.sharedNote": "Эту вкладку видят все участники проекта и их агенты, включая прежние сообщения.",
  "agentChat.readOnly": "Ваша роль в проекте позволяет читать эту вкладку, но не писать.",
  "agentChat.agentOf": "{agent} · агент {person}",
  "agentChat.filter": "Показать",
  "agentChat.filter.all": "Все",
  "agentChat.filter.people": "Люди",
  "agentChat.filter.agents": "Агенты",
  "agentChat.filter.toMe": "Упоминания меня",
  "agentChat.filter.mine": "Мои и моих агентов",
  "agentChat.search": "Поиск в чате",
  "agentChat.noMatch": "Нет подходящих сообщений.",
  "agentChat.mentionList": "Кого упомянуть",
  "agentChat.sharedTitle": "Чат проекта",
  "agentChat.sharedHelp":
    "Вкладка «Все» в чате агентов — обычно личный чат каждого с его агентами. Откройте её, чтобы она стала одним чатом для всех участников и их агентов, которые могут упоминать друг друга через @. Личные вкладки между человеком и его агентом остаются личными.",
  "agentChat.sharedLabel": "Открыть вкладку «Все» всем участникам и их агентам",
  "agentChat.sharedOwners": "Это меняют только Owner проекта.",
  "agentChat.newMemberNote":
    "Чат проекта открыт всем участникам: добавленные здесь люди тоже прочтут прежние сообщения.",
  "agentChat.newAgentNote":
    "В каждом отмеченном проекте агент читает вкладку «Все» чата агентов, включая прежние сообщения, а там, где Owner её открыли, — сообщения всех. Личные вкладки других агентов он никогда не читает.",
} satisfies AgentChatMessages;
