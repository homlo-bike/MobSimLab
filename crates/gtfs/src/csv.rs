//! A small CSV reader and writer for GTFS text files (RFC 4180: quoted fields, doubled quotes, CRLF or
//! LF line ends, an optional byte order mark).

use std::borrow::Cow;
use std::collections::HashMap;

/// One row's fields: parts of the file's text, copied only where a field has quotes.
pub type Row<'a> = Vec<Cow<'a, str>>;

/// The column names of a GTFS file.
#[derive(Debug, Clone, Default)]
pub struct Columns(HashMap<String, usize>);

impl Columns {
    /// Purpose: the value of column `name` in `row`, trimmed; "" when the column is absent.
    pub fn get<'r>(&self, row: &'r [Cow<'_, str>], name: &str) -> &'r str {
        self.0
            .get(name)
            .and_then(|&i| row.get(i))
            .map_or("", |s| s.trim())
    }
}

/// A parsed GTFS file: column names and rows of fields.
#[derive(Debug, Clone, Default)]
pub struct Table<'a> {
    cols: Columns,
    pub rows: Vec<Row<'a>>,
}

impl Table<'_> {
    /// Purpose: the value of column `name` in row `row`, trimmed; "" when the column is absent.
    pub fn get<'r>(&self, row: &'r [Cow<'_, str>], name: &str) -> &'r str {
        self.cols.get(row, name)
    }

    /// Purpose: whether the file has column `name`.
    pub fn has(&self, name: &str) -> bool {
        self.cols.0.contains_key(name)
    }
}

/// Reads CSV text one row at a time, so a large file (`stop_times.txt`) never stands in memory as fields.
#[derive(Debug, Clone)]
pub struct Reader<'a> {
    rest: &'a str,
}

/// What ended a field.
#[derive(PartialEq)]
enum End {
    Comma,
    Line,
    Text,
}

impl<'a> Reader<'a> {
    /// Purpose: a reader of a file with a header row. Output: the column names and the reader, at the
    /// first row after the header.
    pub fn new(text: &'a str) -> (Columns, Self) {
        let mut reader = Reader {
            rest: text.strip_prefix('\u{feff}').unwrap_or(text),
        };
        let mut header = Row::new();
        reader.read(&mut header);
        let cols = header
            .iter()
            .enumerate()
            .map(|(i, h)| (h.trim().to_string(), i))
            .collect();
        (Columns(cols), reader)
    }

    /// Purpose: read the next row that is not blank into `row` (its old fields go).
    /// Output: false at the end of the text.
    pub fn read(&mut self, row: &mut Row<'a>) -> bool {
        while !self.rest.is_empty() {
            row.clear();
            // A line with a comma, a quote or any other text is a row.
            let mut any = false;
            loop {
                let (field, text, end) = self.field();
                row.push(field);
                any |= text || end == End::Comma;
                if end != End::Comma {
                    break;
                }
            }
            if any {
                return true;
            }
        }
        row.clear();
        false
    }

    /// Purpose: read one field. Output: it, whether there was any text (quotes count) and what ended it.
    fn field(&mut self) -> (Cow<'a, str>, bool, End) {
        let text = self.rest;
        let bytes = text.as_bytes();
        let stop = bytes
            .iter()
            .position(|b| matches!(b, b',' | b'\n' | b'\r' | b'"'))
            .unwrap_or(bytes.len());
        // Most fields are plain: a part of the text as it is.
        let plain = match &bytes[stop..] {
            [] => Some((stop, End::Text)),
            [b',', ..] => Some((stop + 1, End::Comma)),
            [b'\n', ..] => Some((stop + 1, End::Line)),
            [b'\r', b'\n', ..] => Some((stop + 2, End::Line)),
            _ => None,
        };
        if let Some((next, end)) = plain {
            self.rest = &text[next..];
            return (Cow::Borrowed(&text[..stop]), stop > 0, end);
        }
        let mut field = text[..stop].to_string();
        let mut any = stop > 0;
        let mut quoted = false;
        let mut chars = text[stop..].char_indices().peekable();
        while let Some((i, c)) = chars.next() {
            let next = stop + i + c.len_utf8();
            if quoted {
                if c != '"' {
                    field.push(c);
                } else if chars.peek().is_some_and(|x| x.1 == '"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
                continue;
            }
            match c {
                '"' => {
                    quoted = true;
                    any = true;
                }
                ',' | '\n' => {
                    self.rest = &text[next..];
                    let end = if c == ',' { End::Comma } else { End::Line };
                    return (Cow::Owned(field), any, end);
                }
                '\r' => {}
                _ => {
                    field.push(c);
                    any = true;
                }
            }
        }
        self.rest = "";
        (Cow::Owned(field), any, End::Text)
    }
}

/// Purpose: parse CSV text with a header row.
/// Input: the file's text. Output: the table; blank lines are skipped.
pub fn parse(text: &str) -> Table<'_> {
    let (cols, mut reader) = Reader::new(text);
    let mut rows = Vec::new();
    let mut row = Row::new();
    while reader.read(&mut row) {
        rows.push(std::mem::take(&mut row));
    }
    Table { cols, rows }
}

/// Purpose: one CSV field, quoted when it holds a comma, a quote or a line break.
pub fn field(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

/// Purpose: a CSV file from a header and rows, with LF line ends.
pub fn write(header: &[&str], rows: &[Vec<String>]) -> String {
    let mut out = header.join(",");
    out.push('\n');
    for r in rows {
        out.push_str(&r.iter().map(|s| field(s)).collect::<Vec<_>>().join(","));
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_quotes_bom_and_crlf() {
        let t = parse(
            "\u{feff}stop_id,stop_name\r\n1,\"Main St, North\"\r\n2,\"Say \"\"hi\"\"\"\r\n\r\n",
        );
        assert_eq!(t.rows.len(), 2);
        assert_eq!(t.get(&t.rows[0], "stop_name"), "Main St, North");
        assert_eq!(t.get(&t.rows[1], "stop_name"), "Say \"hi\"");
        assert_eq!(t.get(&t.rows[1], "missing"), "");
        assert!(t.has("stop_id"));
    }

    #[test]
    fn plain_fields_are_not_copied_and_odd_lines_read_as_before() {
        let t = parse("a,b,c\n1,2,3\r\n\r\n\n,,\nx\"y,z\"w,\"\"\n\"two\nlines\",é,\n4\r,5");
        let rows: Vec<Vec<&str>> = t
            .rows
            .iter()
            .map(|r| r.iter().map(|f| f.as_ref()).collect())
            .collect();
        assert_eq!(
            rows,
            [
                vec!["1", "2", "3"],
                vec!["", "", ""],
                vec!["xy,zw", ""],
                vec!["two\nlines", "é", ""],
                vec!["4", "5"],
            ]
        );
        assert!(t.rows[0].iter().all(|f| matches!(f, Cow::Borrowed(_))));
        assert!(parse("").rows.is_empty());
        assert!(parse("a,b\n").rows.is_empty());
    }

    #[test]
    fn writes_what_it_reads() {
        let text = write(&["a", "b"], &[vec!["x,y".into(), "q\"".into()]]);
        let t = parse(&text);
        assert_eq!(t.get(&t.rows[0], "a"), "x,y");
        assert_eq!(t.get(&t.rows[0], "b"), "q\"");
    }
}
