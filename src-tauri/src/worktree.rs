//! One git worktree per agent, so agents in the same project can't overwrite each other.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::Serialize;

const PREFIX: &str = "physarum/";

/// Git locks the repository while adding worktrees, and names are picked by looking
/// at what exists, so changes happen one at a time.
static CHANGING: Mutex<()> = Mutex::new(());

#[derive(Debug, Serialize)]
pub struct Project {
    /// What is checked out in the project folder. None when HEAD is detached.
    branch: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Created {
    path: PathBuf,
    /// The same subfolder of the project, inside the worktree.
    cwd: PathBuf,
    branch: String,
}

#[derive(Debug, Serialize)]
pub struct Worktree {
    path: PathBuf,
    branch: String,
    /// Files with uncommitted changes, including new ones.
    changed: usize,
    /// Commits the project folder's branch doesn't have.
    ahead: usize,
}

#[derive(Debug, Serialize)]
pub struct Conflict {
    /// What the agent has to merge into its own branch to resolve this.
    target: String,
    files: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Changes {
    /// In git's unified diff format.
    patch: String,
    truncated: bool,
}

const MAX_PATCH: usize = 2 * 1024 * 1024;

pub fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    git_with(dir, args, None)
}

fn git_with(dir: &Path, args: &[&str], index: Option<&Path>) -> Result<String, String> {
    let mut command = Command::new("git");
    command.arg("-C").arg(dir).args(args).env("GIT_TERMINAL_PROMPT", "0");
    // Otherwise looking at an agent's work locks its index, and a commit it makes just then fails.
    command.env("GIT_OPTIONAL_LOCKS", "0");
    for name in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"] {
        command.env_remove(name);
    }
    if let Some(index) = index {
        command.env("GIT_INDEX_FILE", index);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().map_err(|e| format!("Could not run git: {e}"))?;
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim_end().to_string();
    if output.status.success() {
        return Ok(text(&output.stdout));
    }
    // Merge conflicts are reported on stdout.
    let message = [text(&output.stderr), text(&output.stdout)].into_iter().find(|m| !m.is_empty());
    Err(message.unwrap_or_else(|| "git failed".into()))
}

fn native(path: &str) -> PathBuf {
    if cfg!(windows) { path.replace('/', "\\").into() } else { path.into() }
}

/// Every checkout of the repository with its branch. The main one comes first.
pub fn checkouts(dir: &Path) -> Result<Vec<(PathBuf, Option<String>)>, String> {
    let mut found: Vec<(PathBuf, Option<String>)> = Vec::new();
    for line in git(dir, &["worktree", "list", "--porcelain"])?.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            found.push((native(path), None));
        } else if let (Some(branch), Some(last)) = (line.strip_prefix("branch refs/heads/"), found.last_mut()) {
            last.1 = Some(branch.to_string());
        }
    }
    Ok(found)
}

fn describe(dir: &Path, path: PathBuf, branch: String) -> Result<Worktree, String> {
    let changed = git(&path, &["status", "--porcelain"])?.lines().count();
    let ahead = git(dir, &["rev-list", "--count", &format!("HEAD..refs/heads/{branch}")])?.parse().map_err(|_| "Unexpected reply from git")?;
    Ok(Worktree { path, branch, changed, ahead })
}

fn find(dir: &Path, branch: &str) -> Result<Option<Worktree>, String> {
    if !branch.starts_with(PREFIX) {
        return Err(format!("{branch} was not created by Physarum"));
    }
    let found = checkouts(dir)?.into_iter().find(|(_, b)| b.as_deref() == Some(branch));
    found.map(|(path, _)| describe(dir, path, branch.to_string())).transpose()
}

/// None when the folder isn't in a repository with at least one commit.
pub fn project(dir: &Path) -> Option<Project> {
    git(dir, &["rev-parse", "--verify", "--quiet", "HEAD"]).ok()?;
    Some(Project { branch: git(dir, &["symbolic-ref", "--short", "--quiet", "HEAD"]).ok() })
}

