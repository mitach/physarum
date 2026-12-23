use std::path::{Path, PathBuf};

use portable_pty::CommandBuilder;
use serde::Serialize;

/// A terminal the user can open.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Shell {
    pub id: &'static str,
    pub name: &'static str,
    #[serde(skip)]
    program: PathBuf,
}

impl Shell {
    fn powershell() -> Self {
        Self { id: "powershell", name: "PowerShell", program: "powershell.exe".into() }
    }

    pub fn builder(&self) -> CommandBuilder {
        let mut builder = CommandBuilder::new(&self.program);
        match self.id {
            "powershell" | "pwsh" => builder.arg("-NoLogo"),
            "git-bash" => {
                builder.args(["--login", "-i"]);
                builder.env("TERM", "xterm-256color");
                // Stay in the pane's folder instead of moving to the home folder.
                builder.env("CHERE_INVOKING", "1");
            }
            _ => {}
        }
        builder
    }
}

/// Git Bash sits beside git. Searching for bash itself would find WSL's launcher.
fn git_bash(git: Option<PathBuf>, installs: &[PathBuf]) -> Option<PathBuf> {
    git.iter()
        .flat_map(|git| git.ancestors().skip(1))
        .chain(installs.iter().map(PathBuf::as_path))
        .filter(|dir| dir.join("git-bash.exe").is_file())
        .map(|dir: &Path| dir.join("bin").join("bash.exe"))
        .find(|bash| bash.is_file())
}

/// Shells installed on this PC. Windows PowerShell always comes first.
pub fn detect() -> Vec<Shell> {
    let mut shells = vec![Shell::powershell()];
    if let Ok(program) = which::which("pwsh.exe") {
        shells.push(Shell { id: "pwsh", name: "PowerShell 7", program });
    }
    shells.push(Shell { id: "cmd", name: "Command Prompt", program: "cmd.exe".into() });
    let installs: Vec<PathBuf> = [("ProgramFiles", "Git"), ("LOCALAPPDATA", "Programs/Git")]
        .iter()
        .filter_map(|(var, dir)| Some(PathBuf::from(std::env::var_os(var)?).join(dir)))
        .collect();
    if let Some(program) = git_bash(which::which("git.exe").ok(), &installs) {
        shells.push(Shell { id: "git-bash", name: "Git Bash", program });
    }
    shells
}

/// The requested shell, or PowerShell when this PC doesn't have it.
pub fn find(shells: &[Shell], id: &str) -> Shell {
    shells.iter().find(|s| s.id == id).cloned().unwrap_or_else(Shell::powershell)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_git_bash_from_any_git_or_a_usual_install() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Git");
        for file in ["git-bash.exe", "bin/bash.exe", "cmd/git.exe", "mingw64/bin/git.exe"] {
            let path = root.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        let bash = Some(root.join("bin").join("bash.exe"));
        assert_eq!(git_bash(Some(root.join("cmd/git.exe")), &[]), bash);
        assert_eq!(git_bash(Some(root.join("mingw64/bin/git.exe")), &[]), bash);
        assert_eq!(git_bash(None, std::slice::from_ref(&root)), bash);
        assert_eq!(git_bash(Some(dir.path().join("scoop/git.exe")), &[]), None);
    }

    #[test]
    fn missing_shells_fall_back_to_powershell() {
        let shells = detect();
        assert_eq!(find(&shells, "cmd").id, "cmd");
        assert_eq!(find(&shells, "fish").id, "powershell");
    }
}
