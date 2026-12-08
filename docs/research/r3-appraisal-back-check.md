# Research R3: back-check of the cost estimate against finished UK schemes

- Date: 2026-12-08
- Status: first part done (construction cost); ridership and value for money still to run, see "What was not run"
- Asked by: product owner, issue #314: run two or three finished projects with a published appraisal or outturn through the model and record the differences, so that the reliability statement in the user guide rests on a measured comparison. On 2026-12-08 the product owner chose one UK tram and one or two bus rapid transit schemes.
- Related: [ADR-0039](../adr/0039-cost-estimate.md) (cost estimate), [ADR-0045](../adr/0045-appraisal.md) (appraisal), [user guide: appraisal](../user/appraisal.md)

## 1. Result in one paragraph

The cost tables, with their default values and nothing entered by a planner, put the construction cost of two finished UK guided busways within 6 % of their outturn cost, and the construction cost of Nottingham's second tram phase 41 % below it. The outturn cost of all three falls inside the low to high range. The range is wide: for the tram it runs from about a quarter of the outturn to a quarter above it (£195 million to £932 million against £740 million). So the tables place a project in the right order of magnitude. A medium value without local data can be wrong by about 40 % for a street tram with heavy utility diversions. That is what the confidence labels (#314) tell a planner: costs with no checked or local values show as low confidence.

## 2. Schemes and what was read

| Scheme | What was built | Outturn cost | Source read |
|---|---|---|---|
| Nottingham Express Transit phase two (NET2), opened August 2015 | 17.5 km of tram to Clifton and to Toton Lane, 28 new stops (DfT stop count: 23 → 50, +27); 22 new trams (DfT tram cars: 15 → 37) | about £578 million: up to £437 million of PFI credits from the Department for Transport plus up to £141 million from the councils. The scheme was let as a PFI concession, so DfT's meta-evaluation has no outturn cost for it | DfT (2021) meta-evaluation, table 3-2 and annex (length and stops; "N/A" cost because of the PFI); DfT light rail statistics LRT0201, LRT0202 and LRT0203 (stops, trams, route-km); funding from Wikipedia, *Nottingham Express Transit* (secondary) |
| Luton Dunstable Busway, opened September 2013 | 13.4 km bus rapid transit, of which 12.4 km guided | £91 million (budget £51 million) | DfT (2014) meta-evaluation, table 4 and annex; route lengths and budget from Wikipedia, *Luton to Dunstable Busway* (secondary) |
| Cambridgeshire Guided Busway, opened August 2011 | 25 km of guided busway between St Ives and Cambridge, with on-street running in Cambridge | £152 million after the 2013 settlement with the contractor, legal costs included (estimate £116.2 million). DfT's meta-evaluation lists £93 million, which matches the government grant of £92.5 million rather than the total | DfT (2014) meta-evaluation, table 4 and annex; total and estimate from Wikipedia, *Cambridgeshire Guided Busway* (secondary) |

Sources:

- Department for Transport (2014), *Local major schemes: meta-evaluation*: https://assets.publishing.service.gov.uk/media/600edabcd3bf7f05b68092b2/local-major-schemes-metaevaluation-document.pdf (read).
- Department for Transport (2021), *Local authority major schemes meta-evaluation 2011 to 2016*: https://assets.publishing.service.gov.uk/media/6399c5938fa8f50dd7bd43e8/local-authority-major-schemes-meta-evaluation-2011-to-2016.pdf (read).
- Department for Transport, *Light rail and tram statistics* tables LRT0101, LRT0201, LRT0202 and LRT0203 (read, downloaded 2026-12-08).
- HM Treasury, *GDP deflators at market prices, and money GDP*, October 2026 (Budget) (read).
- Eurostat, `prc_ppp_ind` (PPP for GDP, EU27_2020 = 1) and `ert_bil_eur_a` (yearly average exchange rates) (read).

## 3. How the schemes were run

Each scheme was drawn as the cost tables see a project, with the library's default values and no values of the project's own:

