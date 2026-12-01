//! Printing an `AstroRoot` tree, as returned by `parseAstroSync`, back to `.astro` source.
//!
//! Markup (elements, fragments, attributes, text, comments, doctype) is printed from the tree.
//! JavaScript (frontmatter, expressions, spread attributes, `<script>` content) is copied from the
//! original source by span, because the tree cannot be printed back to JavaScript. Elements and
//! fragments nested inside a JavaScript region are printed from the tree again.

use std::borrow::Cow;

use serde::Deserialize;
use serde_json::Value;

/// HTML void elements: printed as `<br>` rather than `<br></br>` when `self_close` is off.
const VOID_ELEMENTS: &[&str] = &[
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];

/// Print `ast` (decoded ESTree JSON of an `AstroRoot`) to `.astro` source.
///
/// `source` is the text the tree was parsed from; it is required as soon as the tree holds any
/// JavaScript. With `self_close`, elements without children or closing tag print as `<x />`;
/// without it, every element gets a closing tag except HTML void elements.
///
/// # Errors
///
/// Returns a message for a tree that is not an `AstroRoot`, an unknown node type, a missing or
/// out-of-range span, or JavaScript with no `source`.
pub fn serialize(ast: &Value, source: Option<&str>, self_close: bool) -> Result<String, String> {
    if node_type(ast) != "AstroRoot" {
        return Err(format!(
            "serialize() expects the AstroRoot returned by parse(), not a \"{}\" node",
            node_type(ast)
        ));
    }
    let mut printer = Printer {
        source,
        utf16_to_utf8: source.filter(|s| !s.is_ascii()).map(utf16_to_utf8_table),
        self_close,
        out: String::new(),
    };
    let frontmatter = &ast["frontmatter"];
    if let Some((start, end)) = opt_span(frontmatter)
        && end > start
    {
        printer.js(start, end, &frontmatter["program"])?;
        // The parser skips one newline after the closing fence; keep its line ending.
        let newline = match printer.slice(end, end + 2) {
            Ok("\r\n") => "\r\n",
            _ => "\n",
        };
        printer.out.push_str(newline);
    }
    for node in array(&ast["body"]) {
        printer.node(node)?;
    }
    Ok(printer.out)
}

/// Decode ESTree JSON from `JSON.stringify` or the parser, with no nesting limit.
///
/// `serde_json` rejects lone surrogates (valid in JS strings) and numbers outside the `f64` range
/// (the parser writes `Infinity` as `1e999`), so those are replaced first: a lone surrogate by
/// U+FFFD and an out-of-range number by `null`, as `JSON.stringify(Infinity)` does. The result
/// is only used to print markup and to compare trees, where both trees get the same replacement.
///
/// # Errors
///
/// Returns the `serde_json` error for input that is still not valid JSON.
pub fn decode_json(json: &str) -> Result<Value, serde_json::Error> {
    let json = sanitize_json(json);
    let mut deserializer = serde_json::Deserializer::from_str(&json);
    deserializer.disable_recursion_limit();
    let value = Value::deserialize(&mut deserializer)?;
    deserializer.end()?;
    Ok(value)
}

