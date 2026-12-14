import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (pt). */
export const workspaceUiPt = {
  "checks.menu": "Verificações",
  "checks.menuCount": "Verificações: {errors} erros, {warnings} avisos",
  "checks.title": "Verificações de todos os modos",
  "checks.none":
    "Ainda nada a verificar. Desenhe uma linha, uma ferrovia ou uma garagem e as verificações aparecem aqui.",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "como na última abertura",
  "checks.ruleDetail": "Regra: {rule} · {cite}",
  "checkRule.stop_spacing": "Distância entre paragens",
  "checkRule.stop_near_junction": "Paragem logo antes de um cruzamento",
  "checks.customGroup": "Regras próprias",
  "checks.customMin": "{rule}: {what} é {value}, menos que o mínimo de {limit}.",
  "checks.customMax": "{rule}: {what} é {value}, mais que o máximo de {limit}.",
  "checkRule.brt_corridor": "Traçado do corredor BRT",
  "checks.brtSide":
    "{line}: o corredor segue junto aos passeios, onde estorvam viragens, estacionamento e cargas e descargas. O BRT Standard pontua melhor um corredor no meio da via.",
  "checks.brtNoPassing":
    "{line}: as estações não têm faixa de ultrapassagem, por isso um autocarro na plataforma retém os de trás e os serviços expressos não podem ultrapassar. O BRT Standard recomenda faixas de ultrapassagem nas estações.",
  "checkRule.stop_length": "Comprimento da paragem para as suas zonas de embarque",
  "checkRule.step_free_stops": "Embarque sem degrau nas paragens",
  "checks.stopShort":
    "{line}: a paragem {stop} tem {length}, mas {areas} zonas de embarque para veículos de {vehicle} precisam de {need}. Os autocarros esperam na via atrás da paragem.",
  "checks.stopStepUp":
    "{line}: paragem {stop}: o lancil tem {kerb} e o piso do veículo {floor}, um degrau a subir de {step}, mais de {limit}. Suba o lancil para embarcar sem degrau.",
  "checks.stopStepDown":
    "{line}: paragem {stop}: o lancil tem {kerb}, {step} acima do piso do veículo de {floor}, mais de {limit}. Baixe o lancil, senão as portas não abrem por cima dele.",
  "checkRule.platform_width": "Largura da plataforma",
  "checkRule.platform_alignment": "Plataformas em curva ou inclinação",
  "checks.platformWidthSide":
    "{mode}: as plataformas laterais têm {width} de largura, menos que o mínimo de {min} ({stations}). Quem espera aglomera-se na zona de perigo junto à borda. Alargue-as em Regras de projeto.",
  "checks.platformWidthIsland":
    "{mode}: as plataformas centrais têm {width} de largura, menos que o mínimo de {min} ({stations}). Quem espera aglomera-se nas zonas de perigo junto às bordas. Alargue-as em Regras de projeto.",
  "checkRule.transfer_walk": "Percurso a pé no transbordo",
  "checks.transferWalk":
    "{a} e {b} cruzam-se, mas as suas paragens mais próximas, {from} e {to}, estão a {distance}, mais de {limit}: quem faz transbordo anda muito. Ponha uma paragem de cada linha perto do cruzamento.",
  "checks.spacingShort":
    "{line}: as paragens {from} e {to} estão a {distance}, mais perto do que a distância mínima de {limit}.",
  "checks.spacingLong":
    "{line}: as paragens {from} e {to} estão a {distance}, mais longe do que a distância máxima de {limit}.",
  "checkRule.curve_radius": "Raio de curva",
  "checkRule.gradient": "Rampa máxima",
  "checkRule.platform_length": "Comprimento da plataforma para o comboio mais longo",
  "checkRule.track_clearance": "Distância entre vias",
  "checkRule.switch_placement": "Aparelhos de mudança de via em via reta e plana",
  "checkRule.signal_spacing": "Espaçamento de sinais e distância de travagem",
  "checkRule.level_crossings": "Passagens de nível",
  "checkRule.terminus_turnback": "Inversão de marcha nos extremos da linha",
  "checkRule.stabling_length": "Comprimento das vias de resguardo",
  "checkRule.street_running": "Elétricos no tráfego rodoviário",
  "checkRule.cycling_and_rails": "Ciclistas e carris do elétrico",
  "checkRule.dedicated_lanes": "Autocarros no tráfego rodoviário",
  "checkRule.line_directness": "Percurso direto",
  "checkRule.swept_path": "Varrimento nas curvas e paragens",
  "checks.streetLine": "Linha rodoviária · {name}",
  "checks.railway": "Ferrovia",
  "checks.depot": "Garagem · {name}",
  "undo.undo": "Desfazer",
  "undo.redo": "Refazer",
  "tour.checks.title": "Verificações",
  "tour.checks.body":
    "O sino lista as verificações de todos os modos, erros primeiro: linhas rodoviárias, ferrovia, garagens e linhas dos plugins. Escolha uma para ver onde está.",
  "settings.serverTab": "Servidor",
  "settings.server.local":
    "O MobSimLab está a funcionar neste computador. Em vez disso, pode ligar esta aplicação a um servidor MobSimLab em segundo plano, como o servidor Docker.",
  "settings.server.address": "Endereço do servidor",
  "settings.server.connect": "Ligar",
  "settings.server.note":
    "A aplicação verifica o servidor e pergunta antes de mudar. Os projetos deste computador ficam aqui: mova-os guardando-os como ficheiros .mslab. Pode voltar nas Definições da aplicação (⌘, ou Ctrl+,).",
} satisfies WorkspaceUiMessages;
