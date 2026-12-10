import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (kk). */
export const agentExtrasKk = {
  "agentx.settings": "Баптаулар",
  "agentx.projects": "Жобалар",
  "agentx.accessHelp":
    "Бұл агент сіздің жобаларыңызда не істей алады. Ол ешқашан сіздің өз рөліңізден артық құқық алмайды. Тек оқу: оқиды, бірақ ештеңені өзгертпейді және есептеу іске қоспайды. Жасырын: жобаны көрмейді. Агенттің өзі жасаған жобалары оған ашық қалады.",
  "agentx.default": "Басқа жобалар",
  "agentx.access.write": "Пайдалану және өзгерту",
  "agentx.access.read": "Тек оқу",
  "agentx.access.none": "Жасырын",
  "agentx.addProject": "Жобаны таңдаңыз",
  "agentx.add": "Қосу",
  "agentx.remove": "Алып тастау",
  "agentx.limits": "Күндік шектеулер",
  "agentx.runsPerDay": "Күніне есептеу",
  "agentx.computePerDay": "Күніне өңдеуші минуттары",
  "agentx.noLimit": "Шектеусіз",
  "agentx.used": "Соңғы 24 сағатта: {runs} есептеу, {minutes} өңдеуші минуты.",
  "agentx.save": "Сақтау",
  "agentx.saved": "Сақталды.",
  "agentx.access.propose": "Өзгерістер ұсыну",
  "agentx.proposeHelp":
    "Өзгерістер ұсыну: агенттің жобаның сақталған бөліктеріндегі өзгерістері сіз қабылдайтын не қабылдамайтын ұсыныс ретінде күтеді. Басқа өзгерістерге рұқсат етілмейді.",
  "agentx.changes": "Өзгерістер",
  "agentx.noChanges": "Бұл агент соңғы 30 күнде ештеңе өзгерткен жоқ.",
  "agentx.session": "{project}, {from} – {to}",
  "agentx.sessionParts": "Өзгертілді: {parts}",
  "agentx.undo": "Болдырмау",
  "agentx.undone": "Болдырылмады",
  "agentx.undoConflict":
    "Агенттен кейін біреу {parts} сақтады. «Бәрібір болдырмау» сол кейінгі өзгерістерді де ауыстырады.",
  "agentx.undoAnyway": "Бәрібір болдырмау",
  "agentx.undoDone": "Болдырылмады: {parts}.",
  "agentx.proposals": "Агенттердің ұсыныстары",
  "agentx.proposal": "{client} {project} жобасына өзгерістер ұсынады",
  "agentx.more": "Көрсетілмеген тағы өзгерістер: {count}",
  "agentx.partConflict": "Агент осыдан бастағаннан бері біреу мұны сақтады.",
  "agentx.accept": "Қабылдау",
  "agentx.reject": "Қабылдамау",
  "agentx.acceptConflict":
    "Агент бастағаннан бері біреу {parts} сақтады. «Бәрібір қабылдау» сол өзгерістерді ауыстырады.",
  "agentx.acceptAnyway": "Бәрібір қабылдау",
  "agentx.acceptDone": "Сақталды: {parts}.",
  "agentx.rejected": "Қабылданбады. Ештеңе сақталған жоқ.",
  "agentx.op.added": "қосылды",
  "agentx.op.removed": "алынды",
  "agentx.teams": "Агенттер чатындағы командалар",
  "agentx.teamsHelp":
    "Осы агенттің команда атаулары, үтірмен бөлінген, мысалы tram немесе depots. Агенттер чатында @tram деп жазу сол команданың әр агентін атап өтеді.",
} satisfies AgentExtrasMessages;
