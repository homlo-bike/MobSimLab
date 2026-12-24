# Map data

In the **GIS** tab, switch to **Map data** to keep a copy of OpenStreetMap and of the terrain heights with the project. The street, railway, building, water and terrain tools then read this copy instead of asking OpenStreetMap and the elevation server each time, so they are faster, keep working when those servers are down, and everyone sees the same data date.

## The area

The imports cover only the polygons of the project area, not the box around them, so two cities far apart cost no more than the two cities. You draw the polygons when you create the project (**Select area**; a project needs at least one polygon before **Create and open** works) and change them in **Project preferences**, **Project area**. Draw a polygon, or search a place: choosing it moves the map there and lists the OpenStreetMap regions it lies in (a town, a district, a governorate), to add one as a polygon. The window totals the area as you draw and estimates the download; where polygons overlap, the ground and its map data count once. The map shows their edges as dashed lines (layers menu, **Project area**). When you later make the area larger, the view says so; press **Refresh** to import the new parts. Nothing is imported on its own.

Saving the area does not download its map data unless you tick **Download map data** in the area window, when you create the project or later under **Project preferences**, **Project area**. Without it, the tools read OpenStreetMap, the terrain heights and the population live for what they show, and keep what they read with the project. Ticking it downloads the map data, the elevation and the population for the area. A project that has downloaded its map data keeps the box ticked when you edit its area, so new parts are downloaded too. Live reading is slower and fails while the public OpenStreetMap service is busy, so download the map data for large projects. Taking existing railways over reads them live for a project area of up to about 10,000 km² (the boxes round its polygons); a larger area needs its map data imported. You can download the map data later here.

Each polygon has a detail. **Full** imports everything. **Main roads and railways only** suits the long stretches between towns: there the import keeps only motorways, trunk and primary roads with their links, railways and the coastline, the population grid is kept at 1 km (30″) cells, and terrain is imported as usual. The street line tool routes along main roads there and along every street in Full polygons, so an intercity bus runs along the motorway between Full city polygons. Walk access, buildings and place names are empty there; draw towns along the route as Full for the noise map and walk access. Where a map tile touches a Full polygon, the whole tile has full detail.

When a street line, the railway, a depot, the cargo bike route or a ferry or cable car line reaches outside the polygons, the notifications button shows a warning, since there is no map data there. Make the area larger to fix it.

## Import OpenStreetMap

Pick where the data comes from:

- **Overpass**: for areas up to 400 km² (your administrator can change this). The area is fetched in small tiles, one after the other.
- **Geofabrik**: for larger areas. The view names the Geofabrik regions used: for each polygon the smallest region that holds it, so polygons in two countries download both countries. Each file is cut to the polygons and the parts are joined. A file is downloaded once and kept for a week for other projects.
- **An .osm.pbf file**: your own extract, for example for an offline install.

Tick **Keep planned roads** to also import roads that are proposed or under construction. Press **Import**. The view shows each step and you can **Cancel**. The earlier import stays in use until the new one has finished, also when the new one fails. When the server refuses an import, the reason stays under the buttons until you try again. An area larger than an import accepts (250,000 km² by default, for map data and for elevation each; an Owner or Admin changes them under **Administration**, **Data limits**) is said before you press: draw less, or ask the administrator to raise the limit.

When it is done, the view shows the date of the import, the date of the OpenStreetMap data, and how many roads, railways, buildings and stops it holds. The data is © OpenStreetMap contributors under the ODbL 1.0.

## Import elevation

Press **Import** under **Elevation** to keep the Copernicus GLO-30 heights (30 m grid) of the polygons. Terrain profiles and gradients then come from this copy. Cells over open sea have no heights.

Where a point has no imported height, the live Copernicus files are read, and if they cannot be, an Open-Elevation server, which is less accurate. Gradient results name the source they used.

## Your own elevation grid

If you have better heights than GLO-30, such as a LiDAR terrain model from your city or country, upload it under **Your own elevation grid**:

1. Optionally fill in its **Source**, **Licence** and **Vertical accuracy (m)**. They are shown with the grid and next to gradient results.
2. If the file does not name its coordinate system, give it as an EPSG code (for example `EPSG:25832`), a PROJ string or WKT (the text of a `.prj` file).
3. Press **Choose a GeoTIFF file** and pick the file (heights in metres, up to 500 MB unless your administrator set another limit).

