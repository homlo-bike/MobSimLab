#!/usr/bin/env python3
"""Build MobSimLab's catalogue of public map services from the Open Infra Studio server list.

Purpose: the presets an Admin can add to the map layers plugin in one click (docs/user/gis-map-data.md).
Input: the path of `assets/servers/world.json` from https://github.com/OpenAEC-Foundation/Open-Infra-Studio
(GPL-3.0-only), checked out at the commit named in COMMIT below.
Output: apps/web/src/admin/map-services.generated.json. Only services the plugin can draw are kept: WMS with a
default layer and XYZ tiles, offered in Web Mercator (EPSG:3857), over https, without a key.

Usage: python3 tools/map-services/import_catalogue.py path/to/world.json
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "apps/web/src/admin/map-services.generated.json"
SOURCE = "https://github.com/OpenAEC-Foundation/Open-Infra-Studio"
# The commit of the list this file was last built from.
COMMIT = "13082de42ca8098f276d39cf93507183e73d6bca"
# Themes shown as basemaps (drawn instead of the street map); the others are overlays.
BASEMAP_THEMES = {"aerial", "basemap"}
# A key in an address: such services are left out.
KEY = re.compile(r"[?&](api_?key|key|token|access_token|apikey)=", re.I)


def usable(s: dict) -> bool:
    url = s.get("url", "")
    if not url.startswith("https://") or KEY.search(url):
        return False
    if "EPSG:3857" not in (s.get("crs") or []):
        return False
    if s.get("kind") == "wms":
        return bool(s.get("default_layer"))
    if s.get("kind") == "xyz":
        return all(p in url for p in ("{z}", "{x}", "{y}")) and not re.search(
            r"\{(?!z\}|x\}|y\})", url
        )
    return False


def entry(s: dict) -> dict:
    region = s.get("region_en", "")
    name = s["name"]
    # The list ends each name with " — <coverage>": the coverage has its own field here.
    coverage = s.get("coverage", "")
    if coverage and name.endswith(f" — {coverage}"):
        name = name[: -len(coverage) - 3]
    return {
        "id": s["id"],
        "kind": s["kind"],
        "name": name,
        "country": s.get("country", ""),
        "region": region,
        "coverage": coverage,
        "theme": s.get("category", ""),
        "url": s["url"],
        "layer": s.get("default_layer", ""),
        "showAs": "basemap" if s.get("category") in BASEMAP_THEMES else "overlay",
        "provider": s.get("provider", ""),
        "attribution": s.get("attribution", "")[:300],
        "licence": s.get("license", ""),
        "terms": s.get("terms", "") if str(s.get("terms", "")).startswith("https://") else "",
        "checked": s.get("verified", ""),
    }


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    services = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    kept = sorted(
        (entry(s) for s in services if usable(s)),
        key=lambda e: (e["country"], e["theme"], e["name"]),
    )
    OUT.write_text(
        json.dumps(
            {
                "source": SOURCE,
                "commit": COMMIT,
                "licence": "GPL-3.0-only",
                "services": kept,
            },
            ensure_ascii=False,
            indent=1,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"OK: {len(kept)} of {len(services)} services kept")
    return 0


if __name__ == "__main__":
    sys.exit(main())
