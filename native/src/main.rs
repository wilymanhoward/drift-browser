//! Bounded Chromium bookmark projection. Only stdin and stdout are used.
//! Chromium often writes children before the folder name, so keep compact
//! candidates and parent indices until validation completes, not a JSON tree.
use serde::de::{self, DeserializeSeed, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use std::fmt;
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::process::ExitCode;

const MAX_BYTES: u64 = 20 * 1024 * 1024;
const MAX_NODES: usize = 50_000;
const MAX_DEPTH: usize = 32;

fn prefix(s: &str, max: usize) -> &str {
    let mut units = 0;
    for (at, ch) in s.char_indices() {
        units += ch.len_utf16();
        if units > max {
            return &s[..at];
        }
    }
    s
}

fn label(name: &str) -> &str {
    name.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

#[derive(Deserialize)]
struct Document {
    roots: Index,
}

#[derive(Default)]
struct Index {
    visited: usize,
    folders: Vec<(Option<usize>, String)>,
    candidates: Vec<Candidate>,
}

struct Candidate {
    parent: Option<usize>,
    url: String,
    title: String,
    date_added: String,
}

#[derive(Serialize)]
struct Row<'a> {
    url: &'a str,
    title: &'a str,
    folder: &'a str,
    date_added: &'a str,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Date {
    Text(String),
    Number(u64),
}

struct Roots;
impl<'de> Deserialize<'de> for Index {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_map(Roots)
    }
}
impl<'de> Visitor<'de> for Roots {
    type Value = Index;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a map of Chromium bookmark roots")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Index, A::Error> {
        let mut index = Index::default();
        while map.next_key::<IgnoredAny>()?.is_some() {
            map.next_value_seed(Walk {
                index: &mut index,
                parent: None,
                depth: 0,
                children: false,
            })?;
        }
        Ok(index)
    }
}

struct Walk<'a> {
    index: &'a mut Index,
    parent: Option<usize>,
    depth: usize,
    children: bool,
}

impl<'de> DeserializeSeed<'de> for Walk<'_> {
    type Value = ();
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<(), D::Error> {
        if self.index.visited >= MAX_NODES {
            return IgnoredAny::deserialize(d).map(drop);
        }
        if self.children {
            return d.deserialize_seq(self);
        }
        self.index.visited += 1;
        if self.depth > MAX_DEPTH {
            return IgnoredAny::deserialize(d).map(drop);
        }
        d.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for Walk<'_> {
    type Value = ();
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a Chromium node or child list")
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<(), A::Error> {
        while seq
            .next_element_seed(Walk {
                index: self.index,
                parent: self.parent,
                depth: self.depth,
                children: false,
            })?
            .is_some()
        {}
        Ok(())
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<(), A::Error> {
        let mut name = String::new();
        let mut url = None;
        let mut is_url = false;
        let mut date_added = String::new();
        let mut folder = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "type" => is_url = map.next_value::<String>()? == "url",
                "name" => name = map.next_value()?,
                "url" => url = Some(map.next_value::<String>()?),
                "date_added" => {
                    date_added = match map.next_value::<Date>()? {
                        Date::Text(text) if text.len() <= 64 => text,
                        Date::Text(_) => String::new(),
                        Date::Number(n) => n.to_string(),
                    }
                }
                "children" => {
                    if folder.is_some() {
                        return Err(de::Error::duplicate_field("children"));
                    }
                    let id = self.index.folders.len();
                    self.index.folders.push((self.parent, String::new()));
                    folder = Some(id);
                    map.next_value_seed(Walk {
                        index: self.index,
                        parent: Some(id),
                        depth: self.depth + 1,
                        children: true,
                    })?;
                }
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        let name = label(&name);
        if let Some(id) = folder {
            if is_url {
                return Err(de::Error::custom("URL cannot contain children"));
            }
            self.index.folders[id].1 = if name.is_empty() {
                "Bookmarks"
            } else {
                prefix(name, 80)
            }
            .into();
        } else if is_url {
            if let Some(url) = url.filter(|u| u.encode_utf16().count() <= 8192) {
                self.index.candidates.push(Candidate {
                    parent: self.parent,
                    url,
                    title: prefix(name, 1024).into(),
                    date_added,
                });
            }
        }
        Ok(())
    }
}

fn project(input: impl Read, mut out: impl Write) -> io::Result<()> {
    let mut input = BufReader::new(input).take(MAX_BYTES + 1);
    let Document { roots } = serde_json::from_reader(&mut input)?;
    if input.limit() == 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "input exceeds 20 MiB",
        ));
    }
    let mut names = Vec::with_capacity(MAX_DEPTH);
    for entry in roots.candidates {
        names.clear();
        let mut parent = entry.parent;
        while let Some(id) = parent {
            let (next, label) = &roots.folders[id];
            names.push(label.as_str());
            parent = *next;
        }
        names.reverse();
        let path = names.join(" / ");
        serde_json::to_writer(
            &mut out,
            &Row {
                url: &entry.url,
                title: &entry.title,
                folder: if path.is_empty() {
                    "Bookmarks"
                } else {
                    prefix(&path, 80)
                },
                date_added: &entry.date_added,
            },
        )?;
        out.write_all(b"\n")?;
    }
    out.flush()
}

