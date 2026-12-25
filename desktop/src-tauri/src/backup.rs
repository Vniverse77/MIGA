// Automatic backup, desktop. The person picks the backup file once in a native save dialog; from then on the page asks the
// shell to replace that file. The shell keeps the chosen path itself (`backup-target.json` in the app config folder) and
// writes ONLY there, so a page can never name a path of its own: the worst a hostile page could do is rewrite the backup
// file with a backup (the content is made and encrypted by the page; a new place needs the dialog again).
//
// Why not the dialog and fs plugins from the page: the dialog adds the picked path to the fs scope for the running session
// only, so after a restart the page could no longer write without opening the dialog again, which defeats "automatic".
// Persisting that scope would need another plugin and a broader permission; this keeps the surface to four commands.
//
// Commands (all desktop only): backup_pick(name) -> path or null, backup_write(raw bytes), backup_read() -> raw bytes,
// backup_check() -> "ok" | "lost", backup_forget(). Errors are the plain words "lost" (place gone) and "io".
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

/// A backup is a few MB at most (no attachments); this only stops a runaway call.
const MAX_BYTES: usize = 128 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
struct Stored {
    path: String,
}

fn store_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("backup-target.json"))
}

fn target(app: &AppHandle) -> Option<PathBuf> {
    let bytes = fs::read(store_path(app)?).ok()?;
    let stored: Stored = serde_json::from_slice(&bytes).ok()?;
    let path = PathBuf::from(stored.path);
    path.is_absolute().then_some(path)
}

fn remember(app: &AppHandle, path: &Path) -> Result<(), String> {
    let file = store_path(app).ok_or("io")?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|_| "io")?;
    }
    let json = serde_json::to_vec(&Stored {
        path: path.to_string_lossy().into_owned(),
    })
    .map_err(|_| "io")?;
    fs::write(file, json).map_err(|_| "io".to_string())
}

fn code(e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound {
        "lost"
    } else {
        "io"
    }
    .to_string()
}

/// Writes `bytes` to a temporary file next to `path`, flushes it, then renames it over the real file, so an interrupted
/// write (power cut, drive pulled) leaves the previous backup intact. Places that allow changing a file but not creating a
/// sibling fall back to overwriting in place.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().filter(|d| d.is_dir()).ok_or("lost")?;
    let mut tmp_name = path.file_name().ok_or("io")?.to_os_string();
    tmp_name.push(".tmp");
    let tmp = dir.join(tmp_name);
    // A stale temp file (an earlier crash) is removed first; `create_new` then refuses to open anything that appears in its
    // place, including a symlink, and the file is private to the owner on unix.
    let _ = fs::remove_file(&tmp);
    let attempt = (|| -> std::io::Result<()> {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, path)?;
        // Best effort: make the rename itself durable.
        #[cfg(unix)]
        if let Ok(d) = fs::File::open(dir) {
            let _ = d.sync_all();
        }
        Ok(())
    })();
    match attempt {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            if e.kind() == std::io::ErrorKind::PermissionDenied {
                fs::write(path, bytes).map_err(|e| code(&e))
            } else {
                Err(code(&e))
            }
        }
    }
}

/// Native save dialog; remembers the chosen path. `name` is only the suggested file name (directories are stripped).
/// Async on purpose: the blocking dialog must not run on the main thread.
#[tauri::command]
pub async fn backup_pick(
    app: AppHandle,
    name: String,
    new_only: Option<bool>,
) -> Result<Option<String>, String> {
    let name: String = Path::new(&name)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| !n.is_empty() && n.len() <= 120)
        .unwrap_or_else(|| "MIGA-backup.miga".to_string());
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("MIGA backup", &["miga"])
        .set_file_name(name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| "io".to_string())?;
    // Continuing after data loss must never replace another file, even if the dialog allows it.
    if new_only == Some(true) {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| code(&e))?;
    }
    remember(&app, &path)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Replaces the remembered file with the raw request body.
#[tauri::command]
pub async fn backup_write(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("io".into());
    };
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err("io".into());
    }
    let path = target(&app).ok_or("lost")?;
    write_atomic(&path, bytes)
}

/// The remembered file as stored, so the page can open it again and verify the write.
#[tauri::command]
pub async fn backup_read(app: AppHandle) -> Result<Response, String> {
    let path = target(&app).ok_or("lost")?;
    let len = fs::metadata(&path).map_err(|e| code(&e))?.len();
    if len > MAX_BYTES as u64 {
        return Err("io".into());
    }
    let bytes = fs::read(path).map_err(|e| code(&e))?;
    if bytes.len() > MAX_BYTES {
        return Err("io".into());
    }
    Ok(Response::new(bytes))
}

/// "ok" while the folder of the remembered file exists (a pulled USB drive or a deleted folder reads "lost").
#[tauri::command]
pub async fn backup_check(app: AppHandle) -> String {
    match target(&app) {
        Some(p) if p.parent().is_some_and(|d| d.is_dir()) => "ok",
        _ => "lost",
    }
    .to_string()
}

/// Forgets the remembered path. The file itself is left where it is.
#[tauri::command]
pub async fn backup_forget(app: AppHandle) {
    if let Some(file) = store_path(&app) {
        let _ = fs::remove_file(file);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_write_replaces_and_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("miga-backup-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.miga");
        write_atomic(&file, b"one").unwrap();
        write_atomic(&file, b"two").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert!(!dir.join("a.miga.tmp").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn missing_folder_is_lost() {
        let file = std::env::temp_dir()
            .join("miga-no-such-dir-xyz")
            .join("a.miga");
        assert_eq!(write_atomic(&file, b"x").unwrap_err(), "lost");
    }
}
