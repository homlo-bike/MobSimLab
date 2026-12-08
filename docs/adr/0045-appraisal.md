# ADR-0045: Appraisal from the cost, fare, demand and benefit tables: NPV, IRR, BCR, multi-criteria analysis and sensitivity

- Status: Proposed (first version built: Tables tab appraisal)
- Date: 2026-11-16
- Deciders: product owner, architecture
- Related: 09-planning-models §3.2–3.5, ADR-0018 (assumption engine), ADR-0019 (demand model), ADR-0039 (cost
  tables), ADR-0040 (benefit tables), ADR-0044 (fare revenue)

## Context

The product owner asked (2026-11-16) for the appraisal: NPV, IRR, benefit-cost ratio, multi-criteria analysis
and sensitivity (tornado chart, switching values), combining the cost tables, fare revenue and the benefits, with
every value editable and flexible defaults. The product owner chose to wait for the demand model (so the users'
travel time benefit counts) and for the fare revenue model, approved the default timeline (4-year build, 30-year
period after opening for rail and 20 for bus-only, financial rate 4 %, vehicles renewed every 30 years for rail and 12 for bus, straight-line residual value,
conversion factor 1.0), a weighted-sum multi-criteria analysis, tornado chart, switching values and Monte Carlo,
and no export for now. Projects are not in the EU, so the product owner then chose a social discount rate by
World Bank income group instead of the EU guide's 5 % or 3 % (2026-11-16).

## Decision

