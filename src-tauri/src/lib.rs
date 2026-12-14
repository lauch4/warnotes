mod edit;
mod export;
mod folders;
mod fsutil;
mod note;
mod order;
mod search;
mod transfer;
mod update;
mod vault;
mod workspace;
#[cfg(test)]
mod robustness_tests;

use notify::event::{AccessKind, AccessMode};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Condvar, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use vault::{Vault, VaultInfo};
use workspace::{Config, Workspace};

/// Los comandos son `#[tauri::command(async)]`: los síncronos corren en el hilo de GTK, y una
/// búsqueda o un guardado lento congelaba la ventana ("no responde"). El Mutex los ordena entre sí.
#[derive(Default)]
struct AppState {
    inner: Mutex<Inner>,
    /// Avisa cuando termina de abrirse el workspace o de armarse el índice de búsqueda.
    changed: Condvar,
}

impl AppState {
    /// Si un comando entra en pánico con el lock tomado, el Mutex queda "envenenado" y, con
    /// `unwrap()`, todos los comandos siguientes fallaban también: la app quedaba muerta. El
    /// estado se usa igual; el próximo escaneo del disco lo pone al día.
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Espera, soltando el lock, mientras `busy` sea true (como mucho `max`).
    fn wait_while<'a>(
        &self,
        guard: MutexGuard<'a, Inner>,
        max: Duration,
        busy: impl FnMut(&mut Inner) -> bool,
    ) -> MutexGuard<'a, Inner> {
        match self.changed.wait_timeout_while(guard, max, busy) {
            Ok((g, _)) => g,
            Err(poisoned) => poisoned.into_inner().0,
        }
    }
}

/// WARNOTES_TRACE=1: los tiempos del arranque en stderr, para medirlo. No cambia nada más.
static TRACE_START: OnceLock<(Instant, SystemTime)> = OnceLock::new();

fn trace(label: &str) {
    if std::env::var_os("WARNOTES_TRACE").is_some() {
        let start = TRACE_START.get_or_init(|| (Instant::now(), SystemTime::now())).0;
        eprintln!("[trace] {:>6.1} ms  {label}", start.elapsed().as_secs_f64() * 1000.0);
    }
}

/// Las marcas de la UI (milisegundos desde 1970, como `performance.timeOrigin + now()`).
#[tauri::command(async)]
fn trace_startup(marks: Vec<(String, f64)>) {
    if std::env::var_os("WARNOTES_TRACE").is_none() {
        return;
    }
    let start = TRACE_START.get_or_init(|| (Instant::now(), SystemTime::now())).1;
    let start_ms = start.duration_since(UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64() * 1000.0);
    for (label, at) in marks {
        eprintln!("[trace] {:>6.1} ms  ui: {label}", at - start_ms);
    }
}

/// Registro de errores internos: ~/.local/share/app.warnotes/logs/crash.log.
static CRASH_LOG: OnceLock<PathBuf> = OnceLock::new();
const CRASH_LOG_MAX: u64 = 1_000_000;

/// Cada pánico queda en crash.log (fecha, versión, hilo y lugar del código), además del mensaje de
/// siempre en stderr (el journal): así un "se colgó" se puede diagnosticar después.
fn install_crash_log(app: &AppHandle) {
    let Ok(dir) = app.path().app_log_dir() else { return };
    let path = dir.join("crash.log");
    let _ = CRASH_LOG.set(path.clone());
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        default_hook(info);
        let _ = fs::create_dir_all(&dir);
        if fs::metadata(&path).is_ok_and(|m| m.len() > CRASH_LOG_MAX) {
            let _ = fs::rename(&path, dir.join("crash.old.log"));
        }
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&path) {
            use std::io::Write;
            let thread = std::thread::current();
            let _ = writeln!(
                f,
                "{} WarNotes {} [thread {}] {info}",
                chrono::Local::now().to_rfc3339(),
                env!("CARGO_PKG_VERSION"),
                thread.name().unwrap_or("?")
            );
        }
    }));
}

/// Lo mismo para un comando async: la tarea corre aparte y un pánico vuelve como JoinError.
async fn guard_async<T: Send + 'static>(
    fut: impl std::future::Future<Output = Result<T, String>> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn(fut).await.unwrap_or_else(|_| Err(bug_error()))
}