fn main() -> ExitCode {
    match project(io::stdin().lock(), BufWriter::new(io::stdout().lock())) {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn rows(input: Value) -> Vec<Value> {
        let mut bytes = Vec::new();
        project(input.to_string().as_bytes(), &mut bytes).unwrap();
        String::from_utf8(bytes)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }

    #[test]
    fn preserves_order_and_uses_names_that_follow_children() {
        let input = br#"{"roots":{"z":{"children":[{"children":[
            {"type":"url","url":"https://a/","name":" A\nB ","date_added":"42","meta":{"x":[1,2,3]}}
        ],"name":"Inner"},{"type":"url","url":"https://b/","date_added":43}],"name":" Bar "},
        "a":{"type":"url","url":"https://c/"}}}"#;
        let mut bytes = Vec::new();
        project(input.as_slice(), &mut bytes).unwrap();
        let lines: Vec<Value> = String::from_utf8(bytes)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(
            lines,
            vec![
                json!({"url":"https://a/","title":"A\nB","folder":"Bar / Inner","date_added":"42"}),
                json!({"url":"https://b/","title":"","folder":"Bar","date_added":"43"}),
                json!({"url":"https://c/","title":"","folder":"Bookmarks","date_added":""}),
            ]
        );
    }

    #[test]
    fn respects_utf16_limits_and_fallbacks() {
        let out = rows(json!({"roots":{"a":{"name":"x".repeat(90),"children":[
            {"type":"url","url":"a".repeat(8192),"name":"🧭".repeat(513),"date_added":"9".repeat(65)},
            {"type":"url","url":"🧭".repeat(4097)},
            {"type":"url"}
        ]}}}));
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["title"], "🧭".repeat(512));
        assert_eq!(out[0]["folder"], "x".repeat(80));
        assert_eq!(out[0]["date_added"], "");
    }

    #[test]
    fn does_not_emit_partial_records_on_error() {
        for invalid in [
            r#"{"roots":{"x":{"type":"url","url":"https://ok/"}}}!"#,
            r#"{"roots":{"x":{"children":[],"children":[]}}}"#,
            r#"{"roots":{ "#,
            r#"{}"#,
        ] {
            let mut bytes = Vec::new();
            assert!(project(invalid.as_bytes(), &mut bytes).is_err());
            assert!(bytes.is_empty());
        }
    }

    #[test]
    fn depth_is_bounded() {
        let mut node = json!({"type":"url","url":"https://a/"});
        for _ in 0..MAX_DEPTH {
            node = json!({"children":[node]});
        }
        let out = rows(json!({"roots":{"a":node,"b":{"children":[node]}}}));
        assert_eq!(out.len(), 1);
    }

    #[test]
    fn counts_the_root_toward_the_visit_budget() {
        let mut children = vec![json!({}); MAX_NODES - 2];
        children.push(json!({"type":"url","url":"https://kept/"}));
        children.push(json!({"type":"url","url":"https://skipped/"}));
        let out = rows(json!({"roots":{"a":{"children":children}}}));
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["url"], "https://kept/");
    }

    #[test]
    fn rejects_oversized_input_before_output() {
        let input = br#"{"roots":{"x":{"type":"url","url":"https://a/"}}}"#;
        let padded = input.as_slice().chain(io::repeat(b' '));
        let mut out = Vec::new();
        assert!(project(padded, &mut out).is_err());
        assert!(out.is_empty());
    }
}
