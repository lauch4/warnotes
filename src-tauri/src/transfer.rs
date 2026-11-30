//! Mover notas (o carpetas enteras) de un workspace a otro.
//!
//! Cada workspace es una carpeta con `notes/` y `attachments/`. Mover una nota es mover su archivo
//! y los adjuntos que usa. Las carpetas de WarNotes viajan solas: son la línea `tags:` del archivo.
//!
//! Orden, para que un corte a mitad nunca pierda nada: 1) copiar los adjuntos y la nota al destino
//! (jamás sobre un archivo que ya existe), con fsync; 2) releer y comparar; 3) recién entonces el
//! original va a la papelera del sistema (nunca `rm`). Si algo falla, se borra la copia que se acaba
//! de crear y el original queda como estaba. Cada nota es independiente de las demás.

use crate::edit::{self, Defaults, Field};
use crate::export::{link_end, percent_decode};
use crate::folders;
use crate::note::{self, NoteMeta};
use crate::vault::{safe_relative, Vault};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use crate::fsutil::create_atomic;
use std::fs::{self, File};
use std::io::{self, BufReader, Read};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

const ATT: &str = "@attachment/";
const NOTE: &str = "@note/";

/// Cómo se saca el original: la papelera del sistema. Parámetro para que los tests no la ensucien.
pub type Discard<'a> = &'a dyn Fn(&Path) -> Result<(), String>;

/// Una nota que se mueve: su id en el origen y en el destino. Al pedirlo, `to` es el nombre que
/// tiene que tener (al deshacer, el original); en el resultado, el que quedó: puede llevar " (2)"
/// si ahí ya había una nota con ese nombre de archivo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Moved {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub moved: Vec<Moved>,
    /// "id: motivo" de cada nota que no se pudo mover (queda donde estaba).
    pub failed: Vec<String>,
    pub undo: Undo,
}

/// Lo que hace falta para deshacer sin llevarse nada que ya estuviera en el destino.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Undo {
    /// Adjuntos que creó la mudanza (los que ya estaban no se sacan al deshacer).
    pub attachments: BTreeSet<String>,
    /// Carpetas vacías que se movieron, y de esas, las que el destino no tenía.
    pub folders: Vec<String>,
    pub new_folders: Vec<String>,
}

/// Qué pasaría al mover: para avisar antes de confirmar. No escribe nada.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub attachments: usize,
    /// Links entre notas que se cortan: los dos lados quedarían en workspaces distintos.
    pub broken_links: usize,
    /// Notas cuyo nombre de archivo ya existe en el destino (llegan con " (2)").
    pub renamed: usize,
}

/// El destino tiene que ser otro workspace: sin carpetas compartidas (tampoco por un symlink) ni una
/// dentro de otra. Con los adjuntos compartidos, "sacar el original" sacaría la única copia.
pub fn check_target(src: &Vault, dst: &Vault) -> Result<(), String> {
    let real = |p: PathBuf| p.canonicalize().unwrap_or(p);
    let pairs = [(src.notes_dir(), dst.notes_dir(), "notes"), (src.attachments_dir(), dst.attachments_dir(), "attachments")];
    for (a, b, what) in pairs {
        let (a, b) = (real(a), real(b));
        if a.starts_with(&b) || b.starts_with(&a) {
            return Err(format!("Those two workspaces share the same {what} folder."));
        }
    }
    Ok(())
}

/// ¿`raw` empieza con `name`? Acepta el nombre tal cual o codificado ("a%20b.png"). Devuelve dónde termina.
fn match_name(raw: &str, name: &str) -> Option<usize> {
    let (r, n) = (raw.as_bytes(), name.as_bytes());
    let (mut i, mut j) = (0, 0);
    while j < n.len() {
        let hex = (r.get(i) == Some(&b'%'))
            .then(|| raw.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()))
            .flatten();
        match hex {
            Some(v) if v == n[j] => i += 3,
            _ if r.get(i) == Some(&n[j]) => i += 1,
            _ => return None,
        }
        j += 1;
    }
    // "foto.png" no es una referencia a "foto.pn": después no puede seguir el nombre.
    let next = raw.get(i..)?.chars().next();
    (!next.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '%')).then_some(i)
}

/// Adjuntos que nombra el cuerpo: (inicio y fin del nombre en `body`, nombre del archivo).
fn body_refs(body: &str, files: &BTreeSet<String>) -> Vec<(usize, usize, String)> {
    let mut out = Vec::new();
    let mut pos = 0;
    while let Some(found) = body[pos..].find(ATT) {
        let start = pos + found + ATT.len();
        let best = files
            .iter()
            .filter_map(|f| match_name(&body[start..], f).map(|end| (start, start + end, f.clone())))
            .max_by_key(|m| m.2.len());
        pos = best.as_ref().map_or(start, |m| m.1);
        out.extend(best);
    }
    out
}