/// Start a branch from the project's current commit and check it out beside the project.
pub fn create(dir: &Path, label: &str) -> Result<Created, String> {
    let _guard = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
    let slug: String = label.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let slug = match slug.trim_matches('-') {
        "" => "agent",
        slug => slug,
    };
    let (main, _) = checkouts(dir)?.into_iter().next().ok_or("Not a git repository")?;
    let name = main.file_name().ok_or("The repository has no folder name")?.to_string_lossy().into_owned();
    let parent = main.with_file_name(format!("{name}.worktrees"));

    let mut number = 1;
    let (path, branch) = loop {
        let branch = format!("{PREFIX}{slug}-{number}");
        let path = parent.join(format!("{slug}-{number}"));
        let taken = git(dir, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_ok();
        if !taken && !path.exists() {
            break (path, branch);
        }
        number += 1;
    };
    git(dir, &["worktree", "add", "-b", &branch, &path.to_string_lossy(), "HEAD"])?;
    let inside = path.join(native(&git(dir, &["rev-parse", "--show-prefix"])?));
    let cwd = if inside.is_dir() { inside } else { path.clone() };
    Ok(Created { path, cwd, branch })
}

pub fn list(dir: &Path) -> Result<Vec<Worktree>, String> {
    checkouts(dir)?
        .into_iter()
        .filter_map(|(path, branch)| Some((path, branch.filter(|b| b.starts_with(PREFIX))?)))
        .filter(|(path, _)| path.is_dir())
        .filter_map(|(path, branch)| match describe(dir, path.clone(), branch.clone()) {
            // Removed since the list was made. That is no reason to hide the others.
            Err(_) if !path.is_dir() || !exists(dir, &branch) => None,
            found => Some(found),
        })
        .collect()
}

fn exists(dir: &Path, branch: &str) -> bool {
    checkouts(dir).is_ok_and(|all| all.iter().any(|(_, b)| b.as_deref() == Some(branch)))
}

/// Merge into the branch checked out in the project folder. A conflict undoes the merge
/// and is returned.
pub fn merge(dir: &Path, branch: &str) -> Result<Option<Conflict>, String> {
    let _guard = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
    let worktree = find(dir, branch)?.ok_or("That worktree no longer exists")?;
    if worktree.changed > 0 {
        return Err("It has uncommitted changes. Commit them first.".into());
    }
    if !git(dir, &["status", "--porcelain", "--untracked-files=no"])?.is_empty() {
        return Err("The project folder has uncommitted changes. Commit or stash them first.".into());
    }
    let Err(error) = git(dir, &["merge", "--no-edit", branch]) else { return Ok(None) };
    let conflicts = git(dir, &["diff", "--name-only", "--diff-filter=U", "-z"]).unwrap_or_default();
    if git(dir, &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).is_ok() {
        git(dir, &["merge", "--abort"]).map_err(|e| format!("The merge failed and could not be undone. {e}"))?;
    }
    let files: Vec<String> = conflicts.split('\0').filter(|f| !f.is_empty()).map(String::from).collect();
    if files.is_empty() {
        return Err(error);
    }
    // The agent's folder has its own HEAD, so a detached one needs its commit id.
    let target = git(dir, &["symbolic-ref", "--short", "--quiet", "HEAD"]).or_else(|_| git(dir, &["rev-parse", "HEAD"]))?;
    Ok(Some(Conflict { target, files }))
}

/// Everything a worktree would add to the project, committed or not. Without a branch,
/// the project folder's own uncommitted changes.
pub fn changes(dir: &Path, branch: Option<&str>) -> Result<Changes, String> {
    let (path, base) = match branch {
        Some(branch) => {
            let worktree = find(dir, branch)?.ok_or("That worktree no longer exists")?;
            (worktree.path, git(dir, &["merge-base", "HEAD", &format!("refs/heads/{branch}")])?)
        }
        None => (native(&git(dir, &["rev-parse", "--show-toplevel"])?), "HEAD".into()),
    };
    // New files only show up in a diff once the index mentions them. A copy of the
    // index keeps the real one as the agent left it.
    let index = native(&git(&path, &["rev-parse", "--path-format=absolute", "--git-path", "index"])?);
    let copy = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?.into_temp_path();
    std::fs::copy(index, &copy).map_err(|e| e.to_string())?;
    git_with(&path, &["add", "--intent-to-add", "--all"], Some(&copy))?;
    let args = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--find-renames", "--src-prefix=a/", "--dst-prefix=b/", &base];
    let mut patch = git_with(&path, &args, Some(&copy))?;
    let truncated = patch.len() > MAX_PATCH;
    if truncated {
        patch.truncate(patch.floor_char_boundary(MAX_PATCH));
    }
    Ok(Changes { patch, truncated })
}

/// Wait until no program is using a folder. Windows refuses to rename one that is in
/// use, while deleting it would remove some files before failing.
fn wait_until_free(path: &Path) -> Result<(), String> {
    let mut probe = path.as_os_str().to_owned();
    probe.push(".closing");
    for _ in 0..25 {
        if std::fs::rename(path, &probe).is_ok() {
            return std::fs::rename(&probe, path).map_err(|e| format!("Could not restore {}: {e}", path.display()));
        }
        thread::sleep(Duration::from_millis(200));
    }
    Err(format!("A program is still using {}", path.display()))
}

/// Remove a worktree and its branch. Unless `discard` is set, one that still holds
/// work is left alone and returned.
pub fn remove(dir: &Path, branch: &str, discard: bool) -> Result<Option<Worktree>, String> {
    let _guard = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
    let Some(Worktree { path, .. }) = find(dir, branch)? else { return Ok(None) };
    wait_until_free(&path)?;
    // Look for work only now that nothing can still be writing.
    let Some(worktree) = find(dir, branch)? else { return Ok(None) };
    if !discard && (worktree.changed > 0 || worktree.ahead > 0) {
        return Ok(Some(worktree));
    }
    let target = path.to_string_lossy();
    let mut args = vec!["worktree", "remove", &target];
    if discard {
        args.push("--force");
    }
    git(dir, &args)?;
    git(dir, &["branch", "-D", branch])?;
    // Only succeeds once the last worktree is gone.
    let _ = path.parent().map(std::fs::remove_dir);
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn repo() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("my project");
        fs::create_dir_all(root.join("app")).unwrap();
        for args in [&["init", "-b", "main"][..], &["config", "user.name", "Test"], &["config", "user.email", "test@example.com"], &["config", "commit.gpgsign", "false"]] {
            git(&root, args).unwrap();
        }
        (dir, root)
    }
    fn commit(dir: &Path, file: &str, text: &str) {
        fs::write(dir.join(file), text).unwrap();
        git(dir, &["add", "-A"]).unwrap();
        git(dir, &["commit", "-m", file]).unwrap();
    }

    #[test]
    fn only_repositories_with_a_commit_qualify() {
        let (dir, root) = repo();
        assert!(project(dir.path()).is_none());
        assert!(project(&root).is_none());
        commit(&root, "app/a.txt", "1");
        assert_eq!(project(&root).unwrap().branch.as_deref(), Some("main"));
    }

    #[test]
    fn agents_get_separate_folders_beside_the_project() {
        let (_dir, root) = repo();
        commit(&root, "app/a.txt", "1");
        let one = create(&root.join("app"), "Claude").unwrap();
        let two = create(&root, "Claude").unwrap();
        assert_eq!((one.branch.as_str(), two.branch.as_str()), ("physarum/claude-1", "physarum/claude-2"));
        assert!(one.path.ends_with("my project.worktrees/claude-1"));
        assert_eq!(one.cwd, one.path.join("app"), "keeps the subfolder");
        assert!(git(&root, &["status", "--porcelain"]).unwrap().is_empty(), "the project stays clean");
        assert!(create(&root, "../ My Agent!").unwrap().path.ends_with("my-agent-1"));
    }

    #[test]
    fn one_can_go_while_the_others_are_listed() {
        let (_dir, root) = repo();
        commit(&root, "app/a.txt", "1");
        let stays = create(&root, "Stays").unwrap();
        std::thread::scope(|scope| {
            let busy = scope.spawn(|| {
                for _ in 0..6 {
                    let made = create(&root, "Goes").unwrap();
                    assert!(remove(&root, &made.branch, true).unwrap().is_none());
                }
            });
            while !busy.is_finished() {
                assert!(list(&root).unwrap().iter().any(|w| w.branch == stays.branch));
            }
        });
    }

    #[test]
    fn work_is_kept_until_merged_then_cleaned_up() {
        let (_dir, root) = repo();
        commit(&root, "app/a.txt", "1");
        let made = create(&root, "Claude").unwrap();
        fs::write(made.path.join("new.txt"), "x").unwrap();
        assert_eq!(remove(&root, &made.branch, false).unwrap().unwrap().changed, 1);
        assert!(merge(&root, &made.branch).unwrap_err().contains("uncommitted"));

        commit(&made.path, "new.txt", "x");
        let kept = remove(&root, &made.branch, false).unwrap().unwrap();
        assert_eq!((kept.changed, kept.ahead), (0, 1));

        assert!(merge(&root, &made.branch).unwrap().is_none());
        assert!(root.join("new.txt").exists());
        assert!(remove(&root, &made.branch, false).unwrap().is_none());
        assert!(!made.path.parent().unwrap().exists());
        assert!(list(&root).unwrap().is_empty());
        assert!(git(&root, &["rev-parse", "--verify", "--quiet", &made.branch]).is_err());
    }

    #[test]
    fn conflicts_leave_the_project_as_it_was() {
        let (_dir, root) = repo();
        commit(&root, "app/a.txt", "1");
        let made = create(&root, "Claude").unwrap();
        commit(&made.path, "app/a.txt", "agent");
        commit(&root, "app/a.txt", "me");
        let head = git(&root, &["rev-parse", "HEAD"]).unwrap();
        let conflict = merge(&root, &made.branch).unwrap().unwrap();
        assert_eq!((conflict.target.as_str(), conflict.files), ("main", vec!["app/a.txt".to_string()]));
        assert_eq!(git(&root, &["rev-parse", "HEAD"]).unwrap(), head);
        assert_eq!(fs::read_to_string(root.join("app/a.txt")).unwrap(), "me");
        assert!(git(&root, &["status", "--porcelain"]).unwrap().is_empty());

        fs::write(root.join("app/a.txt"), "unsaved").unwrap();
        assert!(merge(&root, &made.branch).unwrap_err().contains("project folder"));
        assert_eq!(fs::read_to_string(root.join("app/a.txt")).unwrap(), "unsaved");
        assert!(remove(&root, &made.branch, true).unwrap().is_none(), "discarding is possible");
    }

    #[test]
    fn a_conflict_resolved_in_the_worktree_then_merges() {
        let (_dir, root) = repo();
        commit(&root, "app/é.txt", "1");
        let made = create(&root, "Claude").unwrap();
        commit(&made.path, "app/é.txt", "agent");
        commit(&root, "app/é.txt", "me");
        git(&root, &["checkout", "--detach"]).unwrap();
        let conflict = merge(&root, &made.branch).unwrap().unwrap();
        assert_eq!(conflict.files, ["app/é.txt"]);
        assert_eq!(conflict.target, git(&root, &["rev-parse", "HEAD"]).unwrap());

        assert!(git(&made.path, &["merge", &conflict.target]).is_err());
        commit(&made.path, "app/é.txt", "me and agent");
        assert!(merge(&root, &made.branch).unwrap().is_none());
        assert_eq!(fs::read_to_string(root.join("app/é.txt")).unwrap(), "me and agent");
    }

    #[test]
    fn changes_cover_committed_edited_and_new_files_only() {
        let (_dir, root) = repo();
        commit(&root, "app/a.txt", "one\n");
        let made = create(&root, "Claude").unwrap();
        commit(&made.path, "app/b.txt", "committed\n");
        fs::write(made.path.join("app/a.txt"), "edited\n").unwrap();
        fs::write(made.path.join("né w.txt"), "new\n").unwrap();
        commit(&root, "mine.txt", "mine\n");
        let before = git(&made.path, &["status", "--porcelain"]).unwrap();
        let patch = changes(&root, Some(&made.branch)).unwrap().patch;
        for part in ["+committed", "-one", "+edited", "b/né w.txt", "+new"] {
            assert!(patch.contains(part), "{part} in {patch}");
        }
        assert!(!patch.contains("mine"), "the project's own newer work isn't the agent's");
        assert_eq!(git(&made.path, &["status", "--porcelain"]).unwrap(), before, "the index is untouched");

        assert!(changes(&root, None).unwrap().patch.is_empty());
        fs::write(root.join("mine.txt"), "changed\n").unwrap();
        assert!(changes(&root.join("app"), None).unwrap().patch.contains("+changed"));
        assert!(changes(&root, Some("main")).is_err());
    }

    #[test]
    fn other_branches_are_never_touched() {
        let (dir, root) = repo();
        commit(&root, "app/a.txt", "1");
        let mine = dir.path().join("mine");
        git(&root, &["worktree", "add", "-b", "feature", &mine.to_string_lossy()]).unwrap();
        assert!(list(&root).unwrap().is_empty());
        assert!(remove(&root, "feature", true).is_err());
        assert!(merge(&root, "feature").is_err());
        assert!(mine.exists());
    }

    #[test]
    fn waits_for_programs_still_using_the_folder() {
        let (_dir, root) = repo();
        commit(&root, "app/a.txt", "1");
        let made = create(&root, "Claude").unwrap();
        let mut busy = Command::new("ping").args(["-n", "3", "127.0.0.1"]).current_dir(made.path.join("app")).stdout(std::process::Stdio::null()).spawn().unwrap();
        thread::sleep(Duration::from_millis(300));
        assert!(fs::rename(&made.path, root.with_file_name("moved")).is_err(), "the folder is in use");
        assert!(remove(&root, &made.branch, false).unwrap().is_none());
        assert!(busy.try_wait().unwrap().is_some(), "removal waited");
        assert!(!made.path.exists());
    }
}