fn sanitize_json(json: &str) -> Cow<'_, str> {
    let bytes = json.as_bytes();
    let mut out: Option<String> = None;
    // Start of the input not yet copied to `out`.
    let mut copied = 0;
    let replace =
        |out: &mut Option<String>, copied: &mut usize, from: usize, to: usize, with: &str| {
            let out = out.get_or_insert_with(|| String::with_capacity(json.len()));
            out.push_str(&json[*copied..from]);
            out.push_str(with);
            *copied = to;
        };
    let mut i = 0;
    let mut in_string = false;
    while i < bytes.len() {
        let b = bytes[i];
        if in_string {
            match b {
                b'"' => in_string = false,
                b'\\' if bytes.get(i + 1) == Some(&b'u') => {
                    let unit = |at: usize| {
                        json.get(at..at + 4)
                            .and_then(|hex| u16::from_str_radix(hex, 16).ok())
                    };
                    match unit(i + 2) {
                        Some(0xD800..=0xDBFF)
                            if bytes.get(i + 6) == Some(&b'\\')
                                && bytes.get(i + 7) == Some(&b'u')
                                && unit(i + 8)
                                    .is_some_and(|low| (0xDC00..=0xDFFF).contains(&low)) =>
                        {
                            i += 12;
                            continue;
                        }
                        Some(0xD800..=0xDFFF) => {
                            replace(&mut out, &mut copied, i, i + 6, "\\uFFFD");
                            i += 6;
                            continue;
                        }
                        _ => {}
                    }
                    i += 2;
                    continue;
                }
                b'\\' => {
                    i += 2;
                    continue;
                }
                _ => {}
            }
            i += 1;
        } else if b == b'"' {
            in_string = true;
            i += 1;
        } else if b == b'-' || b.is_ascii_digit() {
            let len = bytes[i..]
                .iter()
                .position(|c| !matches!(c, b'0'..=b'9' | b'-' | b'+' | b'.' | b'e' | b'E'))
                .unwrap_or(bytes.len() - i);
            let number = &json[i..i + len];
            if number.parse::<f64>().is_ok_and(f64::is_infinite) {
                replace(&mut out, &mut copied, i, i + len, "null");
            }
            i += len;
        } else {
            i += 1;
        }
    }
    match out {
        None => Cow::Borrowed(json),
        Some(mut out) => {
            out.push_str(&json[copied..]);
            Cow::Owned(out)
        }
    }
}

/// Compare an input tree with the tree parsed from the printed output.
///
/// Only keys present in `input` are compared, so hand-built nodes can omit fields. Spans, the root
/// `comments`, `selfClosing`/`closingElement` and the `raw` of text and attribute values (all
/// decided by the printer) are ignored. Adjacent text nodes are compared joined, since they parse
/// back as one. Returns the path of the first difference.
pub fn first_difference(input: &Value, reparsed: &Value) -> Option<String> {
    let mut path = diff(input, reparsed, false, true)?;
    path.reverse();
    Some(path.concat().trim_start_matches('.').to_string())
}

/// Returns the path of the first difference as segments, innermost first. `raw_ignored` is set
/// for an attribute value, whose quoting the printer may change.
fn diff(a: &Value, b: &Value, raw_ignored: bool, root: bool) -> Option<Vec<String>> {
    match (a, b) {
        (Value::Object(map), Value::Object(other)) => {
            let raw_ignored = raw_ignored || node_type(a) == "JSXText";
            let attribute = node_type(a) == "JSXAttribute";
            for (key, value) in map {
                let ignored = matches!(
                    key.as_str(),
                    "start" | "end" | "selfClosing" | "closingElement"
                ) || (key == "raw" && raw_ignored)
                    || (root && key == "comments");
                if ignored {
                    continue;
                }
                let other = other.get(key).unwrap_or(&Value::Null);
                if let Some(mut path) = diff(value, other, attribute && key == "value", false) {
                    path.push(format!(".{key}"));
                    return Some(path);
                }
            }
            None
        }
        (Value::Array(a), Value::Array(b)) => {
            let (a, b) = (join_text(a), join_text(b));
            if a.len() != b.len() {
                return Some(Vec::new());
            }
            for (i, (x, y)) in a.iter().zip(&b).enumerate() {
                let found = match (x, y) {
                    (Item::Node(x), Item::Node(y)) => diff(x, y, false, false),
                    (Item::Text(x), Item::Text(y)) if x == y => None,
                    _ => Some(Vec::new()),
                };
                if let Some(mut path) = found {
                    path.push(format!("[{i}]"));
                    return Some(path);
                }
            }
            None
        }
        // `JSON.stringify` writes `1.0` as `1`, so numbers compare by value.
        (Value::Number(a), Value::Number(b)) if a.as_f64() == b.as_f64() => None,
        _ if a == b => None,
        _ => Some(Vec::new()),
    }
}