/// Archivos de `attachments/`, con ruta relativa.
fn attachment_files(vault: &Vault) -> BTreeSet<String> {
    let dir = vault.attachments_dir();
    WalkDir::new(&dir)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.path().strip_prefix(&dir).ok().map(|p| p.to_string_lossy().into_owned()))
        .collect()
}

/// Todo lo que usa una nota: lo que nombra el cuerpo y lo que lista el front matter (si existe).
fn used_by(meta: &NoteMeta, body: &str, files: &BTreeSet<String>) -> BTreeSet<String> {
    let mut used: BTreeSet<String> = body_refs(body, files).into_iter().map(|m| m.2).collect();
    used.extend(meta.attachments.iter().filter(|a| files.contains(*a)).cloned());
    used
}

/// Notas que nombra el cuerpo (`@note/x.md`, con o sin `#título`): (inicio, fin, id).
fn note_refs(body: &str) -> Vec<(usize, usize, String)> {
    body.match_indices(NOTE)
        .map(|(i, _)| {
            let start = i + NOTE.len();
            let end = start + link_end(&body[start..], &['"', '\'', '\n', '>', '#']);
            (start, end, percent_decode(&body[start..end]))
        })
        .collect()
}

fn same_content(a: &Path, b: &Path) -> io::Result<bool> {
    if fs::metadata(a)?.len() != fs::metadata(b)?.len() {
        return Ok(false);
    }
    let (mut ra, mut rb) = (BufReader::new(File::open(a)?), BufReader::new(File::open(b)?));
    let (mut ba, mut bb) = ([0u8; 65536], [0u8; 65536]);
    loop {
        let n = ra.read(&mut ba)?;
        if n == 0 {
            return Ok(rb.read(&mut bb)? == 0);
        }
        if rb.read_exact(&mut bb[..n]).is_err() || ba[..n] != bb[..n] {
            return Ok(false);
        }
    }
}

/// "foto.png" -> "foto-2.png". Sin espacios ni paréntesis: el nombre va adentro de un link Markdown.
fn numbered(name: &str, n: usize) -> String {
    match name.rfind('.').filter(|&i| i > 0 && !name[i..].contains('/')) {
        Some(i) => format!("{}-{n}{}", &name[..i], &name[i..]),
        None => format!("{name}-{n}"),
    }
}

/// Lo creado en el destino por una nota: si después falla algo, se deshace.
#[derive(Default)]
struct Created(Vec<PathBuf>);

impl Created {
    fn undo(&self) {
        for p in self.0.iter().rev() {
            let _ = fs::remove_file(p);
        }
    }
}

/// Copia un adjunto y devuelve su nombre en el destino. Si ya está el mismo archivo lo reusa; si
/// hay otro distinto con ese nombre, lo guarda como "nombre-2".
fn copy_attachment(src: &Vault, dst: &Vault, name: &str, created: &mut Created) -> Result<String, String> {
    let from = src.attachments_dir().join(name);
    for n in 1.. {
        let candidate = if n == 1 { name.to_string() } else { numbered(name, n) };
        let to = dst.attachments_dir().join(&candidate);
        if to.symlink_metadata().is_ok() {
            if to.is_file() && same_content(&from, &to).map_err(|e| format!("{name}: {e}"))? {
                return Ok(candidate);
            }
            continue;
        }
        if let Some(dir) = to.parent() {
            fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        }
        let content = File::open(&from).map_err(|e| format!("{name}: {e}"))?;
        create_atomic(&to, content, &from).map_err(|e| format!("{}: {e}", to.display()))?;
        created.0.push(to.clone());
        if !same_content(&from, &to).map_err(|e| format!("{name}: {e}"))? {
            return Err(format!("{name}: the copy doesn't match the original"));
        }
        return Ok(candidate);
    }
    unreachable!()
}

/// Un id de nota como destino de un link.
fn encode_link(id: &str) -> String {
    id.chars()
        .map(|c| if "% ()#\"'<>".contains(c) { format!("%{:02X}", c as u32) } else { c.to_string() })
        .collect()
}

