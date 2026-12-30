# ADR-0051: Scenarios as membership of each object

- Status: Proposed (first version built: scenarios in Project preferences and Map layers)
- Date: 2026-12-13
- Deciders: product owner
- Related: ADR-0013, ADR-0027

## Context

Scenarios were named copies of the railway and the street lines, saved in the Tables tab to compare. A project
stage built on another meant drawing the same tracks, stations and lines again, and a fix to one copy did not
reach the others. The product owner asked (2026-12-10) for every object to belong to one scenario or more, set
in the object's settings, for scenarios to be managed in Project preferences, and for a scenario chosen under Map
layers to decide what the map shows and where new objects go.

## Decision

Every object of the network carries an optional `scenarios` list of scenario ids: railway stations, tracks,
switches and crossings, signals, yards, service lines and changeovers; street lines with their stops; cable car
and ferry lines; road depots; street and junction setups. An object without the list belongs to the project's
base scenario (`base`, at first `default`), so projects saved before need no migration. The `scenarios` drawing
holds the list of scenarios (`list`, in the planner's order, each possibly archived) next to the copies saved
before, which the comparison still shows and can delete.

The workspace wraps its drawings (`features/scenarios/useScenarios.ts`): reading a drawing gives the objects of
the chosen scenario only, and a change a tool sends is merged into the whole drawing. Objects the scenario does
not show are kept; an object removed leaves the chosen scenario only and is deleted when it belongs to no other;
new objects belong to the chosen scenario; an object keeps its scenarios whatever the tool sends back (the
railway engine drops fields it does not know). A railway object that hangs on one the scenario does not show (a
switch on a hidden track, a track ending at a hidden switch or station, a signal at one) is not shown either.
The tools never see hidden objects, so the railway's `last_id` is kept at the highest id in the whole drawing.
Two scenarios can each have their own setup of the same street or junction: each keeps its own, and a setup cannot
be put in a scenario that has one of its own. What reads the whole drawing takes the base scenario's setup, else the
first. A new cable car or ferry line takes a key no scenario's line has.

Deleting a scenario deletes the objects that belonged to it alone, and railway objects no remaining scenario can
show. The last scenario cannot be deleted, and one scenario stays open (not archived). A new scenario starts
empty or with the objects of another one, which then belong to both.

The chosen scenario is a view setting of each person, kept on the device. The Tables tab's comparison works out
each scenario's figures from its objects.

## Alternatives considered

| Option | Why not |
|--------|---------|
| Keep whole copies per scenario | Duplicates every shared object; the ask was to avoid it |
| Overlay rows per scenario (ADR-0013) | Drawings are JSON documents, not rows; a per-object list is simpler to read and edit |
| Filter in each tool | Every tool would need its own merge; one wrapper covers them all |

## Consequences

Agents and server runs read the saved drawings as they are, with every scenario's objects. Results worked out
before the scenario changed show as out of date until they are worked out again.

The agents' railway tools can work in one scenario, taking the scenarios in their order as stages built on each
other (product owner, 2026-12-16; ADR-0035, tool set 0.64.0): what is added in a stage belongs to every later
one, and a change from a stage on gives the object a new version there while the earlier stages keep the old
one. This uses the same membership lists; the page's own tools keep the rule above. The agents' street line tools work in stages the same
way (tool set 0.65.0).
