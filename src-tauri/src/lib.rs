mod edit;
mod export;
mod folders;
mod fsutil;
mod note;
mod order;
mod search;
mod vault;
mod workspace;

use notify::event::{AccessKind, AccessMode};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use vault::{Vault, VaultInfo};
use workspace::{Config, Workspace};

/// Los comandos son `#[tauri::command(async)]`: los síncronos corren en el hilo de GTK, y una
/// búsqueda o un guardado lento congelaba la ventana ("no responde"). La excepción es get_startup:
/// corre una vez, al abrir. El Mutex los ordena entre sí.
#[derive(Default)]
struct AppState(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    vault: Option<Vault>,
    notes: Vec<note::NoteMeta>,
    /// Se mantiene vivo mientras el vault esté abierto; al reemplazarlo deja de vigilar.
    _watcher: Option<RecommendedWatcher>,
    error: Option<String>,
    config: Config,
    /// false con WARNOTES_DATA_DIR: la lista de workspaces no se guarda.
    persist: bool,
    /// Índice de búsqueda en memoria del workspace abierto.
    search: Option<search::SearchIndex>,
}

/// Guarda el escaneo nuevo y pone al día el índice de búsqueda (solo lo que cambió).
fn store_scan(inner: &mut Inner, notes: Vec<note::NoteMeta>) {
    let Inner { vault, search, .. } = inner;
    if let (Some(vault), Some(search)) = (vault.as_ref(), search.as_mut()) {
        if let Err(e) = search.sync(vault, &notes) {
            eprintln!("[search] sync: {e}");
        }
    }
    inner.notes = notes;
}

/// Estado de workspaces que recibe el frontend después de cada cambio.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceState {
    vault: Option<VaultInfo>,
    workspaces: Vec<Workspace>,
    active: Option<PathBuf>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Startup {
    #[serde(flatten)]
    ws: WorkspaceState,
    error: Option<String>,
    dev_build: bool,
}

fn workspace_state(inner: &Inner) -> WorkspaceState {
    WorkspaceState {
        vault: inner.vault.as_ref().map(|v| v.info(inner.notes.clone())),
        workspaces: inner.config.workspaces.clone(),
        active: inner.config.active.clone(),
    }
}

/// Config propia de la app. El build de desarrollo usa otro archivo, así nunca
/// hereda las carpetas del build real. No se lee ni se escribe ~/.notable.json.
fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let file = if cfg!(debug_assertions) { "config.dev.json" } else { "config.json" };
    app.path()
        .app_config_dir()
        .map(|d| d.join(file))
        .map_err(|e| e.to_string())
}

fn fixtures_dir() -> PathBuf {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures");
    dir.canonicalize().unwrap_or(dir)
}

fn dev_defaults() -> Config {
    let base = fixtures_dir();
    let work = base.join("work");
    Config::new(
        vec![
            Workspace { name: "Work (fixtures)".into(), path: work.clone() },
            Workspace { name: "Personal (fixtures)".into(), path: base.join("personal") },
        ],
        Some(work),
    )
}

fn load_config(app: &AppHandle) -> Config {
    let saved = config_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Config>(&s).ok())
        .map(Config::migrate);
    match saved {
        Some(c) => c,
        None if cfg!(debug_assertions) => dev_defaults(),
        None => Config::default(),
    }
}

fn save_config(app: &AppHandle, cfg: &Config) -> Result<(), String> {
    let path = config_path(app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("{}: {e}", path.display()))
}

fn persist(app: &AppHandle, inner: &Inner) -> Result<(), String> {
    if inner.persist { save_config(app, &inner.config) } else { Ok(()) }
}

/// Qué workspace abrir al arrancar. El build de desarrollo arranca siempre en los
/// fixtures, aunque la última vez se haya cambiado a otra carpeta.
fn startup_config(app: &AppHandle) -> (Config, bool) {
    if let Some(dir) = std::env::var_os("WARNOTES_DATA_DIR") {
        let dir = PathBuf::from(dir);
        let mut c = Config::default();
        c.add(dir.clone());
        c.active = Some(dir);
        return (c, false);
    }
    let mut c = load_config(app);
    if cfg!(debug_assertions) {
        let work = fixtures_dir().join("work");
        if c.contains(&work) {
            c.active = Some(work);
        }
    }
    (c, true)
}

