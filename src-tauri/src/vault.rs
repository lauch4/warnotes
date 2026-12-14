//! Data directory al estilo Notable: `<dir>/notes` y `<dir>/attachments`.
//! Lee y escribe notas. Toda escritura pasa por edit.rs (autoverificación) +
//! fsutil::write_atomic, o crea archivos nuevos sin pisar nunca uno existente.

use crate::note::{self, NoteMeta, NOTE_EXTENSIONS};
use crate::edit::{self, yaml_scalar, Defaults, Field};
use crate::fsutil::write_atomic;
use crate::order::{self, OrderFile};
use chrono::{SecondsFormat, Utc};
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use rayon::prelude::*;
use std::time::Instant;
use walkdir::WalkDir;

pub struct Vault {
    root: PathBuf,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub data_dir: String,
    pub attachments_dir: String,
    pub notes: Vec<NoteMeta>,
    pub order: OrderFile,
    /// Carpetas creadas a mano (pueden estar vacías): `.warnotes/folders.json`.
    pub folders: Vec<String>,
}

fn is_hidden(name: &std::ffi::OsStr) -> bool {
    name.to_string_lossy().starts_with('.')
}

fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Nombre de archivo a partir de un título (como hace Notable al renombrar).
pub fn sanitize_filename(title: &str) -> String {
    let s: String = title
        .chars()
        .map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '-' } else { c })
        .collect();
    let s = s.trim().trim_start_matches('.').trim_end_matches(['.', ' ']);
    // Hasta 120 caracteres y 200 bytes: el límite del disco es 255 bytes, con lugar para " (n).md".
    let mut bytes = 0;
    let s: String = s
        .chars()
        .take(120)
        .take_while(|c| {
            bytes += c.len_utf8();
            bytes <= 200
        })
        .collect();
    if s.trim().is_empty() { "Untitled".into() } else { s.trim().to_string() }
}

/// "Nota.md", y si existe "Nota (2).md", "Nota (3).md"…
pub fn unique_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|n| dir.join(format!("{stem} ({n}).{ext}")))
        .find(|p| !p.exists())
        .expect("infinite range")
}

/// "foto.png" -> "foto.png", y si existe "foto (2).png", "foto (3).png"… (respeta la extensión).
fn unique_file(dir: &Path, name: &str) -> PathBuf {
    let p = Path::new(name);
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let first = dir.join(format!("{stem}{ext}"));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|p| !p.exists())
        .expect("infinite range")
}

/// Nombre de adjunto seguro (sin barras ni caracteres raros), conservando la extensión.
fn attachment_name(name: &str) -> String {
    let p = Path::new(name);
    let stem = sanitize_filename(&p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default());
    let ext: String = p
        .extension()
        .map(|e| e.to_string_lossy().chars().filter(|c| c.is_ascii_alphanumeric()).collect())
        .unwrap_or_default();
    if ext.is_empty() { stem } else { format!("{stem}.{ext}") }
}

/// Rechaza rutas absolutas o con `..`: un id/nombre siempre queda dentro de su carpeta.
pub fn safe_relative(rel: &str) -> Result<&Path, String> {
    let p = Path::new(rel);
    if rel.is_empty() || p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("invalid path: {rel}"));
    }
    Ok(p)
}

