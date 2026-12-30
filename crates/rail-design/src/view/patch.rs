//! What an editor was sent of the views before, so that a build sends it only what changed: the map
//! features that came and went, each with a number the editor keeps it by, and the members and list
//! entries of the rest of the view that are new. On a national network the whole view is 46 MB of
//! text per build, which the editor's worker cut apart and compared feature by feature and entry by
//! entry to find the few that changed (Syria v3552).

use super::cache::Feature;
use super::members::Member;
use super::{ViewParts, CHECK_LAYERS};
use std::collections::HashMap as StdMap;
use std::fmt::Write;

/// A map by fingerprint: the fingerprints are hashes already, so their first half is the key's hash.
type HashMap<K, V> = StdMap<K, V, std::hash::BuildHasherDefault<FirstHalf>>;

/// A hasher that keeps the first number it is given (see [`HashMap`]).
#[derive(Default)]
struct FirstHalf(u64);

impl std::hash::Hasher for FirstHalf {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        // Not used by the keys here; any bytes still hash.
        for b in bytes {
            self.0 = (self.0.rotate_left(8) ^ u64::from(*b)).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        }
    }
    fn write_u64(&mut self, x: u64) {
        if self.0 == 0 {
            self.0 = x;
        }
    }
    fn write_usize(&mut self, x: usize) {
        self.write_u64(x as u64);
    }
}

/// The layers whose features a part build redraws: those with a `ref` to the track, station or
/// switch drawn. Not the masts, which stand where neighbouring tracks share them: they follow when
/// the whole network is built. (The railway editor's part builds, partBuild.ts.)
pub const PART_LAYERS: [&str; 8] = [
    "tracks",
    "rails",
    "structures",
    "corridors",
    "wires",
    "markers",
    "platforms",
    "edges",
];

/// Which layers a build sends: all of them, those of the geometry (all but [`CHECK_LAYERS`]), or
/// only those.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SendLayers {
    /// Every layer.
    All,
    /// Every layer but those of the checks.
    Geometry,
    /// Only the layers of the checks.
    Checks,
}

impl SendLayers {
    /// Purpose: read the railway editor's name of the layers sent ("all", "geometry", "checks").
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "all" => Some(Self::All),
            "geometry" => Some(Self::Geometry),
            "checks" => Some(Self::Checks),
            _ => None,
        }
    }
    fn sends(self, layer: &str) -> bool {
        let check = CHECK_LAYERS.contains(&layer);
        match self {
            Self::All => true,
            Self::Geometry => !check,
            Self::Checks => check,
        }
    }
}

/// Numbers kept under one fingerprint: almost always one, kept without a list of its own.
#[derive(Default)]
struct Ids<T> {
    first: Option<T>,
    more: Vec<T>,
}

impl<T> Ids<T> {
    fn push(&mut self, x: T) {
        if self.first.is_none() {
            self.first = Some(x);
        } else {
            self.more.push(x);
        }
    }
    /// Purpose: take one: the last pushed first, the first pushed last.
    fn pop(&mut self) -> Option<T> {
        self.more.pop().or_else(|| self.first.take())
    }
    fn into_all(self) -> impl Iterator<Item = T> {
        self.first.into_iter().chain(self.more)
    }
}

/// One layer as last sent: the numbers of its features by their fingerprints, with each feature's
/// `ref` (for a part build).
#[derive(Default)]
struct SentLayer {
    ids: HashMap<(u64, u64), (Ids<u32>, Option<u64>)>,
}

/// A member of the view as last sent: its text's fingerprint, or a list's entries' fingerprints with
/// their places in the list and its length.
enum SentMember {
    Whole((u64, u64)),
    List(HashMap<(u64, u64), Ids<usize>>, usize),
}

/// What an editor was sent of the views before (see the module). One editor's worker keeps one,
/// and applies every answer in the order sent: the numbers mean nothing to another.
#[derive(Default)]
pub struct ViewSent {
    layers: StdMap<&'static str, SentLayer>,
    next_id: u32,
    members: StdMap<&'static str, SentMember>,
}

/// Purpose: the `ref` of a feature's JSON text, as the railway editor reads it: the number after its
/// last `"ref":` (its properties come after its geometry); None without one.
fn ref_of(text: &str) -> Option<u64> {
    let at = text.rfind("\"ref\":")? + 6;
    let digits: &str = &text[at..];
    let end = digits
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(digits.len());
    digits[..end].parse().ok()
}

