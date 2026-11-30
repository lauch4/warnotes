//! Edición segura de notas.
//!
//! Cambia SOLO lo pedido (campos del front matter y/o el cuerpo) más `modified:`.
//! Todo lo demás (otras claves, comentarios, orden, fin de línea) queda byte por
//! byte igual. Antes de devolver el texto nuevo se verifica a sí mismo; si algo
//! no cuadra devuelve error y no se escribe nada.

use crate::note::split_front_matter;
use serde_yaml_ng::{Mapping, Value};

/// Escalar YAML con comillas simples solo cuando hace falta (como js-yaml en Notable).
pub fn yaml_scalar(s: &str) -> String {
    let special = s.chars().any(|c| ":#[]{},&*!|>'\"%@`".contains(c));
    let reserved = matches!(
        s.to_lowercase().as_str(),
        "" | "true" | "false" | "null" | "yes" | "no" | "on" | "off" | "~"
    );
    // Un salto de línea, tab, etc. solo entra escapado, entre comillas dobles.
    if s.chars().any(|c| c.is_control() || matches!(c, '\u{feff}' | '\u{2028}' | '\u{2029}')) {
        let esc: String = s
            .chars()
            .map(|c| match c {
                '"' | '\\' => format!("\\{c}"),
                c if c.is_control() || matches!(c, '\u{feff}' | '\u{2028}' | '\u{2029}') => format!("\\u{:04X}", c as u32),
                c => c.to_string(),
            })
            .collect();
        return format!("\"{esc}\"");
    }
    // 1.5, 0x80070005, .inf: cualquier cosa que YAML no lea como este mismo texto.
    let numeric = s.parse::<f64>().is_ok() || !matches!(serde_yaml_ng::from_str(s), Ok(Value::String(v)) if v == s);
    if special || reserved || numeric || s != s.trim() || s.starts_with(['-', '?']) {
        format!("'{}'", s.replace('\'', "''"))
    } else {
        s.to_string()
    }
}

/// Campo del front matter a cambiar.
#[derive(Debug, Clone, PartialEq)]
pub enum Field {
    /// Carpetas (`tags:` de Notable).
    Tags(Vec<String>),
    /// Adjuntos de la nota (`attachments:`), como los lista Notable.
    Attachments(Vec<String>),
    /// `favorited`, `pinned` o `deleted`.
    Flag(&'static str, bool),
    Title(String),
}

impl Field {
    fn key(&self) -> &'static str {
        match self {
            Field::Tags(_) => "tags",
            Field::Attachments(_) => "attachments",
            Field::Flag(k, _) => k,
            Field::Title(_) => "title",
        }
    }

    fn line(&self) -> String {
        match self {
            Field::Tags(v) => format!("tags: [{}]", v.iter().map(|t| yaml_scalar(t)).collect::<Vec<_>>().join(", ")),
            Field::Attachments(v) => format!("attachments: [{}]", v.iter().map(|t| yaml_scalar(t)).collect::<Vec<_>>().join(", ")),
            Field::Flag(k, b) => format!("{k}: {b}"),
            Field::Title(t) => format!("title: {}", yaml_scalar(t)),
        }
    }

    /// Un campo "vacío" (sin carpetas, flag en false) no se agrega si la clave no existía.
    fn is_empty(&self) -> bool {
        matches!(self, Field::Tags(v) | Field::Attachments(v) if v.is_empty()) || matches!(self, Field::Flag(_, false))
    }

    fn holds_in(&self, m: &Mapping) -> bool {
        match self {
            Field::Tags(v) => list_of(m, "tags") == *v,
            Field::Attachments(v) => list_of(m, "attachments") == *v,
            Field::Flag(k, b) => m.get(*k).and_then(Value::as_bool).unwrap_or(false) == *b,
            Field::Title(t) => m.get("title").and_then(Value::as_str) == Some(t.as_str()),
        }
    }
}

