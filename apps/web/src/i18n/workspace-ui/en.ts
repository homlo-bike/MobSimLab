/**
 * English messages of the project's top bar (undo, redo, the checks of every mode) and the Server and Plugins tabs
 * of Settings. Merged into each language's dictionary; every language has its own file next to this one.
 */
export const workspaceUiEn = {
  "checks.menu": "Checks",
  "checks.menuCount": "Checks: {errors} errors, {warnings} warnings",
  "checks.title": "Checks of every mode",
  "checks.none": "Nothing to check yet. Draw a line, a railway or a depot and its checks appear here.",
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
  "fix.lengthenPlatform": "Lengthen platform to {length}",
  "fix.selectStation": "Select station",
  "fix.selectSwitch": "Select switch",
  "fix.selectSignal": "Select signal",
  "fix.makeMainSignal": "Make main signal",
  "fix.deleteSignal": "Delete signal",
  "fix.advice.diamondFlat": "Change the crossing angle, or put one track on another level.",
  "fix.moveTo": "Move to {street}",
  "fix.moveBack": "Move back {distance}",
  "fix.lengthenStop": "Lengthen stop to {length}",
  "fix.setKerb": "Set kerb to {height}",
  "checks.lastOpened": "as when last open",
  "checks.ruleDetail": "Rule: {rule} · {cite}",
  "checkRule.stop_spacing": "Stop spacing",
  "checkRule.stop_near_junction": "Stop just before a junction",
  "checks.customGroup": "Your own rules",
  "checks.customMin": "{rule}: {what} is {value}, less than the minimum of {limit}.",
  "checks.customMax": "{rule}: {what} is {value}, more than the maximum of {limit}.",
  "checkRule.brt_corridor": "BRT corridor layout",
  "checks.brtSide":
    "{line}: the busway runs along the kerbs, where turning and parking traffic and deliveries get in the way. The BRT Standard scores a busway in the middle of the road highest.",
  "checks.brtNoPassing":
    "{line}: the stations have no passing lane, so a bus at the platform holds up the buses behind it and express services cannot overtake. The BRT Standard recommends passing lanes at stations.",
  "checkRule.stop_length": "Stop length for its loading areas",
  "checkRule.step_free_stops": "Step-free boarding at stops",
  "checks.stopShort":
    "{line}: stop {stop} is {length} long, but {areas} loading areas for {vehicle} vehicles need {need}. Buses queue in the lane behind the stop.",
  "checks.stopStepUp":
    "{line}: stop {stop}: the kerb is {kerb} high and the vehicle floor {floor}, a step up of {step}, more than {limit}. Raise the kerb for step-free boarding.",
  "checks.stopStepDown":
    "{line}: stop {stop}: the kerb is {kerb} high, {step} above the vehicle floor of {floor}, more than {limit}. Lower the kerb, or the doors cannot open over it.",
  "checkRule.platform_width": "Platform width",
  "checkRule.platform_alignment": "Platforms on curves or slopes",
  "checks.platformWidthSide":
    "{mode}: side platforms are {width} wide, narrower than the minimum of {min} ({stations}). People waiting crowd the danger area at the edge. Widen them in Design rules.",
  "checks.platformWidthIsland":
    "{mode}: island platforms are {width} wide, narrower than the minimum of {min} ({stations}). People waiting crowd the danger areas at the edges. Widen them in Design rules.",
  "checkRule.transfer_walk": "Transfer walk",
  "checks.transferWalk":
    "{a} and {b} cross, but their nearest stops, {from} and {to}, are {distance} apart, further than {limit}: riders changing lines walk far. Put a stop of each line near the crossing.",
  "checks.spacingShort":
    "{line}: stops {from} and {to} are {distance} apart, closer than the shortest spacing of {limit}.",
  "checks.spacingLong":
    "{line}: stops {from} and {to} are {distance} apart, further than the longest spacing of {limit}.",
  "checkRule.curve_radius": "Curve radius",
  "checkRule.gradient": "Maximum gradient",
  "checkRule.platform_length": "Platform length for the longest train",
  "checkRule.track_clearance": "Distance between tracks",
  "checkRule.switch_placement": "Switches on straight, level track",
  "checkRule.signal_spacing": "Signal spacing and braking distance",
  "checkRule.level_crossings": "Level crossings",
  "checkRule.terminus_turnback": "Turnback at line ends",
  "checkRule.stabling_length": "Storage track length",
  "checkRule.street_running": "Trams in road traffic",
  "checkRule.cycling_and_rails": "Cyclists and tram rails",
  "checkRule.dedicated_lanes": "Buses in road traffic",
  "checkRule.line_directness": "Direct route",
  "checkRule.swept_path": "Swept path at turns and stops",
  "checks.streetLine": "Street line · {name}",
  "checks.emptyLines": "Empty street lines",
  "checks.emptyLine": "{name} has no points. Draw its route, or delete the line.",
  "checks.railway": "Railway",
  "checks.depot": "Depot · {name}",
  "undo.undo": "Undo",
  "undo.redo": "Redo",
  "tour.checks.title": "Checks",
  "tour.checks.body":
    "The bell lists the checks of every mode, errors first: street lines, the railway, depots and the plugins’ lines. Pick one to see where it is.",
  "settings.serverTab": "Server",
  "settings.server.local":
    "MobSimLab runs on this computer. You can connect this app to a MobSimLab server running in the background instead, such as the Docker server.",
  "settings.server.address": "Server address",
  "settings.server.connect": "Connect",
  "settings.server.note":
    "The app checks the server and asks before it switches. Projects on this computer stay here: move them by saving them as .mslab files. You can switch back in the app’s Settings (⌘, or Ctrl+,).",
} as const;

export type WorkspaceUiMessages = Record<keyof typeof workspaceUiEn, string>;