/// What changed in one layer: the numbers of the features gone, and the new features with their numbers.
struct LayerChange {
    remove: Vec<u32>,
    add: Vec<(u32, std::rc::Rc<str>)>,
}

impl LayerChange {
    /// Purpose: the change as the railway editor reads it: the layer's name, the numbers gone and
    /// those new (comma-separated), and the new features' JSON text, one per line.
    fn write(&self, layer: &str, out: &mut Vec<String>) {
        let mut remove = String::with_capacity(self.remove.len() * 7);
        for (i, id) in self.remove.iter().enumerate() {
            if i > 0 {
                remove.push(',');
            }
            let _ = write!(remove, "{id}");
        }
        let mut ids = String::with_capacity(self.add.len() * 7);
        let mut text = String::with_capacity(self.add.iter().map(|a| a.1.len() + 1).sum());
        for (i, (id, f)) in self.add.iter().enumerate() {
            if i > 0 {
                ids.push(',');
                text.push('\n');
            }
            let _ = write!(ids, "{id}");
            text.push_str(f);
        }
        out.extend([layer.to_string(), remove, ids, text]);
    }
}

impl ViewSent {
    fn new_id(&mut self) -> u32 {
        self.next_id = self.next_id.wrapping_add(1);
        self.next_id
    }

    /// Purpose: what changed in a layer since it was last sent; a feature with the same text as one
    /// sent keeps that one's number (one of several equal features takes any of their numbers).
    /// Side effects: remembers the layer as sent now.
    fn diff_layer(&mut self, layer: &'static str, features: &[Feature]) -> Option<LayerChange> {
        let mut before = self.layers.remove(layer).unwrap_or_default();
        let mut now = SentLayer::default();
        now.ids.reserve(features.len());
        let mut add = Vec::new();
        for f in features {
            let (kept, r) = match before.ids.get_mut(&f.fp) {
                Some(e) => (e.0.pop(), Some(e.1)),
                None => (None, None),
            };
            let id = match kept {
                Some(id) => id,
                None => {
                    let id = self.new_id();
                    add.push((id, f.text.clone()));
                    id
                }
            };
            now.ids
                .entry(f.fp)
                .or_insert_with(|| (Ids::default(), r.unwrap_or_else(|| ref_of(&f.text))))
                .0
                .push(id);
        }
        let remove: Vec<u32> = before
            .ids
            .into_values()
            .flat_map(|e| e.0.into_all())
            .collect();
        self.layers.insert(layer, now);
        (!add.is_empty() || !remove.is_empty()).then_some(LayerChange { remove, add })
    }

    /// Purpose: what changed in a layer when only the features of some elements were built again (a
    /// part build): those of `refs` sent before go, the part's own come; every other feature stays.
    /// Side effects: remembers the layer with these features replaced.
    fn replace_layer(
        &mut self,
        layer: &'static str,
        refs: &[u64],
        features: &[Feature],
    ) -> Option<LayerChange> {
        let mut sent = self.layers.remove(layer).unwrap_or_default();
        // The features of these refs sent before, with their numbers.
        let mut gone: HashMap<(u64, u64), Ids<u32>> = HashMap::default();
        sent.ids.retain(|fp, (ids, r)| {
            if r.is_some_and(|r| refs.contains(&r)) {
                gone.insert(*fp, std::mem::take(ids));
                false
            } else {
                true
            }
        });
        let mut add = Vec::new();
        for f in features {
            let r = ref_of(&f.text);
            if !r.is_some_and(|r| refs.contains(&r)) {
                continue;
            }
            let id = match gone.get_mut(&f.fp).and_then(Ids::pop) {
                Some(id) => id,
                None => {
                    let id = self.new_id();
                    add.push((id, f.text.clone()));
                    id
                }
            };
            sent.ids
                .entry(f.fp)
                .or_insert_with(|| (Ids::default(), r))
                .0
                .push(id);
        }
        let remove: Vec<u32> = gone.into_values().flat_map(Ids::into_all).collect();
        self.layers.insert(layer, sent);
        (!add.is_empty() || !remove.is_empty()).then_some(LayerChange { remove, add })
    }

