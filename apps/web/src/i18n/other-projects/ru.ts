import type { OtherProjectsMessages } from "./en";

/** Русский: messages of the other projects shown as read-only map layers. */
export const otherProjectsRu: OtherProjectsMessages = {
  "otherProjects.tag": "Другой проект",
  "otherProjects.unnamed": "Другой проект",
  "otherProjects.add": "Показать другой проект…",
  "otherProjects.pick": "Проект для показа",
  "otherProjects.choose": "Выберите проект",
  "otherProjects.none": "Нет других проектов, которые вы можете открыть",
  "otherProjects.loading": "Загрузка ваших проектов…",
  "otherProjects.pickHint":
    "Его сеть показывается как слой только для чтения для всех в этом проекте. Это снимок: изменения там появятся здесь, когда кто-нибудь его обновит.",
  "otherProjects.addThis": "Показать",
  "otherProjects.adding": "Делаем снимок…",
  "otherProjects.close": "Закрыть",
  "otherProjects.full": "Можно показать не более {n} других проектов.",
  "otherProjects.snapshot": "Снимок от {date}:",
  "otherProjects.counts": "{lines}, {stops}, {stations}, {depots}.",
  "otherProjects.count.lines.other": "Линии: {count}",
  "otherProjects.count.stops.other": "остановки: {count}",
  "otherProjects.count.stations.other": "станции: {count}",
  "otherProjects.count.depots.other": "депо: {count}",
  "otherProjects.readOnly":
    "Только для чтения. Нажмите на линию, остановку, станцию, депо или путь, чтобы узнать, что это. Новые остановки и станции притягиваются к его остановкам и станциям.",
  "otherProjects.show": "Показать",
  "otherProjects.element.lines": "Линии",
  "otherProjects.element.stops": "Остановки и станции",
  "otherProjects.element.depots": "Депо",
  "otherProjects.element.tracks": "Железнодорожные пути",
  "otherProjects.refresh": "Обновить снимок",
  "otherProjects.refreshing": "Обновление…",
  "otherProjects.remove": "Убрать",
  "otherProjects.failed": "Не удалось сделать снимок проекта {name}: {error}",
  "otherProjects.tooLarge":
    "Снимки слишком велики, чтобы сохранить их с этим проектом. Сначала уберите другой проект.",
  "otherProjects.kind.line": "Линия",
  "otherProjects.kind.stop": "Остановка",
  "otherProjects.kind.station": "Станция",
  "otherProjects.kind.depot": "Депо",
  "otherProjects.kind.track": "Путь",
  "otherProjects.click.lines": "Линии: {lines}",
  "otherProjects.click.note": "Другой проект, только для чтения (снимок от {date})",
  "otherProjects.pickPrivate":
    "Его видят только те, кто может открыть этот проект; остальные видят только название.",
  "otherProjects.unavailable": "Вы не можете открыть этот проект, поэтому его слой вам не показывается.",
};
