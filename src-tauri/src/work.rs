//! What was committed lately in each project, for the report.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;

use crate::worktree::{checkouts, git};

/// More than anyone reads. Keeps a huge import from filling the report.
const MOST: &str = "--max-count=1000";

#[derive(Debug, Serialize)]
pub struct Repo {
    /// The main checkout, which worktrees belong to as well.
    root: PathBuf,
    /// Which of the given folders are in it.
    dirs: Vec<String>,
    /// What is checked out there. None when HEAD is detached.
    branch: Option<String>,
    /// Newest first, without merges.
    commits: Vec<Commit>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Commit {
    hash: String,
    /// In milliseconds.
    at: u64,
    subject: String,
    /// The branch it is on, unless the checked out one has it.
    branch: Option<String>,
    /// Lines it added and removed, if they were asked for.
    lines: Option<[u64; 2]>,
}

/// The nearest folder that is a checkout. Finds out without starting git.
fn checkout_of(dir: &Path) -> Option<PathBuf> {
    dir.is_dir().then(|| dir.ancestors().find(|d| d.join(".git").exists()).map(Path::to_path_buf))?
}

fn commits(root: &Path, from: u64, count_lines: bool) -> Result<Vec<Commit>, String> {
    let since = format!("--since=@{} +0000", from / 1000);
    // Fails while there are no commits yet, or none are checked out.
    let here = || git(root, &["rev-list", &since, "HEAD"]).unwrap_or_default();
    // Branches can hold the work of others. Agents commit under your name.
    let email = || git(root, &["config", "user.email"]).unwrap_or_default();
    let (email, here) = std::thread::scope(|s| {
        let here = s.spawn(here);
        (email(), here.join().unwrap())
    });
    let here: HashSet<&str> = here.lines().collect();
    let mut args = vec!["log", "--branches", "HEAD", "--no-merges", "--no-color", "--no-show-signature", "--no-ext-diff", MOST, &since, "--format=%x01%H%x00%ct%x00%S%x00%s"];
    if count_lines {
        args.push("--numstat");
    }
    let author = format!("--author=<{email}>");
    if !email.is_empty() {
        args.extend(["--fixed-strings", "--regexp-ignore-case", &author]);
    }
    let log = git(root, &args)?;
    Ok(log.split('\u{1}').skip(1).filter_map(|entry| {
        let mut lines = entry.lines();
        let head: Vec<&str> = lines.next()?.splitn(4, '\0').collect();
        let [hash, at, source, subject] = head[..] else { return None };
        let mut sums = [0; 2];
        for line in lines {
            // Binary files have a dash instead of numbers.
            for (sum, part) in sums.iter_mut().zip(line.split('\t')) {
                *sum += part.parse::<u64>().unwrap_or(0);
            }
        }
        Some(Commit {
            hash: hash.chars().take(8).collect(),
            at: at.parse::<u64>().ok()? * 1000,
            subject: subject.to_string(),
            branch: (!here.contains(hash)).then(|| source.trim_start_matches("refs/heads/").to_string()),
            lines: count_lines.then_some(sums),
        })
    }).collect())
}

/// Look at each repository that the folders are in. Folders outside of one are left out.
/// Counting lines takes far longer than everything else.
pub fn since(dirs: Vec<String>, from: u64, count_lines: bool) -> Vec<Repo> {
    let mut places: HashMap<PathBuf, Vec<String>> = HashMap::new();
    for dir in dirs {
        if let Some(checkout) = checkout_of(Path::new(&dir)) {
            places.entry(checkout).or_default().push(dir);
        }
    }
    // Several checkouts can share a repository.
    let mut roots: HashMap<PathBuf, Vec<String>> = HashMap::new();
    for (root, dirs) in side_by_side(places.into_iter().collect(), |(checkout, dirs)| {
        // Only a worktree has a file there, and belongs to a checkout elsewhere.
        let root = if checkout.join(".git").is_dir() { checkout } else { checkouts(&checkout).ok()?.into_iter().next()?.0 };
        Some((root, dirs))
    }) {
        roots.entry(root).or_default().extend(dirs);
    }
    side_by_side(roots.into_iter().collect(), |(root, dirs)| {
        let commits = commits(&root, from, count_lines).unwrap_or_default();
        let branch = git(&root, &["symbolic-ref", "--short", "--quiet", "HEAD"]).ok();
        Some(Repo { root, dirs, branch, commits })
    })
}

fn side_by_side<T: Send, R: Send>(items: Vec<T>, work: impl Fn(T) -> Option<R> + Sync) -> Vec<R> {
    let threads = items.len().min(6);
    let items = Mutex::new(items);
    let done = Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| {
                loop {
                    let Some(item) = items.lock().unwrap().pop() else { break };
                    if let Some(result) = work(item) {
                        done.lock().unwrap().push(result);
                    }
                }
            });
        }
    });
    done.into_inner().unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn commit(dir: &Path, file: &str, text: &str, more: &[&str]) {
        fs::write(dir.join(file), text).unwrap();
        git(dir, &["add", "-A"]).unwrap();
        git(dir, &[&["commit", "-m", file][..], more].concat()).unwrap();
    }

    #[test]
    fn finds_your_commits_on_every_branch_once_per_repository() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("my project");
        let tree = dir.path().join("my project.worktrees").join("claude-1");
        fs::create_dir_all(root.join("app")).unwrap();
        for args in [&["init", "-b", "main"][..], &["config", "user.name", "Test"], &["config", "user.email", "Test+me@example.com"], &["config", "commit.gpgsign", "false"], &["config", "core.autocrlf", "false"]] {
            git(&root, args).unwrap();
        }
        let path = |p: &Path| p.to_string_lossy().into_owned();
        let ask = |from| since(vec![path(&root.join("app")), path(&root), path(&tree), path(dir.path()), "C:\\missing".into()], from, true);
        assert!(ask(0)[0].commits.is_empty(), "a repository without commits");

        commit(&root, "one é.txt", "1\n2\n", &[]);
        commit(&root, "theirs.txt", "x", &["--author=Else <else@example.com>"]);
        git(&root, &["worktree", "add", "-b", "physarum/claude-1", &path(&tree)]).unwrap();
        commit(&tree, "one é.txt", "1\n3\n4\n", &[]);
        fs::write(tree.join("blob.bin"), [0, 1, 2]).unwrap();
        commit(&tree, "two.txt", "x\n", &[]);

        let found = ask(0);
        let [repo] = &found[..] else { panic!("{found:?}") };
        assert_eq!((repo.dirs.len(), repo.branch.as_deref()), (3, Some("main")));
        assert!(repo.root.ends_with("my project"));
        let mut seen: Vec<_> = repo.commits.iter().map(|c| (c.subject.as_str(), c.branch.as_deref(), c.lines.unwrap())).collect();
        seen.sort();
        assert_eq!(seen, [("one é.txt", None, [2, 0]), ("one é.txt", Some("physarum/claude-1"), [2, 1]), ("two.txt", Some("physarum/claude-1"), [1, 0])]);

        let later = repo.commits.iter().map(|c| c.at).max().unwrap() + 60_000;
        assert!(ask(later)[0].commits.is_empty());
    }
}