enum Item<'a> {
    Node(&'a Value),
    /// The joined value of a run of text nodes.
    Text(Cow<'a, str>),
}

/// Children with each run of `JSXText` nodes joined into one value, and empty text dropped.
fn join_text(items: &[Value]) -> Vec<Item<'_>> {
    let mut joined: Vec<Item<'_>> = Vec::with_capacity(items.len());
    for item in items {
        if node_type(item) != "JSXText" {
            joined.push(Item::Node(item));
            continue;
        }
        let value = item["value"].as_str().unwrap_or("");
        match joined.last_mut() {
            _ if value.is_empty() => {}
            Some(Item::Text(text)) => text.to_mut().push_str(value),
            _ => joined.push(Item::Text(Cow::Borrowed(value))),
        }
    }
    joined
}

struct Printer<'a> {
    source: Option<&'a str>,
    /// Byte offset for each UTF-16 offset, `u32::MAX` inside a surrogate pair. `None` for ASCII.
    utf16_to_utf8: Option<Vec<u32>>,
    self_close: bool,
    out: String,
}

impl<'a> Printer<'a> {
    // #region Markup

    fn node(&mut self, node: &Value) -> Result<(), String> {
        match node_type(node) {
            "JSXElement" => self.element(node)?,
            "JSXFragment" => {
                let implicit = is_implicit_fragment(node);
                if !implicit {
                    self.out.push_str("<>");
                }
                for child in array(&node["children"]) {
                    self.node(child)?;
                }
                if !implicit {
                    self.out.push_str("</>");
                }
            }
            "JSXText" => self.out.push_str(str_field(node, "value")?),
            "AstroComment" => {
                self.out.push_str("<!--");
                self.out.push_str(str_field(node, "value")?);
                self.out.push_str("-->");
            }
            "AstroDoctype" => {
                self.out.push_str("<!DOCTYPE ");
                self.out.push_str(str_field(node, "value")?);
                self.out.push('>');
            }
            "JSXExpressionContainer" | "JSXSpreadChild" => {
                self.braced(node, &node["expression"])?;
            }
            other => {
                return Err(format!(
                    "serialize() cannot print a node of type \"{other}\""
                ));
            }
        }
        Ok(())
    }

    fn element(&mut self, node: &Value) -> Result<(), String> {
        let opening = &node["openingElement"];
        let name = tag_name(&opening["name"])?;
        self.out.push('<');
        self.out.push_str(&name);
        for attribute in array(&opening["attributes"]) {
            self.out.push(' ');
            self.attribute(attribute)?;
        }
        let closing = &node["closingElement"];
        // A self-closing `<script />` still has one empty `AstroScript` child.
        let children = match array(&node["children"]) {
            children
                if closing.is_null() && children.iter().all(|c| node_type(c) == "AstroScript") =>
            {
                &[]
            }
            children => children,
        };
        if children.is_empty() && closing.is_null() {
            if self.self_close {
                self.out.push_str(" />");
                return Ok(());
            }
            if VOID_ELEMENTS.contains(&name.as_str()) {
                self.out.push('>');
                return Ok(());
            }
        }
        self.out.push('>');
        for child in children {
            if node_type(child) == "AstroScript" {
                let start = span(opening)?.1;
                let end = span(closing)?.0;
                self.js(start, end, &child["program"])?;
            } else {
                self.node(child)?;
            }
        }
        self.out.push_str("</");
        self.out.push_str(&name);
        self.out.push('>');
        Ok(())
    }