fn rescan(app: &AppHandle) {
    let state = app.state::<AppState>();
    let info = {
        let mut inner = state.0.lock().unwrap();
        let Some(vault) = inner.vault.as_ref() else { return };
        let notes = vault.scan();
        // Cada escritura propia también despierta al watcher. Si el disco quedó igual a lo que
        // la UI ya tiene, no se avisa: si no, la UI repetía la búsqueda por cada nota movida.
        if notes == inner.notes {
            return;
        }
        let info = vault.info(notes.clone());
        store_scan(&mut inner, notes);
        info
    };
    if let Err(e) = app.emit("vault-changed", info) {
        eprintln!("[watcher] emit: {e}");
    }
}

const DEBOUNCE: Duration = Duration::from_millis(300);

/// Solo cambios reales. Abrir/leer un archivo también genera eventos de inotify
/// (OPEN, CLOSE_NOWRITE): si contaran, el propio escaneo dispararía otro escaneo en loop.
fn is_relevant(e: &Event) -> bool {
    let kind_ok = match e.kind {
        EventKind::Access(AccessKind::Close(AccessMode::Write)) => true,
        EventKind::Access(_) | EventKind::Other => false,
        _ => true,
    };
    kind_ok
        && e.paths.iter().any(|p| {
            !p.file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with('.'))
        })
}

