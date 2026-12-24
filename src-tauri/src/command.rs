use std::path::{Path, PathBuf};

use portable_pty::CommandBuilder;

use crate::shells::Shell;

/// How to run a pane's command.
#[derive(Debug, PartialEq)]
pub enum Launch {
    /// Started without a shell, which saves a PowerShell process per pane.
    Direct(Vec<String>),
    /// Uses syntax we don't interpret, so PowerShell runs it.
    PowerShell(String),
    /// No command: just the user's shell.
    Terminal,
}

pub fn first_word(command: &str) -> &str {
    command.split_whitespace().next().unwrap_or("")
}

/// The name of the program a command starts, without its folder and extension.
pub fn program(command: &str) -> String {
    let command = command.trim_start();
    let path = match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next().unwrap_or(""),
        None => first_word(command),
    };
    let name = path.rsplit(['\\', '/']).next().unwrap_or("").to_ascii_lowercase();
    [".exe", ".cmd"].iter().find_map(|end| name.strip_suffix(end)).unwrap_or(&name).to_string()
}

/// Split a plain command line. None when it uses anything only a shell understands.
fn split(command: &str) -> Option<Vec<String>> {
    let mut words = Vec::new();
    let mut word: Option<String> = None;
    let mut quote: Option<char> = None;
    for c in command.chars() {
        match (quote, c) {
            (Some(q), _) if c == q => quote = None,
            (None, '"' | '\'') => {
                quote = Some(c);
                word.get_or_insert_default();
            }
            (None, c) if c.is_whitespace() => words.extend(word.take()),
            (q, '$' | '`' | '%') if q != Some('\'') => return None,
            (None, '|' | '&' | ';' | '<' | '>' | '(' | ')' | '{' | '}' | '^' | '#' | '*' | '?' | '\n') => return None,
            _ => word.get_or_insert_default().push(c),
        }
    }
    words.extend(word);
    (quote.is_none() && !words.is_empty()).then_some(words)
}

/// The same command with another model. Left alone when it isn't a plain Claude or
/// Codex command, or the model doesn't look like one.
pub fn with_model(command: &str, model: &str) -> String {
    let plain = |s: &str| s.chars().all(|c| c.is_ascii_alphanumeric() || "-_./\\:=,@".contains(c));
    let valid = !model.is_empty() && !model.starts_with('-') && model.chars().all(|c| c.is_ascii_alphanumeric() || "-_./:@[]".contains(c));
    let Some(words) = split(command.trim()).filter(|_| valid) else { return command.into() };
    let program = Path::new(&words[0]).file_stem().map(|p| p.to_string_lossy().to_ascii_lowercase());
    if !matches!(program.as_deref(), Some("claude" | "codex")) || words.iter().any(|w| w.contains('\'')) {
        return command.into();
    }
    // Codex refuses the flag twice, so replace the user's own.
    let mut kept: Vec<String> = Vec::new();
    let mut words = words.into_iter();
    while let Some(word) = words.next() {
        match word.as_str() {
            "--model" | "-m" => drop(words.next()),
            w if w.starts_with("--model=") => {}
            _ => kept.push(word),
        }
    }
    kept.splice(1..1, ["--model".to_string(), model.to_string()]);
    kept.iter().map(|w| if plain(w) && !w.is_empty() { w.clone() } else { format!("'{w}'") }).collect::<Vec<_>>().join(" ")
}

fn powershell_quote(arg: &str) -> String {
    format!("'{}'", arg.replace('\'', "''"))
}

pub fn plan(command: &str, extra: &[String]) -> Launch {
    plan_with(command, extra, find)
}

fn find(program: &str) -> Option<PathBuf> {
    which::which(program).ok()
}

/// Launch an agent with its first task as an argument. Typing it in instead could
/// answer a question the agent asks at startup, such as whether to trust the folder.
/// None when the agent isn't known to take one, or it can't be passed on unchanged.
pub fn plan_with_prompt(command: &str, extra: &[String], prompt: &str) -> Option<Launch> {
    prompted(command, extra, prompt, find)
}

