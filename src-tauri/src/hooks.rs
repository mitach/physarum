use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;

use serde::Serialize;
use serde_json::{Map, Value, json};
use tiny_http::{Header, Method, Request, Response, Server};

use crate::mcp::{self, Access};

const EVENTS: [(&str, &str); 7] = [
    ("UserPromptSubmit", "working"),
    ("PostToolUse", "working"),
    ("PermissionRequest", "needs-input"),
    ("Notification", "needs-input"),
    ("Stop", "done"),
    ("StopFailure", "failed"),
    ("Interrupt", "idle"),
];
const NOTIFICATIONS: &str = "permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input";
/// Keeps an agent that loses its way from flooding the board.
const MAX_TASKS: usize = 50;
/// Enough of an agent's last message to tell how it went.
const MAX_MESSAGE: usize = 1500;
const MAX_BODY: u64 = 8 * 1024 * 1024;

/// What an agent says it is doing.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub session_id: Option<String>,
    /// What it said when it stopped, or the error that stopped it.
    pub message: Option<String>,
}

pub struct AgentHooks {
    pub settings: PathBuf,
    /// Tells Claude about the task tool.
    pub tools: PathBuf,
    /// Where the task tool is.
    pub tools_url: String,
    keys: Keys,
}

/// Whose request it is.
#[derive(Clone)]
struct Caller {
    pane: String,
    access: Access,
}

/// A caller for each key. Every agent has its own, so none can speak for another.
type Keys = Arc<Mutex<HashMap<String, Caller>>>;

/// Called when an agent on a job uses a tool: the pane, the tool, its arguments.
type OnCall = dyn Fn(&str, &str, &Value) -> Result<String, String> + Send + Sync;

impl AgentHooks {
    /// What an agent needs in its environment to be heard.
    pub fn env(&self, pane: &str, access: Access) -> Result<(&'static str, String), String> {
        let mut random = [0u8; 24];
        getrandom::fill(&mut random).map_err(|e| e.to_string())?;
        let key: String = random.iter().map(|b| format!("{b:02x}")).collect();
        self.keys.lock().unwrap().insert(key.clone(), Caller { pane: pane.to_string(), access });
        Ok(("PHYSARUM_TOKEN", key))
    }
}

fn reply(request: Request, answer: Option<Value>) {
    let _ = match answer {
        Some(answer) => request.respond(Response::from_string(answer.to_string()).with_header(Header::from_bytes("Content-Type", "application/json").unwrap())),
        None => request.respond(Response::empty(202)),
    };
}

fn parse(body: &[u8]) -> Option<AgentEvent> {
    let body: Value = serde_json::from_slice(body).ok()?;
    let name = body["hook_event_name"].as_str()?;
    let (_, mut kind) = *EVENTS.iter().find(|(event, _)| *event == name)?;
    // These pass with time, unlike the other errors.
    if kind == "failed" && matches!(body["error"].as_str(), Some("rate_limit" | "server_error")) {
        kind = "blocked";
    }
    let message = body["last_assistant_message"].as_str().map(|m| m.trim().chars().take(MAX_MESSAGE).collect());
    Some(AgentEvent { kind, session_id: body["session_id"].as_str().map(str::to_string), message })
}