fn bug_error() -> String {
    let log = CRASH_LOG.get().map_or_else(|| "the system journal".into(), |p| p.display().to_string());
    format!("WarNotes hit a bug and stopped that action. Details: {log}")
}

/// Un pánico dentro de un comando vuelve como error y la UI lo muestra. Sin esto, la tarea moría
/// en silencio y la ventana esperaba para siempre una respuesta (no guardaba, no cerraba).
fn guard<T>(f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    catch_unwind(AssertUnwindSafe(f)).unwrap_or_else(|_| Err(bug_error()))
}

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
    /// Abriendo el workspace al arrancar, en otro hilo: la ventana carga mientras tanto.
    opening: bool,
    /// El índice se arma en otro hilo después de abrir el workspace (no demora la ventana).
    indexing: bool,
    /// Cambia con cada workspace abierto o cerrado: descarta un índice que llega tarde.
    index_gen: u64,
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
    /// "appimage", "deb" o "rpm" si esta copia se puede actualizar sola (update.rs).
    updates: Option<&'static str>,
    /// Textos que no se pudieron guardar y quedaron en la carpeta de recuperación.
    recovered: Vec<PathBuf>,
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
        let mut inner = state.lock();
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
            // Un pánico al re-escanear no mata este hilo: si no, los cambios hechos desde afuera
            // (otro editor, Dropbox) dejaban de verse sin aviso.
            let _ = catch_unwind(AssertUnwindSafe(|| rescan(&handle)));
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
    eprintln!("[vault] opened: {}", vault.root().display());
    let root = vault.root().to_path_buf();
    let generation = {
        let state = app.state::<AppState>();
        let mut inner = state.lock();
        inner.vault = Some(vault);
        inner.notes = notes.clone();
        inner.search = None;
        inner._watcher = Some(watcher);
        inner.error = None;
        inner.indexing = true;
        inner.index_gen += 1;
        inner.index_gen
    };
    build_search_index(app, root, notes, generation);
    Ok(info)
}

/// El índice de búsqueda se arma en otro hilo: con miles de notas tarda medio segundo, y la lista
/// no lo necesita. Una búsqueda que llega antes lo espera (ver `search`).
fn build_search_index(app: &AppHandle, root: PathBuf, notes: Vec<note::NoteMeta>, generation: u64) {
    let handle = app.clone();
    let work = move || {
        let started = Instant::now();
        let built = guard(|| {
            let vault = Vault::open(&root)?;
            let mut index = search::SearchIndex::new().map_err(|e| e.to_string())?;
            index.sync(&vault, &notes).map_err(|e| e.to_string())?;
            Ok(index)
        });
        let state = handle.state::<AppState>();
        let mut inner = state.lock();
        if inner.index_gen != generation {
            return; // Se cambió de workspace mientras tanto: este índice ya no sirve.
        }
        match built {
            Ok(mut index) => {
                // Lo que cambió mientras se armaba (una nota guardada, el watcher) se agrega ahora.
                let Inner { vault, notes, .. } = &*inner;
                if let Some(vault) = vault.as_ref() {
                    if let Err(e) = index.sync(vault, notes) {
                        eprintln!("[search] sync: {e}");
                    }
                }
                inner.search = Some(index);
                eprintln!("[search] index ready: {} notes in {:?}", inner.notes.len(), started.elapsed());
                trace("search index ready");
            }
            Err(e) => eprintln!("[search] {e}"),
        }
        inner.indexing = false;
        drop(inner);
        state.changed.notify_all();
    };
    if let Err(e) = std::thread::Builder::new().name("search-index".into()).spawn(work) {
        eprintln!("[search] {e}");
        stop_indexing(app, generation);
    }
}

fn stop_indexing(app: &AppHandle, generation: u64) {
    let state = app.state::<AppState>();
    let mut inner = state.lock();
    if inner.index_gen == generation {
        inner.indexing = false;
    }
    drop(inner);
    state.changed.notify_all();
}

fn close_vault(inner: &mut Inner) {
    inner.vault = None;
    inner.notes.clear();
    inner.search = None;
    inner._watcher = None;
    inner.indexing = false;
    inner.index_gen += 1;
}

fn recovery_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|d| d.join("recovered")).map_err(|e| e.to_string())
}