/// Valores para crear el front matter de una nota que no tenía.
pub struct Defaults<'a> {
    pub title: &'a str,
    pub created: &'a str,
}

/// Clave de una línea de primer nivel ("tags: [..]" -> "tags").
fn top_level_key(line: &str) -> Option<&str> {
    if line.starts_with([' ', '\t', '-', '#']) {
        return None;
    }
    let key = line.split(':').next()?.trim();
    (!key.is_empty() && line.contains(':')).then_some(key)
}

/// Bloque de primer nivel: la línea de la clave + sus líneas de continuación.
struct Block {
    key: Option<String>,
    text: String,
}

fn blocks(yaml: &str) -> Vec<Block> {
    let mut out: Vec<Block> = Vec::new();
    for line in yaml.split_inclusive('\n') {
        let continuation = line.starts_with([' ', '\t', '-']) && !line.trim().is_empty();
        match out.last_mut() {
            Some(last) if continuation && last.key.is_some() => last.text.push_str(line),
            _ => out.push(Block { key: top_level_key(line).map(str::to_string), text: line.to_string() }),
        }
    }
    out
}

fn set_block(bs: &mut Vec<Block>, key: &str, text: String, after: &[&str]) {
    if let Some(b) = bs.iter_mut().find(|b| b.key.as_deref() == Some(key)) {
        b.text = text;
        return;
    }
    let pos = if key == "title" {
        0
    } else {
        after
            .iter()
            .find_map(|k| bs.iter().position(|b| b.key.as_deref() == Some(*k)))
            .map(|i| i + 1)
            .unwrap_or(bs.len())
    };
    bs.insert(pos, Block { key: Some(key.to_string()), text });
}

fn parse_mapping(yaml: &str) -> Result<Mapping, String> {
    if yaml.trim().is_empty() {
        return Ok(Mapping::new());
    }
    match serde_yaml_ng::from_str::<Value>(yaml) {
        Ok(Value::Mapping(m)) => Ok(m),
        _ => Err("the front matter isn't valid YAML: not touching this note".into()),
    }
}

fn list_of(m: &Mapping, key: &str) -> Vec<String> {
    match m.get(key) {
        Some(Value::Sequence(s)) => s.iter().filter_map(|v| v.as_str().map(str::to_string)).collect(),
        _ => vec![],
    }
}

/// Quita la línea en blanco que Notable deja entre el front matter y el cuerpo.
fn strip_gutter(s: &str) -> &str {
    s.strip_prefix("\r\n").or_else(|| s.strip_prefix('\n')).unwrap_or(s)
}

/// El editor trabaja con "\n"; si la nota usaba CRLF se respeta al guardar.
fn with_line_endings(body: &str, crlf: bool) -> String {
    let lf = body.replace("\r\n", "\n");
    if crlf { lf.replace('\n', "\r\n") } else { lf }
}

