//! Workspaces: cada uno es un data dir propio (`notes/` + `attachments/`).
//! La lista vive en la config de la app (~/.config/app.warnotes/),
//! nunca dentro de las carpetas de notas. Quitar un workspace de la lista
//! no borra ni toca ningún archivo.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub name: String,
    pub path: PathBuf,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    #[serde(default)]
    pub workspaces: Vec<Workspace>,
    #[serde(default)]
    pub active: Option<PathBuf>,
    /// Formato viejo (un solo data dir): se migra a un workspace al cargar.
    #[serde(default, skip_serializing)]
    data_dir: Option<PathBuf>,
}

pub fn default_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string())
}

impl Config {
    pub fn new(workspaces: Vec<Workspace>, active: Option<PathBuf>) -> Self {
        Self { workspaces, active, data_dir: None }
    }

    pub fn migrate(mut self) -> Self {
        if let Some(dir) = self.data_dir.take() {
            self.add(dir.clone());
            self.active.get_or_insert(dir);
        }
        self
    }

    pub fn contains(&self, path: &Path) -> bool {
        self.workspaces.iter().any(|w| w.path == path)
    }

    /// Idempotente: si ya está, no lo duplica.
    pub fn add(&mut self, path: PathBuf) {
        if !self.contains(&path) {
            self.workspaces.push(Workspace { name: default_name(&path), path });
        }
    }

    /// Quita de la lista (no toca archivos). Si era el activo, pasa al primero que quede.
    pub fn remove(&mut self, path: &Path) {
        self.workspaces.retain(|w| w.path != path);
        if self.active.as_deref() == Some(path) {
            self.active = self.workspaces.first().map(|w| w.path.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_old_single_dir() {
        let c: Config = serde_json::from_str(r#"{ "dataDir": "/x/Notas" }"#).unwrap();
        let c = c.migrate();
        assert_eq!(c.workspaces, vec![Workspace { name: "Notas".into(), path: "/x/Notas".into() }]);
        assert_eq!(c.active.as_deref(), Some(Path::new("/x/Notas")));
        assert!(!serde_json::to_string(&c).unwrap().contains("dataDir"));
    }

    #[test]
    fn add_is_idempotent_and_remove_falls_back() {
        let mut c = Config::default();
        c.add("/a/Work".into());
        c.add("/a/Work".into());
        c.add("/a/Personal".into());
        assert_eq!(c.workspaces.len(), 2);
        c.active = Some("/a/Work".into());
        c.remove(Path::new("/a/Work"));
        assert_eq!(c.active.as_deref(), Some(Path::new("/a/Personal")));
        c.remove(Path::new("/a/Personal"));
        assert_eq!(c.active, None);
    }
}