impl Vault {
    pub fn open(root: &Path) -> Result<Self, String> {
        let root = root
            .canonicalize()
            .map_err(|e| format!("{}: {e}", root.display()))?;
        if !root.join("notes").is_dir() {
            return Err(format!(
                "{} isn't a notes folder: it has no notes/ subfolder",
                root.display()
            ));
        }
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn notes_dir(&self) -> PathBuf {
        self.root.join("notes")
    }

    pub fn attachments_dir(&self) -> PathBuf {
        self.root.join("attachments")
    }

    pub fn is_note_path(path: &Path) -> bool {
        path.extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .is_some_and(|e| NOTE_EXTENSIONS.contains(&e.as_str()))
    }

    pub fn scan(&self) -> Vec<NoteMeta> {
        let started = Instant::now();
        let notes_dir = self.notes_dir();
        let paths: Vec<PathBuf> = WalkDir::new(&notes_dir)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| e.depth() == 0 || !is_hidden(e.file_name()))
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_file() && Self::is_note_path(e.path()))
            .map(walkdir::DirEntry::into_path)
            .collect();
        // En paralelo: leer y parsear miles de archivos es lo que más tarda al abrir. El orden del
        // resultado es el del recorrido (collect lo respeta), así dos escaneos iguales comparan iguales.
        let notes: Vec<NoteMeta> = paths
            .par_iter()
            .filter_map(|path| match note::parse(path, &notes_dir) {
                Ok(n) => Some(n),
                Err(err) => {
                    eprintln!("[vault] can't read {}: {err}", path.display());
                    None
                }
            })
            .collect();
        eprintln!("[vault] {} notes in {:?}", notes.len(), started.elapsed());
        notes
    }

    pub fn info(&self, notes: Vec<NoteMeta>) -> VaultInfo {
        VaultInfo {
            data_dir: self.root.to_string_lossy().into_owned(),
            attachments_dir: self.attachments_dir().to_string_lossy().into_owned(),
            notes,
            order: order::load(&self.root),
            folders: crate::folders::load(&self.root),
        }
    }

    pub fn read_body(&self, id: &str) -> Result<String, String> {
        let path = self.notes_dir().join(safe_relative(id)?);
        let bytes = fs::read(&path).map_err(|e| format!("{id}: {e}"))?;
        Ok(note::body(&String::from_utf8_lossy(&bytes)).to_string())
    }

    fn note_path(&self, id: &str) -> Result<PathBuf, String> {
        let path = self.notes_dir().join(safe_relative(id)?);
        if !path.is_file() {
            return Err(format!("note not found: {id}"));
        }
        Ok(path)
    }

    pub fn id_of(&self, path: &Path) -> String {
        path.strip_prefix(self.notes_dir())
            .unwrap_or(path)
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/")
    }

    /// Lee una nota para editarla: exige UTF-8 válido (si no, no se toca).
    pub fn load_for_edit(&self, id: &str) -> Result<(PathBuf, String, NoteMeta), String> {
        let path = self.note_path(id)?;
        let bytes = fs::read(&path).map_err(|e| format!("{id}: {e}"))?;
        let text = String::from_utf8(bytes).map_err(|_| format!("{id}: not valid UTF-8, not touching this note"))?;
        let meta = note::parse(&path, &self.notes_dir()).map_err(|e| format!("{id}: {e}"))?;
        Ok((path, text, meta))
    }

    /// Cambia campos del front matter (carpetas, favorito, pin, papelera) SIN tocar
    /// `modified:`: esa fecha es la de la última edición del texto. Organizar no es
    /// editar (si no, reordenar cientos de notas las dejaría a todas con fecha de hoy,
    /// y deshacer una acción no dejaría el archivo igual). Si no cambia nada, no escribe.
    pub fn update_fields(&self, id: &str, fields: &[Field]) -> Result<(), String> {
        let (path, text, meta) = self.load_for_edit(id)?;
        let defaults = Defaults { title: &meta.title, created: &meta.created };
        let new_text = edit::apply(&text, fields, None, &meta.modified, &defaults).map_err(|e| format!("{id}: {e}"))?;
        if new_text == text {
            return Ok(());
        }
        write_atomic(&path, new_text.as_bytes())
    }

    pub fn set_note_folders(&self, id: &str, folders: &[String]) -> Result<(), String> {
        self.update_fields(id, &[Field::Tags(folders.to_vec())])
    }

    /// Guarda el cuerpo desde el editor y actualiza `title:` si cambió la primera línea.
    /// Si el archivo cambió en disco desde `expected_mtime` (otra app, Dropbox), no pisa.
    pub fn save_body(&self, id: &str, body: &str, expected_mtime: i64) -> Result<(), String> {
        let (path, text, meta) = self.load_for_edit(id)?;
        if meta.mtime != expected_mtime {
            return Err(format!(
                "“{}” changed on disk (another app or a sync) since you opened it. Not overwriting: reopen the note.",
                meta.title
            ));
        }
        let title = edit::infer_title(body).unwrap_or_else(|| "Untitled".into());
        let fields: Vec<Field> = if title != meta.title { vec![Field::Title(title.clone())] } else { vec![] };
        let defaults = Defaults { title: &title, created: &meta.created };
        let new_text = edit::apply(&text, &fields, Some(body), &now(), &defaults).map_err(|e| format!("{id}: {e}"))?;
        write_atomic(&path, new_text.as_bytes())
    }

    /// Renombra el archivo según su título, en la misma carpeta (como Notable).
    /// Nunca pisa otro archivo. Devuelve el id nuevo y actualiza el orden manual.
    pub fn rename_to_title(&self, id: &str) -> Result<String, String> {
        let path = self.note_path(id)?;
        let meta = note::parse(&path, &self.notes_dir()).map_err(|e| format!("{id}: {e}"))?;
        let stem = sanitize_filename(&meta.title);
        if path.file_stem().map(|s| s.to_string_lossy() == stem.as_str()).unwrap_or(false) {
            return Ok(id.to_string());
        }
        let ext = path.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| "md".into());
        let dir = path.parent().ok_or("note has no parent dir")?;
        let target = unique_path(dir, &stem, &ext);
        fs::rename(&path, &target).map_err(|e| format!("{id}: {e}"))?;
        let new_id = self.id_of(&target);
        if let Err(e) = order::rename_id(&self.root, id, &new_id) {
            eprintln!("[order] {e}");
        }
        Ok(new_id)
    }

    /// Nota nueva (como Notable): "# Untitled" en `notes/`, con la carpeta y el
    /// favorito de la vista actual. `create_new`: jamás sobrescribe un archivo.
    pub fn create_note(&self, title: &str, folder: Option<&str>, favorited: bool) -> Result<String, String> {
        let now = now();
        let mut lines = vec![
            format!("title: {}", yaml_scalar(title)),
            format!("created: '{now}'"),
            format!("modified: '{now}'"),
        ];
        if let Some(f) = folder.filter(|f| !f.is_empty()) {
            lines.push(format!("tags: [{}]", yaml_scalar(f)));
        }
        if favorited {
            lines.push("favorited: true".into());
        }
        let text = format!("---\n{}\n---\n\n# {title}\n", lines.join("\n"));
        let path = unique_path(&self.notes_dir(), &sanitize_filename(title), "md");
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| format!("{}: {e}", path.display()))?;
        f.write_all(text.as_bytes()).and_then(|_| f.sync_all()).map_err(|e| e.to_string())?;
        Ok(self.id_of(&path))
    }

    /// "Permanently Delete": manda el archivo a la papelera del sistema (recuperable), nunca `rm`.
    pub fn trash_note(&self, id: &str) -> Result<(), String> {
        let path = self.note_path(id)?;
        trash::delete(&path).map_err(|e| format!("{id}: {e}"))
    }

    /// "Delete Permanently" en bloque, desde la papelera de la app: solo notas que están en
    /// ella (`deleted: true`); las demás no se tocan. Cada una va a la papelera del sistema
    /// (recuperable), una por una: la que falla no frena a las otras. Devuelve los errores.
    pub fn trash_deleted_notes(&self, ids: &[String]) -> Vec<String> {
        ids.iter()
            .filter_map(|id| {
                let path = match self.note_path(id) {
                    Ok(p) => p,
                    Err(e) => return Some(e),
                };
                match note::parse(&path, &self.notes_dir()) {
                    Err(e) => Some(format!("{id}: {e}")),
                    Ok(meta) if !meta.deleted => Some(format!("{id}: not in the Trash, left alone")),
                    Ok(_) => trash::delete(&path).err().map(|e| format!("{id}: {e}")),
                }
            })
            .collect()
    }

    /// Agrega archivos a `attachments/` (nunca pisa: "x (2).png") y los registra en la
    /// lista `attachments:` de la nota. Si la nota no se puede escribir, no deja archivos sueltos.
    fn add_attachments(&self, id: &str, write: impl Fn(&Path) -> Result<String, String>) -> Result<Vec<String>, String> {
        let (path, text, meta) = self.load_for_edit(id)?;
        let att = self.attachments_dir();
        fs::create_dir_all(&att).map_err(|e| format!("{}: {e}", att.display()))?;
        let mut added: Vec<String> = Vec::new();
        let result = (|| {
            added = vec![write(&att)?];
            let mut list = meta.attachments.clone();
            for n in &added {
                if !list.contains(n) {
                    list.push(n.clone());
                }
            }
            let defaults = Defaults { title: &meta.title, created: &meta.created };
            let new_text = edit::apply(&text, &[Field::Attachments(list)], None, &now(), &defaults)
                .map_err(|e| format!("{id}: {e}"))?;
            write_atomic(&path, new_text.as_bytes())
        })();
        if let Err(e) = result {
            for n in &added {
                let _ = fs::remove_file(att.join(n));
            }
            return Err(e);
        }
        Ok(added)
    }

    /// Copia un archivo del disco como adjunto de la nota. Devuelve el nombre final.
    pub fn import_attachment(&self, id: &str, source: &Path) -> Result<String, String> {
        if !source.is_file() {
            return Err(format!("{}: not a file", source.display()));
        }
        let name = attachment_name(&source.file_name().unwrap_or_default().to_string_lossy());
        let added = self.add_attachments(id, |att| {
            let target = unique_file(att, &name);
            fs::copy(source, &target).map_err(|e| format!("{}: {e}", source.display()))?;
            Ok(target.file_name().unwrap_or_default().to_string_lossy().into_owned())
        })?;
        Ok(added.into_iter().next().unwrap_or_default())
    }

    /// Guarda bytes (imagen pegada del portapapeles) como adjunto. Nunca pisa un archivo.
    pub fn save_attachment_bytes(&self, id: &str, name: &str, bytes: &[u8]) -> Result<String, String> {
        let name = attachment_name(name);
        let added = self.add_attachments(id, |att| {
            let target = unique_file(att, &name);
            let mut f = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
                .map_err(|e| format!("{}: {e}", target.display()))?;
            f.write_all(bytes).and_then(|_| f.sync_all()).map_err(|e| e.to_string())?;
            Ok(target.file_name().unwrap_or_default().to_string_lossy().into_owned())
        })?;
        Ok(added.into_iter().next().unwrap_or_default())
    }

    /// Saca un adjunto de la lista de la nota. El archivo queda en `attachments/` (no se borra).
    pub fn remove_attachment(&self, id: &str, name: &str) -> Result<(), String> {
        let (path, text, meta) = self.load_for_edit(id)?;
        let list: Vec<String> = meta.attachments.into_iter().filter(|n| n != name).collect();
        let defaults = Defaults { title: &meta.title, created: &meta.created };
        let new_text = edit::apply(&text, &[Field::Attachments(list)], None, &now(), &defaults)
            .map_err(|e| format!("{id}: {e}"))?;
        write_atomic(&path, new_text.as_bytes())
    }

    /// Para los cambios que hace la nota abierta (favorito, carpeta, adjuntos): si el archivo no es
    /// la versión que muestra la UI, no se toca. Si no, la UI tomaría como propia una fecha que no
    /// es la del texto que tiene, y el próximo guardado pisaría el cambio de afuera.
    pub fn expect_mtime(&self, id: &str, expected: Option<i64>) -> Result<(), String> {
        let Some(expected) = expected else { return Ok(()) };
        let meta = note::parse(&self.note_path(id)?, &self.notes_dir()).map_err(|e| format!("{id}: {e}"))?;
        if meta.mtime != expected {
            return Err(format!("“{}” changed on disk (another app or a sync). Nothing was changed: try again.", meta.title));
        }
        Ok(())
    }

    pub fn mtime(&self, id: &str) -> Result<i64, String> {
        note::mtime_ms(&self.note_path(id)?).map_err(|e| format!("{id}: {e}"))
    }

    pub fn note_file(&self, id: &str) -> Result<PathBuf, String> {
        self.note_path(id)
    }

    pub fn attachment_path(&self, name: &str) -> Result<PathBuf, String> {
        let path = self.attachments_dir().join(safe_relative(name)?);
        if !path.is_file() {
            return Err(format!("attachment not found: {name}"));
        }
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn copy_dir(src: &Path, dst: &Path) {
        fs::create_dir_all(dst).unwrap();
        for e in fs::read_dir(src).unwrap() {
            let e = e.unwrap();
            let to = dst.join(e.file_name());
            if e.file_type().unwrap().is_dir() {
                copy_dir(&e.path(), &to);
            } else {
                fs::copy(e.path(), to).unwrap();
            }
        }
    }

    /// Reescribir las mismas carpetas en TODAS las notas de prueba (copia temporal):
    /// el archivo queda igual (a lo sumo se normaliza la línea `modified:` con la misma
    /// fecha); el YAML roto se rechaza intacto.
    #[test]
    fn rewriting_same_folders_keeps_the_file() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/test/notes");
        let tmp = std::env::temp_dir().join(format!("warnotes-rw-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        copy_dir(&src, &tmp.join("notes"));
        let vault = Vault::open(&tmp).unwrap();
        let notes = vault.scan();
        assert_eq!(notes.len(), 35);
        for n in notes {
            let path = vault.notes_dir().join(&n.id);
            let before = fs::read_to_string(&path).unwrap();
            let res = vault.set_note_folders(&n.id, &n.tags);
            let after = fs::read_to_string(&path).unwrap();
            if n.metadata_error {
                assert!(res.is_err(), "{}", n.id);
                assert_eq!(after, before, "{}", n.id);
                continue;
            }
            res.unwrap();
            if note::split_front_matter(&before).0.is_none() {
                assert!(after.ends_with(&before), "{}: body changed", n.id);
                continue;
            }
            let again = note::parse(&path, &vault.notes_dir()).unwrap();
            assert_eq!(again.modified, n.modified, "{}: modified changed", n.id);
            assert_eq!(again.tags, n.tags, "{}", n.id);
            if after != before {
                let diff: Vec<_> = after.lines().zip(before.lines()).filter(|(a, b)| a != b).collect();
                assert!(diff.len() <= 1, "{}: {diff:?}", n.id);
                assert!(diff.iter().all(|d| d.0.starts_with("modified: '")), "{}: {diff:?}", n.id);
            }
            assert_eq!(after.contains("\r\n"), before.contains("\r\n"), "{}: line endings", n.id);
        }
        fs::remove_dir_all(&tmp).unwrap();
    }

    /// Mover de carpeta: cambia `tags:`, conserva `modified:` y el cuerpo.
    #[test]
    fn moving_folders_keeps_modified_and_body() {
        let (tmp, vault) = temp_vault("move");
        let n = vault.scan().into_iter().find(|n| n.id == "Subconsultas.md").unwrap();
        let path = vault.notes_dir().join(&n.id);
        let before = fs::read_to_string(&path).unwrap();
        vault.set_note_folders(&n.id, &["Archivo/SQL".to_string()]).unwrap();
        let after = note::parse(&path, &vault.notes_dir()).unwrap();
        assert_eq!(after.tags, vec!["Archivo/SQL".to_string()]);
        assert_eq!(after.modified, n.modified);
        let text = fs::read_to_string(&path).unwrap();
        assert_eq!(note::split_front_matter(&text).1, note::split_front_matter(&before).1);
        fs::remove_dir_all(&tmp).unwrap();
    }

    /// La lectura en paralelo devuelve siempre el mismo orden (el del recorrido): si no, dos
    /// escaneos del mismo disco comparaban distinto y la UI se actualizaba sin motivo.
    #[test]
    fn parallel_scan_is_complete_and_stable() {
        let (tmp, vault) = temp_vault("parallel-scan");
        for i in 0..300 {
            let dir = vault.notes_dir().join(format!("sub{}", i % 7));
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join(format!("n{i:03}.md")), format!("---\ntitle: N {i}\ntags: [T{}]\n---\n\n# N {i}\n", i % 5)).unwrap();
        }
        let first = vault.scan();
        let ids: std::collections::HashSet<&str> = first.iter().map(|n| n.id.as_str()).collect();
        assert_eq!(ids.len(), first.len(), "ninguna nota repetida");
        assert!((0..300).all(|i| ids.contains(format!("sub{}/n{i:03}.md", i % 7).as_str())));
        for _ in 0..5 {
            assert!(vault.scan() == first);
        }
        fs::remove_dir_all(&tmp).unwrap();
    }

    /// El borrado en bloque solo toca notas que están en la papelera de la app. (El camino que
    /// sí borra no se prueba acá: mandaría archivos a la papelera real de quien corre los tests.)
    #[test]
    fn bulk_delete_skips_notes_outside_the_trash() {
        let (tmp, vault) = temp_vault("bulkdel");
        let live: Vec<String> = vault.scan().into_iter().filter(|n| !n.deleted && !n.metadata_error).take(3).map(|n| n.id).collect();
        assert_eq!(live.len(), 3);
        let mut ids = live.clone();
        ids.push("no-existe.md".into());
        ids.push("../fuera.md".into());
        let failed = vault.trash_deleted_notes(&ids);
        assert_eq!(failed.len(), 5, "{failed:?}");
        assert!(failed[0].ends_with("not in the Trash, left alone"));
        for id in &live {
            assert!(vault.notes_dir().join(id).is_file(), "{id} was touched");
        }
        fs::remove_dir_all(&tmp).unwrap();
    }

    fn temp_vault(tag: &str) -> (PathBuf, Vault) {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/test/notes");
        let tmp = std::env::temp_dir().join(format!("warnotes-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        copy_dir(&src, &tmp.join("notes"));
        let vault = Vault::open(&tmp).unwrap();
        (tmp, vault)
    }

    #[test]
    fn save_body_updates_title_and_rename_follows() {
        let (tmp, vault) = temp_vault("save");
        let n = vault.scan().into_iter().find(|n| n.id == "Subconsultas.md").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(15));
        vault.save_body(&n.id, "# Subconsultas correlacionadas\n\ntexto\n", n.mtime).unwrap();
        let text = fs::read_to_string(vault.notes_dir().join("Subconsultas.md")).unwrap();
        assert!(text.contains("title: Subconsultas correlacionadas\n"));
        assert!(text.contains("tags: [Notebooks/Cursos/SQL]\n"));
        assert!(text.ends_with("---\n\n# Subconsultas correlacionadas\n\ntexto\n"));
        // Con el mtime viejo (alguien más cambió el archivo) no pisa.
        assert!(vault.save_body(&n.id, "otra cosa", n.mtime).is_err());

        order::set_list(vault.root(), "tag:X", vec!["Subconsultas.md".into()], true).unwrap();
        let new_id = vault.rename_to_title(&n.id).unwrap();
        assert_eq!(new_id, "Subconsultas correlacionadas.md");
        assert!(vault.notes_dir().join(&new_id).is_file());
        assert!(!vault.notes_dir().join("Subconsultas.md").exists());
        assert_eq!(order::load(vault.root()).lists["tag:X"].ids, vec![new_id.clone()]);
        // Ya coincide: no hace nada.
        assert_eq!(vault.rename_to_title(&new_id).unwrap(), new_id);
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn create_note_never_overwrites() {
        let (tmp, vault) = temp_vault("create");
        let a = vault.create_note("Untitled", Some("Linux/Storage"), false).unwrap();
        let b = vault.create_note("Untitled", None, true).unwrap();
        assert_eq!((a.as_str(), b.as_str()), ("Untitled.md", "Untitled (2).md"));
        let notes = vault.scan();
        let na = notes.iter().find(|n| n.id == a).unwrap();
        let nb = notes.iter().find(|n| n.id == b).unwrap();
        assert_eq!(na.tags, vec!["Linux/Storage"]);
        assert!(!na.favorited && nb.favorited && nb.tags.is_empty());
        assert_eq!(vault.read_body(&a).unwrap(), "# Untitled\n");
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn attachments_are_copied_never_overwritten_and_listed() {
        let (tmp, vault) = temp_vault("attach");
        let src = tmp.join("foto prueba.png");
        fs::copy(Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/test/attachments/diagrama-joins.png"), &src).unwrap();
        let a = vault.import_attachment("Subconsultas.md", &src).unwrap();
        let b = vault.import_attachment("Subconsultas.md", &src).unwrap();
        assert_eq!((a.as_str(), b.as_str()), ("foto prueba.png", "foto prueba (2).png"));
        assert!(vault.attachments_dir().join(&b).is_file());
        let c = vault.save_attachment_bytes("Subconsultas.md", "../pegada.png", b"png").unwrap();
        assert_eq!(c, "pegada.png", "sin rutas en el nombre");
        let n = vault.scan().into_iter().find(|n| n.id == "Subconsultas.md").unwrap();
        assert_eq!(n.attachments, vec![a.clone(), b.clone(), c.clone()]);
        vault.remove_attachment("Subconsultas.md", &b).unwrap();
        let n = vault.scan().into_iter().find(|n| n.id == "Subconsultas.md").unwrap();
        assert_eq!(n.attachments, vec![a, c]);
        assert!(vault.attachments_dir().join(&b).is_file(), "quitar de la lista no borra el archivo");
        // Nota con YAML roto: error y ningún archivo nuevo en attachments/.
        let before = fs::read_dir(vault.attachments_dir()).unwrap().count();
        assert!(vault.import_attachment("YAML roto.md", &src).is_err());
        assert_eq!(fs::read_dir(vault.attachments_dir()).unwrap().count(), before);
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn changes_from_an_outdated_view_are_refused() {
        let (tmp, vault) = temp_vault("expect");
        let n = vault.scan().into_iter().find(|n| n.id == "Subconsultas.md").unwrap();
        vault.expect_mtime(&n.id, Some(n.mtime)).unwrap();
        vault.expect_mtime(&n.id, None).unwrap();
        assert!(vault.expect_mtime(&n.id, Some(n.mtime - 1)).unwrap_err().contains("changed on disk"));
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn filenames_are_safe() {
        assert_eq!(sanitize_filename("a/b: c?"), "a-b- c-");
        assert_eq!(sanitize_filename(".oculta"), "oculta");
        assert_eq!(sanitize_filename("  "), "Untitled");
        assert_eq!(sanitize_filename(&"a".repeat(300)).len(), 120);
        for long in ["ж", "漢", "😀"] {
            let name = sanitize_filename(&long.repeat(300));
            assert!(name.len() <= 200 && !name.is_empty(), "{}", name.len());
        }
    }

    #[test]
    fn rejects_traversal() {
        assert!(safe_relative("../secreto.md").is_err());
        assert!(safe_relative("/etc/passwd").is_err());
        assert!(safe_relative("a/../../b").is_err());
        assert!(safe_relative("archivo/Nota en subcarpeta.md").is_ok());
    }

    #[test]
    fn scans_fixtures() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/test");
        let vault = Vault::open(&dir).expect("fixtures: correr scripts/gen_fixtures.py");
        let notes = vault.scan();
        assert_eq!(notes.len(), 35);
        let by_id = |id: &str| notes.iter().find(|n| n.id == id).unwrap();
        assert_eq!(by_id("Sin front matter.md").title, "Sin front matter");
        assert!(by_id("YAML roto.md").metadata_error);
        // Solo el YAML roto a propósito: el resto de los fixtures tiene que ser válido.
        assert_eq!(notes.iter().filter(|n| n.metadata_error).count(), 1);
        assert_eq!(by_id("Docker compose tips.md").title, "Docker compose: tips");
        assert_eq!(by_id("Fin de linea Windows.md").title, "Fin de línea Windows");
        assert_eq!(by_id("archivo/Nota en subcarpeta.md").tags, vec!["Pruebas"]);
        assert!(by_id("Borrador viejo.md").deleted);
        assert_eq!(by_id("Joins en SQL.md").attachments, vec!["diagrama-joins.png"]);
        assert!(vault.read_body("Joins en SQL.md").unwrap().starts_with("# Joins en SQL"));
    }
}