    /// Purpose: the rest of the view as the railway editor reads it after the build before: a JSON
    /// array with each member as `[key, 0]` (the same as before), `[key, 1, value]` (new) or, for a
    /// list, `[key, 2, places, entries]`: for each entry its place in the list before, or -1 for the
    /// next of `entries`, the new ones.
    /// Side effects: remembers the members as sent now.
    fn rest(&mut self, members: &[(&'static str, Member)]) -> String {
        let mut out = String::from("[");
        let mut sent: StdMap<&'static str, SentMember> = StdMap::new();
        for (i, (key, m)) in members.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push('[');
            out.push_str(&serde_json::Value::String(key.to_string()).to_string());
            match m {
                Member::Whole(text) => {
                    let fp = super::cache::text_fingerprint(text);
                    if matches!(self.members.get(key), Some(SentMember::Whole(f)) if *f == fp) {
                        out.push_str(",0");
                    } else {
                        out.push_str(",1,");
                        out.push_str(text);
                    }
                    sent.insert(key, SentMember::Whole(fp));
                }
                Member::List(entries) => {
                    let (mut before, before_len, was_list) = match self.members.remove(key) {
                        Some(SentMember::List(b, n)) => (b, n, true),
                        _ => (HashMap::default(), 0, false),
                    };
                    // Each place taken once, in the order of the list before.
                    for places in before.values_mut() {
                        places.more.reverse();
                        if let Some(f) = places.first.take() {
                            places.more.push(f);
                        }
                    }
                    let mut now: HashMap<(u64, u64), Ids<usize>> = HashMap::default();
                    now.reserve(entries.len());
                    let mut places = String::from("[");
                    let mut new = String::from("[");
                    // Whether every entry is where it was: the list is then the same as before.
                    let mut same = was_list && before_len == entries.len();
                    for (j, e) in entries.iter().enumerate() {
                        if j > 0 {
                            places.push(',');
                        }
                        match before.get_mut(&e.fp).and_then(Ids::pop) {
                            Some(k) => {
                                same &= k == j;
                                let _ = write!(places, "{k}");
                            }
                            None => {
                                same = false;
                                places.push_str("-1");
                                if new.len() > 1 {
                                    new.push(',');
                                }
                                new.push_str(&e.text);
                            }
                        }
                        now.entry(e.fp).or_default().push(j);
                    }
                    places.push(']');
                    new.push(']');
                    if same {
                        out.push_str(",0");
                    } else {
                        out.push_str(",2,");
                        out.push_str(&places);
                        out.push(',');
                        out.push_str(&new);
                    }
                    sent.insert(key, SentMember::List(now, entries.len()));
                }
            }
            out.push(']');
        }
        out.push(']');
        self.members = sent;
        out
    }

    /// Purpose: what an editor needs of a build after the views it was sent before.
    /// Inputs: the view in parts, and which of its layers to send.
    /// Output: the rest of the view (see [`ViewSent::rest`]), then for each layer that changed its
    /// name, the numbers of the features gone and of those new (comma-separated), and the new
    /// features' JSON text, one per line.
    /// Side effects: remembers what was sent.
    pub fn build(&mut self, v: &ViewParts, send: SendLayers) -> Vec<String> {
        let mut out = vec![self.rest(&v.members)];
        for (layer, features) in &v.layers {
            if !send.sends(layer) {
                continue;
            }
            if let Some(c) = self.diff_layer(layer, features) {
                c.write(layer, &mut out);
            }
        }
        out
    }

    /// Purpose: what an editor needs of a part build (the tracks an edit moves, see
    /// [`ViewSent::replace_layer`]): only the features of `refs` in the layers of [`PART_LAYERS`].
    /// Output: for each layer that changed, as [`ViewSent::build`] gives it, without the rest of the view.
    /// Side effects: remembers what was sent; the rest of the view stays as sent before.
    pub fn part(&mut self, v: &ViewParts, refs: &[u64]) -> Vec<String> {
        let mut out = Vec::new();
        for (layer, features) in &v.layers {
            if !PART_LAYERS.contains(layer) {
                continue;
            }
            if let Some(c) = self.replace_layer(layer, refs, features) {
                c.write(layer, &mut out);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_ref_is_read_as_the_editor_reads_it() {
        assert_eq!(ref_of(r#"{"properties":{"ref":12,"z":2}}"#), Some(12));
        assert_eq!(ref_of(r#"{"properties":{"kind":"x"}}"#), None);
        assert_eq!(ref_of(r#"{"ref":1,"properties":{"ref":345}}"#), Some(345));
    }
}