/// Texto de la nota para el destino: idéntico, salvo los adjuntos y las notas mudadas con ella que
/// tuvieron que cambiar de nombre (si no, sus links abrirían OTRA nota del destino).
fn retarget(
    text: &str,
    meta: &NoteMeta,
    files: &BTreeSet<String>,
    renames: &BTreeMap<String, String>,
    notes: &BTreeMap<String, String>,
) -> Result<String, String> {
    let body = note::body(text);
    let mut edits: Vec<(usize, usize, String)> = Vec::new();
    for (start, end, name) in body_refs(body, files) {
        let Some(to) = renames.get(&name) else { continue };
        // Conserva cómo estaba escrito ("a%20b.png"): solo se inserta el "-2".
        let n = (2..).find(|&n| numbered(&name, n) == *to).unwrap_or(2);
        edits.push((start, end, numbered(&body[start..end], n)));
    }
    for (start, end, id) in note_refs(body) {
        if let Some(to) = notes.get(&id).filter(|to| **to != id) {
            edits.push((start, end, encode_link(to)));
        }
    }
    if edits.is_empty() && renames.is_empty() {
        return Ok(text.to_string());
    }
    edits.sort();
    let mut new_body = String::with_capacity(body.len() + 16);
    let mut last = 0;
    for (start, end, to) in edits {
        new_body.push_str(&body[last..start]);
        new_body.push_str(&to);
        last = end;
    }
    new_body.push_str(&body[last..]);
    let list = meta.attachments.iter().map(|a| renames.get(a).unwrap_or(a).clone()).collect();
    let defaults = Defaults { title: &meta.title, created: &meta.created };
    let body_changed = new_body != body;
    edit::apply(text, &[Field::Attachments(list)], body_changed.then_some(new_body.as_str()), &meta.modified, &defaults)
}

/// Con qué nombre llega cada nota: el pedido, o " (2)" si en el destino (o en esta misma mudanza)
/// ya hay una así. Se decide antes de mover nada, para poder corregir los links entre ellas.
fn plan_targets(dst: &Vault, notes: &[Moved]) -> BTreeMap<String, String> {
    let mut taken = HashSet::new();
    let mut plan = BTreeMap::new();
    for n in notes {
        let Ok(rel) = safe_relative(&n.to) else { continue };
        let path = dst.notes_dir().join(rel);
        let stem = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
        let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
        let free = |p: &PathBuf| p.symlink_metadata().is_err() && !taken.contains(p);
        let target = std::iter::once(path.clone())
            .chain((2..).map(|i| path.with_file_name(format!("{stem} ({i}){ext}"))))
            .find(free)
            .expect("infinite range");
        plan.insert(n.from.clone(), dst.id_of(&target));
        taken.insert(target);
    }
    plan
}

struct MovedOne {
    used: BTreeSet<String>,
    created_attachments: Vec<String>,
}

fn move_one(
    src: &Vault,
    dst: &Vault,
    id: &str,
    plan: &BTreeMap<String, String>,
    files: &BTreeSet<String>,
    discard: Discard,
) -> Result<MovedOne, String> {
    let (path, text, meta) = src.load_for_edit(id)?;
    if meta.metadata_error {
        return Err(format!("{id}: broken front matter, fix it first"));
    }
    let to = plan.get(id).ok_or_else(|| format!("{id}: invalid target name"))?;
    let used = used_by(&meta, note::body(&text), files);
    let mut created = Created::default();
    let result = (|| {
        let mut renames = BTreeMap::new();
        for name in &used {
            let copy = copy_attachment(src, dst, name, &mut created)?;
            if copy != *name {
                renames.insert(name.clone(), copy);
            }
        }
        let att = dst.attachments_dir();
        let created_attachments = created.0.iter().filter_map(|p| Some(p.strip_prefix(&att).ok()?.to_string_lossy().into_owned())).collect();
        let new_text = retarget(&text, &meta, files, &renames, plan).map_err(|e| format!("{id}: {e}"))?;
        let target = dst.notes_dir().join(safe_relative(to)?);
        let dir = target.parent().ok_or("note has no parent dir")?;
        fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        create_atomic(&target, new_text.as_bytes(), &path).map_err(|e| format!("{}: {e}", target.display()))?;
        created.0.push(target.clone());
        if fs::read(&target).map_err(|e| format!("{id}: {e}"))? != new_text.as_bytes() {
            return Err(format!("{id}: the copy doesn't match the original"));
        }
        // ¿La cambió otro (un editor, Dropbox) mientras se copiaba? Entonces no se mueve.
        if fs::read(&path).map_err(|e| format!("{id}: {e}"))? != text.as_bytes() {
            return Err(format!("{id}: it changed on disk while moving it, try again"));
        }
        discard(&path)?;
        Ok(created_attachments)
    })();
    match result {
        Ok(created_attachments) => Ok(MovedOne { used, created_attachments }),
        Err(e) => {
            created.undo();
            Err(e)
        }
    }
}