fn recovered_files(app: &AppHandle) -> Vec<PathBuf> {
    let Ok(dir) = recovery_dir(app).and_then(|d| fs::read_dir(d).map_err(|e| e.to_string())) else { return Vec::new() };
    let mut files: Vec<PathBuf> = dir.flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
    files.sort();
    files
}

/// Último recurso: una nota no se pudo guardar (disco lleno, cambió en disco, se borró) y se está
/// cerrando o cambiando de nota. El texto queda en una carpeta de la app, fuera de las notas.
#[tauri::command(async)]
fn keep_recovery_copy(app: AppHandle, title: String, body: String) -> Result<PathBuf, String> {
    guard(|| {
        let dir = recovery_dir(&app)?;
        fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let name = format!("{} {}", chrono::Local::now().format("%Y-%m-%d %H%M%S%3f"), vault::sanitize_filename(&title));
        let path = vault::unique_path(&dir, &name, "md");
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        std::io::Write::write_all(&mut f, body.as_bytes()).and_then(|_| f.sync_all()).map_err(|e| e.to_string())?;
        Ok(path)
    })
}

/// Si el workspace todavía se está abriendo (otro hilo, ver setup), espera a que termine.
#[tauri::command(async)]
fn get_startup(app: AppHandle, state: State<'_, AppState>) -> Startup {
    let inner = state.wait_while(state.lock(), STARTUP_WAIT, |i| i.opening);
    trace("startup answered");
    let error = if inner.opening {
        Some("WarNotes is still reading the notes folder after 2 minutes (a slow or disconnected drive?). Close WarNotes and open it again.".into())
    } else {
        inner.error.clone()
    };
    Startup {
        ws: workspace_state(&inner),
        error,
        dev_build: cfg!(debug_assertions),
        updates: update::channel(),
        recovered: recovered_files(&app),
    }
}

#[tauri::command(async)]
fn read_note(state: State<'_, AppState>, id: String) -> Result<NoteBody, String> {
    guard(|| {
        let inner = state.lock();
        let vault = inner.vault.as_ref().ok_or("no data directory open")?;
        // La fecha se toma antes de leer: si el archivo cambia en el medio, se nota después.
        let mtime = vault.mtime(&id)?;
        Ok(NoteBody { body: vault.read_body(&id)?, mtime })
    })
}

/// El texto y la versión (mtime) a la que corresponde.
#[derive(Serialize)]
struct NoteBody {
    body: String,
    mtime: i64,
}

#[tauri::command(async)]
fn open_attachment(app: AppHandle, state: State<'_, AppState>, name: String) -> Result<(), String> {
    guard(|| {
        let path = {
            let inner = state.lock();
            inner.vault.as_ref().ok_or("no data directory open")?.attachment_path(&name)?
        };
        app.opener()
            .open_path(path.to_string_lossy(), None::<&str>)
            .map_err(|e| e.to_string())
    })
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
    guard(|| {
        let inner = state.lock();
        let vault = inner.vault.as_ref().ok_or("no data directory open")?;
        order::set_list(vault.root(), &key, ids, active)
    })
}

/// Ejecuta una operación sobre el vault abierto y devuelve el vault re-escaneado.
/// Cubre casi todos los comandos que escriben: un pánico adentro vuelve como error (ver guard).
fn with_vault<T>(
    state: &State<'_, AppState>,
    op: impl FnOnce(&Vault) -> Result<T, String>,
) -> Result<(T, VaultInfo), String> {
    guard(|| {
        let mut inner = state.lock();
        let (out, info) = {
            let vault = inner.vault.as_ref().ok_or("no data directory open")?;
            let out = op(vault)?;
            (out, vault.info(vault.scan()))
        };
        store_scan(&mut inner, info.notes.clone());
        Ok((out, info))
    })
}

