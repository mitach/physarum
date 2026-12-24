use std::path::{Path, PathBuf};

use crate::command::program;

pub fn is_claude(command: &str) -> bool {
    program(command) == "claude"
}

fn has_flag(command: &str, flags: &[&str]) -> bool {
    command.split_whitespace().skip(1).any(|word| flags.contains(&word.split('=').next().unwrap_or(word)))
}

fn is_uuid(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { c.is_ascii_hexdigit() })
}

pub fn config_dir() -> Option<PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) if !dir.is_empty() => Some(dir.into()),
        _ => Some(std::env::home_dir()?.join(".claude")),
    }
}

fn has_transcript(config: &Path, session_id: &str) -> bool {
    let name = format!("{session_id}.jsonl");
    std::fs::read_dir(config.join("projects")).is_ok_and(|dirs| dirs.flatten().any(|d| d.path().join(&name).exists()))
}

/// Pin a Claude pane to its own conversation: the first launch creates it under a
/// known id, later launches resume it. Claude only writes a transcript once a
/// prompt is sent, so an unused session is created again rather than resumed.
pub fn session_args(command: &str, session_id: Option<&str>) -> Vec<String> {
    config_dir().map_or_else(Vec::new, |config| session_args_in(&config, command, session_id))
}

fn session_args_in(config: &Path, command: &str, session_id: Option<&str>) -> Vec<String> {
    let Some(id) = session_id.filter(|id| is_uuid(id)) else { return vec![] };
    if !is_claude(command) || has_flag(command, &["-r", "-c", "--resume", "--continue", "--session-id"]) {
        return vec![];
    }
    let flag = if has_transcript(config, id) { "--resume" } else { "--session-id" };
    vec![flag.into(), id.into()]
}

/// Load our hooks on top of the user's own settings, when they pass none themselves.
pub fn hook_args(command: &str, settings: &Path) -> Vec<String> {
    if !is_claude(command) || has_flag(command, &["--settings"]) {
        return vec![];
    }
    vec!["--settings".into(), settings.to_string_lossy().into_owned()]
}

/// A folder the way Claude writes it in its rules: C:\files is //c/files.
fn rule_path(dir: &str) -> Option<String> {
    let dir = dir.replace('\\', "/");
    let (drive, rest) = dir.trim_end_matches('/').split_once(":/")?;
    Some(format!("//{}/{rest}/**", drive.to_ascii_lowercase()))
}

/// Let Claude read the files attached to its task without asking. Adding their folder
/// to the session would grant more, and makes Claude ask whether it can be trusted.
pub fn file_args(command: &str, dir: &str) -> Vec<String> {
    let path = rule_path(dir).filter(|_| is_claude(command));
    path.map(|p| format!("--allowedTools=Read({p})")).into_iter().collect()
}

/// Let Claude commit without asking, which would otherwise stop it when nobody is there.
pub fn commit_args(command: &str) -> Vec<String> {
    if !is_claude(command) {
        return vec![];
    }
    ["git add", "git commit"].map(|git| format!("--allowedTools=Bash({git} *)")).into()
}

/// Let Claude edit files in its folder without asking. A permission mode would do that
/// too, but would replace the one the user has chosen.
pub fn edit_args(command: &str, dir: &str) -> Vec<String> {
    let path = rule_path(dir).filter(|_| is_claude(command));
    path.map(|p| format!("--allowedTools=Edit({p})")).into_iter().collect()
}

/// The lead of a job plans and reviews, and leaves changing files to others.
pub fn lead_args(command: &str) -> Vec<String> {
    if is_claude(command) {
        return vec!["--disallowedTools=Edit,Write,NotebookEdit".into()];
    }
    if program(command) != "codex" || has_flag(command, &["-s", "--sandbox", "--full-auto", "--dangerously-bypass-approvals-and-sandbox"]) {
        return vec![];
    }
    vec!["--sandbox=read-only".into()]
}