    fn attribute(&mut self, attribute: &Value) -> Result<(), String> {
        match node_type(attribute) {
            "JSXSpreadAttribute" => return self.braced(attribute, &attribute["argument"]),
            "JSXAttribute" => {}
            other => {
                return Err(format!(
                    "serialize() cannot print an attribute of type \"{other}\""
                ));
            }
        }
        let value = &attribute["value"];
        let is_container = node_type(value) == "JSXExpressionContainer";
        // `{name}` shorthand: the container starts where the attribute does.
        if is_container
            && opt_span(attribute).is_some_and(|a| opt_span(value).is_some_and(|v| v.0 == a.0))
        {
            return self.braced(value, &value["expression"]);
        }
        self.out.push_str(&tag_name(&attribute["name"])?);
        if value.is_null() {
            return Ok(());
        }
        self.out.push('=');
        match node_type(value) {
            "Literal" => self.literal(value),
            // ``name=`...` ``: the container has no braces, so it shares its expression's span.
            _ if is_container && opt_span(value) == opt_span(&value["expression"]) => {
                let (start, end) = span(value)?;
                self.js(start, end, &value["expression"])
            }
            _ if is_container => self.braced(value, &value["expression"]),
            "JSXElement" | "JSXFragment" => self.node(value),
            other => Err(format!(
                "serialize() cannot print an attribute value of type \"{other}\""
            )),
        }
    }

    /// Keeps the authored quoting while `value` allows it: the quote character of `raw`, or none
    /// when `raw` is `null` (an unquoted value). A literal without `raw` gets double quotes.
    fn literal(&mut self, literal: &Value) -> Result<(), String> {
        let value = str_field(literal, "value")?;
        let raw = literal.get("raw");
        let bare = !value.is_empty()
            && !value.ends_with('/')
            && !value.contains(|c: char| c.is_whitespace() || "\"'`=<>{}".contains(c));
        if bare && raw == Some(&Value::Null) {
            self.out.push_str(value);
            return Ok(());
        }
        let mut quote = match raw.and_then(Value::as_str) {
            Some(raw) if raw.starts_with('\'') => '\'',
            _ => '"',
        };
        if value.contains(quote) {
            quote = if quote == '"' { '\'' } else { '"' };
            if value.contains(quote) {
                return Err(
                    "serialize() cannot print an attribute value that contains both \" and '"
                        .to_string(),
                );
            }
        }
        self.out.push(quote);
        self.out.push_str(value);
        self.out.push(quote);
        Ok(())
    }

    // #endregion

    // #region JavaScript regions

    /// Prints `{` + the inside of `container` (from its source) + `}`.
    fn braced(&mut self, container: &Value, expression: &Value) -> Result<(), String> {
        let (start, end) = span(container)?;
        if end < start + 2 {
            return Err(format!("serialize() found an invalid span {start}..{end}"));
        }
        self.out.push('{');
        self.js(start + 1, end - 1, expression)?;
        self.out.push('}');
        Ok(())
    }

    /// Copies `start..end` (UTF-16 offsets) from the source, printing the outermost elements and
    /// fragments found in `subtree` from the tree in place of their source text.
    fn js(&mut self, start: usize, end: usize, subtree: &Value) -> Result<(), String> {
        let mut holes = Vec::new();
        collect_holes(subtree, &mut holes);
        let mut holes = holes
            .into_iter()
            .map(|hole| self.hole_span(hole, start, end).map(|s| (s, hole)))
            .collect::<Result<Vec<_>, _>>()?;
        holes.sort_by_key(|((start, _), _)| *start);
        let mut pos = start;
        for ((hole_start, hole_end), hole) in holes {
            if hole_start < pos || hole_end > end {
                return Err(format!(
                    "serialize() found markup at {hole_start}..{hole_end} outside its JavaScript region {start}..{end}"
                ));
            }
            let text = self.slice(pos, hole_start)?;
            self.out.push_str(text);
            self.node(hole)?;
            pos = hole_end;
        }
        let text = self.slice(pos, end)?;
        self.out.push_str(text);
        Ok(())
    }

