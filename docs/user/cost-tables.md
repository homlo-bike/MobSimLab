# Cost tables

The **Tables** tab estimates what the project costs to build and to run a year, per mode, per line and in total. The numbers are educated estimates (low, medium and high) to put the project in perspective, not a budget. The design is in [ADR-0039](../adr/0039-cost-estimate.md).

## What it costs

The tables read what is drawn in the project:

- **Railways** from the railway tool: track length by construction type (street level, elevated guideway, viaduct, bridge, ramp, cut and cover tunnel, bored tunnel), track, power and signalling, switches, and stations by level. Set how tunnels and elevated stretches are built on each track in the railway tool (**Tunnel built by**, **Raised on**, **Re-uses an existing structure**; see [Railway tool](railway-tool.md#draw-tracks)). Tracks and stations in existing structures are listed as refurbished. A track that is an existing railway (**Construction**: Keep, Renew or Upgrade) is costed as kept (nothing), renewed or upgraded; an abandoned one is not costed.
- **Rail service lines**: the trains each line needs (from the timetable that **Run simulation** in Sim Lab plans) with reserves, their depot places, crew hours and running cost per car-km.
- **Street lines**: stops, the bus lanes the line uses, trolley wires, vehicles for the timetable (one per vehicle block) with reserves, depot places and vehicle-hours (service hours a day at the line's headway).

On top come design and management and a contingency (shares of the infrastructure), infrastructure upkeep a year (a share of its construction cost) and administration and overheads (a share of the operating cost). Land is included only where you mark a track as needing land bought (below). Cable car and ferry lines are not costed yet.

## The tables

- **Construction** and **Operating, a year**: the medium estimate with the range from low to high.
- **Where the construction money goes**: a stacked bar per mode (and the total) split into track and structures, systems and street works, stations, vehicles and depots, and design and contingency; beside it, construction by infrastructure type, largest first, with the low to high range as a line. Hover or tab to a bar for its numbers.
- **Per mode**: construction and operating cost of each mode and the total.
- **Per line**: length, fleet, construction and operating cost. A rail line's length is measured along the track between its terminals, as the timetable planner runs it; a line it cannot run yet is measured in straight lines between its stations. Click a column heading in this table or in **Per mode** to sort by it. Each track, station and switch is costed to the rail lines that run on it; lines that share one split its cost by their train-km. Depot and storage tracks that no line runs through are shared by all lines of their mode by train-km, and a mode with no lines yet has its own row. A street line's fleet is its vehicle blocks on a weekday (as in **Timetables**) plus the spare share.
- **Construction by infrastructure type** and **Operating cost a year**: every item with its quantity, unit cost and the low, medium and high amounts, grouped by mode and kind. Click a mode or a kind to open or close it, or use **Expand all** and **Collapse all**; **Largest first** orders the groups and items by their medium estimate.

Switch between the country's currency and US dollars at the top.

## Land and property purchase

Land is not costed unless you ask for it. In the railway tool, tick **Needs land bought** on a track that runs outside public roads. The cost tables then add a **Land and property purchase** row: the land along the track (its length outside tunnels and bridges × a width of 15 m for a double track or 10 m for a single track) and under the box of each station the track reaches above ground, at the value of 1 m² of land and buildings there, plus 15 % (10–20 %) for buildings and other compensation (Kim and colleagues 2020).

The value of land comes from the benefit tables: the **Land and building value** of the GIS region the place lies in, else GDP per person (the region's, else the country's) × the benefit tables' ratio of the value of 1 m² of homes to GDP per person. Where neither is known, the land is left out and a note says so. To count a depot or yard, mark its storage tracks. The widths and the compensation share are under Changing unit costs. Land gets no design, contingency or upkeep share, and the appraisal returns its whole value at the end of the appraisal period, since land is not used up.

## Country and today's prices

The unit costs are in 2023 international dollars (purchasing power parity), the basis the Transit Costs Project uses to compare countries; vehicles are in 2023 US dollars. The tables find the country at the project's location (OpenStreetMap boundaries) and read three values from the World Bank (World Development Indicators, CC BY 4.0):

| Value                              | Indicator                                     | Used for                   |
| ---------------------------------- | --------------------------------------------- | -------------------------- |
| Local currency per international $ | PA.NUS.PPP                                    | Construction and operation |
| Local currency per US$             | PA.NUS.FCRF                                   | Vehicles, and the US$ view |
| Price rise since 2023              | NY.GDP.DEFL.ZS (United States), latest ÷ 2023 | Everything                 |

The local currency and international $ values are of the same year: the latest year the World Bank has both for. They must also be in the same currency unit, which the World Bank's series are not always: after a change of currency the PPP factor can be in the new unit while the exchange rate is still in the old one (Syria's 2026 pound, 100 old pounds to 1 new; Bulgaria's change to the euro), and a few countries keep their national accounts in US dollars (Liberia, Somalia). So the exchange rate is checked against the World Bank's own conversion of the country's GDP (NY.GDP.MKTP.CN ÷ NY.GDP.MKTP.CD, same year). Where the two differ by more than 25 %, that conversion is used as the exchange rate (it is in the PPP factor's unit, and at the rate the World Bank itself takes where the official rate is not the one the economy trades at, as in Iran), or, where the national accounts are in US dollars, the PPP factor is turned into local currency at the exchange rate. The cost tables an agent reads then say in a note what was changed.

In Project preferences → **Country and prices** you can choose another country, enter your own value for each of the three and choose the currency money is shown in (**Country and prices** at the top of the cost tables opens it). Leave a field empty, or choose **Use World Bank**, to use the World Bank's value again. Without a location or World Bank data the tables stay in 2023 international dollars.

## Changing unit costs

**Unit costs used** lists every unit cost the estimate uses, per mode, with the assumption library's low, medium and high values. Enter a medium value to change it for this project; low and high move with it in the same proportion. Leave the field empty to return to the library's value. Changes are saved with the project, and only Owners and Editors can make them.

The values, their sources and the reasoning behind each are in [assumptions/parameters/costs.yaml](../../assumptions/parameters/costs.yaml) (readable in [DEFAULTS.md](../../assumptions/DEFAULTS.md)).
