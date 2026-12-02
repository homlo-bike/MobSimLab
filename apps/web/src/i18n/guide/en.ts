import type { Guide } from "./types";

/**
 * The guide to the whole app (account menu → Guide), in English. Paragraphs may mark the names of buttons and
 * tabs as **bold**; nothing else is formatted. The full documentation is in `docs/user`.
 */
export const guideEn: Guide = [
  {
    id: "start",
    title: "Getting started",
    body: [
      "MobSimLab lets you plan public transport on a real map: draw bus, tram, metro and rail lines, test whether they run on time, and estimate what they cost and what they bring.",
      "The **projects home** lists the projects you can open. **New project** asks for a name, the area, what to start from (an empty network or a copy of another project) and the modes you plan to use; the project then opens on **Create**. Open a project's menu (the ⋯ button, a right-click, or a long press on a phone) to rename, share, manage access, duplicate, archive or delete it, or to **Save as .mslab file**, which holds the whole project so you can keep a copy or move it to another MobSimLab.",
      "Owners and Editors change a project; Commenters add comments; Viewers only look. Your role in each project shows on its card.",
    ],
  },
  {
    id: "top-bar",
    title: "The top bar",
    body: [
      "**MSL** takes you back to the projects home (on a phone, the back arrow does). Next to it is the project's name: if you may change the project, click the name to rename it, then press Enter or click elsewhere to keep the new name, or Escape to leave it as it was.",
      "The symbol after the name says whether your work is saved. Everything is saved a moment after each change; there is no Save button. A **green check** means saved, **grey arrows** mean saving, a **yellow warning** means the connection dropped and your changes are kept on this device while MobSimLab keeps trying, and a **red error** means the server refused the change: click it to try again. Point at the symbol to read the details.",
      "The tabs follow: **Simulator**, **Create**, **Schematic**, **GIS**, **Tables** and **Preferences**, plus a tab for each plugin the project uses. On a phone they are along the bottom of the screen.",
      "On the right are **Undo** and **Redo** (also ⌘Z or Ctrl+Z, and ⌘⇧Z or Ctrl+Y), the **bell** with the checks of every mode, and your picture, which opens your menu.",
    ],
  },
  {
    id: "menu",
    title: "Your menu",
    body: [
      "Click your picture at the top right. Your picture comes from your organisation's sign-in (Authentik, for example); when you change it there, MobSimLab shows the new one within the hour or at your next sign-in. Without a picture you see your initials.",
      "**User settings** shows your name, e-mail address and role from your sign-in, and your language. Its **App settings** tab holds the theme (light, dark or the device's), larger touch targets, reduced motion and existing railways on the map. Settings are saved to your account, so they follow you to other devices.",
      "**Connected agents** lists the AI apps you connected. Owners and Admins also see **Admin settings**: users, sign-up rules and the audit log.",
      "**Guide** opens this text, **Take the tour** (in a project) points at each part of the screen in turn, and **About MobSimLab** gives the version, the licence and links to the source and the documentation.",
    ],
  },
  {
    id: "map",
    title: "The map",
    body: [
      "Drag to move, scroll or pinch to zoom, and right-drag or two-finger-drag to turn and tilt. The **search** box finds a town, street, station or address.",
      "The **layers** button lists every layer the map can show: the project's tracks, stations, service lines, bus stops, depots, street setups and regions, the open tool's layers, helper layers (buildings near the network, streets used by service lines) and imagery. The top layer is drawn on top: drag a layer by its handle to change the order, switch it on or off, and open its settings for its opacity (and, for imagery, a blend mode such as multiply for hill shade). Below it, the basemap group works the same way, always under the layers: the OpenFreeMap map (its style picked in its settings), its place and street names, and each aerial or satellite imagery. Switch on as many as you need and sort them, for example aerial imagery over the map with the names on top.",
    ],
  },
  {
    id: "street-lines",
    title: "Create: street lines",
    body: [
      "In **Create**, choose **Street route** to draw bus, BRT, trolleybus and intercity bus lines on the streets. Zoom in to street level; the streets load by themselves as you move the map.",
      "Pick the mode and give the line a name, then click the map to place stops: the route follows the streets the vehicle may use, from stop to stop. Drag a stop to move it. The panel shows the line's length, running time, headway, timetable and depot, and lists any problems.",
      "**Depots** is part of the street route tool: place a depot and lay out its parking and buildings, and lines start and end their day there.",
    ],
  },
  {
    id: "railways",
    title: "Create: railways",
    body: [
      "Choose **Rail route** to design tram, light rail, metro, commuter, regional, intercity and high-speed railways to scale: stations, tracks, switches and crossings.",
      "Pick the mode first: gauge, track spacing, curve radii, gradients, speeds and platforms come from it. Draw stations, then tracks between them, and add switches where lines meet. The editor checks the drawing against the mode's design rules as you go and shows heights and gradients along the track.",
      "Service lines run over the tracks: give each its stops, train and headway, then **Publish timetable**. Published lines are what the Simulator, the Schematic and the Tables read.",
      "Other tools of the project's plugins, such as cable cars, ferries or cargo bikes, appear next to Street route and Rail route.",
    ],
  },
  {
    id: "simulator",
    title: "Simulator",
    body: [
      "**Test the system** runs the project's lines for a period you pick (morning peak, midday, evening peak, evening, or other times) and tells you whether the rail lines fit the tracks, whether trains and buses run on time, whether small delays die out, how many trains each line could carry and whether everyone fits. Watch the replay on the map.",
      "**Journey time A → B** plans door-to-door journeys over your network: click A, then B, and choose **Depart at** or **Arrive by**.",
      "**Road simulation** runs your street lines in traffic, with cars and traffic lights, from their depots and back, on the server. **Years** runs one typical day of each day type and adds them up over the years or dates you choose.",
      "Runs are saved with the project so others can open them.",
    ],
  },
  {
    id: "schematic",
    title: "Schematic",
    body: [
      "The **Schematic** tab draws all the project's lines as a transport map, with straight and 45° sections and shared stations as interchanges, and each line on its own as a strip map. Stops of different lines with the same name close together are one station. Export the maps as pictures, and draw tariff zones on the network map for zonal fares.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Streets**: tap a street to lay it out yourself, section by section (bus lanes, tram tracks, closed to cars), where OpenStreetMap is wrong or to test a change. Your layout is used by the line tools and the road simulation. The same view measures **walk coverage** round the stops, **stop spacing** along each line, and the **noise map**.",
      "**Regions**: draw or import areas and enter what you know about them (population, jobs, land value), which takes priority over open data. **Demand zones** are the zones of the demand model.",
      "**Population** imports WorldPop or GHSL, or your own files, and chooses the layer the project uses. **Map data** keeps a copy of OpenStreetMap and terrain heights with the project, so the tools are faster and everyone sees the same data.",
    ],
  },
  {
    id: "tables",
    title: "Tables",
    body: [
      "The **Tables** tab opens with the network's summary, infrastructure quantities, and service and fleet. Then come the **cost tables** (construction and yearly operating costs, low, medium and high), the **benefit tables** (ridership, GDP, land value, tax revenue and access to jobs and services), the **demand model**, **fare revenue**, and the **appraisal**, which weighs costs against benefits year by year, with sensitivity tests and a multi-criteria analysis.",
      "The figures are educated estimates to put the project in perspective, not a budget or a forecast. Every value behind them can be changed for the project, with its source shown next to it.",
    ],
  },
  {
    id: "preferences",
    title: "Preferences",
    body: [
      "The **Preferences** tab holds what applies to the whole project: its description and area, the currency, running time in traffic, design rules per mode, vehicles (the catalogue vehicles the project uses, your own vehicles and the fleet), the calendar and years, the demand model's values, and the plugins the project uses. Changes there apply wherever the value is used; **Use the library value** sets one back.",
    ],
  },
  {
    id: "checks",
    title: "Checks and comments",
    body: [
      "The **bell** lists the checks of every mode, errors first, with the lines, railways and depots they are about. Choose one to go to it.",
      "Commenters, Editors and Owners can leave comments on the map and on drawings; the bell also tells you about new comments in your projects.",
    ],
  },
  {
    id: "agents",
    title: "AI agents",
    body: [
      "Connect Claude or another app that speaks the Model Context Protocol (MCP) from **Connected agents** in your menu, and ask it to build stop and line scenarios, check them against the walk rule, improve and compare them. The agent uses your own AI account; MobSimLab never runs or pays for an AI model. You can see what an agent did and disconnect it at any time.",
    ],
  },
  {
    id: "more",
    title: "More help",
    body: [
      "The full documentation, with every value and method, is linked from **About MobSimLab** in your menu. If something does not work as described, **Report a problem** is there too.",
    ],
  },
];
