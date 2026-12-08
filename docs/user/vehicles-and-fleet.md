# Own vehicles and fleet

Under **Project preferences**, a project can add vehicles the catalogue does not have and keep a list of its individual vehicles. Owners and Editors can change both; Viewers see them. Both are saved with the project's drawings.

## Own vehicles

**Upload vehicles** takes one or more `.json` files. A file can hold one vehicle or a list of vehicles, in either format:

- the **research format**, the one `vehicles/_import/` uses and the catalogue research prompt asks for (`dimensions.lengthM`, `capacity.seated`, `energy.supply`, …);
- the **catalogue format** of `vehicles/schema/vehicle.schema.json`, where every value is a record `{value, unit, …}`.

Each vehicle needs the core values the catalogue needs (ADR-0026): **length, width, seats, standing places, top speed and energy source**. Standing places can also come from the total capacity minus the seats. A vehicle without one of them, or with a value out of range (for example 12000 for a 12 m bus), is **not added**, and the message after the upload names the values that are missing or wrong. The other vehicles in the same upload are added.

**Create vehicle** opens a form with the same values; fields marked * are needed, and saving checks the vehicle as an upload is checked. **Edit** changes an own vehicle the same way. Uploading a vehicle with the id of one the project already has replaces it.

Own vehicles are marked **Own** in the **Vehicles** list, where they can be ticked like catalogue vehicles. Street vehicles (bus, BRT, trolleybus, intercity bus) appear in the street line tool's vehicle list and the depots (their width, articulations and turning circle are used for slots and the swept-path check); rail vehicles appear in the railway tool's train list. Their capacity is counted like the catalogue's: seats plus the standing area at the mode's planning density, where the standing area is the standing places at the density the source quotes, or at 4 pers/m² when it quotes none.

**Delete** removes an own vehicle and its fleet vehicles. Lines that ran it go back to the mode's typical vehicle.

## Fleet

The fleet lists the project's vehicles one by one. Each has a type (a catalogue or own vehicle), a **fleet number**, a **home depot**, the **year** it entered service and a **status**: active, reserve, in maintenance or retired.

**Add vehicles** adds up to 500 vehicles of one type at a time, numbered up from the first fleet number: `101` gives 101, 102, 103; `T-009` gives T-009, T-010. Only the depots that take the vehicle's mode are offered as home depots (road depots take street vehicles). The list shows how many vehicles of each type there are by status; numbers, depots, years and statuses can be changed in place, and fleet numbers used twice are pointed out.

The depot tool and the cost tables size depots and count vehicles from the lines' service. Where the fleet has vehicles of a street line's type, those vehicles get the depot homes instead of the timetable's count: the lines of that type take them in the order of the line list, vehicles without a home depot first. The vehicles no line needs are spares: one with a home depot stays there, the others go to the depot nearest the lines of their type. Retired vehicles get no home. See [Vehicles and depots on the map](#vehicles-and-depots-on-the-map).

## Vehicles and depots on the map

**Vehicles and depots** in Map layers (on until you switch it off) shows every street vehicle and train at its home on every map tab except the Simulator, where the vehicles move with the replay or the vehicles as planned instead. A vehicle stands in its depot slot, or in the middle of a depot that is not laid out yet, in its line's colour; a dashed line joins each depot to the lines it feeds. Zoomed in, each vehicle shows its line and number. A vehicle with no home stands at its line's end stop in red, and pointing at it says why (for example, every depot that fits is full). Trains stand where the timetable planner stables them overnight: on the storage tracks their line can reach, nearest with room first, else in a terminal platform. Each rail line's spares (its trains times the mode's spare share) stand on storage tracks, first those that already hold the line's trains, where no train stands; a spare that finds no room stands in red with the line's first train. The trains' places are worked out for the whole day, which takes a few seconds after the railway changes. The **Checks** tab of the console lists, under **Vehicle homes**, each line with vehicles without a home, a depot chosen by name that fails a check, a line split over depots, and rail spares with no room, with a button that shows it on the map. The Simulator's replays park the vehicles in the same slots.
