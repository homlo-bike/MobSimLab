//! The map grids a LandXML file may be in (#291): UTM on WGS 84 and the national grids railway
//! designs are commonly drawn in, by their EPSG codes. Each is a projection on an ellipsoid and, for
//! the older datums, the 7-parameter Helmert shift to WGS 84 that PROJ uses for it (`+towgs84`,
//! position vector convention). Accuracy: millimetres for the projections; the datum shifts are good
//! to about a metre, as in PROJ without its grid files.
//!
//! Supported:
//! - WGS 84 / UTM (EPSG 32601–32660, 32701–32760); ETRS89 / UTM (25828–25838, also 4647 and 5650
//!   with the zone number in front of the easting); RDN2008 / UTM (6707–6709); GDA94 and GDA2020 /
//!   MGA (28348–28358, 7846–7859); ETRS-TM35FIN (3067); SWEREF99 TM (3006); Poland CS92 (2180);
//!   Greek Grid (2100);
//! - DHDN / 3-degree Gauss-Krüger zones 2 to 5 (31466–31469); MGI / Austria GK West, Central, East
//!   (31254–31256); Monte Mario / Italy zones 1 and 2 (3003, 3004);
//! - OSGB36 / British National Grid (27700);
//! - RGF93 / Lambert-93 (2154); Belgian Lambert 72 (31370) and 2008 (3812);
//! - Amersfoort / RD New (28992);
//! - CH1903+ / LV95 (2056) and CH1903 / LV03 (21781).

use std::f64::consts::{FRAC_PI_2, FRAC_PI_4};

/// An ellipsoid: semi-major axis, m, and flattening.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Ellipsoid {
    a: f64,
    f: f64,
}

impl Ellipsoid {
    fn e2(&self) -> f64 {
        self.f * (2.0 - self.f)
    }
    fn e(&self) -> f64 {
        self.e2().sqrt()
    }
}

const WGS84: Ellipsoid = Ellipsoid {
    a: 6_378_137.0,
    f: 1.0 / 298.257_223_563,
};
const GRS80: Ellipsoid = Ellipsoid {
    a: 6_378_137.0,
    f: 1.0 / 298.257_222_101,
};
const BESSEL: Ellipsoid = Ellipsoid {
    a: 6_377_397.155,
    f: 1.0 / 299.152_812_8,
};
const AIRY: Ellipsoid = Ellipsoid {
    a: 6_377_563.396,
    f: 1.0 / 299.324_964_6,
};
const INTL: Ellipsoid = Ellipsoid {
    a: 6_378_388.0,
    f: 1.0 / 297.0,
};

/// A projection's formulas and parameters (angles in degrees).
#[derive(Debug, Clone, Copy, PartialEq)]
enum Projection {
    /// Transverse Mercator (EPSG 9807).
    Tm { lat0: f64, lon0: f64, k0: f64 },
    /// Lambert conic conformal with two standard parallels (EPSG 9802).
    Lcc2 {
        lat1: f64,
        lat2: f64,
        lat0: f64,
        lon0: f64,
    },
    /// Oblique stereographic (EPSG 9809).
    Sterea { lat0: f64, lon0: f64, k0: f64 },
    /// Swiss oblique Mercator (EPSG 9815, swisstopo's formulas).
    Somerc { lat0: f64, lon0: f64 },
}

/// A map grid: the projection on its ellipsoid, the false origin and the shift of its datum to WGS 84.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MapGrid {
    /// EPSG code.
    pub epsg: u32,
    ell: Ellipsoid,
    proj: Projection,
    fe: f64,
    fn_: f64,
    /// tx, ty, tz (m), rx, ry, rz (arc seconds), scale (ppm); None: the same as WGS 84.
    towgs84: Option<[f64; 7]>,
}

