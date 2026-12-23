# ADR-0049: Line network and headway design on the background worker

- Status: Accepted
- Date: 2026-12-08
- Deciders: product owner
- Related: ADR-0031 (street routing), ADR-0048 (calculations on the server), issue #293

## Context

Planners drew every street line and chose every headway by hand. Issue #293 asks for a tool that proposes line
networks and headways from the demand matrix, the street network and a fleet or cost limit, scores each variant
on travel time, transfers, coverage and operating cost, and saves the best few as scenarios. The product owner
chose:

- bus-type lines on the streets only (bus, BRT, trolleybus, intercity bus);
- a switch on the form between keeping the street lines already drawn and designing from scratch;
- the planner sets the weights of the four scores on the form;
- AI agents get the same tools as the form.

## Decision

1. A new run kind, `line_design`, runs on the Python worker (`worker/src/mobsim_worker/linedesign`). It reads a
   finished demand run by reference: its zones, street tiles and lines, and its `od.omx`. The design demand is the
   car and public transport trips of every period of the day (`car_<period> + transit_<period>`).
2. Candidate lines are shortest bus paths on the streets between the busiest zone pairs, with stops at the mode's
   stop spacing. A seeded genetic search picks lines and peak headways from the planner's list; every network is
   repaired to the fleet and cost limits, which apply to the new lines only.
3. Each network is evaluated over the whole day, period by period: in the morning and evening peaks the new
   lines run at their peak headway, in the other periods at twice that, and the kept lines at their own headway
   of the period; periods whose lines run alike share one path search. The product owner chose the whole day
   over the morning peak only (2026-12-08). Each period is evaluated on a frequency-based graph (wait half the headway, a transfer penalty, walking to
   and from stops): journey time, changes per trip, coverage (trip ends within the catchment of a stop) and
   operating cost (vehicle-hours over a service day of 05:00–24:30, off-peak headways twice the peak ones, times
   the mode's cost per vehicle-hour at the project's price level). Each score is scaled to 0–1 and weighted.
   The lines already drawn are scored the same way, as a reference.
4. `POST /api/projects/:id/simulation-runs/:runId/line-design/save` routes the chosen options' lines on the
   streets with the street line router and appends them to the Tables tab scenarios (at most 20). The form and the
   agent tools (`design_line_network`, `save_line_design_options`) use the same endpoint and service.
5. The Tables tab's Demand group gets a "Design lines" section with the form, the progress, the options and a
   "Save as scenario" button. Line design runs are not written into `.mslab` files.

## Consequences

- A design needs a finished demand run; the form says so when there is none.
- Amended 2026-12-22: the demand model runs as the Ridership step of Run simulation, and a full simulation keeps
  the model's `od.omx` as a run file. The form designs from the latest full simulation that kept them, else from
  the latest finished demand run (`GET /api/projects/:id/simulation-runs/line-design/basis`), and says so when
  there is neither; the worker reads that simulation's bundle (`lines.demand`), street tiles and `od.omx` as it
  reads a demand run's.
- Saved lines carry no route fingerprint, so the street line tool routes them again with the project's street
  setups and depots when they are opened.
- The browser's "Suggest lines" helper stays as it is: it works without a demand run.