fn prompted(command: &str, extra: &[String], prompt: &str, find: impl Fn(&str) -> Option<PathBuf>) -> Option<Launch> {
    let words = split(command.trim())?;
    let program = Path::new(&words[0]).file_stem()?.to_str()?.to_ascii_lowercase();
    if !matches!(program.as_str(), "claude" | "codex") || prompt.contains('\0') {
        return None;
    }
    // Without the separator, a task starting with a dash would be read as an option.
    let extra = [extra, &["--".into(), prompt.into()]].concat();
    Some(plan_with(command, &extra, find)).filter(|launch| matches!(launch, Launch::Direct(_)))
}

/// How to have an agent answer a prompt from its input without a terminal. It can read
/// the project's files but not change anything.
pub fn plan_review(command: &str) -> Option<Vec<String>> {
    review(command, find)
}

fn review(command: &str, find: impl Fn(&str) -> Option<PathBuf>) -> Option<Vec<String>> {
    let words = split(command.trim())?;
    let flags = words.len() - 1;
    let Launch::Direct(mut argv) = plan_with(command, &[], find) else { return None };
    match Path::new(&words[0]).file_stem()?.to_str()?.to_ascii_lowercase().as_str() {
        "claude" => argv.extend(["-p", "--tools", "Read,Grep,Glob", "--strict-mcp-config", "--no-session-persistence"].map(String::from)),
        "codex" => {
            argv.insert(argv.len() - flags, "exec".into());
            argv.extend(["--sandbox", "read-only", "--ephemeral", "-"].map(String::from));
        }
        _ => return None,
    }
    Some(argv)
}

/// The Node program and script behind a command npm installed. Running them directly
/// avoids cmd, whose quoting rules make arguments with spaces or symbols unsafe.
fn npm_script(shim: &Path, find: impl Fn(&str) -> Option<PathBuf>) -> Option<[String; 2]> {
    let text = std::fs::read_to_string(shim).ok()?;
    let line = text.lines().find(|l| l.contains("\"%_prog%\"") && l.trim_end().ends_with("%*"))?;
    let (_, rest) = line.split_once("\"%_prog%\"")?;
    let script = rest.trim_end().strip_suffix("%*")?.trim().strip_prefix("\"%dp0%\\")?.strip_suffix('"')?;
    if script.contains(['"', '%']) || !script.ends_with("js") {
        return None;
    }
    let dir = shim.parent()?;
    let script = Some(dir.join(script)).filter(|s| s.is_file())?;
    let node = Some(dir.join("node.exe")).filter(|n| n.is_file()).or_else(|| find("node"))?;
    (node.extension()? == "exe").then(|| [node, script].map(|p| p.to_string_lossy().into_owned()))
}

fn plan_with(command: &str, extra: &[String], find: impl Fn(&str) -> Option<PathBuf>) -> Launch {
    let command = command.trim();
    if command.is_empty() {
        return Launch::Terminal;
    }
    if let Some(mut words) = split(command)
        && let Some(path) = find(&words[0])
    {
        words[0] = path.to_string_lossy().into_owned();
        words.extend_from_slice(extra);
        match path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
            Some("exe") => return Launch::Direct(words),
            Some("cmd" | "bat") => {
                if let Some(node) = npm_script(&path, find) {
                    words.splice(..1, node);
                    return Launch::Direct(words);
                }
                // PowerShell quotes what cmd can't take safely.
                if words.iter().all(|w| !w.contains([' ', '"', '%', '&', '|', '<', '>', '^', '\n', '\r'])) {
                    let mut args = vec!["cmd.exe".to_string(), "/d".into(), "/c".into()];
                    args.append(&mut words);
                    return Launch::Direct(args);
                }
            }
            _ => {}
        }
    }
    let extra = extra.iter().map(|a| format!(" {}", powershell_quote(a))).collect::<String>();
    Launch::PowerShell(format!("{command}{extra}"))
}

