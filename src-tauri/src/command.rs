use std::path::PathBuf;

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

fn powershell_quote(arg: &str) -> String {
    format!("'{}'", arg.replace('\'', "''"))
}

pub fn plan(command: &str, extra: &[String]) -> Launch {
    plan_with(command, extra, |program| which::which(program).ok())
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
            // npm installs agents as batch files. cmd's quoting rules make arguments
            // with spaces or symbols unsafe, so leave those to PowerShell.
            Some("cmd" | "bat") if words.iter().all(|w| !w.contains([' ', '"', '%', '&', '|', '<', '>', '^'])) => {
                let mut args = vec!["cmd.exe".to_string(), "/d".into(), "/c".into()];
                args.append(&mut words);
                return Launch::Direct(args);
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
}
