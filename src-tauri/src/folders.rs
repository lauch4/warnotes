//! Carpetas creadas a mano que todavía pueden estar vacías.
//! En Notable una carpeta (tag) existe solo si alguna nota la usa; para poder
//! crearla antes de llenarla se guarda en `<data-dir>/.warnotes/folders.json`.

use crate::fsutil::write_atomic;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
struct FoldersFile {
    version: u32,
    folders: Vec<String>,
}

fn path(root: &Path) -> PathBuf {
    root.join(".warnotes").join("folders.json")
}

/// " Linux / Storage/ " -> "Linux/Storage". Vacío si no queda nada.
pub fn normalize(folder: &str) -> String {
    folder
        .split('/')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("/")
}

pub fn load(root: &Path) -> Vec<String> {
    fs::read_to_string(path(root))
        .ok()
        .and_then(|s| serde_json::from_str::<FoldersFile>(&s).ok())
        .map(|f| f.folders)
        .unwrap_or_default()
}

pub fn add(root: &Path, folder: &str) -> Result<Vec<String>, String> {
    let folder = normalize(folder);
    if folder.is_empty() {
        return Err("folder name is empty".into());
    }
    let mut folders = load(root);
    if !folders.contains(&folder) {
        folders.push(folder);
        folders.sort();
        let dir = root.join(".warnotes");
        fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let json = serde_json::to_string_pretty(&FoldersFile { version: 1, folders: folders.clone() })
            .map_err(|e| e.to_string())?;
        write_atomic(&path(root), json.as_bytes())?;
    }
    Ok(folders)
}

/// Saca carpetas de la lista (solo la lista: ninguna nota cambia).
pub fn remove(root: &Path, gone: &[String]) -> Result<(), String> {
    let all = load(root);
    let folders: Vec<String> = all.iter().filter(|f| !gone.contains(f)).cloned().collect();
    if folders.len() == all.len() {
        return Ok(());
    }
    let json = serde_json::to_string_pretty(&FoldersFile { version: 1, folders }).map_err(|e| e.to_string())?;
    write_atomic(&path(root), json.as_bytes())
}

/// Reemplaza la lista entera (renombrar o borrar una carpeta, y su Undo). Normaliza, saca
/// vacías y repetidas, y ordena. Solo la lista: ninguna nota cambia. Si queda igual, no escribe.
pub fn set(root: &Path, list: &[String]) -> Result<Vec<String>, String> {
    let mut folders: Vec<String> = list.iter().map(|f| normalize(f)).filter(|f| !f.is_empty()).collect();
    folders.sort();
    folders.dedup();
    if folders == load(root) {
        return Ok(folders);
    }
    let dir = root.join(".warnotes");
    fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let json = serde_json::to_string_pretty(&FoldersFile { version: 1, folders: folders.clone() }).map_err(|e| e.to_string())?;
    write_atomic(&path(root), json.as_bytes())?;
    Ok(folders)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_dedups() {
        assert_eq!(normalize(" Linux / Storage/ "), "Linux/Storage");
        let root = std::env::temp_dir().join(format!("warnotes-folders-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        add(&root, "Linux/Storage").unwrap();
        let all = add(&root, " Linux/Storage ").unwrap();
        assert_eq!(all, vec!["Linux/Storage"]);
        assert!(add(&root, " / ").is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn set_replaces_the_list() {
        let root = std::env::temp_dir().join(format!("warnotes-folders-set-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        add(&root, "SSSH").unwrap();
        add(&root, "Linux/Storage").unwrap();
        // Renombrar: la vieja sale, la nueva entra normalizada, sin repetidas ni vacías.
        let after = set(&root, &[" OpenSSH ".into(), "Linux/Storage".into(), "Linux/Storage".into(), " / ".into()]).unwrap();
        assert_eq!(after, vec!["Linux/Storage", "OpenSSH"]);
        assert_eq!(load(&root), after);
        // Undo: vuelve a la lista de antes, tal cual.
        assert_eq!(set(&root, &["SSSH".into(), "Linux/Storage".into()]).unwrap(), vec!["Linux/Storage", "SSSH"]);
        // Lista vacía: queda el archivo, sin carpetas.
        assert!(set(&root, &[]).unwrap().is_empty());
        assert!(load(&root).is_empty());
        fs::remove_dir_all(&root).unwrap();
    }
}
