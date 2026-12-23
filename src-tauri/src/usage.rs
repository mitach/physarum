//! How many tokens a Claude conversation used, from the transcript Claude keeps.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Tokens {
    /// Read for the first time.
    input: u64,
    output: u64,
    /// Read again from the cache, which costs far less.
    cached: u64,
}

/// A conversation's transcript, and those of the subagents it started.
fn transcripts(config: &Path, session: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for project in std::fs::read_dir(config.join("projects")).into_iter().flatten().flatten() {
        let main = project.path().join(format!("{session}.jsonl"));
        if main.is_file() {
            found.push(main);
            let mut folders = vec![project.path().join(session)];
            while let Some(folder) = folders.pop() {
                for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
                    let path = entry.path();
                    if entry.file_type().is_ok_and(|t| t.is_dir()) {
                        folders.push(path);
                    } else if path.extension().is_some_and(|e| e == "jsonl") {
                        found.push(path);
                    }
                }
            }
        }
    }
    found
}

/// Tokens used from a moment on, given the way transcripts write times.
pub fn since(config: &Path, session: &str, from: &str) -> Tokens {
    // A message is written once for each of its parts, with the same id.
    let mut messages: HashMap<String, [u64; 3]> = HashMap::new();
    for path in transcripts(config, session) {
        let Ok(file) = File::open(path) else { continue };
        for line in BufReader::new(file).lines().map_while(Result::ok).filter(|l| l.contains("\"usage\"")) {
            let Ok(entry) = serde_json::from_str::<Value>(&line) else { continue };
            if entry["type"] != "assistant" || entry["timestamp"].as_str().is_none_or(|t| t < from) {
                continue;
            }
            let message = &entry["message"];
            let count = |name: &str| message["usage"][name].as_u64().unwrap_or(0);
            let now = [count("input_tokens") + count("cache_creation_input_tokens"), count("output_tokens"), count("cache_read_input_tokens")];
            let seen = messages.entry(message["id"].as_str().unwrap_or_default().to_string()).or_default();
            for (seen, now) in seen.iter_mut().zip(now) {
                *seen = now.max(*seen);
            }
        }
    }
    messages.values().fold(Tokens::default(), |t, m| Tokens { input: t.input + m[0], output: t.output + m[1], cached: t.cached + m[2] })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn counts_each_message_once_from_the_given_moment() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("projects/demo");
        let subagents = project.join("s1/subagents");
        std::fs::create_dir_all(&subagents).unwrap();
        let line = |id: &str, time: &str, output: u64| {
            json!({ "type": "assistant", "timestamp": time, "message": { "id": id, "usage": { "input_tokens": 1, "cache_creation_input_tokens": 10, "cache_read_input_tokens": 100, "output_tokens": output } } }).to_string()
        };
        let main = [line("old", "2026-01-01T00:00:00.000Z", 5), line("a", "2026-01-02T00:00:00.000Z", 2), line("a", "2026-01-02T00:00:01.000Z", 7), "{\"usage\" broken".into(), line("b", "2026-01-03T00:00:00.000Z", 1)];
        std::fs::write(project.join("s1.jsonl"), main.join("\n")).unwrap();
        std::fs::write(subagents.join("x.jsonl"), line("c", "2026-01-03T00:00:00.000Z", 3)).unwrap();
        assert_eq!(since(dir.path(), "s1", "2026-01-02T00:00:00.000Z"), Tokens { input: 33, output: 11, cached: 300 });
        assert_eq!(since(dir.path(), "missing", ""), Tokens::default());
    }
}