1. **Users' benefit from the demand model.** Each demand run also chooses the same weekday trips again with no
   public transport (same skims, same destinations; the worker's `steps.gain`). The users' benefit is the
   change in the mode-choice logsum divided by the in-vehicle time coefficient, times the value of time of the
   trip purpose: the rule-of-half-free consumer surplus of the nested logit, net of the fares paid. Trips with no
   other way to travel are left out and counted. The car trips and car vehicle-km the network saves come from the
   same comparison. The result's `appraisal` block holds them for the weekday. The appraisal splits them between
   the lines by the run's weekday boardings, and makes them yearly with the mode's weekday equivalents a year.
2. **Cash flow per year.** Construction (civil works, systems, vehicles from the cost tables) is spread evenly over
   the construction years; each asset class is bought again at the end of its life and its remaining value comes
   back in the last year (straight line). From opening: operating cost, fare revenue (net of collection cost, from
   the fare revenue model's draws), the users' benefit (growing with ridership and the value of time), the
   car-km saved times the external costs a car-km (air pollution, noise, accidents, congestion), the climate value
   of the tonnes CO2e saved less those the new service and its construction emit (below), and GDP
   growth from agglomeration (benefit tables, the only wider benefit added, as in ADR-0040).
   **Fitting European values to the country (issue #300).** The external costs a car-km are European averages.
   Each is multiplied by (GDP per head at PPP of the country ÷ the EU's) ^ ε, the benefit transfer of the OECD's
   mortality risk valuation, with an income elasticity ε per cost type (`appraisal.transfer.*`: 1.0 for air
   pollution, noise and accidents, 0.8 for congestion, which is valued by time; drawn in the Monte Carlo run
   with a tornado bar each). GDP per head is the World Bank's NY.GDP.PCAP.PP.KD for the country and for the EU
   (EUU), read by the API (`GET /api/economy/appraisal`, kept for the project). Climate is not scaled: a tonne
   does the same harm anywhere. A value the project sets is not scaled, and ε = 0 keeps the European value.
   The settings show the factor and the result beside each European value.
   **Greenhouse gases (issue #301).** Climate is tonnes × the value of a tonne in the calendar year
   (`appraisal.start_year` places year 1). A project setting picks the value set (`appraisal.carbon.set`): the
   World Bank's low and high shadow prices (2024 guidance note: US$ 50 and 100 in 2030 in 2017 dollars, +2.25 %
   a year; the default, as the most used for projects outside Europe; the Monte Carlo run draws between them),
   UK DESNZ (£280 central in 2030, £2020, +1.51 % a year), the EIB (€250 in 2030, €2016, +5.99 % a year after 2030) or none (US DOT since 2025). Each set's value in 2030 is held in 2023 US$ and converted at the
   exchange rate, not at PPP, since a tonne is valued the same anywhere. The car side is car-km × kg CO2e a
   car-km (`appraisal.car_co2e_kg_per_km`, 0.21 well to wheel, DESNZ 2024); the service side is the energy
   table's electricity × the grid's intensity (the project's own value, else the country's latest from Our World
   in Data's energy dataset, Ember, else the library's), optionally falling a year after opening
   (`appraisal.grid_decline`, 0 by default), plus its diesel well to wheel. The energy table must be on; without
   it the appraisal says the service's own emissions are not counted. The air pollution of diesel bus-km
   (`appraisal.external.bus_air_pollution`, scaled like a car's) is taken off the benefit. The results show the
   tonnes saved by the car-km, emitted by the service and by construction, net over the period and in the first
   year of operation. The switching value of the carbon price moves every year's value by one share (the World
   Bank's switching value at a constant growth) and is shown as the value a tonne in 2030 at which the ENPV is 0.
   **Construction carbon (issue #334).** The cost tables' new structures and stations (re-used ones left out) are
   multiplied by tonnes CO2e per km at grade, elevated, on viaduct or bridge and in tunnel, and per station at
   grade, elevated or underground (`appraisal.build_carbon.*`, educated guesses from life-cycle studies of
   3,300–7,300 t a km of line, to be read from the sources). They are emitted evenly over the years of works,
   valued with the same carbon value, shown as their own row and switched off by `appraisal.build_carbon.count`.
   The carbon payback is the years of operation until the tonnes saved less the service's add up to them.
   **What riders used before (issues #313, #335).** The demand run also gives its public transport trips, their
   person-km by road, their perceived door-to-door hours and the value of time they were valued at
   (`transit_trips`, `transit_person_km`, `transit_hours`, `value_of_time_per_hour`), split between the lines by
   boardings like the rest. The riders are shared between seven previous modes: private car, minibus or shared
   taxi, motorcycle or scooter, three-wheeler, existing bus or train, walking or cycling, and new trips
   (`appraisal.prev.share.<region>.<mode>`, a default per World Bank region, from the API's country list; the
   project can set its own; scaled to add up to 1; drawn in the Monte Carlo run with a tornado bar each). The
   shares replace the run's car split: each mode's person-km ÷ its occupancy (`appraisal.prev.occupancy.*`) is the
   vehicle-km saved; existing buses and trains keep running and save none. Each vehicle-km has its own kg CO2e
   (`appraisal.prev.co2e.*`, DESNZ 2024 for vans and motorbikes) and external costs as a ratio to the car's of the
   same type (`appraisal.prev.external.<mode>.<cost>`), which are already fitted to the country. Without a region
   or with a run from before this change the appraisal counts the run's car-km saved and says so. A table shows
   the trips, vehicle-km, kg CO2e and fares no longer paid by previous mode; fares saved are a transfer and are
   not added. The users' time benefit is the run's logsum change by default; a project setting
   (`appraisal.time_benefit.method`) counts it instead as each rider's previous door-to-door time (road km ÷
   `appraisal.prev.speed.*`) less the new line's, at the run's value of time, so many riders from fast modes lower
   it and new trips count none.
   **Local harm, one value of time, imports and affordability (issue #313).** The cost of accidents is also
   multiplied by (road deaths per 100,000 people of the country ÷ the EU's, WHO via the World Bank's
   SH.STA.TRAF.P5) ^ w (`appraisal.road_deaths.elasticity`, 0.5: part of a higher rate is more walking and
   motorcycling, not riskier km), so a lower money value and a higher physical rate both count. The demand model
   already values everyone's time at one national value from GDP per head (World Bank and ADB practice); the
   settings show it. A shadow exchange rate factor (`appraisal.shadow_exchange_rate_factor`, 1 by default, ADB
   2017 paragraphs 102–105) raises the imported share of construction, renewals and operation (1 − the stimulated
   economy's `benefit.domestic_share.*`) in the economic case only; all money stays in 2023 prices. Affordability
   is the monthly cost of a daily commute (`appraisal.affordability.trips_month` × the lines' average single fare
   from the fare revenue table) as a share of consumption per person in each fifth of the population (households'
   consumption per person at PPP × each fifth's income share × 5), shown next to the benefit-cost ratio. The
   settings label each country value by its source: entered by the planner, open data for the country, a default
   scaled to the country, or the library's default.
   **Ridership risk (issue #302).** Ex-post studies find rail ridership well below the forecast (Flyvbjerg et
   al. 2005; Poole and Samuel 2011, p. 9: 39 % below), so the risk is mostly on the downside. Rather than skew
   the Monte Carlo range, which would lower every result silently, a standard test **ridership as in past rail
   projects** runs every line at (1 − `appraisal.test.ridership_past_rail`) of its forecast, 0.4 for the rail
   modes and 0 for the others, and the switching value of ridership is worded as the share below the forecast at
   which the ENPV reaches 0. An optional `appraisal.forecast_correction` (1; a project setting the Monte Carlo
   run keeps) scales ridership in every case for a reference class forecast. **Ramp-up**: the users' benefit,
   fares and vehicle-km saved of operation years 1 to 3 are multiplied by `appraisal.ramp_up.year1`–`year3` (0.75,
   0.9, 1; Houston light rail carried about 30 % more in its second year, Arndt et al. 2009, p. 90), drawn in the
   Monte Carlo run with a tornado bar each. This is the one default that changes existing results: counting the
   full ridership from the day of opening was an omission.
   **Shadow wage (issue #303).** The labour share of each cost class (`appraisal.labour_share.civil`, `systems`,
   `vehicles`, `operating`; contingency by stage takes the civil works' share) is valued at the shadow wage
   factor instead of the conversion factor: economic cost = cost × [(1 − L) × cf + L × swf] (EU guide 2014,
   section 2.8.5 and annex IV; ADB 2017, paragraphs 87–94). `appraisal.shadow_wage_factor` is a project setting;
   until the project sets it, labour takes the conversion factor, so no result changes. The change is reported as
   `wage` and kept inside the capital, uplift and operating present values, and the present values table shows
   each cost at the prices paid (discounted at the social rate) next to its economic cost. The operator's view is
   unchanged.
   **Contingency by design stage (issue #332).** The cost tables' contingency is one range (`cost.contingency_share`,
   10 / 25 / 45 % of the infrastructure). With `appraisal.contingency.by_stage` on (off by default, so existing
   projects keep their results) it follows `appraisal.design_stage`, the app's concept, outline and detailed
   design stages taken as Evans & Peck's strategic, concept and pre-tender stages, with the P50 and P90 shares
   `appraisal.contingency.p50|p90.<stage>` (Tan and Makwasha 2010, table 2, p. 8). A triangular range from 0
   cannot reach a P90 more than 2.33 times its median, and the strategic stage asks for 3.3, so the contingency
   item is lognormal: its low, central and high in the cost tables are the P10 (P50² ÷ P90), P50 and P90 on the
   central estimate of the infrastructure, the spending keeps it apart from the civil works, and the appraisal
   draws it as `input.contingency` with its median at the P50 and its 90th percentile at the P90, the life,
   labour share and domestic share of the civil works, and one tornado bar. The optimism bias uplift stays
   separate: it corrects the bias of early estimates as a whole, in the economic case only.
   **Frequency elasticity (issue #336).** A demand run now returns each pattern's headways with its loads, so
   the web app knows each line's weekday departures in the run (the period hours over the headway, night left
   out). When the picked run's line now runs a different number of departures, its boardings, its stops'
   boardings and its share of the run's users' benefit, car-km and riders by previous mode are multiplied by
   (departures now ÷ departures in the run) ^ `benefit.ridership.frequency_elasticity` (+0.5, Levinson et al.,
   Fundamentals of Transportation, p. 106; low 0.3 and high 0.7 are an estimate, TCRP Report 95 is the primary
   source to read). The run's totals are shared by the run's own boardings, so a line whose frequency did not
   change keeps its value. The benefit tables say the ridership is adjusted for frequency, not a full demand
   run. Runs made before this change carry no headways and are not adjusted; a new run replaces the estimate.
   **Land (issue #333).** The cost tables' land and property purchase is a class of its own
   (`Spending.land`, drawn as `input.land`): bought evenly over the construction years with the design stage's
   uplift, never renewed, with no labour and nothing imported, and returned in full as residual value in the last
   year. Its cost in the appraisal is therefore the discounted value of holding the land over the period.
   **Ridership back-check (issue #337).** Each shown line's weekday boardings (the forecast, before ramp-up and
   the forecast correction) are divided by its route-km and by its vehicles in service at the peak from the cost
   tables, and set against `appraisal.backcheck.boardings_per_route_km` and `boardings_per_vehicle` for its mode.
   Only sourced reference sets are in the library: BRT per route-km (Kogdenko 2011: Jakarta, Beijing, Delhi) and
   buses per vehicle (Sida 2006: Dhaka); every other mode is 0, which shows "no reference set" rather than an
   invented range. A result outside the range is a note, not an error. Linked trips come from the demand run's
   public transport trips, shared by boardings, and are labelled apart from boardings.
   **Health from walking and fuel tax lost (issue #305).** The demand run now also returns the minutes its
   public transport trips walk to, between and from the stops (`transit_walk_minutes`, from the transit skims'
   walk time) and the part of them walked by the trips that would go by car without public transport
   (`car_switch_walk_minutes`), shared between the lines like the rest. The trips that switch from car are the
   riders times the car's share of the previous modes (or, without them, the run's `car_trips_saved`), and
   their walking the riders' minutes times the same share (or the run's own count). The WHO HEAT method, as
   TAG unit A4.1 section 3 uses it, turns them into deaths prevented a year: the trips are made by trips ÷
   `appraisal.health.trips_per_walker` people (1.82: TAG's 90 % of trips part of a return journey), each
   walking their share on the line's weekday equivalents a year; each one's risk of dying falls by
   (1 − `appraisal.health.rr_walk`, 0.89 for 168 minutes a week, Kelly et al. 2014) × weekly minutes ÷ 168, at most
   by 1 − `appraisal.health.rr_cap` (0.70, TAG A4.1 3.2.11); times `appraisal.health.mortality` (0.0033 a year per
   walker: TAG A4.1 table 3.4's death rates of England weighted by table 3.1's walking trips, children and the
   over-80s at 0), scaled by the country's adult mortality ÷ the United Kingdom's (World Bank SP.DYN.AMRT.MA and
   FE averaged). The deaths are valued at `appraisal.health.vsl` (the OECD's EU value that the EU handbook and
   HEAT use, US$ 3.6 million at 2005 prices, 5.4 million in 2023), transferred to the country like the accident
   cost with `appraisal.transfer.accidents`. The health benefit moves with ridership and ramp-up like the
   vehicle-km saved, is its own row in the benefits, the cash flow and the tornado chart, and is switched off by
   `appraisal.health.count`. The product owner chose to count it by default (2026-12-08), as a standard TAG item
   that was missing, so projects with a new demand run gain a benefit; runs made before this change give no
   walking and the appraisal says so. **Fuel tax lost** is the car-km saved × `appraisal.fuel_tax.litres_per_km`
   × `appraisal.fuel_tax.duty` (0 by default, since no open source covers every country). It is a transfer: it
   does not enter the ENPV, and in the ratio to the net cost to government it is added to the costs, as TAG A1.3
   counts indirect tax revenue in the public accounts.

   **Who gains (issue #306).** The demand run also returns each zone's users' benefit of the weekday by the
   zone where the trips are produced (the home for home-based trips): the logsum change of each
   production–attraction pair, summed by production zone, so the zones add up to `user_benefit`. A zone's
   income is the GDP per person of the planner's region that contains its centroid (GIS tab) over the country's
   GDP per person in the project's currency (the benefit tables' World Bank figure). The product owner chose
   planner regions as the only source (2026-12-08): no open gridded GDP per person is read, so zones outside
   every region with a GDP per person keep no income and are shown apart. GDP per person stands in for
   household income, which the model does not have. With the country's World Bank income shares by fifth, a
   zone goes to the fifth whose mean income (share × 5 against the country's mean) is nearest its own on a log
   scale, so the bands are national as in TAG unit A4.2; without them, the zones with an income are cut into
   fifths of the project area's people, poorest first. Each band shows its share of the people and of the
   benefit, their ratio, and TAG A4.2 table 5's grade (within 5 percentage points: moderate; above: large;
   below: slight; adverse for a loss); the headline is the share of the users' benefit produced in the two
   lowest bands. **Equity weights** (`appraisal.equity.count`, off by default) follow the Green Book (2026):
   a band's weight is (1 ÷ its GDP per person against the country's) ^ `appraisal.equity.elasticity` (1.25, the
   Green Book discount rate review's μ; 1 and 1.5 as low and high), zones without an income keep 1, and the
   weighted ENPV is the ENPV plus the present value of the users' benefit × (weighted ÷ unweighted − 1). It is
   shown beside the unweighted ENPV, never in its place, and stays out of the Monte Carlo run and the tornado
   chart. With a finished access-to-opportunities result from the GIS tab (issue #287), the card also shows each
   band's residents' average jobs, schools and hospitals reachable within 45 minutes, before and after, and the
   residents who reach more jobs; the access zones are banded by the same rule.
3. **Results.** ENPV, ERR and BCR at the social discount rate, with the conversion factor on costs; FNPV and
   FIRR from fares and the operator's costs at the financial rate. Rates of return by bisection; none when the
   value does not change sign. Per line, per mode (with the shared items no line runs on yet) and in total, each on
   the longest construction and appraisal period of its modes.
4. **Social discount rate.** By the World Bank income group of the project's country, which the Indicators API's
   country list carries: 3.0 % for high income (UK Green Book since the 2026 discount rate review; 3.5 % until
   2026-11-30), 6 % for upper-middle income (World Bank 2016 note)
   and when the group is unknown, 8 % for lower-middle and low income (between the World Bank's 6 % and the Asian
   Development Bank's 9 %). The planner sets the national rate as the project's value where one exists.
   The high-income rate falls by 0.5 percentage points after year 30 and by a further 0.25 after year 75, counted
   from the start of works (`appraisal.discount.after_30`, `after_75`; the Green Book's schedule of 3.00 %,
   2.50 % and 2.25 %); the other groups keep one rate, since their sources give none. Both steps can be set
   to 0 (issue #295).
   **Optimism bias (issue #296).** A project setting, the design stage (`appraisal.design_stage`: concept,
   outline design, detailed design with a quantified risk assessment), picks an uplift on construction and
   renewals (`appraisal.optimism_bias.*`, per stage and mode group, from UK TAG unit A1.2 table 7: rail 56 %,
   33 %; roads, used for bus projects, 46 %, 23 %; 0 at the last stage, where the planner's own risk
   assessment replaces it). The product owner chose outline design as the default (2026-11-30), which raises
   the economic costs of existing projects. The uplift counts in the economic results only, as TAG asks; it
   is shown as its own row, and the 80th percentile of the construction cost is reported with the others.
   **Core and adjusted results (issue #298).** GDP growth from agglomeration is the wider benefit. The results
   carry the ENPV and the benefit-cost ratio twice: core, without it, and with it (TAG's initial and adjusted
   BCR, ATAP likewise; the EU guide and US DOT leave it out). A project setting
   (`appraisal.bcr.net_cost_to_government`) divides by the net cost to government instead of all economic
   costs, taking fare revenue off both sides, as TAG does. The ratio with wider benefits gets the DfT's value
   for money category from thresholds in the library (`appraisal.vfm.*`: 1, 1.5, 2 and 4). The multi-criteria
   analysis scores the ENPV with wider benefits unless `appraisal.mca_core_enpv` is set.
   **Growth scenarios (issue #299).** Two standard tests change ridership growth and the growth of the value
   of time together, up or down (`appraisal.test.growth_ridership`, `appraisal.test.growth_vot`, 0.5 percentage
   points a year each). The value of time figure follows the TAG uncertainty toolkit; the ridership figure is
   an estimate and is marked so in the library.
   **Confidence labels and relatable units (issue #314).** Each headline result (ENPV, BCR) and each benefit and
   cost row gets a label, high, medium or low, from the tornado's one-at-a-time swings: the share of the
   result's swing that comes from inputs nobody checked. An input counts as checked when the planner entered
   its value or its library entry is `check: read` or `secondary`; an input standing for a whole table (cost
   tables, the demand run, the benefit tables) counts as that table's checked share, which
   `tools/appraisal/export_defaults.py` works out from the library. Below `appraisal.confidence.high_below`
   (0.3) unchecked the label is high, from `appraisal.confidence.low_from` (0.6) it is low. No guide sets these
   thresholds; they are marked as estimates. The line under each label names the three inputs that weigh most
   and links to where their values are. Next to the totals, the results show construction cost per km against
   the cost library's low to high range for the same works (from the Transit Costs Project), the economic cost
   per trip, the benefit per resident of the project area a year (the present value turned into an equal
   yearly amount over the operating years) and the tonnes CO2e saved a year. The issue also asked for a size
   below which GDP growth is off by default (ITF round table 140); the product owner decided on 2026-12-08 to
   keep it on for every project, so there is no size rule. A back-check of the construction cost against three
   finished UK schemes is in [R3](../research/r3-appraisal-back-check.md).
   **Where the benefits land (issue #315).** The demand run's users' benefit by home zone (#306) is mapped in
   the GIS tab, per zone and per resident, with the gain in jobs, schools and hospitals reachable within 45
   minutes from the access result (#287), and the zone's income band as an optional outline. A weekday is
   turned into a year with the lines' days a year, weighted by each line's share of the benefit. Low and high
   scale every zone by the users' benefit's 10th and 90th percentile over its 50th in the appraisal's draws,
   which the rows now keep (`AppraisalRow.user`). A zone's own share is not drawn, because the run gives one
   split. The appraisal hands this to the workspace when it runs, so the map follows the demand run and the
   draws the appraisal used. Zones are matched by id to the zones as drawn now; zones no longer drawn are left
   out. Classes are fifths of the zones with a gain, with losses and no change shown apart.
   **Crowding and reliability against a base scenario (issue #304).** Both need a comparison with the same lines
   in another design, since "no public transport" has no crowding or lateness. The product owner chose on
   2026-12-08 to compare with a saved scenario picked in the appraisal settings (`AppraisalDoc.base`), and to
   have the simulation report the spread of lateness. The rail capacity run now gives each line the mean and
   standard deviation of lateness over the calls of its stability runs (arrival delay, early counted as on time,
   TAG A1.3 6.5.6) and the planned time of a trip; the street run gives the same from its stop departures. Each
   finished system test with passenger loads keeps a summary by network (`test-archive`, keyed by the hash of
   the railway and the street lines, at most 21 networks): per line, its boardings in the tested period (the
   weekday's at each hour's share), the standard deviation of lateness, and for every link and hour the riders'
   hours on board (riders × the trip's time over its links) with riders over places. The appraisal finds this
   design's and the base scenario's summaries, which must cover the same period, and compares lines with the
   same id. Crowding uses the demand model's weight of a minute on board by load factor
   (`demand.transit.crowding.*`, Wardman and Whelan), as the product owner chose on 2026-12-08, so the
   assignment and the appraisal agree: the extra hours a rider feels is the sum of rider-hours × (weight − 1)
   over the boardings. TAG A5.3 (table 5) takes its crowding values from PDFH, which is not public; its 3.2.3
   allows a judged scale. Reliability values the change in the standard deviation of lateness at
   `appraisal.reliability.ratio` (1.4, TAG A1.3 6.5.3) × `appraisal.reliability.lateness_factor` (2.5 for rail
   modes, 6.5.3; 2.4 for other public transport, 6.5.5) × the demand run's value of time. Both use the rule of a
   half (TAG A5.3 3.2.4): the change per rider × the mean of the two designs' boardings. A weekday's benefit is
   for the tested period only, turned into a year with the line's days and grown and ramped like the users'
   benefit. Each is its own row in the present values, the cash flow and the chart, has its own switch
   (`appraisal.crowding.count`, `appraisal.reliability.count`, counted by default) and, when there is a
   comparison, tornado bars for its values. Without a base scenario, a test of both designs, the same period,
   a common line or a value of time, the rows say which and stay empty, so existing projects keep their
   results. TAG also values the mean lateness (6.5.4); the issue asked for the spread only, so the mean is
   reported by the simulation but not valued.
5. **Uncertainty.** Low, medium and high are the 10th, 50th and 90th percentile of 200 seeded draws: construction
   and operating cost from the cost tables' range, ridership from the benefit tables' range (the same draw as the
   fare revenue model, so fares and benefits move together), GDP growth, asset lives, value-of-time growth and
   external costs from their ranges. The timeline, discount rates and conversion factor are the planner's choice
   and stay fixed.
6. **Sensitivity.** A tornado chart of the ENPV with each value at its low and high, the others at the medium; the
   switching values of construction cost, operating cost, ridership, the users' benefit, GDP growth and the carbon
   value (the ENPV is linear in each); and the standard tests of 09 §3.4 (construction +20 % and +40 %, ridership −20 %, opening two
   years later, operating cost +10 %), a 60-year appraisal period (`appraisal.test.period_long`, UK TAG unit A1.1;
   the high value of the period is 60 as well), and the ENPV at the discount rates other guides ask for, each as one rate
   for every year: 5 % (EU guide, cohesion countries), 7 % (US DOT) and 9 % (Asian Development Bank), kept in
   `appraisal.test.rate_*`.
7. **Multi-criteria analysis.** Weighted sum over the lines: ENPV, boardings a year, jobs, education and healthcare
   reachable per resident (gain, from the benefit tables) and construction cost, each scored 0–100 between the worst
   and the best line; weights are assumption-library values (equal by default). The planner adds criteria and
   scores lines by hand; they are saved as the drawing kind `appraisal`.
8. **Parameters** in `assumptions/parameters/appraisal.yaml` (group _Appraisal_), exported by
   `tools/appraisal/export_defaults.py`, saved as project preferences so they also show in All parameters.

## Alternatives considered

| Option                                                             | Why not                                                                                                               |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Two demand runs, with and without the lines, picked by the planner | The product owner was asked; one run gives the comparison automatically and the same skims keep the difference clean. |
| Rule-of-half on generalised cost skims                             | The model is a nested logit; the logsum change is the consistent measure and covers mode switching.                   |
| Adding land value, earnings and spending impacts                   | Double counting (EU CBA Guide, UK TAG); they stay as wider context in the benefit tables.                             |
| Outranking (PROMETHEE, ELECTRE) for the multi-criteria analysis    | Not asked for; the weighted sum is transparent and editable.                                                          |
| Export to XLSX, CSV or PDF                                         | Left out at the product owner's request.                                                                              |

## Consequences

- Destinations are held fixed in the comparison and road congestion is not reassigned without public transport,
  so the users' benefit and the car-km saved are conservative; the congestion external cost a car-km stands in for
  the road users' time saved.
- The demand model's fare (`demand.mode.fare_usd`) and the fare revenue table's fares are set separately; keep them
  close.
- Emissions of the buses and trains themselves count against the car-km saved only when the energy table is on.
- The external cost values are European averages from the Handbook on the external costs of transport (2019),
  marked `unverified`, scaled to the country by income and, for accidents, by road deaths per person. Pollution
  from older fleets and poorer fuel is not fitted: no open source gives it per country.
- The previous-mode shares, occupancies, harm ratios, speeds and fares are educated guesses with wide ranges
  (`unverified`): few studies report what riders of a new line used before. A survey of the corridor should
  replace them. Shares change the results of every project outside the EU's car split (#294, rule 3: they
  correct counting every rider's previous trip as a car's).
- Demand runs made before #313 give no riders; they keep the run's car-km saved until the demand model is run
  again.
- The income transfer and the construction carbon change the results of projects outside the EU, and the
  service's own emissions lower the climate benefit of every project: both correct known errors (#294, rule 3).
  The old single climate value a car-km (`appraisal.external.climate`) is gone; a project value of it is no
  longer read.
- Demand runs made before this change have no `appraisal` block; run the demand model again to count the users'
  benefit.
