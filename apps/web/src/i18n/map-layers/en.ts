/**
 * English messages of the map's layer list (apps/web/src/map/LayerPanel.tsx), its helper layers
 * (apps/web/src/workspace/HelperLayers.tsx) and their colours in Project preferences → Visuals. Merged into each
 * language's dictionary; every language has its own file next to this one.
 */
export const mapLayersEn = {
  "layers.list": "Layers",
  "layers.listHint": "The layer at the top is drawn on top. Drag a layer by its handle to change the order.",
  "layers.empty": "The lines, tracks and stops you draw show here.",
  "layers.drag": "Move {name}",
  "layers.dragHelp":
    "To move a layer, press Space or Enter on its handle, move it with the arrow keys, then press Space or Enter again. Escape cancels.",
  "layers.pickedUp": "Picked up {name}.",
  "layers.movedOver": "{name} is now at place {n} of {count}.",
  "layers.dropped": "{name} put at place {n} of {count}.",
  "layers.cancelled": "{name} was not moved.",
  "layers.settings": "Settings of {name}",
  "layers.opacity": "Opacity",
  "layers.blend": "Blend",
  "layers.blendHint":
    "How the imagery mixes with what is drawn under it. Multiply suits hill shade: the map stays readable under it.",
  "layers.blend.normal": "Normal",
  "layers.blend.multiply": "Multiply",
  "layers.blend.screen": "Screen",
  "layers.blend.darken": "Darken",
  "layers.blend.lighten": "Lighten",
  "layers.blend.add": "Add",
  "layers.legend": "Legend",
  "layers.tag.helper": "Helper",
  "layers.tag.tool": "Open tool",
  "layers.tag.imagery": "Imagery",
  "layers.base.labels": "Place and street names",
  "layers.baseHint":
    "Switch on as many as you need. The one at the top is drawn on top; all are drawn under the layers above.",
  "layers.style": "Style",
  "layers.styleOf": "Style of {name}",
  "layers.element.stops": "Bus stops",
  "layers.element.stations": "Stations",
  "layers.element.serviceLines": "Service lines",
  "layers.element.tracks": "Tracks",
  "layers.element.depots": "Depots",
  "layers.element.streetSetups": "Street setups",
  "layers.element.regions": "Regions",
  "layers.helper.buildings": "Buildings near infrastructure",
  "layers.helper.streets": "Streets used by service lines",
  "layers.buildings.through": "Track or line runs through",
  "layers.buildings.touching": "Touching (within 1 m)",
  "layers.buildings.under": "Tunnel under the building",
  "layers.buildings.near": "Near (within 5 m)",
  "layers.streets.atGrade": "At street level",
  "layers.streets.below": "Below street level",
  "layers.streets.above": "Above street level",
  "layers.buildings.source": "Buildings near infrastructure",
  "layers.buildings.checking": "Checking the buildings along the network on the server…",
  "layers.buildings.done":
    "Buildings near infrastructure: {through} run through, {touching} touching, {under} over a tunnel, {near} near.",
  "layers.buildings.partly":
    "Only part of the network was checked: it spans too large an area. Zoom to the part you need.",
  "layers.buildings.failed": "The buildings could not be checked: {error}",
  "layers.buildings.removed": "Buildings near infrastructure switched off: the result was removed.",
  "visuals.mapTitle": "Map helper layers",
  "visuals.mapIntro": "Colours of the helper layers in Map layers.",
};
