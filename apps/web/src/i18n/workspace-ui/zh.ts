import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (zh). */
export const workspaceUiZh = {
  "checks.menu": "检查",
  "checks.menuCount": "检查：{errors} 个错误，{warnings} 个警告",
  "checks.title": "所有模式的检查",
  "checks.none": "暂无需要检查的内容。绘制一条线路、一段铁路或一个车场后，检查结果会显示在这里。",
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
  "checks.lastOpened": "上次打开时的状态",
  "checks.ruleDetail": "规则：{rule} · {cite}",
  "checkRule.stop_spacing": "站间距",
  "checkRule.stop_near_junction": "站点紧邻前方路口",
  "checks.customGroup": "自定义规则",
  "checks.customMin": "{rule}：{what} 为 {value}，低于最小值 {limit}。",
  "checks.customMax": "{rule}：{what} 为 {value}，高于最大值 {limit}。",
  "checkRule.brt_corridor": "BRT 走廊布局",
  "checks.brtSide":
    "{line}：专用道沿路缘设置，转弯、停车车辆和装卸货会造成干扰。BRT Standard 对道路中央的专用道评分最高。",
  "checks.brtNoPassing":
    "{line}：车站没有超车道，站台上的公交会阻挡后车，快线也无法超车。BRT Standard 建议在车站设置超车道。",
  "checkRule.stop_length": "站点长度与上下客车位",
  "checkRule.step_free_stops": "站点无台阶上下车",
  "checks.stopShort":
    "{line}：站点 {stop} 长 {length}，但 {areas} 个上下客车位（车长 {vehicle}）需要 {need}。公交车会在站后车道排队。",
  "checks.stopStepUp":
    "{line}：站点 {stop}：路缘高 {kerb}，车辆地板 {floor}，向上台阶 {step}，超过 {limit}。请加高路缘以实现无台阶上下车。",
  "checks.stopStepDown":
    "{line}：站点 {stop}：路缘高 {kerb}，比车辆地板 {floor} 高 {step}，超过 {limit}。请降低路缘，否则车门无法在其上方打开。",
  "checkRule.platform_width": "站台宽度",
  "checkRule.platform_alignment": "曲线或坡道上的站台",
  "checks.platformWidthSide":
    "{mode}：侧式站台宽 {width}，小于最小值 {min}（{stations}）。候车乘客挤在站台边缘的危险区。请在设计规则中加宽。",
  "checks.platformWidthIsland":
    "{mode}：岛式站台宽 {width}，小于最小值 {min}（{stations}）。候车乘客挤在站台边缘的危险区。请在设计规则中加宽。",
  "checkRule.transfer_walk": "换乘步行距离",
  "checks.transferWalk":
    "{a} 与 {b} 相交，但两者最近的站点 {from} 和 {to} 相距 {distance}，超过 {limit}：换乘乘客需步行很远。请在交叉处附近为两条线路各设一个站点。",
  "checks.spacingShort": "{line}：站点 {from} 与 {to} 相距 {distance}，小于最短站间距 {limit}。",
  "checks.spacingLong": "{line}：站点 {from} 与 {to} 相距 {distance}，大于最长站间距 {limit}。",
  "checkRule.curve_radius": "曲线半径",
  "checkRule.gradient": "最大坡度",
  "checkRule.platform_length": "最长列车所需站台长度",
  "checkRule.track_clearance": "线间距",
  "checkRule.switch_placement": "道岔设于直线平坡段",
  "checkRule.signal_spacing": "信号间距与制动距离",
  "checkRule.level_crossings": "平交道口",
  "checkRule.terminus_turnback": "线路终点折返",
  "checkRule.stabling_length": "存车线长度",
  "checkRule.street_running": "有轨电车混行于道路交通",
  "checkRule.cycling_and_rails": "骑行者与电车轨道",
  "checkRule.dedicated_lanes": "公交车混行于道路交通",
  "checkRule.line_directness": "线路直达性",
  "checkRule.swept_path": "转弯和停靠处的扫掠轨迹",
  "checks.streetLine": "道路线路 · {name}",
  "checks.railway": "铁路",
  "checks.depot": "车场 · {name}",
  "undo.undo": "撤销",
  "undo.redo": "重做",
  "tour.checks.title": "检查",
  "tour.checks.body":
    "铃铛列出所有模式的检查，错误在前：道路线路、铁路、车场和插件的线路。选择一项即可查看其位置。",
  "settings.serverTab": "服务器",
  "settings.server.local":
    "MobSimLab 正在这台电脑上运行。你也可以将此应用连接到在后台运行的 MobSimLab 服务器，例如 Docker 服务器。",
  "settings.server.address": "服务器地址",
  "settings.server.connect": "连接",
  "settings.server.note":
    "应用会先检查服务器，并在切换前询问你。这台电脑上的项目会保留在这里：将其保存为 .mslab 文件即可迁移。你可以在应用的设置（⌘, 或 Ctrl+,）中切换回来。",
} satisfies WorkspaceUiMessages;