/// Búsqueda dentro de la vista actual (`scope`): All, Favorites, Trash o una carpeta.
#[tauri::command(async)]
fn search(state: State<'_, AppState>, query: String, scope: search::Scope) -> Result<Vec<search::Hit>, String> {
    guard(|| {
        // Recién abierto el workspace, el índice puede estar armándose (medio segundo con miles de notas).
        let mut inner = state.wait_while(state.lock(), SEARCH_WAIT, |i| i.search.is_none() && i.indexing);
        let index = inner.search.as_mut().ok_or("The search index isn't ready. Try again in a moment.")?;
        index.search(&query, &scope).map_err(|e| e.to_string())
    })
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
fn set_note_folders(state: State<'_, AppState>, id: String, folders: Vec<String>, expected_mtime: Option<i64>) -> Result<VaultInfo, String> {
    let clean = clean_folders(&folders);
    with_vault(&state, |v| v.expect_mtime(&id, expected_mtime).and_then(|_| v.set_note_folders(&id, &clean))).map(|(_, info)| info)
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
    expected_mtime: Option<i64>,
) -> Result<VaultInfo, String> {
    let fields: Vec<edit::Field> = [("favorited", favorited), ("pinned", pinned), ("deleted", deleted)]
        .into_iter()
        .filter_map(|(k, v)| v.map(|b| edit::Field::Flag(k, b)))
        .collect();
    with_vault(&state, |v| v.expect_mtime(&id, expected_mtime).and_then(|_| v.update_fields(&id, &fields))).map(|(_, info)| info)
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
fn import_attachments(state: State<'_, AppState>, id: String, paths: Vec<PathBuf>, expected_mtime: Option<i64>) -> Result<AttachResult, String> {
    with_vault(&state, |v| v.expect_mtime(&id, expected_mtime).and_then(|_| paths.iter().map(|p| v.import_attachment(&id, p)).collect::<Result<Vec<_>, _>>()))
        .map(|(names, vault)| AttachResult { names, vault })
}

/// Pegar una imagen del portapapeles (bytes en base64).
#[tauri::command(async)]
fn save_attachment_data(state: State<'_, AppState>, id: String, name: String, data: String, expected_mtime: Option<i64>) -> Result<AttachResult, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|e| e.to_string())?;
    with_vault(&state, |v| v.expect_mtime(&id, expected_mtime).and_then(|_| v.save_attachment_bytes(&id, &name, &bytes)))
        .map(|(name, vault)| AttachResult { names: vec![name], vault })
}

/// Saca un adjunto de la lista de la nota (el archivo no se borra).
#[tauri::command(async)]
fn remove_attachment(state: State<'_, AppState>, id: String, name: String, expected_mtime: Option<i64>) -> Result<VaultInfo, String> {
    with_vault(&state, |v| v.expect_mtime(&id, expected_mtime).and_then(|_| v.remove_attachment(&id, &name))).map(|(_, info)| info)
}

/// Va a la papelera del sistema (recuperable desde el gestor de archivos), nunca `rm`.
#[tauri::command(async)]
fn delete_note_permanently(state: State<'_, AppState>, id: String) -> Result<VaultInfo, String> {
    with_vault(&state, |v| v.trash_note(&id)).map(|(_, info)| info)
}

/// Varias notas de la papelera de la app a la del sistema, de una vez (un solo re-escaneo).
#[tauri::command(async)]
fn delete_notes_permanently(state: State<'_, AppState>, ids: Vec<String>) -> Result<BulkResult, String> {
    let (failed, vault) = with_vault(&state, |v| Ok(v.trash_deleted_notes(&ids)))?;
    Ok(BulkResult { vault, failed })
}

#[tauri::command(async)]
fn open_note_external(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    guard(|| {
        let path = {
            let inner = state.lock();
            inner.vault.as_ref().ok_or("no data directory open")?.note_file(&id)?
        };
        app.opener()
            .open_path(path.to_string_lossy(), None::<&str>)
            .map_err(|e| e.to_string())
    })
}

/// "Open Containing Folder": el gestor de archivos, con esos archivos resaltados. Sin ids, `notes/`.
#[tauri::command(async)]
fn reveal_notes(app: AppHandle, state: State<'_, AppState>, ids: Vec<String>) -> Result<(), String> {
    guard(|| {
        let (paths, dir) = {
            let inner = state.lock();
            let vault = inner.vault.as_ref().ok_or("no data directory open")?;
            let paths = ids.iter().map(|id| vault.note_file(id)).collect::<Result<Vec<_>, _>>()?;
            (paths, vault.notes_dir())
        };
        if paths.is_empty() {
            return app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string());
        }
        tauri_plugin_opener::reveal_items_in_dir(&paths).map_err(|e| e.to_string())
    })
}

/// El otro workspace de una mudanza: tiene que estar en la lista de la app.
fn other_workspace(inner: &Inner, path: &Path) -> Result<Vault, String> {
    if !inner.config.contains(path) {
        return Err(format!("{} is not in the workspace list", path.display()));
    }
    Vault::open(path)
}

#[tauri::command(async)]
fn preview_transfer(state: State<'_, AppState>, target: PathBuf, ids: Vec<String>) -> Result<transfer::Preview, String> {
    guard(|| {
        let inner = state.lock();
        let vault = inner.vault.as_ref().ok_or("no data directory open")?;
        transfer::preview(vault, &other_workspace(&inner, &target)?, &inner.notes, &ids)
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TransferResult {
    #[serde(flatten)]
    outcome: transfer::Outcome,
    vault: VaultInfo,
}

/// Mueve notas entre el workspace abierto y `other`. `folder`: se mueve esa carpeta entera, así que
/// sus subcarpetas vacías van también. `undo` = la mudanza al revés (de `other` al abierto).
/// Los originales quedan en la papelera del sistema (transfer.rs).
#[tauri::command(async)]
fn transfer_notes(
    state: State<'_, AppState>,
    other: PathBuf,
    notes: Vec<transfer::Moved>,
    folder: Option<String>,
    undo: Option<transfer::Undo>,
) -> Result<TransferResult, String> {
    let other = {
        let inner = state.lock();
        other_workspace(&inner, &other)?
    };
    let (outcome, vault) = with_vault(&state, |v| {
        let (src, dst) = if undo.is_some() { (&other, v) } else { (v, &other) };
        let discard = |p: &Path| trash::delete(p).map_err(|e| format!("{}: {e}", p.display()));
        let mut outcome = transfer::move_notes(src, dst, &notes, undo.as_ref().map(|u| &u.attachments), &discard)?;
        let (going, take) = match (&undo, &folder) {
            (Some(u), _) => (u.folders.clone(), u.new_folders.clone()),
            (None, Some(f)) => {
                let going = transfer::manual_folders(src, f);
                (going.clone(), going)
            }
            (None, None) => Default::default(),
        };
        // Las notas ya se movieron: si esto falla se avisa, sin perder la lista para deshacer.
        match transfer::move_manual_folders(src, dst, &going, &take) {
            Ok(new) => (outcome.undo.folders, outcome.undo.new_folders) = (going, new),
            Err(e) => outcome.failed.push(format!("folder list: {e}")),
        }
        Ok(outcome)
    })?;
    Ok(TransferResult { outcome, vault })
}

/// Crea una carpeta (puede quedar vacía) en `.warnotes/folders.json`.
#[tauri::command(async)]
fn create_folder(state: State<'_, AppState>, path: String) -> Result<VaultInfo, String> {
    guard(|| {
        let inner = state.lock();
        let vault = inner.vault.as_ref().ok_or("no data directory open")?;
        crate::folders::add(vault.root(), &path)?;
        Ok(vault.info(inner.notes.clone()))
    })
}

/// Reemplaza la lista de carpetas creadas a mano (renombrar o borrar una carpeta, y su Undo).
/// Las notas no cambian acá: sus carpetas se reescriben con `update_notes`.
#[tauri::command(async)]
fn set_folders(state: State<'_, AppState>, folders: Vec<String>) -> Result<VaultInfo, String> {
    guard(|| {
        let inner = state.lock();
        let vault = inner.vault.as_ref().ok_or("no data directory open")?;
        crate::folders::set(vault.root(), &folders)?;
        Ok(vault.info(inner.notes.clone()))
    })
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
    let (body, title, attachments, root) = guard(|| {
        let state = app.state::<AppState>();
        let inner = state.lock();
        let vault = inner.vault.as_ref().ok_or("no data directory open")?;
        let title = inner.notes.iter().find(|n| n.id == id).map(|n| n.title.clone()).unwrap_or_else(|| id.clone());
        Ok((vault.read_body(&id)?, title, vault.attachments_dir(), vault.root().to_path_buf()))
    })?;
    let parent = path
        .parent()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("invalid export path")?;
    if parent.starts_with(&root) {
        return Err("Choose a folder outside your notes folder: an export there would become another note.".into());
    }
    let need_html = || html.clone().ok_or_else(|| "missing rendered HTML".to_string());
    match format {
        ExportFormat::Md => guard(|| export::export_markdown(&body, &attachments, &path)),
        ExportFormat::Html => guard(|| {
            fs::write(&path, export::standalone_html(&title, &need_html()?, &attachments))
                .map_err(|e| format!("{}: {e}", path.display()))
        }),
        ExportFormat::Docx => guard(|| {
            fs::write(&path, export::markdown_to_docx(&body, &attachments)?)
                .map_err(|e| format!("{}: {e}", path.display()))
        }),
        ExportFormat::Pdf => {
            // print_to_pdf corre en spawn_blocking: si entra en pánico, el JoinError vuelve como error.
            let doc = guard(|| Ok(export::standalone_html(&title, &need_html()?, &attachments)))?;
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
    guard(|| {
        let Some(path) = prepare_workspace_dir(&app, picked.into_path().map_err(|e| e.to_string())?)? else {
            return Ok(None);
        };
        open_vault(&app, &path)?;
        let state = app.state::<AppState>();
        let mut inner = state.lock();
        let root = inner.vault.as_ref().map(|v| v.root().to_path_buf()).unwrap_or(path);
        inner.config.add(root.clone());
        inner.config.active = Some(root);
        persist(&app, &inner)?;
        Ok(Some(workspace_state(&inner)))
    })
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
    guard(|| {
        if !app.state::<AppState>().lock().config.contains(&path) {
            return Err(format!("{} is not in the workspace list", path.display()));
        }
        open_vault(&app, &path)?;
        let state = app.state::<AppState>();
        let mut inner = state.lock();
        inner.config.active = Some(path);
        persist(&app, &inner)?;
        Ok(workspace_state(&inner))
    })
}

/// Quita de la lista. No borra ni modifica ningún archivo de la carpeta.
#[tauri::command(async)]
fn remove_workspace(app: AppHandle, path: PathBuf) -> Result<WorkspaceState, String> {
    guard(|| {
        let next = {
            let state = app.state::<AppState>();
            let mut inner = state.lock();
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
                app.state::<AppState>().lock().error = Some(e);
            }
        }
        let state = app.state::<AppState>();
        let inner = state.lock();
        Ok(workspace_state(&inner))
    })
}

/// Adónde puede navegar una ventana. La principal solo muestra la app: WarNotes no abre páginas
/// web adentro (los links van al navegador). Cubre lo que el CSP no: un link arrastrado a la
/// ventana, un formulario, un bug. Las ventanas ocultas del PDF cargan su HTML temporal.
fn navigation_allowed(label: &str, url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "about" => url.as_str() == "about:blank",
        "file" => label.starts_with(PDF_WINDOW),
        // Windows sirve la app desde http://tauri.localhost; dev, desde el servidor de Vite.
        "http" | "https" => {
            url.host_str() == Some("tauri.localhost") || (cfg!(debug_assertions) && url.host_str() == Some("localhost"))
        }
        _ => false,
    }
}

/// Fin de la apertura del arranque: libera a get_startup, con el error si lo hubo.
fn finish_opening(app: &AppHandle, error: Option<String>) {
    let state = app.state::<AppState>();
    let mut inner = state.lock();
    if let Some(e) = error {
        eprintln!("[vault] {e}");
        inner.error = Some(e);
    }
    inner.opening = false;
    drop(inner);
    state.changed.notify_all();
}

const PDF_WINDOW: &str = "pdf-export-";

/// Más que el tope de la UI para guardar al cerrar (5 s, App.tsx).
const CLOSE_WATCHDOG: Duration = Duration::from_secs(8);
const SHOW_FALLBACK: Duration = Duration::from_secs(3);
/// Cuánto espera la UI al abrir a que se lea la carpeta de notas (un disco lento, un montaje de red).
const STARTUP_WAIT: Duration = Duration::from_secs(120);
/// Cuánto espera una búsqueda al índice recién abierto el workspace.
const SEARCH_WAIT: Duration = Duration::from_secs(30);

/// En el teclado latinoamericano (y en otros) ` es una tecla muerta (AltGr+}): queda subrayada
/// esperando la tecla siguiente, que la confirma o se la come. Escribir ``` costaba toques de más.
/// En un editor de Markdown ``` va todo el tiempo: acá ` sale al instante, como cualquier tecla.
/// Las otras teclas muertas no cambian (´ + a sigue dando á). Se pierde componer à con `.
/// Necesita ver la tecla antes que el método de entrada: ver `keys_through_app`.
#[cfg(target_os = "linux")]
fn instant_backtick(webview: &webkit2gtk::WebView) {
    use gtk::gdk::keys::constants as key;
    use gtk::glib::translate::ToGlibPtr;
    use gtk::prelude::*;
    webview.connect_key_press_event(|_, event| {
        if event.keyval() == key::dead_grave {
            let raw: *const gtk::gdk::ffi::GdkEventKey = event.to_glib_none().0;
            // SAFETY: el evento vive mientras dura la señal. Este handler corre antes que el de
            // WebKit (key-press-event es RUN_LAST), que le pasa la tecla al método de entrada
            // ya como un ` común.
            unsafe { (*raw.cast_mut()).keyval = *key::grave };
        }
        gtk::glib::Propagation::Proceed
    });
}

/// En GNOME con Wayland las teclas muertas las compone el escritorio (IBus) antes de mandarlas:
/// la app recibe la tilde ya armada y nunca ve la tecla. Con el módulo de IBus de GTK (el mismo
/// IBus y la misma distribución de teclado, como en las apps X11) y sin su "key snooper" (que
/// también se adelanta), la tecla pasa primero por la app. Solo si el escritorio usa IBus y nadie
/// eligió otro módulo a mano.
#[cfg(target_os = "linux")]
fn keys_through_app() {
    let ibus = std::env::var("XMODIFIERS").is_ok_and(|v| v.contains("@im=ibus"));
    if ibus && std::env::var_os("GTK_IM_MODULE").is_none() {
        // SAFETY: es lo primero que corre, antes de GTK y de cualquier otro hilo.
        unsafe {
            std::env::set_var("GTK_IM_MODULE", "ibus");
            std::env::set_var("IBUS_DISABLE_SNOOPER", "1");
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    keys_through_app();
    trace("run");
    // La versión de desarrollo es otra app para GNOME (otro ícono en el dock, "WarNotes Dev"):
    // el app_id de Wayland sale del nombre del programa. Ver tauri.dev.conf.json y scripts/install.sh.
    #[cfg(all(target_os = "linux", debug_assertions))]
    gtk::glib::set_prgname(Some("warnotes-dev"));

    let mut builder = tauri::Builder::default();
    // Una sola instancia: abrir WarNotes otra vez trae al frente la ventana que ya está abierta,
    // en vez de dos procesos escribiendo las mismas notas. Va primero (lo pide el plugin). Dev es
    // otra app (otro identifier). Los tests con WARNOTES_DATA_DIR quedan afuera: así corren
    // aunque la app esté abierta.
    if std::env::var_os("WARNOTES_DATA_DIR").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("navigation-guard")
                .on_navigation(|webview, url| {
                    let ok = navigation_allowed(webview.label(), url);
                    if !ok {
                        eprintln!("[security] navigation blocked: {url}");
                    }
                    ok
                })
                .build(),
        )
        .manage(AppState::default())
        .on_window_event(|window, event| {
            // Red de seguridad del cierre: la UI guarda lo pendiente y cierra (onCloseRequested).
            // Si la UI no responde, a los CLOSE_WATCHDOG la ventana se cierra igual.
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) && window.label() == "main" {
                let w = window.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(CLOSE_WATCHDOG);
                    let _ = w.destroy();
                });
            }
        })
        .setup(|app| {
            trace("setup");
            let handle = app.handle().clone();
            install_crash_log(&handle);
            #[cfg(target_os = "linux")]
            if let Some(w) = handle.get_webview_window("main") {
                let _ = w.with_webview(|pw| instant_backtick(&pw.inner()));
            }
            // La ventana arranca oculta (tauri.conf.json) y la muestra la UI cuando ya tiene el
            // tema puesto: sin el destello blanco de WebKit. Si la UI no llegara a hacerlo (un
            // error al arrancar), se muestra igual a los SHOW_FALLBACK.
            if let Some(w) = handle.get_webview_window("main") {
                std::thread::spawn(move || {
                    std::thread::sleep(SHOW_FALLBACK);
                    if !w.is_visible().unwrap_or(false) {
                        let _ = w.show();
                    }
                });
            }
            let (config, persist) = startup_config(&handle);
            let active = config.active.clone();
            {
                let state = handle.state::<AppState>();
                let mut inner = state.lock();
                inner.config = config;
                inner.persist = persist;
            }
            if let Some(dir) = active {
                // En otro hilo: la ventana carga mientras se leen las notas, y get_startup espera.
                handle.state::<AppState>().lock().opening = true;
                let h = handle.clone();
                let opened = std::thread::Builder::new().name("open-workspace".into()).spawn(move || {
                    // Una nota rara no puede impedir que la app abra: el error se ve en la bienvenida.
                    let result = guard(|| open_vault(&h, &dir));
                    trace("workspace open");
                    finish_opening(&h, result.err());
                });
                if let Err(e) = opened {
                    finish_opening(&handle, Some(format!("Couldn't open the workspace: {e}")));
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_startup,
            trace_startup,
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
            delete_notes_permanently,
            open_note_external,
            reveal_notes,
            keep_recovery_copy,
            preview_transfer,
            transfer_notes,
            create_folder,
            set_folders,
            export_note,
            import_attachments,
            save_attachment_data,
            remove_attachment,
            add_workspace,
            switch_workspace,
            remove_workspace,
            update::check_update,
            update::install_update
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
        use std::sync::{mpsc, Arc, Mutex, PoisonError};
        use std::time::Duration;

        type Reply = Arc<Mutex<Option<mpsc::Sender<Result<(), String>>>>>;
        fn deliver(tx: &Reply, r: Result<(), String>) {
            if let Some(t) = tx.lock().unwrap_or_else(PoisonError::into_inner).take() {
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
            "{}{}",
            super::PDF_WINDOW,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_never_navigates_to_the_web() {
        let url = |s: &str| tauri::Url::parse(s).unwrap();
        assert!(navigation_allowed("main", &url("tauri://localhost/")));
        assert!(navigation_allowed("main", &url("about:blank")));
        assert!(!navigation_allowed("main", &url("https://example.com/")));
        assert!(!navigation_allowed("main", &url("http://example.com/tauri.localhost")));
        assert!(!navigation_allowed("main", &url("file:///etc/passwd")));
        assert!(!navigation_allowed("main", &url("javascript:alert(1)")));
        assert!(navigation_allowed("pdf-export-123", &url("file:///tmp/x.html")));
        assert!(!navigation_allowed("pdf-export-123", &url("https://example.com/")));
    }

    /// El arranque y la búsqueda esperan a que termine de abrirse el workspace / de armarse el
    /// índice (en otro hilo), y no se quedan colgados si eso no pasa nunca.
    #[test]
    fn waiting_for_the_workspace_ends_when_it_is_ready_or_on_timeout() {
        let state = std::sync::Arc::new(AppState::default());
        state.lock().opening = true;
        let other = state.clone();
        let opener = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            other.lock().opening = false;
            other.changed.notify_all();
        });
        let started = Instant::now();
        let inner = state.wait_while(state.lock(), Duration::from_secs(10), |i| i.opening);
        assert!(!inner.opening);
        assert!(started.elapsed() < Duration::from_secs(5));
        drop(inner);
        opener.join().unwrap();

        state.lock().indexing = true;
        let started = Instant::now();
        let inner = state.wait_while(state.lock(), Duration::from_millis(100), |i| i.search.is_none() && i.indexing);
        assert!(inner.indexing, "nadie terminó: vuelve por el tiempo límite");
        assert!(started.elapsed() >= Duration::from_millis(100));
    }

    /// Un pánico dentro de un comando (con el lock tomado) vuelve como error, y los comandos
    /// siguientes siguen andando: antes, el Mutex envenenado dejaba muerta a toda la app.
    #[test]
    fn a_panicking_command_returns_an_error_and_the_app_stays_usable() {
        let state = AppState::default();
        let r: Result<(), String> = guard(|| {
            let _inner = state.lock();
            panic!("bug simulado");
        });
        assert!(r.unwrap_err().contains("WarNotes hit a bug"));
        assert!(state.inner.is_poisoned());
        state.lock().error = Some("sigue andando".into());
        assert_eq!(state.lock().error.as_deref(), Some("sigue andando"));
        assert_eq!(guard(|| Ok(state.lock().notes.len())), Ok(0));
    }
}