/// Offer Claude the task tool, which needs no permission: it only adds to a list.
pub fn tool_args(command: &str, tools: &Path) -> Vec<String> {
    if !is_claude(command) {
        return vec![];
    }
    vec![format!("--mcp-config={}", tools.display()), "--allowedTools=mcp__physarum".into()]
}

/// The same for Codex, which takes it as configuration.
pub fn codex_tool_args(command: &str, url: &str) -> Vec<String> {
    if program(command) != "codex" {
        return vec![];
    }
    let headers = "{X-Physarum-Token='PHYSARUM_TOKEN'}";
    ["-c".into(), format!("mcp_servers.physarum.url={url}"), "-c".into(), format!("mcp_servers.physarum.env_http_headers={headers}")].into()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0b8f1c1e-4a52-4c1c-9d0b-0f6b3a1f2c3d";

    #[test]
    fn creates_a_session_once_then_resumes_it() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(session_args_in(dir.path(), "claude --model opus", Some(ID)), ["--session-id", ID]);
        let project = dir.path().join("projects/demo");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join(format!("{ID}.jsonl")), "").unwrap();
        assert_eq!(session_args_in(dir.path(), "claude", Some(ID)), ["--resume", ID]);
    }

    #[test]
    fn attached_files_can_only_be_read() {
        assert_eq!(file_args("claude", r"C:\data dir\files"), ["--allowedTools=Read(//c/data dir/files/**)"]);
        assert_eq!(file_args("claude", r"D:/data\files"), ["--allowedTools=Read(//d/data/files/**)"]);
        assert!(file_args("codex", r"C:\files").is_empty());
    }

    #[test]
    fn permissions_follow_the_command() {
        assert_eq!(edit_args("claude", r"D:\my repo\job-1\"), ["--allowedTools=Edit(//d/my repo/job-1/**)"]);
        assert!(edit_args("codex", r"D:\x").is_empty());
        assert_eq!(lead_args("codex -m x"), ["--sandbox=read-only"]);
        assert!(lead_args("codex -s workspace-write").is_empty() && lead_args("aider").is_empty());
        assert!(lead_args("claude")[0].contains("Write"));
    }

    #[test]
    fn claude_is_recognized_wherever_it_is() {
        for command in ["claude", "Claude.exe -c", r#""C:\my tools\claude.cmd" --model x"#, r"C:\bin\claude.exe"] {
            assert!(is_claude(command), "{command}");
        }
        for command in ["", "claudette", r#"node "C:\claude.exe""#, r"C:\claude\run.exe"] {
            assert!(!is_claude(command), "{command}");
        }
    }

    #[test]
    fn only_agents_that_support_it_get_the_task_tool() {
        let file = Path::new(r"C:\a b\t.json");
        assert_eq!(tool_args("claude --model x", file)[0], r"--mcp-config=C:\a b\t.json");
        assert!(tool_args("codex", file).is_empty() && commit_args("codex").is_empty());
        assert_eq!(commit_args("claude"), ["--allowedTools=Bash(git add *)", "--allowedTools=Bash(git commit *)"]);
        for command in ["codex", r#""C:\npm\codex.cmd" -m x"#] {
            assert_eq!(codex_tool_args(command, "http://x/mcp")[1], "mcp_servers.physarum.url=http://x/mcp");
        }
        for command in ["claude", "aider", ""] {
            assert!(codex_tool_args(command, "u").is_empty());
        }
    }

    #[test]
    fn leaves_other_commands_and_explicit_flags_alone() {
        let dir = Path::new("nowhere");
        for command in ["codex", "claude -c", "claude --resume abc", "claude --session-id=x", "claude-other", ""] {
            assert!(session_args_in(dir, command, Some(ID)).is_empty(), "{command}");
        }
        assert!(session_args_in(dir, "claude", Some("x; rm -rf")).is_empty());
        assert!(session_args_in(dir, "claude", None).is_empty());
        assert!(hook_args("claude --settings mine.json", dir).is_empty());
        assert_eq!(hook_args("claude", dir), ["--settings", "nowhere"]);
    }
}