const DHDN: [f64; 7] = [598.1, 73.7, 418.2, 0.202, 0.045, -2.455, 6.7];
const OSGB36: [f64; 7] = [446.448, -125.157, 542.06, 0.15, 0.247, 0.842, -20.489];
const MGI: [f64; 7] = [577.326, 90.129, 463.919, 5.137, 1.474, 5.297, 2.4232];
const MONTE_MARIO: [f64; 7] = [-104.1, -49.1, -9.9, 0.971, -2.917, 0.714, -11.68];
const BD72: [f64; 7] = [
    -106.8686, 52.2978, -103.7239, 0.3366, -0.457, 1.8422, -1.2747,
];
const AMERSFOORT: [f64; 7] = [
    565.417, 50.3319, 465.552, -0.398957, 0.343988, -1.8774, 4.0725,
];
const CH1903: [f64; 7] = [674.374, 15.056, 405.346, 0.0, 0.0, 0.0, 0.0];
const GGRS87: [f64; 7] = [-199.87, 74.79, 246.62, 0.0, 0.0, 0.0, 0.0];

impl MapGrid {
    /// Purpose: the grid of an EPSG code, or None when it is not one of the supported grids.
    pub fn from_epsg(code: u32) -> Option<MapGrid> {
        let tm = |lat0: f64, lon0: f64, k0: f64| Projection::Tm { lat0, lon0, k0 };
        let utm = |zone: u32| tm(0.0, -183.0 + 6.0 * zone as f64, 0.9996);
        let g = |ell, proj, fe, fn_, towgs84| MapGrid {
            epsg: code,
            ell,
            proj,
            fe,
            fn_,
            towgs84,
        };
        Some(match code {
            32601..=32660 => g(WGS84, utm(code - 32600), 500_000.0, 0.0, None),
            32701..=32760 => g(WGS84, utm(code - 32700), 500_000.0, 10_000_000.0, None),
            25828..=25838 => g(GRS80, utm(code - 25800), 500_000.0, 0.0, None),
            4647 => g(GRS80, utm(32), 32_500_000.0, 0.0, None),
            5650 => g(GRS80, utm(33), 33_500_000.0, 0.0, None),
            6707..=6709 => g(GRS80, utm(code - 6707 + 32), 500_000.0, 0.0, None),
            28348..=28358 => g(GRS80, utm(code - 28300), 500_000.0, 10_000_000.0, None),
            7846..=7859 => g(GRS80, utm(code - 7800), 500_000.0, 10_000_000.0, None),
            3067 => g(GRS80, utm(35), 500_000.0, 0.0, None),
            3006 => g(GRS80, tm(0.0, 15.0, 0.9996), 500_000.0, 0.0, None),
            2180 => g(GRS80, tm(0.0, 19.0, 0.9993), 500_000.0, -5_300_000.0, None),
            2100 => g(GRS80, tm(0.0, 24.0, 0.9996), 500_000.0, 0.0, Some(GGRS87)),
            31466..=31469 => {
                let zone = (code - 31464) as f64;
                g(
                    BESSEL,
                    tm(0.0, 3.0 * zone, 1.0),
                    zone * 1e6 + 500_000.0,
                    0.0,
                    Some(DHDN),
                )
            }
            31254..=31256 => {
                let lon0 = 10.0 + 1.0 / 3.0 + 3.0 * (code - 31254) as f64;
                g(BESSEL, tm(0.0, lon0, 1.0), 0.0, -5_000_000.0, Some(MGI))
            }
            3003 => g(
                INTL,
                tm(0.0, 9.0, 0.9996),
                1_500_000.0,
                0.0,
                Some(MONTE_MARIO),
            ),
            3004 => g(
                INTL,
                tm(0.0, 15.0, 0.9996),
                2_520_000.0,
                0.0,
                Some(MONTE_MARIO),
            ),
            27700 => g(
                AIRY,
                tm(49.0, -2.0, 0.999_601_271_7),
                400_000.0,
                -100_000.0,
                Some(OSGB36),
            ),
            2154 => g(
                GRS80,
                Projection::Lcc2 {
                    lat1: 49.0,
                    lat2: 44.0,
                    lat0: 46.5,
                    lon0: 3.0,
                },
                700_000.0,
                6_600_000.0,
                None,
            ),
            3812 => g(
                GRS80,
                Projection::Lcc2 {
                    lat1: 49.833_333_333_333_33,
                    lat2: 51.166_666_666_666_67,
                    lat0: 50.797_815,
                    lon0: 4.359_215_833_333_333,
                },
                649_328.0,
                665_262.0,
                None,
            ),
            31370 => g(
                INTL,
                Projection::Lcc2 {
                    lat1: 51.166_667_233_333_33,
                    lat2: 49.833_333_9,
                    lat0: 90.0,
                    lon0: 4.367_486_666_666_666,
                },
                150_000.013,
                5_400_088.438,
                Some(BD72),
            ),
            28992 => g(
                BESSEL,
                Projection::Sterea {
                    lat0: 52.156_160_555_555_55,
                    lon0: 5.387_638_888_888_89,
                    k0: 0.999_907_9,
                },
                155_000.0,
                463_000.0,
                Some(AMERSFOORT),
            ),
            2056 | 21781 => g(
                BESSEL,
                Projection::Somerc {
                    lat0: 46.952_405_555_555_6,
                    lon0: 7.439_583_333_333_33,
                },
                if code == 2056 { 2_600_000.0 } else { 600_000.0 },
                if code == 2056 { 1_200_000.0 } else { 200_000.0 },
                Some(CH1903),
            ),
            _ => return None,
        })
    }

