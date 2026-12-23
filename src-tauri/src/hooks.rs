use std::io::Read;
use std::path::{Path, PathBuf};
use std::thread;

use serde::Serialize;
use serde_json::{Map, Value, json};
use tiny_http::{Method, Response, Server};

const EVENTS: [(&str, &str); 7] = [
    ("UserPromptSubmit", "working"),
    ("PostToolUse", "working"),
    ("PermissionRequest", "needs-input"),
    ("Notification", "needs-input"),
    ("Stop", "done"),
    ("StopFailure", "done"),
    ("Interrupt", "idle"),
];
const NOTIFICATIONS: &str = "permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input";
const MAX_BODY: u64 = 8 * 1024 * 1024;

/// What an agent says it is doing.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub session_id: Option<String>,
}

pub struct AgentHooks {
    pub settings: PathBuf,
    token: String,
}

impl AgentHooks {
    pub fn env(&self, pane: &str) -> [(&'static str, String); 2] {
        [("PHYSARUM_TOKEN", self.token.clone()), ("PHYSARUM_PANE", pane.to_string())]
    }
}

fn parse(body: &[u8]) -> Option<AgentEvent> {
    let body: Value = serde_json::from_slice(body).ok()?;
    let name = body["hook_event_name"].as_str()?;
    let (_, kind) = EVENTS.iter().find(|(event, _)| *event == name)?;
    Some(AgentEvent { kind, session_id: body["session_id"].as_str().map(str::to_string) })
}

/// Claude reports its own state through HTTP hooks. Watching its output isn't
/// enough: its idle screen can animate, and a permission prompt looks like silence.
/// Replies are always empty, so these hooks never influence what Claude does.
pub fn start(dir: &Path, on_event: impl Fn(&str, AgentEvent) + Send + 'static) -> Result<AgentHooks, Box<dyn std::error::Error + Send + Sync>> {
    let mut random = [0u8; 24];
    getrandom::fill(&mut random)?;
    let token: String = random.iter().map(|b| format!("{b:02x}")).collect();

    let server = Server::http("127.0.0.1:0")?;
    let port = server.server_addr().to_ip().ok_or("no local address")?.port();
    let hook = json!({
        "type": "http",
        "url": format!("http://127.0.0.1:{port}/"),
        "timeout": 3,
        "headers": { "X-Physarum-Token": "$PHYSARUM_TOKEN", "X-Physarum-Pane": "$PHYSARUM_PANE" },
        "allowedEnvVars": ["PHYSARUM_TOKEN", "PHYSARUM_PANE"]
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

    let expected = token.clone();
    thread::spawn(move || {
        for mut request in server.incoming_requests() {
            let header = |name: &'static str| request.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.to_string());
            let allowed = *request.method() == Method::Post && header("X-Physarum-Token").as_deref() == Some(&expected);
            let Some(pane) = header("X-Physarum-Pane").filter(|_| allowed) else {
                let _ = request.respond(Response::empty(403));
                continue;
            };
            let mut body = Vec::new();
            let read = request.as_reader().take(MAX_BODY).read_to_end(&mut body);
            let _ = request.respond(Response::empty(200));
            // Only a tool result can be large enough to be cut off.
            let event = if body.len() as u64 == MAX_BODY { Some(AgentEvent { kind: "working", session_id: None }) } else { parse(&body) };
            if let (Ok(_), Some(event)) = (read, event) {
                on_event(&pane, event);
            }
        }
    });
    Ok(AgentHooks { settings, token })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpStream;
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn posts_become_events_and_strangers_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let hooks = start(dir.path(), move |pane, event| tx.send((pane.to_string(), event)).unwrap()).unwrap();
        let text = std::fs::read_to_string(&hooks.settings).unwrap();
        assert!(!text.contains(&hooks.token), "token stays out of the file");
        let settings: Value = serde_json::from_str(&text).unwrap();
        let url = settings["hooks"]["Stop"][0]["hooks"][0]["url"].as_str().unwrap();
        let address = url.trim_start_matches("http://").trim_end_matches('/').to_string();

        let post = |token: &str, event: &str| {
            let body = json!({ "hook_event_name": event, "session_id": "s" }).to_string();
            let mut stream = TcpStream::connect(&address).unwrap();
            write!(stream, "POST / HTTP/1.1\r\nHost: x\r\nConnection: close\r\nX-Physarum-Token: {token}\r\nX-Physarum-Pane: p1\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            let mut reply = String::new();
            stream.read_to_string(&mut reply).unwrap();
            reply
        };
        assert!(post("wrong", "Stop").starts_with("HTTP/1.1 403"));
        let reply = post(&hooks.token, "PermissionRequest");
        assert!(reply.starts_with("HTTP/1.1 200"));
        assert!(reply.ends_with("\r\n\r\n"), "an empty reply leaves the decision to the user");
        post(&hooks.token, "Stop");
        let next = || rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let event = |kind| ("p1".to_string(), AgentEvent { kind, session_id: Some("s".into()) });
        assert_eq!(next(), event("needs-input"));
        assert_eq!(next(), event("done"));
        assert!(rx.try_recv().is_err());
    }
}