    /// The source range a hole in the JavaScript region `start..end` replaces.
    ///
    /// An implicit fragment's span can take in whitespace around its children, up to the closing
    /// `}`, so it is clamped to the region and trimmed. Children with spans widen it, so children
    /// can be added, moved or removed.
    fn hole_span(&self, hole: &Value, start: usize, end: usize) -> Result<(usize, usize), String> {
        let Some((mut hole_start, mut hole_end)) = opt_span(hole) else {
            return Err(format!(
                "serialize() needs source spans on a {} node inside {{...}}: markup there can be edited in place, but not replaced by a new node",
                node_type(hole)
            ));
        };
        if !is_implicit_fragment(hole) {
            return Ok((hole_start, hole_end));
        }
        hole_start = hole_start.max(start);
        hole_end = hole_end.min(end).max(hole_start);
        let text = self.slice(hole_start, hole_end)?;
        let trimmed = text.trim_start();
        hole_start += text[..text.len() - trimmed.len()].encode_utf16().count();
        hole_end -= trimmed[trimmed.trim_end().len()..].encode_utf16().count();
        for child in array(&hole["children"]) {
            if let Some((child_start, child_end)) = opt_span(child) {
                hole_start = hole_start.min(child_start);
                hole_end = hole_end.max(child_end);
            }
        }
        Ok((hole_start, hole_end))
    }

    fn slice(&self, start: usize, end: usize) -> Result<&'a str, String> {
        let source = self
            .source
            .ok_or("serialize() needs the source text for JavaScript: pass { source }")?;
        let byte = |offset: usize| match &self.utf16_to_utf8 {
            None => Some(offset),
            Some(table) => table
                .get(offset)
                .filter(|&&b| b != u32::MAX)
                .map(|&b| b as usize),
        };
        match (byte(start), byte(end)) {
            (Some(a), Some(b)) if a <= b => source.get(a..b).ok_or_else(|| {
                format!("serialize() found a span {start}..{end} outside the source")
            }),
            _ => Err(format!(
                "serialize() found a span {start}..{end} that does not fit the source"
            )),
        }
    }

    // #endregion
}

fn collect_holes<'a>(value: &'a Value, holes: &mut Vec<&'a Value>) {
    match value {
        Value::Array(items) => items.iter().for_each(|item| collect_holes(item, holes)),
        Value::Object(map) => {
            if matches!(node_type(value), "JSXElement" | "JSXFragment") {
                holes.push(value);
            } else {
                map.values().for_each(|item| collect_holes(item, holes));
            }
        }
        _ => {}
    }
}

/// Sibling tags inside an expression are wrapped in a fragment with no `<>` in the source; its
/// opening fragment is zero-width.
fn is_implicit_fragment(node: &Value) -> bool {
    node_type(node) == "JSXFragment"
        && opt_span(&node["openingFragment"]).is_some_and(|(start, end)| start == end)
}

fn utf16_to_utf8_table(source: &str) -> Vec<u32> {
    let mut table = Vec::with_capacity(source.len() + 1);
    for (byte, c) in source.char_indices() {
        table.push(byte as u32);
        if c.len_utf16() == 2 {
            table.push(u32::MAX);
        }
    }
    table.push(source.len() as u32);
    table
}

fn tag_name(name: &Value) -> Result<String, String> {
    match node_type(name) {
        "JSXIdentifier" => Ok(str_field(name, "name")?.to_string()),
        "JSXNamespacedName" => Ok(format!(
            "{}:{}",
            tag_name(&name["namespace"])?,
            tag_name(&name["name"])?
        )),
        "JSXMemberExpression" => Ok(format!(
            "{}.{}",
            tag_name(&name["object"])?,
            tag_name(&name["property"])?
        )),
        other => Err(format!(
            "serialize() cannot print a name of type \"{other}\""
        )),
    }
}

fn node_type(node: &Value) -> &str {
    node["type"].as_str().unwrap_or("")
}

fn array(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn str_field<'a>(node: &'a Value, key: &str) -> Result<&'a str, String> {
    node[key].as_str().ok_or_else(|| {
        format!(
            "serialize() expected a string \"{key}\" on a {} node",
            node_type(node)
        )
    })
}

fn opt_span(node: &Value) -> Option<(usize, usize)> {
    Some((
        node["start"].as_u64()? as usize,
        node["end"].as_u64()? as usize,
    ))
}

fn span(node: &Value) -> Result<(usize, usize), String> {
    opt_span(node).ok_or_else(|| {
        format!(
            "serialize() needs source spans on a {} node: JavaScript nodes cannot be created",
            node_type(node)
        )
    })
}