    /// Purpose: grid easting and northing, m, to `[lon, lat]` on WGS 84, degrees.
    pub fn to_lonlat(&self, e: f64, n: f64) -> [f64; 2] {
        let (lon, lat) = self.inverse(e - self.fe, n - self.fn_);
        match self.towgs84 {
            None => [lon.to_degrees(), lat.to_degrees()],
            Some(p) => {
                let (lon, lat) = shift(self.ell, WGS84, lon, lat, &p, 1.0);
                [lon.to_degrees(), lat.to_degrees()]
            }
        }
    }

    /// Purpose: `[lon, lat]` on WGS 84, degrees, to grid easting and northing, m.
    pub fn to_grid(&self, lonlat: [f64; 2]) -> [f64; 2] {
        let (lon, lat) = (lonlat[0].to_radians(), lonlat[1].to_radians());
        let (lon, lat) = match self.towgs84 {
            None => (lon, lat),
            Some(p) => shift(WGS84, self.ell, lon, lat, &p, -1.0),
        };
        let (x, y) = self.forward(lon, lat);
        [x + self.fe, y + self.fn_]
    }

    fn forward(&self, lon: f64, lat: f64) -> (f64, f64) {
        match self.proj {
            Projection::Tm { lat0, lon0, k0 } => tm_forward(self.ell, lat0, lon0, k0, lon, lat),
            Projection::Lcc2 {
                lat1,
                lat2,
                lat0,
                lon0,
            } => Lcc::new(self.ell, lat1, lat2, lat0, lon0).forward(lon, lat),
            Projection::Sterea { lat0, lon0, k0 } => {
                Sterea::new(self.ell, lat0, lon0, k0).forward(lon, lat)
            }
            Projection::Somerc { lat0, lon0 } => {
                Somerc::new(self.ell, lat0, lon0).forward(lon, lat)
            }
        }
    }

    fn inverse(&self, x: f64, y: f64) -> (f64, f64) {
        match self.proj {
            Projection::Tm { lat0, lon0, k0 } => tm_inverse(self.ell, lat0, lon0, k0, x, y),
            Projection::Lcc2 {
                lat1,
                lat2,
                lat0,
                lon0,
            } => Lcc::new(self.ell, lat1, lat2, lat0, lon0).inverse(x, y),
            Projection::Sterea { lat0, lon0, k0 } => {
                Sterea::new(self.ell, lat0, lon0, k0).inverse(x, y)
            }
            Projection::Somerc { lat0, lon0 } => Somerc::new(self.ell, lat0, lon0).inverse(x, y),
        }
    }
}

/// Purpose: move a position from one datum to another with a Helmert shift (`dir` 1: the parameters
/// as given, from `from` to WGS 84; -1: back, with the parameters negated). Heights are taken as 0.
fn shift(from: Ellipsoid, to: Ellipsoid, lon: f64, lat: f64, p: &[f64; 7], dir: f64) -> (f64, f64) {
    let [x, y, z] = to_ecef(from, lon, lat);
    let sec = (1.0f64 / 3600.0).to_radians();
    let (tx, ty, tz) = (dir * p[0], dir * p[1], dir * p[2]);
    let (rx, ry, rz) = (dir * p[3] * sec, dir * p[4] * sec, dir * p[5] * sec);
    let m = 1.0 + dir * p[6] * 1e-6;
    let xo = tx + m * (x - rz * y + ry * z);
    let yo = ty + m * (rz * x + y - rx * z);
    let zo = tz + m * (-ry * x + rx * y + z);
    from_ecef(to, xo, yo, zo)
}

