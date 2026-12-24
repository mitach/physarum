//! How many tokens a Claude conversation used, from the transcript Claude keeps.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};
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

/// What one model used in one project in ten minutes.
#[derive(Debug, PartialEq, Serialize)]
pub struct Used {
    /// The start in UTC without its last digit, such as `2026-12-24T04:2`.
    time: String,
    cwd: String,
    model: String,
    tokens: Tokens,
}

#[derive(Deserialize)]
struct Entry {
    #[serde(rename = "type")]
    kind: String,
    timestamp: Option<String>,
    cwd: Option<String>,
    message: Option<Message>,
}
#[derive(Deserialize)]
struct Message {
    id: Option<String>,
    model: Option<String>,
    usage: Option<Usage>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct Usage {
    input_tokens: Option<u64>,
    cache_creation_input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cache_read_input_tokens: Option<u64>,
}

/// One message in one file: its id, then time, project and model, then its tokens.
type Counted = (String, (String, String, String), [u64; 3]);

fn read_messages(path: &Path, from: &str) -> Vec<Counted> {
    let Ok(file) = File::open(path) else { return Vec::new() };
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut line = Vec::new();
    let mut found = Vec::new();
    // Not `lines()`, which would stop at the first byte that isn't valid text.
    while reader.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
        if let Ok(Entry { kind, timestamp: Some(time), cwd, message: Some(Message { id: Some(id), model, usage: Some(u) }) }) = serde_json::from_slice(&line)
            && kind == "assistant"
            && time.is_ascii()
            && time.len() > 15
            && time.as_str() >= from
        {
            let n = |v: Option<u64>| v.unwrap_or(0);
            let tokens = [n(u.input_tokens) + n(u.cache_creation_input_tokens), n(u.output_tokens), n(u.cache_read_input_tokens)];
            found.push((id, (time[..15].to_string(), cwd.unwrap_or_default(), model.unwrap_or_default()), tokens));
        }
        line.clear();
    }
    found
}

/// Everything Claude used on this PC in the last days, in Physarum or elsewhere.
pub fn history(config: &Path, days: u64, from: &str) -> Vec<Used> {
    let oldest = SystemTime::now() - Duration::from_secs(days * 24 * 3600);
    let mut files = Vec::new();
    let mut folders = vec![config.join("projects")];
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                folders.push(path);
            } else if path.extension().is_some_and(|e| e == "jsonl") && meta.modified().is_ok_and(|m| m >= oldest) {
                files.push((meta.len(), path));
            }
        }
    }
    // The largest is taken first, so that no thread is left alone with it at the end.
    files.sort();
    let files = Mutex::new(files);
    // A resumed conversation starts with a copy of the old one, so ids count once across files.
    let messages: Mutex<HashMap<String, ((String, String, String), [u64; 3])>> = Mutex::default();
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                loop {
                    let Some((_, path)) = files.lock().unwrap().pop() else { break };
                    let found = read_messages(&path, from);
                    let mut messages = messages.lock().unwrap();
                    for (id, about, tokens) in found {
                        let (first, seen) = messages.entry(id).or_insert_with(|| (about.clone(), [0; 3]));
                        // The same message must land in the same place whichever file came first.
                        if about < *first {
                            *first = about;
                        }
                        for (seen, now) in seen.iter_mut().zip(tokens) {
                            *seen = now.max(*seen);
                        }
                    }
                }
            });
        }
    });
    let mut sums: HashMap<(String, String, String), Tokens> = HashMap::new();
    for (about, [input, output, cached]) in messages.into_inner().unwrap().into_values() {
        let sum = sums.entry(about).or_default();
        sum.input += input;
        sum.output += output;
        sum.cached += cached;
    }
    let mut used: Vec<_> = sums.into_iter().map(|((time, cwd, model), tokens)| Used { time, cwd, model, tokens }).collect();
    used.sort_by(|a, b| (&a.time, &a.cwd, &a.model).cmp(&(&b.time, &b.cwd, &b.model)));
    used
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

    #[test]
    fn history_adds_up_by_time_project_and_model() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("projects/demo");
        std::fs::create_dir_all(project.join("s1/subagents")).unwrap();
        let line = |id: &str, time: &str, model: &str, output: u64| {
            json!({ "type": "assistant", "timestamp": time, "cwd": "C:\\demo", "message": { "id": id, "model": model, "usage": { "input_tokens": 1, "output_tokens": output, "cache_read_input_tokens": null } } }).to_string()
        };
        let first = [line("old", "2026-01-01T00:00:00.000Z", "a", 5), line("x", "2026-01-02T10:01:00.000Z", "a", 2), line("x", "2026-01-02T10:02:00.000Z", "a", 7), "broken".into(), line("y", "2026-01-02T10:09:00.000Z", "a", 1)];
        std::fs::write(project.join("s1.jsonl"), first.join("\n")).unwrap();
        // Resumed, with a copy of an earlier message.
        std::fs::write(project.join("s2.jsonl"), [line("x", "2026-01-02T10:01:00.000Z", "a", 7), line("z", "2026-01-02T10:11:00.000Z", "a", 1)].join("\n")).unwrap();
        std::fs::write(project.join("s1/subagents/q.jsonl"), line("q", "2026-01-02T10:05:00.000Z", "b", 3)).unwrap();
        let used = |time: &str, model: &str, input, output| Used { time: time.into(), cwd: "C:\\demo".into(), model: model.into(), tokens: Tokens { input, output, cached: 0 } };
        assert_eq!(history(dir.path(), 1, "2026-01-02"), [used("2026-01-02T10:0", "a", 2, 8), used("2026-01-02T10:0", "b", 1, 3), used("2026-01-02T10:1", "a", 1, 1)]);
    }

    /// Not a test of anything: how long the real logs take. `cargo test --release real_logs -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_logs() {
        let start = std::time::Instant::now();
        let used = history(&crate::claude::config_dir().unwrap(), 30, "");
        println!("{} rows in {:?}", used.len(), start.elapsed());
    }
}
