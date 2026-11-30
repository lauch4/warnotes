//! Parseo de notas en formato Notable: front matter YAML + cuerpo markdown.
//! Solo lectura: nada en este módulo escribe archivos.

use chrono::{DateTime, SecondsFormat, Utc};
use serde::Serialize;
use serde_yaml_ng::Value;
use std::fs;
use std::path::Path;
use std::time::SystemTime;

/// Extensiones que Notable trata como notas.
pub const NOTE_EXTENSIONS: &[&str] = &[
    "md", "mkd", "mdwn", "mdown", "markdown", "markdn", "mdtxt", "mdtext", "txt",
];

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteMeta {
    /// Ruta relativa a `notes/`, con `/` como separador. Es la identidad de la nota.
    pub id: String,
    pub title: String,
    /// ISO 8601 UTC con milisegundos, como los escribe Notable.
    pub created: String,
    pub modified: String,
    pub tags: Vec<String>,
    pub attachments: Vec<String>,
    pub favorited: bool,
    pub pinned: bool,
    pub deleted: bool,
    /// El front matter existe pero no es YAML válido.
    pub metadata_error: bool,
    /// mtime del archivo en ms: cambia aunque el front matter no se actualice.
    pub mtime: i64,
}

/// Separa front matter y cuerpo con las mismas reglas que gray-matter:
/// el archivo empieza con una línea `---` y el bloque cierra en la siguiente línea `---`.
pub fn split_front_matter(text: &str) -> (Option<&str>, &str) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let rest = match text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))
    {
        Some(rest) => rest,
        None => return (None, text),
    };
    let mut pos = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end_matches(['\r', '\n']) == "---" {
            return (Some(&rest[..pos]), &rest[pos + line.len()..]);
        }
        pos += line.len();
    }
    (None, text)
}

/// Cuerpo de la nota sin front matter ni la línea en blanco que Notable agrega después.
pub fn body(text: &str) -> &str {
    let (_, body) = split_front_matter(text);
    body.strip_prefix("\r\n")
        .or_else(|| body.strip_prefix('\n'))
        .unwrap_or(body)
}

fn iso(t: SystemTime) -> String {
    DateTime::<Utc>::from(t).to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Normaliza una fecha a ISO UTC; acepta RFC 3339 y fechas YAML sin zona.
fn parse_date(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?.trim();
    if let Ok(d) = DateTime::parse_from_rfc3339(s) {
        return Some(d.with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Millis, true));
    }
    for fmt in ["%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%dT%H:%M:%S%.f"] {
        if let Ok(d) = chrono::NaiveDateTime::parse_from_str(s, fmt) {
            return Some(d.and_utc().to_rfc3339_opts(SecondsFormat::Millis, true));
        }
    }
    if let Ok(d) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return Some(d.and_hms_opt(0, 0, 0)?.and_utc().to_rfc3339_opts(SecondsFormat::Millis, true));
    }
    None
}

fn scalar_to_string(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

/// Acepta lista o string suelto; descarta vacíos.
fn string_list(v: Option<&Value>, is_tag: bool) -> Vec<String> {
    let items: Vec<String> = match v {
        Some(Value::Sequence(seq)) => seq.iter().filter_map(scalar_to_string).collect(),
        Some(other) => scalar_to_string(other).into_iter().collect(),
        None => vec![],
    };
    let mut out: Vec<String> = items
        .into_iter()
        .map(|s| {
            let s = s.trim();
            if is_tag { s.trim_matches('/').to_string() } else { s.to_string() }
        })
        .filter(|s| !s.is_empty())
        .collect();
    out.dedup();
    out
}

/// La versión del archivo, como va en `NoteMeta::mtime`.
pub fn mtime_ms(path: &Path) -> std::io::Result<i64> {
    let t = fs::metadata(path)?.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    Ok(DateTime::<Utc>::from(t).timestamp_millis())
}

pub fn parse(path: &Path, notes_dir: &Path) -> std::io::Result<NoteMeta> {
    let bytes = fs::read(path)?;
    let text = String::from_utf8_lossy(&bytes);
    let fs_meta = fs::metadata(path)?;
    let mtime_sys = fs_meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    let birth_sys = fs_meta.created().unwrap_or(mtime_sys);

    let (front, _) = split_front_matter(&text);
    let mut metadata_error = false;
    let data: Option<Value> = match front {
        Some(yaml) if yaml.trim().is_empty() => None,
        Some(yaml) => match serde_yaml_ng::from_str::<Value>(yaml) {
            Ok(v @ Value::Mapping(_)) => Some(v),
            _ => {
                metadata_error = true;
                None
            }
        },
        None => None,
    };
    let get = |k: &str| data.as_ref().and_then(|d| d.get(k));
    let flag = |k: &str| get(k).and_then(Value::as_bool).unwrap_or(false);

    let id = path
        .strip_prefix(notes_dir)
        .unwrap_or(path)
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/");
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| id.clone());

    Ok(NoteMeta {
        title: get("title")
            .and_then(scalar_to_string)
            .filter(|t| !t.trim().is_empty())
            .unwrap_or(stem),
        created: parse_date(get("created")).unwrap_or_else(|| iso(birth_sys)),
        modified: parse_date(get("modified")).unwrap_or_else(|| iso(mtime_sys)),
        tags: string_list(get("tags"), true),
        attachments: string_list(get("attachments"), false),
        favorited: flag("favorited"),
        pinned: flag("pinned"),
        deleted: flag("deleted"),
        metadata_error,
        mtime: DateTime::<Utc>::from(mtime_sys).timestamp_millis(),
        id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_lf_and_crlf() {
        let (fm, b) = split_front_matter("---\ntitle: A\n---\n\n# A\n");
        assert_eq!(fm, Some("title: A\n"));
        assert_eq!(b, "\n# A\n");
        let (fm, b) = split_front_matter("---\r\ntitle: A\r\n---\r\n\r\nx");
        assert_eq!(fm, Some("title: A\r\n"));
        assert_eq!(b, "\r\nx");
        assert_eq!(body("---\r\ntitle: A\r\n---\r\n\r\nx"), "x");
    }

    #[test]
    fn no_front_matter() {
        assert_eq!(split_front_matter("# Hola\n---\n"), (None, "# Hola\n---\n"));
        assert_eq!(split_front_matter("---\nsin cierre"), (None, "---\nsin cierre"));
    }

    #[test]
    fn dates() {
        let v = Value::String("2024-03-01T12:00:00.000Z".into());
        assert_eq!(parse_date(Some(&v)).unwrap(), "2024-03-01T12:00:00.000Z");
        let v = Value::String("2024-03-01T09:00:00-03:00".into());
        assert_eq!(parse_date(Some(&v)).unwrap(), "2024-03-01T12:00:00.000Z");
        assert!(parse_date(Some(&Value::String("ayer".into()))).is_none());
    }

    #[test]
    fn tags_normalized() {
        let v: Value = serde_yaml_ng::from_str("[ ' a/b/ ', '', c ]").unwrap();
        assert_eq!(string_list(Some(&v), true), vec!["a/b", "c"]);
        let v = Value::String("solo".into());
        assert_eq!(string_list(Some(&v), true), vec!["solo"]);
    }
}
