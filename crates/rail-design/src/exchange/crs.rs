//! The map grid an exchange file is written in: the UTM zone of the project's origin on WGS 84
//! (EPSG 326zz north, 327zz south), which every civil and BIM tool reads.
//!
//! The design's local frame is a transverse Mercator on the origin with scale factor 1
//! ([`crate::proj`]); UTM is a transverse Mercator on the zone's central meridian with scale factor
//! 0.9996, 500 km false easting and 10,000 km false northing south of the equator. Both are
//! conformal, so near any point the step from local metres to grid metres is a rotation (the
//! difference of their grid convergences) and a scale (the ratio of their point scale factors); the
//! files give grid coordinates for points and grid lengths (ground length × scale) for lengths
//! and radii.

use crate::geom::P2;
use crate::proj::LocalTm;

/// UTM scale factor on the central meridian.
const K0: f64 = 0.9996;
/// False easting, m.
const FALSE_E: f64 = 500_000.0;
/// False northing south of the equator, m.
const FALSE_N_SOUTH: f64 = 10_000_000.0;

/// A UTM zone and the way from the design's local metres into it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Grid {
    /// Zone number, 1 to 60.
    pub zone: u8,
    /// Southern hemisphere.
    pub south: bool,
    local: LocalTm,
    utm: LocalTm,
}

/// Purpose: the UTM zone of a position, with the exceptions for south-west Norway (32V) and
/// Svalbard (31X to 37X).
pub fn utm_zone(lon: f64, lat: f64) -> u8 {
    let lon = ((lon + 180.0).rem_euclid(360.0)) - 180.0;
    let mut z = (((lon + 180.0) / 6.0).floor() as i32 + 1).clamp(1, 60);
    if (56.0..64.0).contains(&lat) && (3.0..12.0).contains(&lon) {
        z = 32;
    }
    if (72.0..=84.0).contains(&lat) && (0.0..42.0).contains(&lon) {
        z = if lon < 9.0 {
            31
        } else if lon < 21.0 {
            33
        } else if lon < 33.0 {
            35
        } else {
            37
        };
    }
    z as u8
}

impl Grid {
    /// Purpose: the UTM zone of the design's origin `[lon, lat]`.
    pub fn for_origin(origin: [f64; 2]) -> Grid {
        let zone = utm_zone(origin[0], origin[1]);
        Grid::new(origin, zone, origin[1] < 0.0)
    }

    /// Purpose: a given UTM zone for a design around `origin`.
    pub fn new(origin: [f64; 2], zone: u8, south: bool) -> Grid {
        let cm = -183.0 + 6.0 * zone as f64;
        Grid {
            zone,
            south,
            local: LocalTm::new(origin[0], origin[1]),
            utm: LocalTm::new(cm, 0.0),
        }
    }

    /// Purpose: the EPSG code of the zone on WGS 84.
    pub fn epsg(&self) -> u32 {
        (if self.south { 32700 } else { 32600 }) + self.zone as u32
    }

    /// Purpose: the CRS's name as EPSG gives it, for example "WGS 84 / UTM zone 33N".
    pub fn name(&self) -> String {
        format!(
            "WGS 84 / UTM zone {}{}",
            self.zone,
            if self.south { 'S' } else { 'N' }
        )
    }

    /// Purpose: degrees to grid easting and northing.
    pub fn from_lonlat(&self, lon: f64, lat: f64) -> P2 {
        let p = self.utm.to_xy(lon, lat);
        P2::new(
            FALSE_E + K0 * p.x,
            K0 * p.y + if self.south { FALSE_N_SOUTH } else { 0.0 },
        )
    }

    /// Purpose: grid easting and northing to degrees `[lon, lat]`.
    pub fn to_lonlat(&self, e: P2) -> [f64; 2] {
        let y = e.y - if self.south { FALSE_N_SOUTH } else { 0.0 };
        self.utm.to_lonlat(P2::new((e.x - FALSE_E) / K0, y / K0))
    }

    /// Purpose: a point of the design's local frame as grid easting and northing.
    pub fn to_grid(&self, p: P2) -> P2 {
        let [lon, lat] = self.local.to_lonlat(p);
        self.from_lonlat(lon, lat)
    }

    /// Purpose: grid easting and northing to the design's local frame.
    pub fn to_local(&self, e: P2) -> P2 {
        let [lon, lat] = self.to_lonlat(e);
        self.local.to_xy(lon, lat)
    }

    /// Purpose: how the local frame maps into the grid near a local point: (scale, rotation) with grid
    /// length = scale × local length and grid heading = local heading + rotation (rad).
    pub fn similarity_at(&self, p: P2) -> (f64, f64) {
        let d = 10.0;
        let a = self.to_grid(p.sub(P2::new(d, 0.0)));
        let b = self.to_grid(p.add(P2::new(d, 0.0)));
        let v = b.sub(a);
        (v.len() / (2.0 * d), v.heading())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zones_and_codes() {
        assert_eq!(utm_zone(13.4, 52.5), 33);
        assert_eq!(utm_zone(36.3, 33.5), 37);
        assert_eq!(utm_zone(5.0, 60.0), 32);
        assert_eq!(utm_zone(-0.1, 51.5), 30);
        assert_eq!(utm_zone(151.2, -33.9), 56);
        assert_eq!(Grid::for_origin([13.4, 52.5]).epsg(), 32633);
        assert_eq!(Grid::for_origin([151.2, -33.9]).epsg(), 32756);
    }

    #[test]
    fn known_point_and_round_trip() {
        // 13.40944 E 52.52083 N in UTM 33N, from PROJ 9 (pyproj): E 392 082.527, N 5 820 157.826.
        let g = Grid::for_origin([13.4, 52.5]);
        let e = g.from_lonlat(13.409_44, 52.520_83);
        assert!((e.x - 392_082.527).abs() < 0.005, "{e:?}");
        assert!((e.y - 5_820_157.826).abs() < 0.005, "{e:?}");
        let p = P2::new(1234.5, -876.25);
        let back = g.to_local(g.to_grid(p));
        assert!(back.dist(p) < 1e-4, "{back:?}");
        let (k, _) = g.similarity_at(P2::new(0.0, 0.0));
        // About 0.9996 + x²/(2R²) with x ≈ 107 km from the central meridian: about 0.99974.
        assert!((k - 0.999_74).abs() < 2e-5, "{k}");
    }
}
