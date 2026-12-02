//! Actualizaciones dentro de la app (tauri-plugin-updater), desde GitHub Releases: la app baja
//! `latest.json`, y si hay una versión más nueva baja el paquete de su mismo tipo (AppImage,
//! .deb o .rpm), verifica la firma con la clave pública de tauri.conf.json, lo instala y se
//! reinicia. El .deb y el .rpm se instalan con pkexec (pide la contraseña, como GNOME Software).
//!
//! Solo se actualizan las copias que vinieron en un paquete del release: Tauri marca el binario
//! con su tipo al empaquetar. Dev, `scripts/install.sh` o un build propio no (se actualizan
//! compilando de nuevo). Los paquetes firmados y latest.json los arma scripts/release-build.sh.
use serde::Serialize;
use std::path::Path;
use tauri::utils::config::BundleType;
use tauri::utils::platform::bundle_type;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Para probar con un servidor local: WARNOTES_UPDATE_URL=http://127.0.0.1:8000/latest.json.
/// La firma se verifica igual con la clave pública embebida.
const ENDPOINT_ENV: &str = "WARNOTES_UPDATE_URL";

/// Cómo se instaló esta copia, si se puede actualizar sola: "appimage", "deb" o "rpm".
pub fn channel() -> Option<&'static str> {
    if cfg!(debug_assertions) {
        return None;
    }
    let exe = std::env::current_exe().ok();
    channel_for(bundle_type(), std::env::var_os("APPIMAGE").is_some(), exe.as_deref())
}

/// La marca de tipo sola no alcanza: un binario de target/release queda marcado por el último
/// `tauri build`, y scripts/install.sh lo copia a ~/.local/opt. Se exige además que esté donde
/// lo pone ese paquete: un AppImage en ejecución (variable APPIMAGE) o un binario del sistema.
fn channel_for(kind: Option<BundleType>, in_appimage: bool, exe: Option<&Path>) -> Option<&'static str> {
    let system = exe.is_some_and(|p| p.starts_with("/usr/"));
    match kind? {
        BundleType::AppImage if in_appimage => Some("appimage"),
        BundleType::Deb if system => Some("deb"),
        BundleType::Rpm if system => Some("rpm"),
        _ => None,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current: String,
    notes: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
    installing: bool,
}

async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    if channel().is_none() {
        return Err("This copy of WarNotes wasn't installed from a release package, so it can't update itself.".into());
    }
    let mut builder = app.updater_builder();
    if let Some(url) = std::env::var_os(ENDPOINT_ENV) {
        let url = url.to_string_lossy().parse().map_err(|e| format!("{ENDPOINT_ENV}: {e}"))?;
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    let updater = builder.build().map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| format!("Couldn't check for updates: {e}"))
}

/// ¿Hay una versión más nueva? None = esta es la última.
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    crate::guard_async(async move {
        Ok(find(&app).await?.map(|u| UpdateInfo { version: u.version, current: u.current_version, notes: u.body }))
    })
    .await
}

/// Baja, verifica e instala la versión nueva, y reinicia la app. La UI guarda antes de llamarlo.
/// Avisa el avance con el evento "update-progress".
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let handle = app.clone();
    crate::guard_async(async move {
        let update = find(&handle).await?.ok_or("WarNotes is already up to date.")?;
        let mut downloaded = 0u64;
        let progress = handle.clone();
        let done = handle.clone();
        update
            .download_and_install(
                move |chunk, total| {
                    downloaded += chunk as u64;
                    let _ = progress.emit("update-progress", Progress { downloaded, total, installing: false });
                },
                move || {
                    let _ = done.emit("update-progress", Progress { downloaded: 0, total: None, installing: true });
                },
            )
            .await
            .map_err(|e| format!("The update couldn't be installed: {e}"))
    })
    .await?;
    // Libera el lock de una sola instancia y relanza el binario nuevo (el AppImage, si es uno).
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_release_packages_in_their_place_update_themselves() {
        let usr = Some(Path::new("/usr/bin/warnotes"));
        let local = Some(Path::new("/home/u/.local/opt/warnotes/current/warnotes"));
        assert_eq!(channel_for(Some(BundleType::Rpm), false, usr), Some("rpm"));
        assert_eq!(channel_for(Some(BundleType::Deb), false, usr), Some("deb"));
        assert_eq!(channel_for(Some(BundleType::AppImage), true, local), Some("appimage"));
        // scripts/install.sh copia un binario que puede venir marcado por el último `tauri build`.
        assert_eq!(channel_for(Some(BundleType::Rpm), false, local), None);
        assert_eq!(channel_for(Some(BundleType::AppImage), false, local), None);
        // Sin marca: build propio o --no-bundle.
        assert_eq!(channel_for(None, true, usr), None);
    }
}