/// Claude reports its own state through HTTP hooks. Watching its output isn't
/// enough: its idle screen can animate, and a permission prompt looks like silence.
/// Replies are always empty, so these hooks never influence what Claude does.
pub fn start(
    dir: &Path,
    on_event: impl Fn(&str, AgentEvent) + Send + 'static,
    on_task: impl Fn(&str, String) + Send + 'static,
    on_call: impl Fn(&str, &str, &Value) -> Result<String, String> + Send + Sync + 'static,
) -> Result<AgentHooks, Box<dyn std::error::Error + Send + Sync>> {
    let server = Server::http("127.0.0.1:0")?;
    let port = server.server_addr().to_ip().ok_or("no local address")?.port();
    let hook = json!({
        "type": "http",
        "url": format!("http://127.0.0.1:{port}/"),
        "timeout": 3,
        "headers": { "X-Physarum-Token": "$PHYSARUM_TOKEN" },
        "allowedEnvVars": ["PHYSARUM_TOKEN"]
    });
    let hooks: Map<String, Value> = EVENTS
        .iter()
        .map(|(event, _)| {
            let mut group = json!({ "hooks": [hook] });
            if *event == "Notification" {
                group["matcher"] = NOTIFICATIONS.into();
            }
            (event.to_string(), json!([group]))
        })
        .collect();
    let settings = dir.join("claude-hooks.json");
    std::fs::write(&settings, serde_json::to_vec_pretty(&json!({ "hooks": hooks }))?)?;

    let tools_url = format!("http://127.0.0.1:{port}/mcp");
    let tools = dir.join("claude-tools.json");
    let server_config = json!({
        "type": "http",
        "url": tools_url,
        "headers": { "X-Physarum-Token": "${PHYSARUM_TOKEN}" }
    });
    std::fs::write(&tools, serde_json::to_vec_pretty(&json!({ "mcpServers": { "physarum": server_config } }))?)?;

    let keys = Keys::default();
    let known = keys.clone();
    let on_call: Arc<OnCall> = Arc::new(on_call);
    thread::spawn(move || {
        let mut added: HashMap<String, usize> = HashMap::new();
        for mut request in server.incoming_requests() {
            let key = request.headers().iter().find(|h| h.field.equiv("X-Physarum-Token")).map(|h| h.value.to_string());
            let caller = key.filter(|_| *request.method() == Method::Post).and_then(|key| known.lock().unwrap().get(&key).cloned());
            let Some(Caller { pane, access }) = caller else {
                let _ = request.respond(Response::empty(403));
                continue;
            };
            let mut body = Vec::new();
            let read = request.as_reader().take(MAX_BODY).read_to_end(&mut body);
            if request.url() == "/mcp" {
                if access != Access::Agent {
                    // Merging takes a while, and other agents shouldn't have to wait for it.
                    let on_call = on_call.clone();
                    thread::spawn(move || reply(request, mcp::answer(&body, access, |tool, arguments| on_call(&pane, tool, arguments))));
                    continue;
                }
                let answer = mcp::answer(&body, access, |_, arguments| {
                    let task = mcp::task_text(arguments)?;
                    let count = added.entry(pane.clone()).or_default();
                    if *count >= MAX_TASKS {
                        return Err("You have added too many tasks. Tell the user about the rest instead.".into());
                    }
                    *count += 1;
                    on_task(&pane, task);
                    Ok("Added to the board. The user decides when it starts.".into())
                });
                reply(request, answer);
                continue;
            }
            let _ = request.respond(Response::empty(200));
            // Only a tool result can be large enough to be cut off.
            let event = if body.len() as u64 == MAX_BODY { Some(AgentEvent { kind: "working", session_id: None, message: None }) } else { parse(&body) };
            if let (Ok(_), Some(event)) = (read, event) {
                on_event(&pane, event);
            }
        }
    });
    Ok(AgentHooks { settings, tools, tools_url, keys })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpStream;
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn stopping_says_how_it_went() {
        let read = |body: Value| parse(body.to_string().as_bytes()).map(|e| (e.kind, e.message.unwrap_or_default()));
        assert_eq!(read(json!({ "hook_event_name": "Stop", "last_assistant_message": " All done. " })), Some(("done", "All done.".into())));
        assert_eq!(read(json!({ "hook_event_name": "Stop", "last_assistant_message": "ж".repeat(9000) })).unwrap().1.chars().count(), MAX_MESSAGE);
        for (error, kind) in [("rate_limit", "blocked"), ("server_error", "blocked"), ("billing_error", "failed"), ("unknown", "failed")] {
            assert_eq!(read(json!({ "hook_event_name": "StopFailure", "error": error })), Some((kind, String::new())));
        }
        assert_eq!(read(json!({ "hook_event_name": "Other" })), None);
    }

    #[test]
    fn posts_become_events_and_strangers_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let (task_tx, tasks) = mpsc::channel();
        let hooks = start(dir.path(), move |pane, event| tx.send((pane.to_string(), event)).unwrap(), move |pane, task| task_tx.send((pane.to_string(), task)).unwrap(), |pane, tool, _| Ok(format!("{pane} {tool}"))).unwrap();
        let (_, key) = hooks.env("p1", Access::Agent).unwrap();
        let (_, lead) = hooks.env("boss", Access::Lead).unwrap();
        let text = std::fs::read_to_string(&hooks.settings).unwrap();
        assert!(!text.contains(&key), "token stays out of the file");
        let settings: Value = serde_json::from_str(&text).unwrap();
        let url = settings["hooks"]["Stop"][0]["hooks"][0]["url"].as_str().unwrap();
        let address = url.trim_start_matches("http://").trim_end_matches('/').to_string();

        let send = |path: &str, token: &str, body: Value| {
            let body = body.to_string();
            let mut stream = TcpStream::connect(&address).unwrap();
            write!(stream, "POST {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nX-Physarum-Token: {token}\r\nX-Physarum-Pane: boss\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            let mut reply = String::new();
            stream.read_to_string(&mut reply).unwrap();
            reply
        };
        let post = |token: &str, event: &str| send("/", token, json!({ "hook_event_name": event, "session_id": "s" }));
        assert!(post("wrong", "Stop").starts_with("HTTP/1.1 403"));
        let reply = post(&key, "PermissionRequest");
        assert!(reply.starts_with("HTTP/1.1 200"));
        assert!(reply.ends_with("\r\n\r\n"), "an empty reply leaves the decision to the user");
        post(&key, "Stop");
        let next = || rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let event = |kind| ("p1".to_string(), AgentEvent { kind, session_id: Some("s".into()), message: None });
        assert_eq!(next(), event("needs-input"));
        assert_eq!(next(), event("done"));
        assert!(rx.try_recv().is_err());

        assert!(!std::fs::read_to_string(&hooks.tools).unwrap().contains(&key));
        let accept = json!({ "id": 1, "method": "tools/call", "params": { "name": "accept_task", "arguments": {} } });
        assert!(send("/mcp", &lead, accept.clone()).contains("boss accept_task"));
        assert!(send("/mcp", &key, accept).contains("Not supported"), "naming another pane changes nothing");
        let add = json!({ "id": 1, "method": "tools/call", "params": { "name": "add_task", "arguments": { "title": "Fix it" } } });
        assert!(send("/mcp", "wrong", add.clone()).starts_with("HTTP/1.1 403"));
        for _ in 0..MAX_TASKS {
            assert!(send("/mcp", &key, add.clone()).contains("Added to the board"));
        }
        assert!(send("/mcp", &key, add).contains("too many"));
        assert_eq!(tasks.try_iter().filter(|t| *t == ("p1".to_string(), "Fix it".to_string())).count(), MAX_TASKS);
        assert!(send("/mcp", &key, json!({ "method": "notifications/initialized" })).starts_with("HTTP/1.1 202"));
    }
}
