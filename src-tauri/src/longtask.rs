//! Tasks that are too long for a command line, which Windows limits to 32,767 characters.
//! The agent gets the beginning directly and reads the rest from a file.

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

/// What a task may take up on the command line. The rest is for the agent's path and options.
const MAX_INLINE: usize = 24_000;
/// How much of a longer task is still passed directly. It starts with what matters most.
const BEGINNING: usize = 12_000;
/// Agents cut off longer lines when they read a file.
const MAX_LINE: usize = 1500;
/// Agents may look at their task again for as long as they work on it.
const KEEP: Duration = Duration::from_secs(60 * 24 * 60 * 60);

pub struct LongTasks {
    pub root: PathBuf,
}

/// The room a character takes on a command line. Quotes and backslashes may be escaped there.
fn room(c: char) -> usize {
    if matches!(c, '"' | '\\') { 2 } else { c.len_utf16() }
}

/// Where to cut a text so that its beginning fits, after a line or a word if possible.
fn cut(text: &str, max: usize, size: impl Fn(char) -> usize) -> usize {
    let mut used = 0;
    let Some((end, _)) = text.char_indices().find(|(_, c)| {
        used += size(*c);
        used > max
    }) else {
        return text.len();
    };
    let near = &text[..end];
    let late = |at: &usize| *at > end / 2;
    near.rfind('\n').filter(late).or_else(|| near.rfind(' ').filter(late)).map_or(end, |at| at + 1)
}

fn wrap(text: &str) -> String {
    let mut lines = Vec::new();
    for mut line in text.lines() {
        while line.chars().nth(MAX_LINE).is_some() {
            let (a, b) = line.split_at(cut(line, MAX_LINE, |_| 1));
            lines.push(a);
            line = b;
        }
        lines.push(line);
    }
    lines.join("\n")
}

impl LongTasks {
    /// The task as it can be passed on, and the folder with the rest of it if it was too long.
    pub fn shorten(&self, pane: &str, task: &str) -> Result<(String, Option<String>), String> {
        if task.chars().map(room).sum::<usize>() <= MAX_INLINE {
            return Ok((task.into(), None));
        }
        let (beginning, rest) = task.split_at(cut(task, BEGINNING, room));
        // Each start has a folder of its own, so that an agent can read only its own task.
        let name: String = pane.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
        let dir = self.root.join(name);
        let file = dir.join("rest.md");
        fs::create_dir_all(&dir).and_then(|_| fs::write(&file, wrap(rest))).map_err(|e| format!("Could not write down the task. {e}"))?;
        let note = format!(
            "{}\n\n[Physarum] This message is too long to be passed on at once. It goes on in the file {}. Read all of that file before you begin.",
            beginning.trim_end(),
            file.display()
        );
        Ok((note, Some(dir.to_string_lossy().into_owned())))
    }

    pub fn forget_old(&self) {
        for entry in fs::read_dir(&self.root).into_iter().flatten().flatten() {
            let age = fs::metadata(entry.path().join("rest.md")).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
            if age.is_some_and(|age| age > KEEP) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_long_tasks_are_split() {
        let dir = tempfile::tempdir().unwrap();
        let tasks = LongTasks { root: dir.path().join("tasks") };
        let short = "Do this.\n".repeat(2000);
        assert_eq!(tasks.shorten("a:1", &short).unwrap(), (short, None));
        assert!(!tasks.root.exists());

        let long = (0..5000).map(|n| format!("- \"note\" {n}\n")).collect::<String>();
        let (passed, folder) = tasks.shorten("a:1", &long).unwrap();
        let folder = PathBuf::from(folder.unwrap());
        assert!(folder.ends_with("a-1"));
        let (beginning, note) = passed.split_once("\n\n[Physarum]").unwrap();
        let file = folder.join("rest.md");
        assert!(note.contains(&*file.to_string_lossy()));
        let rest = fs::read_to_string(&file).unwrap();
        assert_eq!(format!("{beginning}\n{rest}\n"), long, "nothing is lost or repeated");
        assert!(passed.chars().map(room).sum::<usize>() < MAX_INLINE);
        tasks.forget_old();
        assert!(file.exists());
    }

    #[test]
    fn text_without_lines_is_cut_between_characters() {
        let dir = tempfile::tempdir().unwrap();
        let tasks = LongTasks { root: dir.path().into() };
        for text in ["ж".repeat(40_000), "🙂".repeat(20_000), "\\\"".repeat(20_000)] {
            let (passed, folder) = tasks.shorten("b", &text).unwrap();
            let rest = fs::read_to_string(PathBuf::from(folder.unwrap()).join("rest.md")).unwrap();
            assert!(rest.lines().all(|l| l.chars().count() <= MAX_LINE));
            assert_eq!(passed.split("\n\n[Physarum]").next().unwrap().to_string() + &rest.replace('\n', ""), text);
        }
    }
}