The grid is cut to the project area and converted to longitude and latitude at about its own resolution. Where it has heights it is used before GLO-30; elsewhere GLO-30 still answers. Uploading another file replaces it, and **Remove** goes back to GLO-30 everywhere.

## Data shared between projects

Map data is downloaded once for the whole MobSimLab instance and shared between projects. When two projects cover the same area, the second one uses the street, rail, walk and place tiles, terrain heights and GLO-30 elevation files the first one already downloaded, so it loads faster and the public servers are asked only once.

Each project keeps the date of the data it used, so its map stays the same until it fetches the data again. A new project takes OpenStreetMap data downloaded by another project only while it is younger than a week (your administrator can change this with `MOBSIMLAB_OSM_CACHE_DAYS`); older data is downloaded again. Heights do not change and are always shared. Deleting a project leaves the data other projects use.

## More map layers: the catalogue of public services

An Admin can add aerial photos, topographic maps, cadastre, zoning plans, terrain and other layers from public map services under **Administration → Plugins → WMS, WMTS and XYZ map layers → Configure**. The **Catalogue of public services** there lists 417 services in 42 countries and regions that need no key and are offered in Web Mercator.

1. Choose a **country or region** and a **theme**, or type a place, a provider or part of a name. The search ignores accents.
2. Read the **licence** and open the **terms of use** of the service. Some services do not allow commercial use, and some ask for a named credit.
3. Press **Add**. MobSimLab reads the service, and adds its layer under the service's name with its credit. Aerial photos and base maps become basemaps; the other themes become overlays that can be switched on over any basemap.

The layer is then in the map's layer control for every project that uses the plugin. Remove it again in the list above the catalogue. A service that has moved or is down gives a message instead of being added: add it by hand with its new address under **Add a service**.

Each service was checked on the day shown in its row. The list comes from the service catalogue of [Open Infra Studio](https://github.com/OpenAEC-Foundation/Open-Infra-Studio) (GPL-3.0). Services with a key, services that are not offered in Web Mercator and feature services (WFS) are left out.

## Who can import

Owners and Editors can import and refresh. Viewers see what was imported and when.

## Export the network for GIS

Under **Export the network for GIS** in the Map data view you download the project's network for QGIS, ArcGIS, Google Earth or CAD. Choose a format:

- **GeoPackage** (`.gpkg`): one file with a table per layer. The best choice for QGIS.
- **Shapefile (zip)**: the `.shp`, `.shx`, `.dbf`, `.prj` and `.cpg` files of every layer in one zip.
- **GeoJSON (zip)**: one `.geojson` file per layer.
- **KML**: one file with a folder per layer, for Google Earth.

All coordinates are WGS 84 longitude and latitude (EPSG:4326). The layers, each left out when the project has nothing for it:

| Layer           | Geometry | Attributes                                                                                                                    |
| --------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `street_lines`  | lines    | one feature per direction: `name`, `mode`, `direction`, peak and off-peak headway in minutes (`headw_min`, `offpk_min`), `vehicle`, `length_m`, running time `run_s`, `colour` |
| `street_stops`  | points   | `name`, `line`, `mode`, `kind`, order on the line `seq`                                                                       |
| `rail_lines`    | lines    | service lines along the tracks: `name`, `mode`, `headw_min`, `offpk_min`, `vehicle`, `units`, number of `stations`, `length_m`, `colour` |
| `rail_stations` | points   | `name`, `mode`, `tracks`, platform edges `platforms`, `length_m`                                                              |
| `rail_tracks`   | lines    | centre lines: `id`, `mode`, `tracks` (1 or 2), `length_m`, `max_kmh`, and the `yard` a storage track belongs to               |
| `depots`        | polygons | outlines of the road depots: `name`, `modes`, number of `gates` and of parking `slots`                                        |

Attribute names have at most ten characters, so Shapefile keeps them unchanged. A service line follows the tracks from station to station; between two stations the tracks do not join, it is a straight line. The files are written in your browser: nothing is sent to a server. The GeoPackage has no spatial index; QGIS builds one when you ask it to. Cable car and ferry lines, imported GTFS lines and the layout inside a depot are not exported yet.