- **NET2**: one tram line 17.5 km long on its own track at street level, 28 stops with 40 m side platforms, 21 trams in the fleet (the service works out 18 in service plus reserves; 22 were bought).
- **Luton Dunstable**: one BRT line 13.4 km long, 15 stops (the count is not in the sources read, so this is an assumption), and 24.8 km of busway lane (12.4 km in each direction).
- **Cambridgeshire**: one BRT line 25 km long, 12 stops (an assumption, as above), and 50 km of busway lane.

Prices are converted to pounds of 2023: £0.660 per international dollar (Eurostat PPP for GDP in 2023: 1.05359 for the UK and 1.59540 for the US against the EU27) and £0.804 per US dollar for the vehicles (2023 averages of €1 = £0.86979 and €1 = $1.0813). Outturn costs are moved to 2023 with HM Treasury's GDP deflator, taking 2023 as the mean of 2022-23 and 2023-24 (90.78), and taking each scheme's price base as the middle of its works: 2013-14 for NET2 (×1.280), 2011-12 for Luton Dunstable (×1.327) and 2009-10 for Cambridgeshire (×1.376). The busways' outturn costs do not include the buses, which the operators bought, so the comparison leaves the model's vehicles out for them.

## 4. Results

Construction cost in £ million of 2023, design, management and contingency included:

| Scheme | Model low | Model medium | Model high | Outturn | Medium against outturn | Outturn inside the range? |
|---|---:|---:|---:|---:|---:|---|
| NET2 (trams included) | 195 | 433 | 932 | 740 | −41 % | yes |
| Luton Dunstable Busway | 46 | 114 | 349 | 121 | −6 % | yes |
| Cambridgeshire Guided Busway | 85 | 203 | 620 | 209 | −3 % | yes |

What makes up the model's medium value:

- **NET2**: civil works £127 million, track and power £81 million, stops £28 million, trams £75 million, depot £20 million, design and management £38 million, contingency £64 million.
- **Luton Dunstable**: busway £66 million, stops £15 million, depot £1 million, design and management £12 million, contingency £20 million.
- **Cambridgeshire**: busway £132 million, stops £12 million, depot £1 million, design and management £22 million, contingency £36 million.

Reading the differences:

- **NET2 is the largest miss.** The line was drawn as plain track at street level: no bridges, viaducts or utility diversions beyond what the per-km rates hold, because the sources read do not describe the works in that detail. The outturn figure is also the funding of a PFI concession, which can carry financing and risk transfer as well as the works. A planner who draws the structures as built and enters local rates would close part of the gap. Without them, the label shows the construction cost as low confidence, which is the purpose of #314.
- **The busways are close**, but the stop count is an assumption: each stop is £1.0 million at the medium (£0.3 million to £2.6 million), so ±5 stops moves the result by about ±£5 million, or ±4 %.
- **Optimism bias** (UK TAG A1.2: 46 % for bus and 56 % for tram at the concept stage) is not part of this comparison. It is added in the economic results, not in the cost tables. At the default outline design stage (23 % bus, 33 % tram), NET2's medium would be roughly £576 million, still 22 % below the outturn, and the busways would be about 16 % and 20 % above theirs.

## 5. What was not run

- **Ridership and value for money.** The demand run needs OpenStreetMap streets and population data for the area, and neither the OpenStreetMap servers nor the councils' and promoters' own evaluation reports could be reached from the environment this was written in. DfT's statistics give NET's journeys, so that comparison can be run once the map data can be downloaded: 8.1 million in the year to March 2015, before phase two; 16.4 million in 2016-17, 17.8 million in 2017-18 and 18.8 million in 2018-19. A 2012 report put the forecast at "more than 20 million a year" (secondary, not read in the business case).
- **Benefit-cost ratios.** None of the three schemes has a forecast and outturn ratio in the sources read. The 2021 meta-evaluation gives them for the Midland Metro Birmingham city centre extension (3.3 forecast, 3.1 outturn, with ridership 22 % below the forecast and costs 12 % below), but that scheme is 1.4 km of track plus a new fleet for the whole line, so it cannot be drawn as one line in the model.

## 6. What changes in the guide

The user guide's reliability statement now says that, with default values, the construction cost of the three UK schemes was within −41 % to −3 % of the outturn, all within the low to high range. It says that the ridership and value-for-money comparison is still to be run.
