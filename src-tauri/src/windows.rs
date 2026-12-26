//! Other Physarum windows on this PC, each with a data folder of its own, and bringing
//! what is in one of them into this one.

use std::fs;
use std::io;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

pub struct Windows {
    /// This window's own folder.
    pub own: PathBuf,
    /// Where an installed Physarum keeps its data, and its web view's.
    pub usual: Option<(PathBuf, PathBuf)>,
    /// Folders whose folders may be windows.
    pub beside: Vec<PathBuf>,
}

#[derive(Serialize)]
pub struct Window {
    dir: String,
    /// It is the one that opens without a folder of its own.
    usual: bool,
    /// Someone is using it.
    open: bool,
    state: Value,
}

/// A web view holds on to this file for as long as it runs, in a way that keeps others from
/// opening it without sharing its deletion. One left behind by a power cut opens fine.
fn is_held(file: &Path) -> bool {
    const SHARE_READ_WRITE: u32 = 3;
    match fs::OpenOptions::new().read(true).share_mode(SHARE_READ_WRITE).open(file) {
        Ok(_) => false,
        Err(e) => e.kind() != io::ErrorKind::NotFound,
    }
}

fn same(a: &Path, b: &Path) -> bool {
    matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

fn copy_all(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_all(&entry.path(), &target)?;
        } else if !target.exists() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

impl Windows {
    fn is_usual(&self, dir: &Path) -> bool {
        self.usual.as_ref().is_some_and(|(usual, _)| same(usual, dir))
    }

    fn is_open(&self, dir: &Path) -> bool {
        let view = match &self.usual {
            Some((_, view)) if self.is_usual(dir) => view.clone(),
            _ => dir.join("webview"),
        };
        is_held(&view.join("EBWebView").join("lockfile"))
    }

    /// The window in a folder, if there is one.
    pub fn look(&self, dir: &Path) -> Result<Window, String> {
        if same(dir, &self.own) {
            return Err("That is this window.".into());
        }
        let text = fs::read_to_string(dir.join("state.json")).map_err(|_| "There is no Physarum window in that folder.")?;
        let state = serde_json::from_str::<Value>(&text).ok().filter(|s| s["version"] == 1 && s["workspaces"].is_array());
        let state = state.ok_or("The data in that folder can't be read.")?;
        Ok(Window { dir: dir.to_string_lossy().into_owned(), usual: self.is_usual(dir), open: self.is_open(dir), state })
    }

    /// Every other window that can be found.
    pub fn find(&self) -> Vec<Window> {
        let beside = self.beside.iter().filter_map(|dir| fs::read_dir(dir).ok()).flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir());
        let mut dirs: Vec<PathBuf> = Vec::new();
        for dir in self.usual.iter().map(|(dir, _)| dir.clone()).chain(beside) {
            if !dirs.iter().any(|d| same(d, &dir)) {
                dirs.push(dir);
            }
        }
        dirs.iter().filter_map(|dir| self.look(dir).ok()).collect()
    }

    /// Copy the files of its tasks over here, and return what the window holds now.
    pub fn take(&self, dir: &Path) -> Result<Window, String> {
        let window = self.look(dir)?;
        if window.open {
            return Err("That window is open. Close it first.".into());
        }
        let files = dir.join("attachments");
        if files.is_dir() {
            copy_all(&files, &self.own.join("attachments")).map_err(|e| format!("Could not copy the files of its tasks: {e}"))?;
        }
        Ok(window)
    }

    /// Set its data aside, so that its agents can't also be started from there. Returns where it is now.
    pub fn retire(&self, dir: &Path) -> Result<String, String> {
        if same(dir, &self.own) || self.is_open(dir) {
            return Err("That window is open.".into());
        }
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let to = dir.join(format!("state.joined-{stamp}.json"));
        fs::rename(dir.join("state.json"), &to).map_err(|e| e.to_string())?;
        Ok(to.to_string_lossy().into_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DELETE: u32 = 0x0001_0000;
    const GENERIC_READ: u32 = 0x8000_0000;

    #[test]
    fn finds_windows_and_takes_only_closed_ones() {
        let root = tempfile::tempdir().unwrap();
        let make = |name: &str, state: &str| {
            let dir = root.path().join(name);
            fs::create_dir_all(dir.join("webview/EBWebView")).unwrap();
            fs::write(dir.join("state.json"), state).unwrap();
            dir
        };
        let good = r#"{"version":1,"workspaces":[]}"#;
        let (own, a, b) = (make("own", good), make("a", good), make("b", good));
        make("broken", "{");
        fs::create_dir(root.path().join("not one")).unwrap();
        let windows = Windows { own: own.clone(), usual: Some((b.clone(), b.join("webview"))), beside: vec![root.path().into()] };

        // As the web view opens it. One that was left behind isn't held by anybody.
        fs::write(b.join("webview/EBWebView/lockfile"), "").unwrap();
        fs::write(a.join("webview/EBWebView/lockfile"), "").unwrap();
        let held = fs::OpenOptions::new().access_mode(GENERIC_READ | DELETE).share_mode(7).open(b.join("webview/EBWebView/lockfile")).unwrap();
        let mut found: Vec<_> = windows.find().into_iter().map(|w| (PathBuf::from(w.dir).file_name().unwrap().to_string_lossy().into_owned(), w.usual, w.open)).collect();
        found.sort();
        assert_eq!(found, [("a".into(), false, false), ("b".into(), true, true)]);
        assert!(windows.take(&b).is_err() && windows.retire(&b).is_err());
        assert!(windows.take(&own).is_err() && windows.retire(&own).is_err());
        drop(held);
        assert!(windows.take(&b).is_ok());

        fs::create_dir_all(a.join("attachments/x")).unwrap();
        fs::write(a.join("attachments/x/shot.png"), "1").unwrap();
        windows.take(&a).unwrap();
        assert_eq!(fs::read(own.join("attachments/x/shot.png")).unwrap(), b"1");
        let aside = windows.retire(&a).unwrap();
        assert_eq!(fs::read_to_string(aside).unwrap(), good);
        assert!(!a.join("state.json").exists() && windows.look(&a).is_err());
    }
}
