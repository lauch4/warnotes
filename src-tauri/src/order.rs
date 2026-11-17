//! Orden manual (drag & drop) de las listas de notas.
//!
//! Vive en `<data-dir>/.warnotes/order.json`: así se sincroniza con la carpeta
//! (Dropbox, etc.) y Notable lo ignora porque está fuera de `notes/`.
//! Archivo propio de la app: nunca toca notas.

use crate::fsutil::write_atomic;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const DIR: &str = ".warnotes";
const FILE: &str = "order.json";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListOrder {
    /// Si la lista usa este orden o el orden elegido en el menú (fecha, título).
    pub active: bool,
    /// Ids de nota en el orden elegido. Las notas que no están van al final.
    pub ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderFile {
    pub version: u32,
    /// Clave = lista ("tag:Cursos/SQL", "tag:Cursos/SQL/**", "all", "favorites"...).
    pub lists: BTreeMap<String, ListOrder>,
}

impl Default for OrderFile {
    fn default() -> Self {
        Self { version: 1, lists: BTreeMap::new() }
    }
}

fn path(root: &Path) -> PathBuf {
    root.join(DIR).join(FILE)
}

pub fn load(root: &Path) -> OrderFile {
    match fs::read_to_string(path(root)) {
        Ok(s) => serde_json::from_str(&s).unwrap_or_else(|e| {
            eprintln!("[order] {} is not valid JSON, ignoring it: {e}", path(root).display());
            OrderFile::default()
        }),
        Err(_) => OrderFile::default(),
    }
}

pub fn save(root: &Path, order: &OrderFile) -> Result<(), String> {
    let dir = root.join(DIR);
    fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let json = serde_json::to_string_pretty(order).map_err(|e| e.to_string())?;
    write_atomic(&path(root), json.as_bytes())
}

/// Una nota cambió de id (se renombró su archivo): actualizar las listas que la nombran.
pub fn rename_id(root: &Path, old: &str, new: &str) -> Result<(), String> {
    let mut order = load(root);
    let mut changed = false;
    for list in order.lists.values_mut() {
        for id in list.ids.iter_mut().filter(|id| id.as_str() == old) {
            *id = new.to_string();
            changed = true;
        }
    }
    if changed { save(root, &order) } else { Ok(()) }
}

pub fn set_list(root: &Path, key: &str, ids: Vec<String>, active: bool) -> Result<OrderFile, String> {
    if key.is_empty() || key.len() > 4096 {
        return Err("invalid list key".into());
    }
    let mut order = load(root);
    if ids.is_empty() && !active {
        order.lists.remove(key);
    } else {
        order.lists.insert(key.to_string(), ListOrder { active, ids });
    }
    save(root, &order)?;
    Ok(order)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_remove() {
        let root = std::env::temp_dir().join(format!("warnotes-order-test-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        assert_eq!(load(&root), OrderFile::default());

        let o = set_list(&root, "tag:Cursos", vec!["b.md".into(), "a.md".into()], true).unwrap();
        assert_eq!(load(&root), o);
        assert_eq!(o.lists["tag:Cursos"].ids, vec!["b.md", "a.md"]);

        let o = set_list(&root, "tag:Cursos", vec![], false).unwrap();
        assert!(o.lists.is_empty());
        fs::remove_dir_all(&root).unwrap();
    }
}