fn to_ecef(el: Ellipsoid, lon: f64, lat: f64) -> [f64; 3] {
    let e2 = el.e2();
    let nu = el.a / (1.0 - e2 * lat.sin().powi(2)).sqrt();
    [
        nu * lat.cos() * lon.cos(),
        nu * lat.cos() * lon.sin(),
        nu * (1.0 - e2) * lat.sin(),
    ]
}

fn from_ecef(el: Ellipsoid, x: f64, y: f64, z: f64) -> (f64, f64) {
    let e2 = el.e2();
    let p = x.hypot(y);
    let mut lat = z.atan2(p * (1.0 - e2));
    for _ in 0..10 {
        let nu = el.a / (1.0 - e2 * lat.sin().powi(2)).sqrt();
        let h = p / lat.cos() - nu;
        lat = z.atan2(p * (1.0 - e2 * nu / (nu + h)));
    }
    (y.atan2(x), lat)
}

/// Krüger series coefficients (4th order in n), good to well under a millimetre across a zone.
struct Kruger {
    a: f64,
    alpha: [f64; 4],
    beta: [f64; 4],
    delta: [f64; 4],
    e: f64,
}

impl Kruger {
    fn new(el: Ellipsoid) -> Kruger {
        let n = el.f / (2.0 - el.f);
        let (n2, n3, n4) = (n * n, n * n * n, n * n * n * n);
        Kruger {
            a: el.a / (1.0 + n) * (1.0 + n2 / 4.0 + n4 / 64.0),
            alpha: [
                n / 2.0 - 2.0 * n2 / 3.0 + 5.0 * n3 / 16.0 + 41.0 * n4 / 180.0,
                13.0 * n2 / 48.0 - 3.0 * n3 / 5.0 + 557.0 * n4 / 1440.0,
                61.0 * n3 / 240.0 - 103.0 * n4 / 140.0,
                49561.0 * n4 / 161_280.0,
            ],
            beta: [
                n / 2.0 - 2.0 * n2 / 3.0 + 37.0 * n3 / 96.0 - n4 / 360.0,
                n2 / 48.0 + n3 / 15.0 - 437.0 * n4 / 1440.0,
                17.0 * n3 / 480.0 - 37.0 * n4 / 840.0,
                4397.0 * n4 / 161_280.0,
            ],
            delta: [
                2.0 * n - 2.0 * n2 / 3.0 - 2.0 * n3 + 116.0 * n4 / 45.0,
                7.0 * n2 / 3.0 - 8.0 * n3 / 5.0 - 227.0 * n4 / 45.0,
                56.0 * n3 / 15.0 - 136.0 * n4 / 35.0,
                4279.0 * n4 / 630.0,
            ],
            e: el.e(),
        }
    }

    /// (ξ, η) of a position, `dl` the longitude from the central meridian.
    fn xi_eta(&self, dl: f64, lat: f64) -> (f64, f64) {
        let s = lat.sin();
        let t = (s.atanh() - self.e * (self.e * s).atanh()).sinh();
        let xi1 = t.atan2(dl.cos());
        let eta1 = (dl.sin() / (1.0 + t * t).sqrt()).atanh();
        let mut xi = xi1;
        let mut eta = eta1;
        for (j, a) in self.alpha.iter().enumerate() {
            let k = 2.0 * (j + 1) as f64;
            xi += a * (k * xi1).sin() * (k * eta1).cosh();
            eta += a * (k * xi1).cos() * (k * eta1).sinh();
        }
        (xi, eta)
    }
}

fn tm_forward(el: Ellipsoid, lat0: f64, lon0: f64, k0: f64, lon: f64, lat: f64) -> (f64, f64) {
    let kr = Kruger::new(el);
    let (xi0, _) = kr.xi_eta(0.0, lat0.to_radians());
    let (xi, eta) = kr.xi_eta(lon - lon0.to_radians(), lat);
    (k0 * kr.a * eta, k0 * kr.a * (xi - xi0))
}