/// Aplica campos y/o un cuerpo nuevo. `body = None` deja el cuerpo intacto.
pub fn apply(text: &str, fields: &[Field], body: Option<&str>, modified: &str, defaults: &Defaults) -> Result<String, String> {
    let modified_line = format!("modified: '{modified}'");
    let (front, old_body) = split_front_matter(text);
    let bom = if text.starts_with('\u{feff}') { "\u{feff}" } else { "" };

    let new_text = match front {
        None => {
            // Sin front matter: se agrega uno al estilo Notable.
            let rest = &text[bom.len()..];
            let crlf = rest.contains("\r\n");
            let nl = if crlf { "\r\n" } else { "\n" };
            let title = fields
                .iter()
                .find_map(|f| match f {
                    Field::Title(t) => Some(t.as_str()),
                    _ => None,
                })
                .unwrap_or(defaults.title);
            let mut lines = vec![
                format!("title: {}", yaml_scalar(title)),
                format!("created: '{}'", defaults.created),
                modified_line,
            ];
            lines.extend(fields.iter().filter(|f| !f.is_empty() && f.key() != "title").map(Field::line));
            let new_body = match body {
                Some(b) => with_line_endings(b, crlf),
                None => rest.to_string(),
            };
            format!("{bom}---{nl}{}{nl}---{nl}{nl}{new_body}", lines.join(nl))
        }
        Some(yaml) => {
            parse_mapping(yaml)?;
            let crlf = yaml.contains("\r\n") || text.contains("---\r\n");
            let nl = if crlf { "\r\n" } else { "\n" };
            let mut bs = blocks(yaml);
            set_block(&mut bs, "modified", format!("{modified_line}{nl}"), &["created", "title"]);
            for f in fields {
                let exists = bs.iter().any(|b| b.key.as_deref() == Some(f.key()));
                if exists || !f.is_empty() {
                    set_block(&mut bs, f.key(), format!("{}{nl}", f.line()), &["attachments", "tags", "modified"]);
                }
            }
            let new_yaml: String = bs.into_iter().map(|b| b.text).collect();
            let start = yaml.as_ptr() as usize - text.as_ptr() as usize;
            let body_start = old_body.as_ptr() as usize - text.as_ptr() as usize;
            let closing = &text[start + yaml.len()..body_start];
            let new_body = match body {
                Some(b) => {
                    let gutter = if old_body.starts_with("\r\n") {
                        "\r\n"
                    } else if old_body.starts_with('\n') || old_body.is_empty() {
                        nl
                    } else {
                        ""
                    };
                    format!("{gutter}{}", with_line_endings(b, crlf))
                }
                None => old_body.to_string(),
            };
            format!("{}{}{}{}", &text[..start], new_yaml, closing, new_body)
        }
    };
    verify(text, &new_text, fields, body, modified)?;
    Ok(new_text)
}

/// Autoverificación: cambiaron exactamente los campos pedidos y nada más.
fn verify(old: &str, new: &str, fields: &[Field], body: Option<&str>, modified: &str) -> Result<(), String> {
    let fail = |what: &str| Err(format!("safety check failed ({what}): the note was not modified"));
    let (old_front, old_body) = split_front_matter(old);
    let (new_front, new_body) = split_front_matter(new);
    let Some(new_front) = new_front else { return fail("no front matter") };
    let mut new_map = parse_mapping(new_front)?;
    if new_map.get("modified").and_then(Value::as_str) != Some(modified) {
        return fail("modified");
    }
    if let Some(f) = fields.iter().find(|f| !f.holds_in(&new_map)) {
        return fail(f.key());
    }
    let expected_body = match body {
        Some(b) => with_line_endings(b, new.contains("\r\n")),
        None => strip_gutter(old_body).to_string(),
    };
    let original_no_fm = old.strip_prefix('\u{feff}').unwrap_or(old);
    // Con cuerpo nuevo: termina en el cuerpo pedido y lo único antes es la línea en blanco.
    let body_ok = |b: &str| {
        b.ends_with(&expected_body) && ["", "\n", "\r\n"].contains(&&b[..b.len() - expected_body.len()])
    };
    match (old_front, body) {
        (None, None) if strip_gutter(new_body) != original_no_fm => return fail("body"),
        (Some(_), None) if new_body != old_body => return fail("body"),
        (_, Some(_)) if !body_ok(new_body) => return fail("body"),
        _ => {}
    }
    if let Some(old_front) = old_front {
        let mut old_map = parse_mapping(old_front)?;
        for k in fields.iter().map(Field::key).chain(["modified"]) {
            old_map.remove(k);
            new_map.remove(k);
        }
        if old_map != new_map {
            return fail("other fields");
        }
    }
    Ok(())
}

