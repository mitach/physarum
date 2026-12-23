use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

pub struct Store {
    file: PathBuf,
}

impl Store {
    pub fn new(dir: &Path) -> Self {
        Self { file: dir.join("state.json") }
    }

    pub fn load(&self) -> Option<Value> {
        let text = fs::read_to_string(&self.file).ok()?;
        match serde_json::from_str::<Value>(&text) {
            Ok(state) if state["version"] == 1 && state["workspaces"].is_array() => Some(state),
            _ => {
                // Keep the unreadable file so nothing is lost when fresh state is saved.
                let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
                let _ = fs::rename(&self.file, self.file.with_extension(format!("{stamp}.bak")));
                None
            }
        }
    }

    pub fn save(&self, state: &Value) -> std::io::Result<()> {
        let tmp = self.file.with_extension("tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(state)?)?;
        fs::rename(tmp, &self.file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn round_trips_and_keeps_unreadable_files() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        assert_eq!(store.load(), None);
        let state = json!({ "version": 1, "workspaces": [] });
        store.save(&state).unwrap();
        assert_eq!(store.load(), Some(state));

        fs::write(dir.path().join("state.json"), "{ broken").unwrap();
        assert_eq!(store.load(), None);
        let kept = fs::read_dir(dir.path()).unwrap().flatten().any(|f| f.path().extension().is_some_and(|e| e == "bak"));
        assert!(kept);
    }
}