impl Launch {
    pub fn builder(&self, shell: &Shell) -> CommandBuilder {
        match self {
            Launch::Direct(argv) => {
                let mut builder = CommandBuilder::new(&argv[0]);
                builder.args(&argv[1..]);
                builder
            }
            Launch::PowerShell(command) => {
                let mut builder = CommandBuilder::new("powershell.exe");
                builder.args(["-NoLogo", "-NoExit", "-Command", command]);
                builder
            }
            Launch::Terminal => shell.builder(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find(program: &str) -> Option<PathBuf> {
        match program {
            "claude" => Some(r"C:\bin\claude.exe".into()),
            "codex" => Some(r"C:\npm\codex.CMD".into()),
            _ => None,
        }
    }
    fn plan(command: &str, extra: &[&str]) -> Launch {
        plan_with(command, &extra.iter().map(|s| s.to_string()).collect::<Vec<_>>(), find)
    }
    fn direct(argv: &[&str]) -> Launch {
        Launch::Direct(argv.iter().map(|s| s.to_string()).collect())
    }
    fn shell(command: &str) -> Launch {
        Launch::PowerShell(command.into())
    }

    #[test]
    fn plain_programs_skip_the_shell() {
        assert_eq!(plan("claude --model opus", &["--settings", r"C:\a b\c.json"]), direct(&[r"C:\bin\claude.exe", "--model", "opus", "--settings", r"C:\a b\c.json"]));
        assert_eq!(plan(r#"claude "two words" 'it $x' """#, &[]), direct(&[r"C:\bin\claude.exe", "two words", "it $x", ""]));
        assert_eq!(plan("codex -m x", &[]), direct(&["cmd.exe", "/d", "/c", r"C:\npm\codex.CMD", "-m", "x"]));
    }

    #[test]
    fn everything_else_goes_to_powershell() {
        assert_eq!(plan("  ", &[]), Launch::Terminal);
        for command in ["claude | tee log", "claude; ls", "claude $env:X", r#"claude "$x""#, "claude 'open", "unknown-tool", "codex 'a b'"] {
            assert_eq!(plan(command, &[]), shell(command));
        }
        assert_eq!(plan("claude; ls", &["it's"]), shell("claude; ls 'it''s'"));
    }

    #[test]
    fn npm_commands_run_without_cmd() {
        let dir = tempfile::tempdir().unwrap();
        let shim = dir.path().join("codex.cmd");
        std::fs::write(dir.path().join("codex.js"), "").unwrap();
        std::fs::write(&shim, "@ECHO off\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\codex.js\" %*\r\n").unwrap();
        let find = |program: &str| Some(if program == "node" { r"C:\node\node.exe".into() } else { shim.clone() });
        let script = dir.path().join("codex.js").to_string_lossy().into_owned();
        let task = "fix \"it\" & 100% <now>\nplease";
        assert_eq!(prompted("codex -m x", &[], task, find), Some(direct(&[r"C:\node\node.exe", &script, "-m", "x", "--", task])));
        std::fs::write(&shim, "@echo off\r\nsomething else %*\r\n").unwrap();
        assert_eq!(prompted("codex", &[], task, find), None, "an unknown batch file can't be trusted with it");
    }

    #[test]
    fn a_model_replaces_the_one_in_the_command() {
        assert_eq!(with_model("claude", "opus[1m]"), "claude --model 'opus[1m]'");
        assert_eq!(with_model("codex -m old --x 'a b'", "gpt-5"), "codex --model gpt-5 --x 'a b'");
        assert_eq!(with_model(r#""C:\my apps\claude.exe" --model=old -c"#, "haiku"), r"'C:\my apps\claude.exe' --model haiku -c");
        for (command, model) in [("claude", ""), ("claude", "--danger"), ("claude", "a b"), ("claude", "a;b"), ("aider", "x"), ("claude | tee", "x"), ("", "x")] {
            assert_eq!(with_model(command, model), command);
        }
    }

    #[test]
    fn reviews_cannot_change_anything() {
        let find = |program: &str| Some(PathBuf::from(format!(r"C:\bin\{program}.exe")));
        let claude = review("claude --model opus", find).unwrap();
        assert_eq!(claude[..6], [r"C:\bin\claude.exe", "--model", "opus", "-p", "--tools", "Read,Grep,Glob"]);
        assert_eq!(review("codex -m x", find).unwrap(), [r"C:\bin\codex.exe", "exec", "-m", "x", "--sandbox", "read-only", "--ephemeral", "-"]);
        assert_eq!(review("aider", find), None);
        assert_eq!(review("claude | tee", find), None);
    }

    #[test]
    fn tasks_are_only_passed_to_agents_that_take_them() {
        let find = |program: &str| Some(PathBuf::from(format!(r"C:\bin\{program}.exe")));
        assert_eq!(prompted("claude", &["--settings".into()], "-v; rm", find), Some(direct(&[r"C:\bin\claude.exe", "--settings", "--", "-v; rm"])));
        for command in ["", "aider", "claude | tee log", "claude $env:X"] {
            assert_eq!(prompted(command, &[], "task", find), None, "{command}");
        }
    }
}
