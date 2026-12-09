import type { ApiTokensMessages } from "./en";

/** API token messages (uk). */
export const apiTokensUk = {
  "apiTokens.tab": "API-токени",
  "apiTokens.intro":
    "API-токени дають змогу скриптам викликати API цього екземпляра. Токен діє з вашими правами, обмеженими позначеними дозволами та проєктами, і перестає працювати, коли спливає, відкликається або ви більше не Owner чи Admin.",
  "apiTokens.reference": "Довідник API",
  "apiTokens.new": "Новий API-токен",
  "apiTokens.permissions": "Дозволи",
  "apiTokens.perm.projects:read": "Читання проєктів",
  "apiTokens.perm.projects:write": "Редагування проєктів",
  "apiTokens.perm.projects:manage": "Керування проєктами (створення, учасники, доступ, видалення)",
  "apiTokens.perm.agents:assign": "Керування ШІ-агентами та їх призначення",
  "apiTokens.perm.users:manage": "Керування користувачами",
  "apiTokens.perm.plugins:manage": "Керування плагінами та шарами карти",
  "apiTokens.perm.audit:read": "Читання журналу аудиту",
  "apiTokens.projects": "Проєкти",
  "apiTokens.allProjects": "Усі проєкти, учасником яких я є",
  "apiTokens.chosenProjects": "Лише ці проєкти",
  "apiTokens.allShort": "Усі",
  "apiTokens.expiresIn": "Спливає через (днів)",
  "apiTokens.create": "Створити токен",
  "apiTokens.none": "API-токенів ще немає.",
  "apiTokens.col.madeBy": "Створив",
  "apiTokens.col.expires": "Спливає",
  "apiTokens.col.lastUsed": "Останнє використання",
  "apiTokens.col.state": "Стан",
  "apiTokens.never": "Ніколи",
  "apiTokens.state.live": "Активний",
  "apiTokens.state.expired": "Сплив",
  "apiTokens.state.revoked": "Відкликано",
  "apiTokens.state.maker_lost": "Творець більше не адмін",
  "apiTokens.revoke": "Відкликати",
  "apiTokens.confirmRevoke":
    "Відкликати {name}? Скрипти, що його використовують, одразу перестануть працювати.",
} satisfies ApiTokensMessages;