fn tm_inverse(el: Ellipsoid, lat0: f64, lon0: f64, k0: f64, x: f64, y: f64) -> (f64, f64) {
    let kr = Kruger::new(el);
    let (xi0, _) = kr.xi_eta(0.0, lat0.to_radians());
    let xi = y / (k0 * kr.a) + xi0;
    let eta = x / (k0 * kr.a);
    let mut xi1 = xi;
    let mut eta1 = eta;
    for (j, b) in kr.beta.iter().enumerate() {
        let k = 2.0 * (j + 1) as f64;
        xi1 -= b * (k * xi).sin() * (k * eta).cosh();
        eta1 -= b * (k * xi).cos() * (k * eta).sinh();
    }
    let chi = (xi1.sin() / eta1.cosh()).asin();
    let mut lat = chi;
    for (j, d) in kr.delta.iter().enumerate() {
        lat += d * (2.0 * (j + 1) as f64 * chi).sin();
    }
    (lon0.to_radians() + eta1.sinh().atan2(xi1.cos()), lat)
}

/// Lambert conic conformal, two standard parallels (EPSG guidance note 7-2, 1.3.1.1).
struct Lcc {
    e: f64,
    n: f64,
    af: f64,
    rf: f64,
    lon0: f64,
}

impl Lcc {
    fn new(el: Ellipsoid, lat1: f64, lat2: f64, lat0: f64, lon0: f64) -> Lcc {
        let e = el.e();
        let m = |p: f64| p.cos() / (1.0 - e * e * p.sin().powi(2)).sqrt();
        let (p1, p2, p0) = (lat1.to_radians(), lat2.to_radians(), lat0.to_radians());
        let n = (m(p1).ln() - m(p2).ln()) / (lcc_t(e, p1).ln() - lcc_t(e, p2).ln());
        let f = m(p1) / (n * lcc_t(e, p1).powf(n));
        let af = el.a * f;
        Lcc {
            e,
            n,
            af,
            rf: af * lcc_t(e, p0).powf(n),
            lon0: lon0.to_radians(),
        }
    }
    fn forward(&self, lon: f64, lat: f64) -> (f64, f64) {
        let r = self.af * lcc_t(self.e, lat).powf(self.n);
        let th = self.n * (lon - self.lon0);
        (r * th.sin(), self.rf - r * th.cos())
    }
    fn inverse(&self, x: f64, y: f64) -> (f64, f64) {
        let dy = self.rf - y;
        let r = self.n.signum() * x.hypot(dy);
        let th = (self.n.signum() * x).atan2(self.n.signum() * dy);
        let t = (r / self.af).powf(1.0 / self.n);
        let e = self.e;
        let mut lat = FRAC_PI_2 - 2.0 * t.atan();
        for _ in 0..15 {
            let es = e * lat.sin();
            lat = FRAC_PI_2 - 2.0 * (t * ((1.0 - es) / (1.0 + es)).powf(e / 2.0)).atan();
        }
        (th / self.n + self.lon0, lat)
    }
}

fn lcc_t(e: f64, p: f64) -> f64 {
    let es = e * p.sin();
    (FRAC_PI_4 - p / 2.0).tan() / ((1.0 - es) / (1.0 + es)).powf(e / 2.0)
}

/// Oblique stereographic (EPSG guidance note 7-2, 1.3.7.1): a double projection through the
/// conformal sphere.
struct Sterea {
    e: f64,
    r2k: f64,
    n: f64,
    c: f64,
    chi0: f64,
    lon0: f64,
}