/// Mueve notas de `src` a `dst`. Los adjuntos que ya no usa ninguna nota de `src` también se van;
/// con `only` (al deshacer), solo esos: los demás ya estaban antes de la mudanza.
pub fn move_notes(src: &Vault, dst: &Vault, notes: &[Moved], only: Option<&BTreeSet<String>>, discard: Discard) -> Result<Outcome, String> {
    check_target(src, dst)?;
    let files = attachment_files(src);
    let mut out = Outcome::default();
    let mut candidates = BTreeSet::new();
    let mut seen = HashSet::new();
    let notes: Vec<Moved> = notes.iter().filter(|n| seen.insert(n.from.as_str())).cloned().collect();
    let plan = plan_targets(dst, &notes);
    for n in &notes {
        match move_one(src, dst, &n.from, &plan, &files, discard) {
            Ok(m) => {
                out.moved.push(Moved { from: n.from.clone(), to: plan[&n.from].clone() });
                out.undo.attachments.extend(m.created_attachments);
                candidates.extend(m.used.into_iter().filter(|u| only.is_none_or(|o| o.contains(u))));
            }
            Err(e) => out.failed.push(e),
        }
    }
    if !candidates.is_empty() {
        // Ante la duda (una nota que no se puede leer) el adjunto se queda: ya está copiado.
        match still_used(src, &candidates) {
            Some(kept) => {
                for name in candidates.difference(&kept) {
                    if let Err(e) = discard(&src.attachments_dir().join(name)) {
                        eprintln!("[transfer] {name}: {e}");
                    }
                }
            }
            None => eprintln!("[transfer] some notes can't be read: leaving the original attachments"),
        }
    }
    Ok(out)
}

/// De esos adjuntos, los que usa alguna nota de las que quedan. None si alguna no se pudo leer.
fn still_used(vault: &Vault, files: &BTreeSet<String>) -> Option<BTreeSet<String>> {
    let mut kept = BTreeSet::new();
    let dir = vault.notes_dir();
    for e in WalkDir::new(&dir).follow_links(false) {
        let e = e.ok()?;
        if !e.file_type().is_file() || !Vault::is_note_path(e.path()) {
            continue;
        }
        let bytes = fs::read(e.path()).ok()?;
        let meta = note::parse(e.path(), &dir).ok()?;
        if meta.metadata_error {
            return None;
        }
        kept.extend(meta.attachments.iter().filter(|a| files.contains(*a)).cloned());
        // Además, el texto entero: si el nombre aparece en cualquier parte (tal cual, codificado
        // como URL o como HTML), se considera en uso.
        let text = String::from_utf8_lossy(&bytes);
        let html = text.replace("&quot;", "\"").replace("&#39;", "'").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&");
        let decoded = percent_decode(&html);
        kept.extend(files.iter().filter(|f| [&text[..], &html, &decoded].iter().any(|t| t.contains(f.as_str()))).cloned());
    }
    Some(kept)
}

pub fn preview(src: &Vault, dst: &Vault, notes: &[NoteMeta], ids: &[String]) -> Result<Preview, String> {
    check_target(src, dst)?;
    let moving: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let files = attachment_files(src);
    let mut p = Preview::default();
    let mut used = BTreeSet::new();
    let known: HashSet<&str> = notes.iter().map(|n| n.id.as_str()).collect();
    for n in notes {
        let Ok(body) = src.read_body(&n.id) else { continue };
        let goes = moving.contains(n.id.as_str());
        let links: HashSet<String> = note_refs(&body).into_iter().map(|l| l.2).collect();
        p.broken_links += links.iter().filter(|l| known.contains(l.as_str()) && moving.contains(l.as_str()) != goes).count();
        if goes {
            used.extend(used_by(n, &body, &files));
            p.renamed += usize::from(dst.notes_dir().join(&n.id).exists());
        }
    }
    p.attachments = used.len();
    Ok(p)
}

/// Carpetas creadas a mano (pueden estar vacías) dentro de `folder`.
pub fn manual_folders(vault: &Vault, folder: &str) -> Vec<String> {
    let folder = folders::normalize(folder);
    if folder.is_empty() {
        return Vec::new();
    }
    let prefix = format!("{folder}/");
    folders::load(vault.root()).into_iter().filter(|f| *f == folder || f.starts_with(&prefix)).collect()
}