/// Título de una nota a partir de su primera línea con texto (como Notable).
pub fn infer_title(body: &str) -> Option<String> {
    let line = body.lines().map(str::trim).find(|l| !l.is_empty())?;
    let mut t = line.trim_start_matches('#').trim();
    for marker in ["> ", "- ", "* ", "+ "] {
        t = t.strip_prefix(marker).unwrap_or(t);
    }
    // [texto](url) -> texto
    let mut out = String::new();
    let mut rest = t;
    while let Some(open) = rest.find('[') {
        match (rest[open..].find("]("), rest[open..].find(')')) {
            (Some(mid), Some(close)) if mid < close => {
                out.push_str(&rest[..open]);
                out.push_str(&rest[open + 1..open + mid]);
                rest = &rest[open + close + 1..];
            }
            _ => break,
        }
    }
    out.push_str(rest);
    for m in ["**", "__", "~~", "`"] {
        out = out.replace(m, "");
    }
    let out: String = out.trim().chars().take(200).collect();
    (!out.is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const D: Defaults = Defaults { title: "T", created: "2025-01-01T00:00:00.000Z" };
    const NOW: &str = "2026-01-01T00:00:00.000Z";

    fn tags(xs: &[&str]) -> Field {
        Field::Tags(xs.iter().map(|s| s.to_string()).collect())
    }
    /// Líneas del texto nuevo que no estaban en el viejo.
    fn changed(a: &str, b: &str) -> Vec<String> {
        let a: Vec<_> = a.lines().collect();
        b.lines().filter(|l| !a.contains(l)).map(str::to_string).collect()
    }

    const NOTE: &str = "---\ntitle: 'Docker compose: tips'\ncreated: '2024-08-15T17:00:00.000Z'\nmodified: '2024-09-01T12:00:00.000Z'\ntags: [Contenedores/Docker]\npinned: true\n---\n\n# Docker\n\n- a: b\n---\nfin\n";

    #[test]
    fn only_requested_fields_change() {
        let out = apply(NOTE, &[tags(&["Linux/Storage", "Docker: tips"])], None, NOW, &D).unwrap();
        assert_eq!(
            changed(NOTE, &out),
            vec!["modified: '2026-01-01T00:00:00.000Z'", "tags: [Linux/Storage, 'Docker: tips']"]
        );
        assert!(out.ends_with("\n\n# Docker\n\n- a: b\n---\nfin\n"));
    }

    #[test]
    fn flags_toggle_and_are_not_added_when_false() {
        let out = apply(NOTE, &[Field::Flag("pinned", false), Field::Flag("favorited", true)], None, NOW, &D).unwrap();
        assert_eq!(
            changed(NOTE, &out),
            vec!["modified: '2026-01-01T00:00:00.000Z'", "favorited: true", "pinned: false"]
        );
        let out = apply(NOTE, &[Field::Flag("deleted", false)], None, NOW, &D).unwrap();
        assert!(!out.contains("deleted"));
    }

    #[test]
    fn body_and_title_update_keeps_other_fields() {
        let out = apply(NOTE, &[Field::Title("Nuevo".into())], Some("# Nuevo\n\ntexto\n"), NOW, &D).unwrap();
        assert_eq!(
            out,
            "---\ntitle: Nuevo\ncreated: '2024-08-15T17:00:00.000Z'\nmodified: '2026-01-01T00:00:00.000Z'\ntags: [Contenedores/Docker]\npinned: true\n---\n\n# Nuevo\n\ntexto\n"
        );
    }

    #[test]
    fn body_save_respects_crlf() {
        let note = "---\r\ntitle: X\r\nmodified: '2024-01-01T00:00:00.000Z'\r\n---\r\n\r\nviejo\r\n";
        let out = apply(note, &[], Some("nuevo\nlinea\n"), NOW, &D).unwrap();
        assert_eq!(out, "---\r\ntitle: X\r\nmodified: '2026-01-01T00:00:00.000Z'\r\n---\r\n\r\nnuevo\r\nlinea\r\n");
    }

    #[test]
    fn block_style_tags_and_comments() {
        let note = "---\n# comentario\ntitle: X\ntags:\n  - a\n  - b/c\nextra: 1\n---\nhola\n";
        let out = apply(note, &[tags(&["b/c"])], None, NOW, &D).unwrap();
        assert_eq!(out, "---\n# comentario\ntitle: X\nmodified: '2026-01-01T00:00:00.000Z'\ntags: [b/c]\nextra: 1\n---\nhola\n");
    }

    #[test]
    fn empty_tags_only_written_if_key_existed() {
        let note = "---\ntitle: X\ncreated: '2024-01-01T00:00:00.000Z'\nmodified: '2024-01-01T00:00:00.000Z'\n---\n\nx\n";
        let out = apply(note, &[tags(&["Linux"])], None, NOW, &D).unwrap();
        assert!(out.contains("modified: '2026-01-01T00:00:00.000Z'\ntags: [Linux]\n---"));
        assert!(apply(&out, &[tags(&[])], None, NOW, &D).unwrap().contains("tags: []\n"));
        assert!(!apply(note, &[tags(&[])], None, NOW, &D).unwrap().contains("tags"));
    }

    #[test]
    fn no_front_matter_gets_one_and_body_is_intact() {
        let note = "# Sin front matter\n\ntexto\n";
        let out = apply(note, &[tags(&["Pruebas"])], None, NOW, &D).unwrap();
        assert_eq!(
            out,
            "---\ntitle: T\ncreated: '2025-01-01T00:00:00.000Z'\nmodified: '2026-01-01T00:00:00.000Z'\ntags: [Pruebas]\n---\n\n# Sin front matter\n\ntexto\n"
        );
    }

    #[test]
    fn broken_yaml_is_refused() {
        let note = "---\ntitle: X\ntags: [sin cerrar\n---\n\nx\n";
        assert!(apply(note, &[tags(&["a"])], None, NOW, &D).is_err());
        assert!(apply(note, &[], Some("nuevo"), NOW, &D).is_err());
    }

    #[test]
    fn titles_are_inferred_like_notable() {
        assert_eq!(infer_title("\n\n# Joins en **SQL**\n\ntexto").unwrap(), "Joins en SQL");
        assert_eq!(infer_title("- [Docs](https://x.y) de `bash`").unwrap(), "Docs de bash");
        assert_eq!(infer_title("   \n"), None);
    }

    #[test]
    fn any_text_survives_as_a_yaml_string() {
        for s in ["0x80070005", "0o17", "0b11", ".inf", "-.INF", ".nan", "1e5", "1_000", "12:30", "2024-01-02", "a\tb", "a\nb", "\u{7f}x", "\u{85}", "\u{feff}x", "= x", "<<", "!x", "it's", "C:\\x", "~", "", " x", "x:", "año"] {
            let m = parse_mapping(&format!("title: {}\n", yaml_scalar(s))).unwrap_or_else(|e| panic!("{s:?}: {e}"));
            assert_eq!(m.get("title").and_then(Value::as_str), Some(s), "{s:?} -> {}", yaml_scalar(s));
        }
        // Una nota con un título así se puede guardar.
        let d = Defaults { title: "x", created: "2024-01-01T00:00:00.000Z" };
        let t = apply("---\ntitle: x\n---\n\n# x\n", &[Field::Title("0x80070005".into())], Some("# 0x80070005\n"), "2024-01-01T00:00:00.000Z", &d).unwrap();
        assert!(t.contains("title: '0x80070005'"), "{t}");
    }

    #[test]
    fn scalars_are_quoted_like_js_yaml() {
        assert_eq!(yaml_scalar("Linux/Storage"), "Linux/Storage");
        assert_eq!(yaml_scalar("Programación"), "Programación");
        assert_eq!(yaml_scalar("C# y .NET"), "'C# y .NET'");
        assert_eq!(yaml_scalar("it's"), "'it''s'");
        assert_eq!(yaml_scalar("2024"), "'2024'");
        assert_eq!(yaml_scalar("yes"), "'yes'");
    }
}
