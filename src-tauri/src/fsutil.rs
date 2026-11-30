//! Escritura atómica: temporal oculto en la misma carpeta + fsync + rename.
//! Un corte de luz o un crash a mitad nunca deja un archivo a medias: o queda
//! el viejo entero o el nuevo entero. El temporal empieza con "." y el watcher lo ignora.

use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Temporal oculto (el watcher ignora los que empiezan con "."). Corto y fijo: si llevara el nombre
/// de la nota, uno largo pasaría el límite de 255 bytes.
fn temp_path(dir: &Path) -> PathBuf {
    static N: AtomicU64 = AtomicU64::new(0);
    dir.join(format!(".{}-{}.warnotes-tmp", std::process::id(), N.fetch_add(1, Ordering::Relaxed)))
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().ok_or_else(|| format!("{}: no parent dir", path.display()))?;
    if path.file_name().is_none() {
        return Err(format!("{}: no file name", path.display()));
    }
    let tmp = temp_path(dir);
    // Los permisos del original (una nota `chmod 600` no pasa a ser legible por otros).
    let perms = fs::metadata(path).map(|m| m.permissions()).ok();
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    if perms.is_some() {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let result = (|| {
        let mut f = opts.open(&tmp)?;
        // Hay discos (SMB, exFAT, FUSE) que no aceptan chmod: ahí se sigue igual.
        if let Some(p) = perms {
            let _ = f.set_permissions(p);
        }
        f.write_all(bytes)?;
        f.sync_all()?;
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|e| format!("{}: {e}", path.display()))
}

/// Crea `path` con ese contenido, entero o nada, y SIN pisar un archivo que ya exista (error
/// AlreadyExists). Permisos y fecha, los de `like`.
pub fn create_atomic(path: &Path, mut content: impl Read, like: &Path) -> io::Result<()> {
    let dir = path.parent().ok_or_else(|| io::Error::other("no parent dir"))?;
    let tmp = temp_path(dir);
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let result = (|| {
        let mut f = opts.open(&tmp)?;
        io::copy(&mut content, &mut f)?;
        if let Ok(m) = fs::metadata(like) {
            let _ = f.set_permissions(m.permissions());
            if let Ok(t) = m.modified() {
                let _ = f.set_modified(t);
            }
        }
        f.sync_all()?;
        // Un hard link falla si el destino existe: a diferencia de rename, nunca pisa.
        match fs::hard_link(&tmp, path) {
            Err(e) if e.kind() != io::ErrorKind::AlreadyExists => {
                // Sin hard links (exFAT, algunos FUSE): se comprueba y se renombra.
                if path.symlink_metadata().is_ok() {
                    return Err(io::ErrorKind::AlreadyExists.into());
                }
                fs::rename(&tmp, path)
            }
            other => other,
        }
    })();
    let _ = fs::remove_file(&tmp);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_content_and_leaves_no_temp() {
        let dir = std::env::temp_dir().join(format!("warnotes-fsutil-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("nota.md");
        fs::write(&p, "viejo").unwrap();
        write_atomic(&p, b"nuevo").unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "nuevo");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_atomic_never_overwrites_and_leaves_no_temp() {
        let dir = std::env::temp_dir().join(format!("warnotes-fsutil-new-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let (a, b) = (dir.join("a"), dir.join("b"));
        fs::write(&a, "uno").unwrap();
        create_atomic(&b, &b"dos"[..], &a).unwrap();
        assert_eq!(create_atomic(&b, &b"tres"[..], &a).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(&b).unwrap(), "dos");
        assert_eq!(fs::metadata(&a).unwrap().modified().unwrap(), fs::metadata(&b).unwrap().modified().unwrap());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn keeps_permissions_and_accepts_the_longest_file_name() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("warnotes-fsutil-perm-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("x".repeat(255));
        fs::write(&p, "viejo").unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o600)).unwrap();
        write_atomic(&p, b"nuevo").unwrap();
        assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::read_to_string(&p).unwrap(), "nuevo");
        fs::remove_dir_all(&dir).unwrap();
    }
}
