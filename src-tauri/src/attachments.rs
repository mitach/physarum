//! Copies of the files attached to tasks. Each task's files have a folder of their
//! own, so an agent can be given access to just those.

use std::fs;
use std::path::PathBuf;

const MAX_SIZE: usize = 50 * 1024 * 1024;

pub struct Attachments {
    pub root: PathBuf,
}

fn is_id(id: &str) -> bool {
    id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

impl Attachments {
    /// Store a file and return its path. Same names get a number.
    pub fn save(&self, folder: &str, name: &str, bytes: &[u8]) -> Result<String, String> {
        if !is_id(folder) {
            return Err("Unknown attachment folder".into());
        }
        if bytes.len() > MAX_SIZE {
            return Err(format!("{name} is larger than {} MB", MAX_SIZE / 1024 / 1024));
        }
        let clean: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || "._-".contains(c) { c } else { '-' }).collect();
        let clean = match clean.trim_matches(['.', '-']) {
            "" => "file",
            clean => &clean[clean.len().saturating_sub(100)..],
        };
        let dir = self.root.join(folder);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let mut path = dir.join(clean);
        for n in 2.. {
            if !path.exists() {
                break;
            }
            path = dir.join(format!("{n}-{clean}"));
        }
        fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(path.to_string_lossy().into_owned())
    }

    /// Delete the folders of tasks that no longer exist.
    pub fn keep_only(&self, folders: &[String]) {
        for entry in fs::read_dir(&self.root).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if is_id(&name) && !folders.contains(&name) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_stored_per_task_and_cleaned_up() {
        let dir = tempfile::tempdir().unwrap();
        let store = Attachments { root: dir.path().join("attachments") };
        let (a, b) = ("0b8f1c1e-4a52-4c1c-9d0b-0f6b3a1f2c3d", "1b8f1c1e-4a52-4c1c-9d0b-0f6b3a1f2c3d");
        let first = store.save(a, "my shot.png", b"1").unwrap();
        let second = store.save(a, "my shot.png", b"2").unwrap();
        assert!(first.ends_with(r"\my-shot.png") && second.ends_with(r"\2-my-shot.png"));
        assert_eq!(fs::read(first).unwrap(), b"1");
        let sneaky = store.save(b, r"..\..\evil.txt", b"x").unwrap();
        assert!(PathBuf::from(sneaky).parent().unwrap().ends_with(b));
        assert!(store.save("..", "x", b"").is_err());

        fs::create_dir(store.root.join("not ours")).unwrap();
        store.keep_only(&[a.into()]);
        assert!(store.root.join(a).exists() && store.root.join("not ours").exists());
        assert!(!store.root.join(b).exists());
    }
}
