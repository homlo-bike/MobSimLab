# Access to opportunities in the GIS tab

**Access to opportunities** shows, for every demand zone, how many jobs, schools, universities and colleges, hospitals, and clinics and doctors people can reach by public transport and on foot within 30, 45 and 60 minutes. It compares the time before the project's lines with the time after them, as a map and a table, and says how many residents gain access. The measure is the cumulative opportunities measure (Geurs and van Wee 2004, *Journal of Transport Geography* 12(2)).

## Calculate

1. Open the project's **GIS** tab and switch to **Demand zones**. **Access to opportunities** is under **Walk to a stop**. Tap it to unfold it.
2. Tap **Calculate access**. The people, jobs and places of the zones load first, then the journey planner works out the travel times before and after. A city-wide network can take a few minutes. **Cancel** stops it.

What "before" and "after" mean:

- **Before** is the existing network imported from GTFS (see [the journey planner](journey-planner.md)). Without a GTFS feed, before is walking only.
- **After** is the project's street lines, the rail lines as the last Run in Sim Lab planned them, cable cars and ferries, plus the existing network.

## Zones and destinations

The zones are the demand model's zones: the automatic hexagons, or your own zones from the Tables tab. Their jobs (retail and other jobs), schools, universities, hospitals and clinics are the values you gave a zone. Where you gave none, they are estimated from WorldPop and the OpenStreetMap buildings and places, as for the [demand model](demand-model.md).

You can add your own destinations under **Your own destinations**. Upload a GeoJSON file of points (lines and areas count at their middle). A point's category comes from its `category`, `kind`, `type` or `amenity` property, or the file name when it has none. Its number comes from `count`, `jobs`, `capacity`, `weight` or `value`, or 1 when it has none. Up to 10,000 points in 12 categories are kept, and each category appears as its own destination. The file is saved with the project's demand zones. **Replace** uploads another file and **Remove** takes it away. Points outside every zone are not counted, and the result says how many.

## How the times are worked out

Each zone is timed from its centre. For every departure every 10 minutes from 07:00 to 09:00 (13 departures), the journey planner finds the earliest arrival at every stop. The time to another zone is the faster of two journeys:

- walking all the way, or
- arriving at a stop within 1000 m of the zone's centre, plus the walk from that stop.

Each count is the average over the 13 departures, so one lucky connection does not decide the result. The places in a zone's own area count at the walk within the zone, which is two thirds of the radius of a circle of the zone's area. Walks are straight lines times the detour factor (`journey.walk_detour_factor`, 1.3) at the walking speed (`demand.walk_speed_kmh`, 4.5 km/h). Changes, waiting and the number of vehicles follow the journey planner's settings.

## What you see

- **Destinations** and **Within** choose the kind of place and the time limit (30, 45 or 60 minutes).
- The headline gives how many places an average resident reaches after the lines, against before. Each zone is weighted by its residents.
- Next is how many residents reach more than before. A gain smaller than half a place is not counted. Under it is how many reach some for the first time.
- **The map shows** colours the zones by **After**, **Before** or **Gain**, in five classes that each hold about as many zones. **Show on the map** turns the layer off and on. Tap a zone on the map to see its numbers.
- The table lists every zone with its residents and its count before, after and the gain, largest gain first, 25 to a page. Tap a zone's name to go to it on the map.

When the lines, the zones, the uploaded destinations or the walking settings change, a note asks you to calculate again.

## Where the benefits land

Under Access to opportunities, **Where the benefits land** maps the appraisal by demand zone. Unfold it as you would the others. It follows the appraisal: the riders of the full simulation the Tables tab reads ([Where the ridership comes from](network-tables.md#where-the-ridership-comes-from)), and the low, medium and high cases of the appraisal's draws. Open the appraisal in the Tables tab once after a run, and the map keeps what it last showed until it runs again.

- **Show** picks what the zones are coloured by:
  - **Users' benefit a year**: the run's weekday benefit counted at the zone where the trips start (the home, for trips from home), times the days a year of the lines that carry it.
  - **Users' benefit per resident a year**: the same, divided by the zone's residents.
  - **Gain in jobs**, **in schools** or **in hospitals** reachable within 45 minutes. These come from the last Access to opportunities result.
- **Low**, **Medium** and **High** move the benefit with the appraisal's range: the 10th and 90th percentile of the users' benefit in its draws, against the 50th.
- **Outline each zone's income band** draws the zone's band from **Who gains** around it, lowest to highest, or grey where no income is set.
- The legend gives the classes in the measure's units. Gains are split into five classes, each holding about as many zones. Losses are red and zones with no change are grey.

The map shows the zones as they are drawn now. If you changed the zones after the run, run the demand model again to map them.

## Limits

Walks to and from stops are straight lines times the detour factor, not routed on the streets as in the journey planner and walk coverage. Each zone is timed from its centre only, so a large zone counts all its residents as living at its middle. Fares, crowding and step-free access are not part of the measure. The result is not saved with the project yet, so it is calculated again after the page is reloaded.