impl Sterea {
    fn new(el: Ellipsoid, lat0: f64, lon0: f64, k0: f64) -> Sterea {
        let (e, e2) = (el.e(), el.e2());
        let p0 = lat0.to_radians();
        let s0 = p0.sin();
        let rho = el.a * (1.0 - e2) / (1.0 - e2 * s0 * s0).powf(1.5);
        let nu = el.a / (1.0 - e2 * s0 * s0).sqrt();
        let r = (rho * nu).sqrt();
        let n = (1.0 + e2 * p0.cos().powi(4) / (1.0 - e2)).sqrt();
        let s1 = (1.0 + s0) / (1.0 - s0);
        let s2 = (1.0 - e * s0) / (1.0 + e * s0);
        let w1 = (s1 * s2.powf(e)).powf(n);
        let sin_chi = (w1 - 1.0) / (w1 + 1.0);
        let c = (n + s0) * (1.0 - sin_chi) / ((n - s0) * (1.0 + sin_chi));
        let w2 = c * w1;
        Sterea {
            e,
            r2k: 2.0 * r * k0,
            n,
            c,
            chi0: ((w2 - 1.0) / (w2 + 1.0)).asin(),
            lon0: lon0.to_radians(),
        }
    }
    fn forward(&self, lon: f64, lat: f64) -> (f64, f64) {
        let e = self.e;
        let dl = self.n * (lon - self.lon0);
        let s = lat.sin();
        let sa = (1.0 + s) / (1.0 - s);
        let sb = (1.0 - e * s) / (1.0 + e * s);
        let w = self.c * (sa * sb.powf(e)).powf(self.n);
        let chi = ((w - 1.0) / (w + 1.0)).asin();
        let b = 1.0 + chi.sin() * self.chi0.sin() + chi.cos() * self.chi0.cos() * dl.cos();
        (
            self.r2k * chi.cos() * dl.sin() / b,
            self.r2k * (chi.sin() * self.chi0.cos() - chi.cos() * self.chi0.sin() * dl.cos()) / b,
        )
    }
    fn inverse(&self, x: f64, y: f64) -> (f64, f64) {
        let e = self.e;
        let g = self.r2k * (FRAC_PI_4 - self.chi0 / 2.0).tan();
        let h = 2.0 * self.r2k * self.chi0.tan() + g;
        let i = (x / (h + y)).atan();
        let j = (x / (g - y)).atan() - i;
        let chi = self.chi0 + 2.0 * ((y - x * (j / 2.0).tan()) / self.r2k).atan();
        let dl = j + 2.0 * i;
        let lon = dl / self.n + self.lon0;
        let psi = 0.5 * ((1.0 + chi.sin()) / (self.c * (1.0 - chi.sin()))).ln() / self.n;
        let mut lat = 2.0 * psi.exp().atan() - FRAC_PI_2;
        for _ in 0..15 {
            let es = e * lat.sin();
            let psi_i =
                ((lat / 2.0 + FRAC_PI_4).tan() * ((1.0 - es) / (1.0 + es)).powf(e / 2.0)).ln();
            lat -= (psi_i - psi) * lat.cos() * (1.0 - es * es) / (1.0 - e * e);
        }
        (lon, lat)
    }
}

/// Swiss oblique Mercator (swisstopo, "Formulas and constants for the calculation of the Swiss
/// conformal cylindrical projection", rigorous formulas).
struct Somerc {
    e: f64,
    alpha: f64,
    b0: f64,
    k: f64,
    r: f64,
    lon0: f64,
}