fn start_watcher(app: &AppHandle, notes_dir: &Path) -> Result<RecommendedWatcher, String> {
    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let mut watcher = notify::recommended_watcher(tx).map_err(|e| e.to_string())?;
    watcher
        .watch(notes_dir, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    let handle = app.clone();
    // El hilo termina solo cuando se descarta el watcher (se cierra el canal).
    std::thread::spawn(move || {
        while let Ok(res) = rx.recv() {
            match res {
                Ok(e) if is_relevant(&e) => {}
                Ok(_) => continue,
                Err(e) => {
                    eprintln!("[watcher] {e}");
                    continue;
                }
            }
            // Debounce: esperar a que haya DEBOUNCE sin eventos antes de re-escanear.
            loop {
                match rx.recv_timeout(DEBOUNCE) {
                    Ok(_) => continue,
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            rescan(&handle);
        }
    });
    Ok(watcher)
}

fn open_vault(app: &AppHandle, dir: &Path) -> Result<VaultInfo, String> {
    let vault = Vault::open(dir)?;
    if let Err(e) = app
        .asset_protocol_scope()
        .allow_directory(vault.attachments_dir(), true)
    {
        eprintln!("[vault] asset scope: {e}");
    }
    let notes = vault.scan();
    let watcher = start_watcher(app, &vault.notes_dir())?;
    let info = vault.info(notes.clone());
    let started = std::time::Instant::now();
    let search = search::SearchIndex::new()
        .and_then(|mut s| s.sync(&vault, &notes).map(|_| s))
        .map_err(|e| eprintln!("[search] {e}"))
        .ok();
    eprintln!("[vault] opened: {} (search index: {:?})", vault.root().display(), started.elapsed());
    let state = app.state::<AppState>();
    let mut inner = state.0.lock().unwrap();
    inner.vault = Some(vault);
    inner.notes = notes;
    inner.search = search;
    inner._watcher = Some(watcher);
    inner.error = None;
    Ok(info)
}

fn close_vault(inner: &mut Inner) {
    inner.vault = None;
    inner.notes.clear();
    inner.search = None;
    inner._watcher = None;
}

#[tauri::command]
fn get_startup(state: State<'_, AppState>) -> Startup {
    let inner = state.0.lock().unwrap();
    Startup {
        ws: workspace_state(&inner),
        error: inner.error.clone(),
        dev_build: cfg!(debug_assertions),
    }
}

#[tauri::command(async)]
fn read_note(state: State<'_, AppState>, id: String) -> Result<String, String> {
    let inner = state.0.lock().unwrap();
    inner.vault.as_ref().ok_or("no data directory open")?.read_body(&id)
}

#[tauri::command(async)]
fn open_attachment(app: AppHandle, state: State<'_, AppState>, name: String) -> Result<(), String> {
    let path = {
        let inner = state.0.lock().unwrap();
        inner.vault.as_ref().ok_or("no data directory open")?.attachment_path(&name)?
    };
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Guarda el orden manual de una lista. Único comando que escribe en el data dir,
/// y solo en `.warnotes/order.json` (ver order.rs).
#[tauri::command(async)]
fn set_list_order(
    state: State<'_, AppState>,
    key: String,
    ids: Vec<String>,
    active: bool,
) -> Result<order::OrderFile, String> {
    let inner = state.0.lock().unwrap();
    let vault = inner.vault.as_ref().ok_or("no data directory open")?;
    order::set_list(vault.root(), &key, ids, active)
}

/// Ejecuta una operación sobre el vault abierto y devuelve el vault re-escaneado.
fn with_vault<T>(
    state: &State<'_, AppState>,
    op: impl FnOnce(&Vault) -> Result<T, String>,
) -> Result<(T, VaultInfo), String> {
    let mut inner = state.0.lock().unwrap();
    let (out, info) = {
        let vault = inner.vault.as_ref().ok_or("no data directory open")?;
        let out = op(vault)?;
        (out, vault.info(vault.scan()))
    };
    store_scan(&mut inner, info.notes.clone());
    Ok((out, info))
}

/// Búsqueda dentro de la vista actual (`scope`): All, Favorites, Trash o una carpeta.
#[tauri::command(async)]
fn search(state: State<'_, AppState>, query: String, scope: search::Scope) -> Result<Vec<search::Hit>, String> {
    let mut inner = state.0.lock().unwrap();
    let index = inner.search.as_mut().ok_or("search index not ready")?;
    // Un bug al buscar (texto raro en una nota) devuelve un error en vez de cerrar la app y
    // perder lo que estás escribiendo. El mensaje del pánico queda en el journal.
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| index.search(&query, &scope))) {
        Ok(result) => result.map_err(|e| e.to_string()),
        Err(_) => Err("Search failed on these words (a WarNotes bug). Try other words.".into()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NoteResult {
    id: String,
    vault: VaultInfo,
}

/// Carpetas normalizadas, sin vacías ni repetidas (el orden se respeta).
fn clean_folders(folders: &[String]) -> Vec<String> {
    let mut clean: Vec<String> = Vec::new();
    for f in folders.iter().map(|f| crate::folders::normalize(f)).filter(|f| !f.is_empty()) {
        if !clean.contains(&f) {
            clean.push(f);
        }
    }
    clean
}

/// Cambia las carpetas de una nota (= su `tags:` de Notable).
#[tauri::command(async)]
fn set_note_folders(state: State<'_, AppState>, id: String, folders: Vec<String>) -> Result<VaultInfo, String> {
    let clean = clean_folders(&folders);
    with_vault(&state, |v| v.set_note_folders(&id, &clean)).map(|(_, info)| info)
}

/// Un cambio de una acción en bloque: carpetas nuevas y/o papelera.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NoteChange {
    id: String,
    folders: Option<Vec<String>>,
    deleted: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BulkResult {
    vault: VaultInfo,
    /// Errores por nota ("id: motivo"); las demás se aplicaron igual.
    failed: Vec<String>,
}

/// Acciones en bloque (mover/agregar a carpeta, papelera, deshacer). Cada nota se
/// escribe por separado y de forma atómica; una que falla no frena a las demás.
#[tauri::command(async)]
fn update_notes(state: State<'_, AppState>, changes: Vec<NoteChange>) -> Result<BulkResult, String> {
    let (failed, vault) = with_vault(&state, |v| {
        let mut failed = Vec::new();
        for c in &changes {
            let mut r = Ok(());
            if let Some(f) = &c.folders {
                r = v.set_note_folders(&c.id, &clean_folders(f));
            }
            if let (Ok(()), Some(d)) = (&r, c.deleted) {
                r = v.update_fields(&c.id, &[edit::Field::Flag("deleted", d)]);
            }
            if let Err(e) = r {
                failed.push(e);
            }
        }
        Ok(failed)
    })?;
    Ok(BulkResult { vault, failed })
}

/// Favorito, pin y papelera (Move to Trash / Restore): campos del front matter.
#[tauri::command(async)]
fn set_note_flags(
    state: State<'_, AppState>,
    id: String,
    favorited: Option<bool>,
    pinned: Option<bool>,
    deleted: Option<bool>,
) -> Result<VaultInfo, String> {
    let fields: Vec<edit::Field> = [("favorited", favorited), ("pinned", pinned), ("deleted", deleted)]
        .into_iter()
        .filter_map(|(k, v)| v.map(|b| edit::Field::Flag(k, b)))
        .collect();
    with_vault(&state, |v| v.update_fields(&id, &fields)).map(|(_, info)| info)
}

/// Guarda lo escrito en el editor. No pisa si el archivo cambió en disco desde `expected_mtime`.
#[tauri::command(async)]
fn save_note(state: State<'_, AppState>, id: String, body: String, expected_mtime: i64) -> Result<VaultInfo, String> {
    with_vault(&state, |v| v.save_body(&id, &body, expected_mtime)).map(|(_, info)| info)
}

/// Al terminar de editar: el archivo pasa a llamarse como el título (como Notable).
#[tauri::command(async)]
fn rename_note_to_title(state: State<'_, AppState>, id: String) -> Result<NoteResult, String> {
    with_vault(&state, |v| v.rename_to_title(&id)).map(|(id, vault)| NoteResult { id, vault })
}

#[tauri::command(async)]
fn create_note(state: State<'_, AppState>, folder: Option<String>, favorited: bool) -> Result<NoteResult, String> {
    let folder = folder.map(|f| crate::folders::normalize(&f));
    with_vault(&state, |v| v.create_note("Untitled", folder.as_deref(), favorited))
        .map(|(id, vault)| NoteResult { id, vault })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AttachResult {
    /// Nombres finales en `attachments/` (pueden llevar " (2)" si ya existían).
    names: Vec<String>,
    vault: VaultInfo,
}

/// Arrastrar archivos a la nota: se copian a `attachments/` y se registran en la nota.
#[tauri::command(async)]
fn import_attachments(state: State<'_, AppState>, id: String, paths: Vec<PathBuf>) -> Result<AttachResult, String> {
    with_vault(&state, |v| paths.iter().map(|p| v.import_attachment(&id, p)).collect::<Result<Vec<_>, _>>())
        .map(|(names, vault)| AttachResult { names, vault })
}

/// Pegar una imagen del portapapeles (bytes en base64).
#[tauri::command(async)]
fn save_attachment_data(state: State<'_, AppState>, id: String, name: String, data: String) -> Result<AttachResult, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|e| e.to_string())?;
    with_vault(&state, |v| v.save_attachment_bytes(&id, &name, &bytes))
        .map(|(name, vault)| AttachResult { names: vec![name], vault })
}

/// Saca un adjunto de la lista de la nota (el archivo no se borra).
#[tauri::command(async)]
fn remove_attachment(state: State<'_, AppState>, id: String, name: String) -> Result<VaultInfo, String> {
    with_vault(&state, |v| v.remove_attachment(&id, &name)).map(|(_, info)| info)
}

/// Va a la papelera del sistema (recuperable desde el gestor de archivos), nunca `rm`.
#[tauri::command(async)]
fn delete_note_permanently(state: State<'_, AppState>, id: String) -> Result<VaultInfo, String> {
    with_vault(&state, |v| v.trash_note(&id)).map(|(_, info)| info)
}

#[tauri::command(async)]
fn open_note_external(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let path = {
        let inner = state.0.lock().unwrap();
        inner.vault.as_ref().ok_or("no data directory open")?.note_file(&id)?
    };
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Crea una carpeta (puede quedar vacía) en `.warnotes/folders.json`.
#[tauri::command(async)]
fn create_folder(state: State<'_, AppState>, path: String) -> Result<VaultInfo, String> {
    let inner = state.0.lock().unwrap();
    let vault = inner.vault.as_ref().ok_or("no data directory open")?;
    crate::folders::add(vault.root(), &path)?;
    Ok(vault.info(inner.notes.clone()))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum ExportFormat {
    Md,
    Html,
    Pdf,
    Docx,
}

/// Exporta una nota a `path` (elegido por el usuario). `html` = render de la vista
/// previa, para HTML y PDF. Nunca escribe dentro del data dir.
#[tauri::command]
async fn export_note(
    app: AppHandle,
    id: String,
    format: ExportFormat,
    path: PathBuf,
    html: Option<String>,
) -> Result<(), String> {
    let (body, title, attachments, root) = {
        let state = app.state::<AppState>();
        let inner = state.0.lock().unwrap();
        let vault = inner.vault.as_ref().ok_or("no data directory open")?;
        let title = inner.notes.iter().find(|n| n.id == id).map(|n| n.title.clone()).unwrap_or_else(|| id.clone());
        (vault.read_body(&id)?, title, vault.attachments_dir(), vault.root().to_path_buf())
    };
    let parent = path
        .parent()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("invalid export path")?;
    if parent.starts_with(&root) {
        return Err("Choose a folder outside your notes folder: an export there would become another note.".into());
    }
    let need_html = || html.clone().ok_or_else(|| "missing rendered HTML".to_string());
    match format {
        ExportFormat::Md => export::export_markdown(&body, &attachments, &path),
        ExportFormat::Html => fs::write(&path, export::standalone_html(&title, &need_html()?, &attachments))
            .map_err(|e| format!("{}: {e}", path.display())),
        ExportFormat::Docx => fs::write(&path, export::markdown_to_docx(&body, &attachments)?)
            .map_err(|e| format!("{}: {e}", path.display())),
        ExportFormat::Pdf => {
            let doc = export::standalone_html(&title, &need_html()?, &attachments);
            let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("export");
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or_default();
            let tmp = dir.join(format!("{stamp}.html"));
            fs::write(&tmp, doc).map_err(|e| e.to_string())?;
            let app2 = app.clone();
            let tmp2 = tmp.clone();
            let res = tauri::async_runtime::spawn_blocking(move || pdf::print_to_pdf(&app2, &tmp2, &path))
                .await
                .map_err(|e| e.to_string())?;
            let _ = fs::remove_file(&tmp);
            res
        }
    }
}

/// Agrega una carpeta como workspace y la abre.
/// Async: corre fuera del main thread, así el diálogo bloqueante no congela la UI.
#[tauri::command]
async fn add_workspace(app: AppHandle) -> Result<Option<WorkspaceState>, String> {
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Add workspace: choose a folder (an existing workspace, or a new one)")
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let Some(path) = prepare_workspace_dir(&app, picked.into_path().map_err(|e| e.to_string())?)? else {
        return Ok(None);
    };
    open_vault(&app, &path)?;
    let state = app.state::<AppState>();
    let mut inner = state.0.lock().unwrap();
    let root = inner.vault.as_ref().map(|v| v.root().to_path_buf()).unwrap_or(path);
    inner.config.add(root.clone());
    inner.config.active = Some(root);
    persist(&app, &inner)?;
    Ok(Some(workspace_state(&inner)))
}

/// Carpeta elegida como workspace -> carpeta a abrir.
/// - Si elegiste la propia `notes/` de un workspace, se usa la de arriba.
/// - Si no tiene `notes/`, se pregunta y se crean `notes/` y `attachments/` (nada más:
///   no se mueve ni se toca ningún archivo que ya esté ahí). None = canceló.
fn prepare_workspace_dir(app: &AppHandle, picked: PathBuf) -> Result<Option<PathBuf>, String> {
    let mut path = picked;
    if path.file_name().is_some_and(|n| n == "notes") && !path.join("notes").is_dir() {
        if let Some(parent) = path.parent() {
            path = parent.to_path_buf();
        }
    }
    if path.join("notes").is_dir() {
        return Ok(Some(path));
    }
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.display().to_string());
    let loose = fs::read_dir(&path)
        .map(|it| it.flatten().filter(|e| Vault::is_note_path(&e.path()) && e.path().is_file()).count())
        .unwrap_or(0);
    let mut msg = format!(
        "“{name}” isn't a workspace yet.\n\nCreate a new workspace here? WarNotes will add two folders inside it: notes/ (your notes) and attachments/ (images and files)."
    );
    if loose > 0 {
        msg.push_str(&format!(
            "\n\nThe {loose} note file(s) already in this folder stay where they are and won't be shown: WarNotes reads notes from notes/."
        ));
    }
    let create = app
        .dialog()
        .message(msg)
        .title("New workspace")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom("Create workspace".into(), "Cancel".into()))
        .blocking_show();
    if !create {
        return Ok(None);
    }
    for sub in ["notes", "attachments"] {
        fs::create_dir_all(path.join(sub)).map_err(|e| format!("{}: {e}", path.join(sub).display()))?;
    }
    Ok(Some(path))
}

#[tauri::command(async)]
fn switch_workspace(app: AppHandle, path: PathBuf) -> Result<WorkspaceState, String> {
    if !app.state::<AppState>().0.lock().unwrap().config.contains(&path) {
        return Err(format!("{} is not in the workspace list", path.display()));
    }
    open_vault(&app, &path)?;
    let state = app.state::<AppState>();
    let mut inner = state.0.lock().unwrap();
    inner.config.active = Some(path);
    persist(&app, &inner)?;
    Ok(workspace_state(&inner))
}

/// Quita de la lista. No borra ni modifica ningún archivo de la carpeta.
#[tauri::command(async)]
fn remove_workspace(app: AppHandle, path: PathBuf) -> Result<WorkspaceState, String> {
    let next = {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().unwrap();
        let was_active = inner.config.active.as_deref() == Some(path.as_path());
        inner.config.remove(&path);
        persist(&app, &inner)?;
        if was_active {
            close_vault(&mut inner);
            inner.config.active.clone()
        } else {
            None
        }
    };
    if let Some(next) = next {
        if let Err(e) = open_vault(&app, &next) {
            app.state::<AppState>().0.lock().unwrap().error = Some(e);
        }
    }
    let state = app.state::<AppState>();
    let inner = state.0.lock().unwrap();
    Ok(workspace_state(&inner))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // La versión de desarrollo es otra app para GNOME (otro ícono en el dock, "WarNotes Dev"):
    // el app_id de Wayland sale del nombre del programa. Ver tauri.dev.conf.json y scripts/install.sh.
    #[cfg(all(target_os = "linux", debug_assertions))]
    gtk::glib::set_prgname(Some("warnotes-dev"));

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let (config, persist) = startup_config(&handle);
            let active = config.active.clone();
            {
                let state = handle.state::<AppState>();
                let mut inner = state.0.lock().unwrap();
                inner.config = config;
                inner.persist = persist;
            }
            if let Some(dir) = active {
                if let Err(e) = open_vault(&handle, &dir) {
                    eprintln!("[vault] {e}");
                    handle.state::<AppState>().0.lock().unwrap().error = Some(e);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_startup,
            read_note,
            open_attachment,
            set_list_order,
            search,
            set_note_folders,
            update_notes,
            set_note_flags,
            save_note,
            rename_note_to_title,
            create_note,
            delete_note_permanently,
            open_note_external,
            create_folder,
            export_note,
            import_attachments,
            save_attachment_data,
            remove_attachment,
            add_workspace,
            switch_workspace,
            remove_workspace
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// PDF: WebKit imprime el HTML exportado en una ventana oculta, directo a archivo.
mod pdf {
    use std::path::Path;
    use tauri::AppHandle;

    #[cfg(target_os = "linux")]
    pub fn print_to_pdf(app: &AppHandle, html_file: &Path, out: &Path) -> Result<(), String> {
        use std::sync::{mpsc, Arc, Mutex};
        use std::time::Duration;

        type Reply = Arc<Mutex<Option<mpsc::Sender<Result<(), String>>>>>;
        fn deliver(tx: &Reply, r: Result<(), String>) {
            if let Some(t) = tx.lock().unwrap().take() {
                let _ = t.send(r);
            }
        }

        /// Nombres de las impresoras que ve GTK (gtk_enumerate_printers, de gtkunixprint;
        /// gtk-rs no lo expone). Síncrono: wait = TRUE.
        fn printer_names() -> Vec<String> {
            use std::ffi::{c_char, c_int, c_void, CStr};
            unsafe extern "C" {
                fn gtk_enumerate_printers(
                    func: Option<unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int>,
                    data: *mut c_void,
                    destroy: Option<unsafe extern "C" fn(*mut c_void)>,
                    wait: c_int,
                );
                fn gtk_printer_get_name(printer: *mut c_void) -> *const c_char;
            }
            unsafe extern "C" fn collect(printer: *mut c_void, data: *mut c_void) -> c_int {
                let names = unsafe { &mut *(data as *mut Vec<String>) };
                let name = unsafe { gtk_printer_get_name(printer) };
                if !name.is_null() {
                    names.push(unsafe { CStr::from_ptr(name) }.to_string_lossy().into_owned());
                }
                0 // seguir enumerando
            }
            let mut names: Vec<String> = Vec::new();
            unsafe { gtk_enumerate_printers(Some(collect), &mut names as *mut _ as *mut c_void, None, 1) };
            names
        }

        /// Corre en el hilo de GTK.
        fn start(webview: webkit2gtk::WebView, out_uri: &str, tx: Reply) -> Result<(), String> {

            use webkit2gtk::PrintOperationExt;
            // Solo la impresora virtual "Print to File" de GTK (su nombre está traducido).
            // Si no existe, se aborta: nunca se manda nada a una impresora real.
            let wanted = gtk::glib::dgettext(Some("gtk30"), "Print to File").to_string();
            let printer = printer_names()
                .into_iter()
                .find(|n| *n == wanted || n == "Print to File")
                .ok_or("GTK's virtual \"Print to File\" printer wasn't found: nothing was printed")?;
            let settings = gtk::PrintSettings::new();
            settings.set("printer", Some(&printer));
            settings.set("output-file-format", Some("pdf"));
            settings.set("output-uri", Some(out_uri));
            let setup = gtk::PageSetup::new();
            setup.set_paper_size(&gtk::PaperSize::new(Some("iso_a4")));
            setup.set_top_margin(16.0, gtk::Unit::Mm);
            setup.set_bottom_margin(16.0, gtk::Unit::Mm);
            setup.set_left_margin(16.0, gtk::Unit::Mm);
            setup.set_right_margin(16.0, gtk::Unit::Mm);
            let op = webkit2gtk::PrintOperation::new(&webview);
            op.set_print_settings(&settings);
            op.set_page_setup(&setup);
            let keep = op.clone();
            let ok = tx.clone();
            op.connect_finished(move |_| {
                let _ = &keep;
                deliver(&ok, Ok(()));
            });
            let fail = tx.clone();
            op.connect_failed(move |_, e| deliver(&fail, Err(e.to_string())));
            op.print();
            Ok(())
        }

        let src = tauri::Url::from_file_path(html_file).map_err(|_| "invalid temp path".to_string())?;
        let out_uri = tauri::Url::from_file_path(out).map_err(|_| "invalid output path".to_string())?.to_string();
        let (tx, rx) = mpsc::channel();
        let tx: Reply = Arc::new(Mutex::new(Some(tx)));
        let label = format!(
            "pdf-export-{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or_default()
        );
        let tx_load = tx.clone();
        let window = tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::External(src))
            .visible(false)
            .on_page_load(move |win, payload| {
                if payload.event() != tauri::webview::PageLoadEvent::Finished {
                    return;
                }
                let tx = tx_load.clone();
                let out_uri = out_uri.clone();
                let tx_err = tx_load.clone();
                if let Err(e) = win.with_webview(move |pw| {
                    if let Err(e) = start(pw.inner(), &out_uri, tx.clone()) {
                        deliver(&tx, Err(e));
                    }
                }) {
                    deliver(&tx_err, Err(e.to_string()));
                }
            })
            .build()
            .map_err(|e| e.to_string())?;
        let res = rx
            .recv_timeout(Duration::from_secs(90))
            .unwrap_or_else(|_| Err("PDF export timed out".into()));
        let _ = window.destroy();
        res
    }

    #[cfg(not(target_os = "linux"))]
    pub fn print_to_pdf(_app: &AppHandle, _html_file: &Path, _out: &Path) -> Result<(), String> {
        Err("PDF export isn't available on this system yet".into())
    }
}