/// Agrega `going` a las de `dst` y saca `take` de las de `src`. Devuelve las que `dst` no tenía.
pub fn move_manual_folders(src: &Vault, dst: &Vault, going: &[String], take: &[String]) -> Result<Vec<String>, String> {
    let had = folders::load(dst.root());
    for f in going {
        folders::add(dst.root(), f)?;
    }
    folders::remove(src.root(), take)?;
    Ok(going.iter().filter(|f| !had.contains(f)).cloned().collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct Env {
        tmp: PathBuf,
        src: Vault,
        dst: Vault,
        /// Lo que fue "a la papelera": acá se guarda el contenido, para comprobar que no se perdió nada.
        trash: RefCell<Vec<(PathBuf, Vec<u8>)>>,
    }

    fn same(id: &str) -> Moved {
        Moved { from: id.into(), to: id.into() }
    }

    impl Env {
        fn new() -> Self {
            static N: AtomicUsize = AtomicUsize::new(0);
            let tmp = std::env::temp_dir().join(format!("warnotes-transfer-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
            let _ = fs::remove_dir_all(&tmp);
            for d in ["a/notes", "a/attachments", "b/notes"] {
                fs::create_dir_all(tmp.join(d)).unwrap();
            }
            let (src, dst) = (Vault::open(&tmp.join("a")).unwrap(), Vault::open(&tmp.join("b")).unwrap());
            Env { tmp, src, dst, trash: RefCell::default() }
        }
        fn note(&self, id: &str, front: &str, body: &str) -> String {
            let text = format!("---\ntitle: T\ncreated: '2024-01-02T03:04:05.000Z'\nmodified: '2024-02-02T03:04:05.000Z'\n{front}---\n\n{body}");
            let p = self.src.notes_dir().join(id);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, &text).unwrap();
            text
        }
        fn att(&self, v: &Vault, name: &str, bytes: &[u8]) {
            let p = v.attachments_dir().join(name);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, bytes).unwrap();
        }
        fn run(&self, ids: &[&str]) -> Outcome {
            let ids: Vec<Moved> = ids.iter().map(|s| same(s)).collect();
            let discard = |p: &Path| {
                self.trash.borrow_mut().push((p.to_path_buf(), fs::read(p).map_err(|e| e.to_string())?));
                fs::remove_file(p).map_err(|e| e.to_string())
            };
            move_notes(&self.src, &self.dst, &ids, None, &discard).unwrap()
        }
        fn read(&self, v: &Vault, id: &str) -> String {
            fs::read_to_string(v.notes_dir().join(id)).unwrap()
        }
    }

    impl Drop for Env {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.tmp);
        }
    }

    #[test]
    fn a_note_moves_byte_for_byte_with_its_attachments_and_folders() {
        let e = Env::new();
        e.att(&e.src, "foto.png", b"png");
        e.att(&e.src, "con espacio.pdf", b"pdf");
        e.att(&e.src, "otra.png", b"de otra nota");
        let text = e.note(
            "sub/Nota.md",
            "tags: [Personal/Viajes, Casa]\nattachments: [con espacio.pdf]\n",
            "# T\n\n![x](@attachment/foto.png)\n",
        );
        let out = e.run(&["sub/Nota.md"]);
        assert!(out.failed.is_empty(), "{:?}", out.failed);
        assert_eq!(out.moved, vec![Moved { from: "sub/Nota.md".into(), to: "sub/Nota.md".into() }]);
        assert_eq!(e.read(&e.dst, "sub/Nota.md"), text);
        assert!(!e.src.notes_dir().join("sub/Nota.md").exists());
        for (f, b) in [("foto.png", &b"png"[..]), ("con espacio.pdf", b"pdf")] {
            assert_eq!(fs::read(e.dst.attachments_dir().join(f)).unwrap(), b);
            assert!(!e.src.attachments_dir().join(f).exists(), "{f} queda huérfano en el origen");
        }
        assert!(e.src.attachments_dir().join("otra.png").exists());
        assert!(!e.dst.attachments_dir().join("otra.png").exists());
        assert_eq!(e.dst.scan()[0].tags, vec!["Personal/Viajes", "Casa"]);
        assert_eq!(e.trash.borrow().len(), 3, "nota + 2 adjuntos, todos recuperables");
        assert_eq!(e.trash.borrow()[0].1, text.as_bytes());
    }

    #[test]
    fn a_shared_attachment_stays_for_the_notes_left_behind() {
        let e = Env::new();
        e.att(&e.src, "compartida.png", b"x");
        e.note("A.md", "", "![](@attachment/compartida.png)\n");
        e.note("B.md", "", "![](@attachment/compartida.png)\n");
        e.run(&["A.md"]);
        assert!(e.src.attachments_dir().join("compartida.png").exists());
        assert!(e.dst.attachments_dir().join("compartida.png").exists());
        e.run(&["B.md"]);
        assert!(!e.src.attachments_dir().join("compartida.png").exists());
    }

    #[test]
    fn an_attachment_listed_with_yaml_escapes_is_still_in_use() {
        let e = Env::new();
        e.att(&e.src, "it's.pdf", b"x");
        e.note("A.md", "attachments: ['it''s.pdf']\n", "x\n");
        e.note("B.md", "attachments: ['it''s.pdf']\n", "y\n");
        e.run(&["A.md"]);
        assert!(e.src.attachments_dir().join("it's.pdf").exists());
        assert!(e.dst.attachments_dir().join("it's.pdf").exists());
        // Con una nota de front matter roto no se sabe qué usa: no se saca ningún adjunto.
        fs::write(e.src.notes_dir().join("Rota.md"), "---\ntags: [a\n---\n\nx").unwrap();
        e.run(&["B.md"]);
        assert!(e.src.attachments_dir().join("it's.pdf").exists());
    }

    #[cfg(unix)]
    #[test]
    fn workspaces_sharing_attachments_by_a_symlink_are_refused() {
        let e = Env::new();
        e.att(&e.src, "foto.png", b"x");
        e.note("A.md", "", "![](@attachment/foto.png)\n");
        std::os::unix::fs::symlink(e.src.attachments_dir(), e.dst.attachments_dir()).unwrap();
        assert!(move_notes(&e.src, &e.dst, &[same("A.md")], None, &|_| Ok(())).unwrap_err().contains("attachments"));
        assert!(e.src.attachments_dir().join("foto.png").exists());
    }

    #[cfg(unix)]
    #[test]
    fn permissions_travel_with_the_note() {
        use std::os::unix::fs::PermissionsExt;
        let e = Env::new();
        e.note("A.md", "", "x\n");
        fs::set_permissions(e.src.notes_dir().join("A.md"), fs::Permissions::from_mode(0o600)).unwrap();
        e.run(&["A.md"]);
        assert_eq!(fs::metadata(e.dst.notes_dir().join("A.md")).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn nothing_in_the_target_is_ever_overwritten() {
        let e = Env::new();
        e.att(&e.src, "mi foto.png", b"nueva");
        e.att(&e.dst, "mi foto.png", b"la que ya estaba");
        e.att(&e.src, "igual.png", b"misma");
        e.att(&e.dst, "igual.png", b"misma");
        fs::write(e.dst.notes_dir().join("Nota.md"), "la que ya estaba").unwrap();
        e.note(
            "Nota.md",
            "attachments: ['mi foto.png', igual.png]\n",
            "![](@attachment/mi%20foto.png) <img src=\"@attachment/mi foto.png\"> ![](@attachment/igual.png)\n",
        );
        let out = e.run(&["Nota.md"]);
        assert_eq!(out.moved[0].to, "Nota (2).md");
        assert_eq!(e.read(&e.dst, "Nota.md"), "la que ya estaba");
        let t = e.read(&e.dst, "Nota (2).md");
        assert!(t.contains("![](@attachment/mi%20foto-2.png) <img src=\"@attachment/mi foto-2.png\"> ![](@attachment/igual.png)"), "{t}");
        assert!(t.contains("modified: '2024-02-02T03:04:05.000Z'"), "la fecha no cambia");
        assert_eq!(e.dst.scan().iter().find(|n| n.id == "Nota (2).md").unwrap().attachments, vec!["mi foto-2.png", "igual.png"]);
        assert_eq!(fs::read(e.dst.attachments_dir().join("mi foto.png")).unwrap(), b"la que ya estaba");
        assert_eq!(fs::read(e.dst.attachments_dir().join("mi foto-2.png")).unwrap(), b"nueva");
        assert!(!e.dst.attachments_dir().join("igual-2.png").exists());
    }

    #[test]
    fn if_the_original_cannot_be_removed_the_target_is_left_as_it_was() {
        let e = Env::new();
        e.att(&e.src, "foto.png", b"png");
        let text = e.note("Nota.md", "", "![](@attachment/foto.png)\n");
        let out = move_notes(&e.src, &e.dst, &[same("Nota.md")], None, &|_| Err("papelera llena".into())).unwrap();
        assert!(out.moved.is_empty() && out.failed[0].contains("papelera llena"));
        assert_eq!(e.read(&e.src, "Nota.md"), text);
        assert!(e.src.attachments_dir().join("foto.png").exists());
        assert_eq!(e.dst.scan().len(), 0);
        assert!(!e.dst.attachments_dir().join("foto.png").exists());
    }

    #[test]
    fn broken_or_unsafe_notes_are_left_alone_and_do_not_stop_the_rest() {
        let e = Env::new();
        fs::write(e.src.notes_dir().join("Rota.md"), "---\ntags: [a\n---\n\nx").unwrap();
        fs::write(e.src.notes_dir().join("Latin1.md"), b"---\ntitle: a\n---\n\n\xe9").unwrap();
        e.note("Bien.md", "", "x\n");
        let out = e.run(&["Rota.md", "Latin1.md", "../fuera.md", "NoExiste.md", "Bien.md", "Bien.md"]);
        assert_eq!(out.failed.len(), 4, "{:?}", out.failed);
        assert_eq!(out.moved.len(), 1);
        assert!(e.src.notes_dir().join("Rota.md").exists() && e.src.notes_dir().join("Latin1.md").exists());
    }

    #[test]
    fn going_and_coming_back_leaves_the_same_bytes() {
        let e = Env::new();
        e.att(&e.src, "foto.png", b"png");
        let text = e.note("Nota.md", "tags: [A/B]\n", "# T\r\n\r\n![](@attachment/foto.png)\r\n");
        // En el destino ya hay una "Nota.md": llega como "(2)", pero vuelve con su nombre.
        fs::write(e.dst.notes_dir().join("Nota.md"), "otra").unwrap();
        let out = e.run(&["Nota.md"]);
        assert_eq!(out.moved[0].to, "Nota (2).md");
        let back: Vec<Moved> = out.moved.iter().map(|m| Moved { from: m.to.clone(), to: m.from.clone() }).collect();
        let discard = |p: &Path| fs::remove_file(p).map_err(|e| e.to_string());
        move_notes(&e.dst, &e.src, &back, Some(&out.undo.attachments), &discard).unwrap();
        assert_eq!(e.read(&e.src, "Nota.md"), text);
        assert_eq!(fs::read(e.src.attachments_dir().join("foto.png")).unwrap(), b"png");
        assert_eq!(e.read(&e.dst, "Nota.md"), "otra");
        assert_eq!(e.dst.scan().len(), 1);
        // Un destino fuera de notes/ se rechaza.
        let out = move_notes(&e.src, &e.dst, &[Moved { from: "Nota.md".into(), to: "../../x.md".into() }], None, &discard).unwrap();
        assert_eq!(out.failed.len(), 1);
        assert!(e.src.notes_dir().join("Nota.md").exists());
    }

    #[test]
    fn the_preview_counts_without_writing() {
        let e = Env::new();
        e.att(&e.src, "foto.png", b"png");
        fs::write(e.dst.notes_dir().join("A.md"), "x").unwrap();
        e.note("A.md", "", "![](@attachment/foto.png) [b](@note/B.md) [c](@note/C%20c.md#parte) [d](@note/D%20(2).md) [no](@note/NoExiste.md)\n");
        e.note("D (2).md", "", "x\n");
        e.note("B.md", "", "[a](@note/A.md)\n");
        e.note("C c.md", "", "x\n");
        let ids = vec!["A.md".to_string(), "C c.md".to_string()];
        let p = preview(&e.src, &e.dst, &e.src.scan(), &ids).unwrap();
        assert_eq!(p, Preview { attachments: 1, broken_links: 3, renamed: 1 });
        assert_eq!(e.src.scan().len(), 4);
        assert_eq!(e.dst.scan().len(), 1);
    }

    #[test]
    fn a_workspace_inside_the_notes_of_the_other_is_refused_but_a_sibling_folder_is_fine() {
        let e = Env::new();
        fs::create_dir_all(e.tmp.join("a/notes/adentro/notes")).unwrap();
        let inside = Vault::open(&e.tmp.join("a/notes/adentro")).unwrap();
        assert!(move_notes(&e.src, &inside, &[], None, &|_| Ok(())).is_err());
        assert!(move_notes(&e.src, &e.src, &[], None, &|_| Ok(())).is_err());
        // a/ y a/Personal/ (al lado de a/notes): son dos workspaces válidos.
        fs::create_dir_all(e.tmp.join("a/Personal/notes")).unwrap();
        let nested = Vault::open(&e.tmp.join("a/Personal")).unwrap();
        assert!(move_notes(&e.src, &nested, &[], None, &|_| Ok(())).is_ok());
    }

    #[test]
    fn empty_folders_move_with_their_folder_and_undo_leaves_the_ones_that_were_there() {
        let e = Env::new();
        for f in ["Viajes", "Viajes/Italia", "Viajesx", "Otra"] {
            folders::add(e.src.root(), f).unwrap();
        }
        folders::add(e.dst.root(), "Viajes").unwrap();
        folders::add(e.dst.root(), "Viajes/Propia").unwrap();
        let going = manual_folders(&e.src, "Viajes");
        assert_eq!(going, vec!["Viajes", "Viajes/Italia"]);
        let new = move_manual_folders(&e.src, &e.dst, &going, &going).unwrap();
        assert_eq!(new, vec!["Viajes/Italia"]);
        assert_eq!(folders::load(e.src.root()), vec!["Otra", "Viajesx"]);
        assert_eq!(folders::load(e.dst.root()), vec!["Viajes", "Viajes/Italia", "Viajes/Propia"]);
        // Deshacer.
        move_manual_folders(&e.dst, &e.src, &going, &new).unwrap();
        assert_eq!(folders::load(e.src.root()), vec!["Otra", "Viajes", "Viajes/Italia", "Viajesx"]);
        assert_eq!(folders::load(e.dst.root()), vec!["Viajes", "Viajes/Propia"]);
        assert!(manual_folders(&e.src, " / ").is_empty());
    }

    #[test]
    fn links_between_notes_that_move_together_follow_the_new_names() {
        let e = Env::new();
        fs::write(e.dst.notes_dir().join("Setup.md"), "---\ntitle: otra\n---\n\nno soy yo\n").unwrap();
        let a = e.note("A.md", "", "[s](@note/Setup.md#parte) [x](@note/Afuera.md)\n");
        let b = e.note("Setup.md", "", "[a](@note/A.md)\n");
        e.note("Afuera.md", "", "x\n");
        let out = e.run(&["A.md", "Setup.md"]);
        assert!(out.failed.is_empty(), "{:?}", out.failed);
        assert!(e.read(&e.dst, "A.md").contains("[s](@note/Setup%20%282%29.md#parte) [x](@note/Afuera.md)"), "{}", e.read(&e.dst, "A.md"));
        assert_eq!(e.read(&e.dst, "Setup (2).md"), b);
        let back: Vec<Moved> = out.moved.iter().map(|m| Moved { from: m.to.clone(), to: m.from.clone() }).collect();
        let discard = |p: &Path| fs::remove_file(p).map_err(|e| e.to_string());
        move_notes(&e.dst, &e.src, &back, Some(&out.undo.attachments), &discard).unwrap();
        assert_eq!((e.read(&e.src, "A.md"), e.read(&e.src, "Setup.md")), (a, b));
    }

    #[test]
    fn two_notes_never_get_the_same_name() {
        let e = Env::new();
        fs::write(e.dst.notes_dir().join("N.md"), "x").unwrap();
        e.note("N.md", "", "uno\n");
        e.note("N (2).md", "", "dos\n");
        let out = e.run(&["N.md", "N (2).md"]);
        assert_eq!(out.moved.iter().map(|m| m.to.as_str()).collect::<Vec<_>>(), vec!["N (2).md", "N (2) (2).md"]);
        assert!(e.read(&e.dst, "N (2).md").contains("uno") && e.read(&e.dst, "N (2) (2).md").contains("dos"));
    }

    #[test]
    fn undo_keeps_the_attachment_the_target_already_had() {
        let e = Env::new();
        e.att(&e.src, "logo.png", b"x");
        e.att(&e.dst, "logo.png", b"x");
        e.note("A.md", "", "![](@attachment/logo.png)\n");
        let out = e.run(&["A.md"]);
        assert!(out.undo.attachments.is_empty());
        let discard = |p: &Path| fs::remove_file(p).map_err(|e| e.to_string());
        move_notes(&e.dst, &e.src, &[same("A.md")], Some(&out.undo.attachments), &discard).unwrap();
        assert!(e.dst.attachments_dir().join("logo.png").exists());
        assert!(e.src.attachments_dir().join("logo.png").exists());
    }

    #[test]
    fn names_are_matched_whole_raw_or_encoded() {
        assert_eq!(match_name("a%20b.png)", "a b.png"), Some(9));
        assert_eq!(match_name("a b.png)", "a b.png"), Some(7));
        assert_eq!(match_name("a b.pngx", "a b.png"), None);
        assert_eq!(match_name("a%C3%B1o.png\"", "año.png"), Some(12));
        assert_eq!(match_name("100%.png)", "100%.png"), Some(8));
        assert_eq!(match_name("a", "ab"), None);
        assert_eq!(numbered("foto.tar.gz", 2), "foto.tar-2.gz");
        assert_eq!(numbered("sub.d/foto", 3), "sub.d/foto-3");
    }
}