impl Somerc {
    fn new(el: Ellipsoid, lat0: f64, lon0: f64) -> Somerc {
        let (e, e2) = (el.e(), el.e2());
        let p0 = lat0.to_radians();
        let alpha = (1.0 + e2 / (1.0 - e2) * p0.cos().powi(4)).sqrt();
        let b0 = (p0.sin() / alpha).asin();
        let k = (FRAC_PI_4 + b0 / 2.0).tan().ln() - alpha * (FRAC_PI_4 + p0 / 2.0).tan().ln()
            + alpha * e / 2.0 * ((1.0 + e * p0.sin()) / (1.0 - e * p0.sin())).ln();
        Somerc {
            e,
            alpha,
            b0,
            k,
            r: el.a * (1.0 - e2).sqrt() / (1.0 - e2 * p0.sin().powi(2)),
            lon0: lon0.to_radians(),
        }
    }
    fn forward(&self, lon: f64, lat: f64) -> (f64, f64) {
        let (e, a) = (self.e, self.alpha);
        let s = a * (FRAC_PI_4 + lat / 2.0).tan().ln()
            - a * e / 2.0 * ((1.0 + e * lat.sin()) / (1.0 - e * lat.sin())).ln()
            + self.k;
        let b = 2.0 * (s.exp().atan() - FRAC_PI_4);
        let l = a * (lon - self.lon0);
        let l1 = l
            .sin()
            .atan2(self.b0.sin() * b.tan() + self.b0.cos() * l.cos());
        let b1 = (self.b0.cos() * b.sin() - self.b0.sin() * b.cos() * l.cos()).asin();
        (
            self.r * l1,
            self.r / 2.0 * ((1.0 + b1.sin()) / (1.0 - b1.sin())).ln(),
        )
    }
    fn inverse(&self, x: f64, y: f64) -> (f64, f64) {
        let (e, a) = (self.e, self.alpha);
        let l1 = x / self.r;
        let b1 = 2.0 * ((y / self.r).exp().atan() - FRAC_PI_4);
        let b = (self.b0.cos() * b1.sin() + self.b0.sin() * b1.cos() * l1.cos()).asin();
        let l = l1
            .sin()
            .atan2(self.b0.cos() * l1.cos() - self.b0.sin() * b1.tan());
        let lon = self.lon0 + l / a;
        let base = ((FRAC_PI_4 + b / 2.0).tan().ln() - self.k) / a;
        let mut lat = 2.0 * base.exp().atan() - FRAC_PI_2;
        for _ in 0..15 {
            let s = base + e * (FRAC_PI_4 + (e * lat.sin()).asin() / 2.0).tan().ln();
            lat = 2.0 * s.exp().atan() - FRAC_PI_2;
        }
        (lon, lat)
    }
}

#[cfg(test)]
mod tests {
    use super::MapGrid;

    /// (EPSG, lon, lat, easting, northing) from PROJ 9 with the same parameters (`+towgs84`).
    const REF: &[(u32, f64, f64, f64, f64)] = &[
        (32633, 13.40944, 52.52083, 392082.5274, 5820157.8261),
        (32756, 151.2093, -33.8688, 334368.6336, 6250948.3454),
        (25832, 9.18, 48.78, 513223.5394, 5403015.5180),
        (4647, 8.68, 50.11, 32477118.9256, 5550910.1484),
        (7856, 151.2093, -33.8688, 334368.6336, 6250948.3455),
        (3006, 18.07, 59.33, 674647.8821, 6580824.5756),
        (2180, 21.01, 52.23, 637231.0903, 486786.3937),
        (2100, 23.73, 37.98, 476138.5858, 4203342.4397),
        (31468, 11.58, 48.14, 4468849.9826, 5333637.5343),
        (31467, 8.68, 50.11, 3477184.1689, 5552691.2855),
        (31255, 13.04, 47.8, -21917.7622, 295754.0159),
        (3003, 9.19, 45.46, 1514882.5916, 5034090.1990),
        (27700, -0.1276, 51.5072, 530043.1950, 180358.2086),
        (2154, 2.3522, 48.8566, 652469.0227, 6862035.2594),
        (3812, 4.3517, 50.8503, 648798.7360, 671100.4141),
        (31370, 4.3517, 50.8503, 148799.1702, 171100.1548),
        (28992, 4.9041, 52.3676, 122096.8092, 486744.8612),
        (2056, 8.5417, 47.3769, 2683303.8937, 1247925.6279),
        (21781, 6.1432, 46.2044, 500016.0161, 117821.0697),
    ];

    #[test]
    fn grids_agree_with_proj_both_ways() {
        for &(code, lon, lat, e, n) in REF {
            let g = MapGrid::from_epsg(code).unwrap();
            let [x, y] = g.to_grid([lon, lat]);
            // The datum shift back is the negated one, which PROJ inverts exactly: up to a centimetre off.
            assert!(
                (x - e).abs() < 0.02 && (y - n).abs() < 0.02,
                "{code}: {x} {y} vs {e} {n}"
            );
            let [lo, la] = g.to_lonlat(e, n);
            let dx = (lo - lon) * 111_320.0 * lat.to_radians().cos();
            let dy = (la - lat) * 110_600.0;
            assert!(dx.abs() < 0.002 && dy.abs() < 0.002, "{code}: {dx} {dy} m");
        }
        assert!(MapGrid::from_epsg(4326).is_none());
    }
}
