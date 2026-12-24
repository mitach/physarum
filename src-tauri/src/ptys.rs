use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};

use crate::command::{Launch, plan, plan_with_prompt, with_model};
use crate::claude;
use crate::hooks::AgentHooks;
use crate::mcp::Access;
use crate::shells::{self, Shell};

/// Set when the app itself is launched from an agent's terminal. Passing these on
/// would make each pane believe it is nested inside that session.
pub const DROP_ENV: [&str; 7] = [
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SSE_PORT",
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    "PHYSARUM_DATA_DIR",
];

/// Agents redraw in many tiny writes, and every message to the window costs CPU, so
/// output is merged. The wait is short right after a keypress to keep typing crisp.
const BATCH_TYPING: Duration = Duration::from_millis(4);
const BATCH: Duration = Duration::from_millis(30);
const TYPING: Duration = Duration::from_millis(150);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnRequest {
    id: String,
    cwd: String,
    command: String,
    session_id: Option<String>,
    /// A task for the agent to begin with.
    prompt: Option<String>,
    /// Used instead of the one in the command.
    model: Option<String>,
    /// Holds files the agent was given.
    files_dir: Option<String>,
    /// Let the agent commit without asking.
    #[serde(default)]
    may_commit: bool,
    /// Let the agent edit files without asking.
    #[serde(default)]
    may_edit: bool,
    /// The agent leads a job.
    #[serde(default)]
    lead: bool,
    /// The agent works on a job with others.
    #[serde(default)]
    team: bool,
    /// Let the agent put tasks on the board.
    can_add_tasks: bool,
    /// Opened when there is no command, and after an agent quits.
    shell: String,
    cols: u16,
    rows: u16,
}

#[derive(Serialize)]
pub struct Spawned {
    /// The agent sends its own status through hooks.
    reports: bool,
    /// The agent was given the task from the request.
    prompted: bool,
}

enum Output {
    Data(Vec<u8>),
    /// The agent quit and a shell took over the pane.
    Shell,
    Exit(u32),
}

struct Session {
    master: Box<dyn MasterPty + Send>,
    input: Sender<Vec<u8>>,
    last_input: Arc<Mutex<Instant>>,
    /// None once the pane is closed, which also stops the follow-up shell.
    killer: Arc<Mutex<Option<Box<dyn ChildKiller + Send + Sync>>>>,
}

#[derive(Default)]
pub struct Ptys {
    live: Arc<Mutex<HashMap<String, Session>>>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(2), pixel_width: 0, pixel_height: 0 }
}

impl Ptys {
    pub fn spawn(&self, req: SpawnRequest, shells: &[Shell], hooks: Option<&AgentHooks>, out: Channel<InvokeResponseBody>) -> Result<Spawned, String> {
        if !Path::new(&req.cwd).is_dir() {
            return Err(format!("Folder not found: {}", req.cwd));
        }
        let command = &with_model(req.command.trim(), req.model.as_deref().unwrap_or(""));
        let mut extra = claude::session_args(command, req.session_id.as_deref());
        extra.extend(req.files_dir.iter().flat_map(|dir| claude::file_args(command, dir)));
        let hook_args = hooks.map_or_else(Vec::new, |h| claude::hook_args(command, &h.settings));
        let reports = !hook_args.is_empty();
        extra.extend(hook_args);
        let tool_args = hooks.filter(|_| req.can_add_tasks || req.lead || req.team).map_or_else(Vec::new, |h| [claude::tool_args(command, &h.tools), claude::codex_tool_args(command, &h.tools_url)].concat());
        if req.may_commit {
            extra.extend(claude::commit_args(command));
        }
        if req.may_edit {
            extra.extend(claude::edit_args(command, &req.cwd));
        }
        if req.lead {
            extra.extend(claude::lead_args(command));
        }
        let listens = reports || !tool_args.is_empty();
        extra.extend(tool_args);

        let prepare = |mut builder: CommandBuilder| {
            builder.cwd(&req.cwd);
            for name in DROP_ENV {
                builder.env_remove(name);
            }
            builder.env("TERM_PROGRAM", "physarum");
            builder.env("COLORTERM", "truecolor");
            builder
        };
        let shell = shells::find(shells, &req.shell);
        let with_prompt = req.prompt.as_deref().and_then(|prompt| plan_with_prompt(command, &extra, prompt));
        let prompted = with_prompt.is_some();
        let launch = with_prompt.unwrap_or_else(|| plan(command, &extra));
        let mut first = prepare(launch.builder(&shell));
        if let Some(hooks) = hooks.filter(|_| listens) {
            let (name, key) = hooks.env(&req.id, if req.lead { Access::Lead } else if req.team { Access::Team } else { Access::Agent })?;
            first.env(name, key);
        }
        // Quitting an agent should leave a usable prompt in its folder.
        let follow_up = matches!(launch, Launch::Direct(_)).then(|| prepare(shell.builder()));

        let pair = native_pty_system().openpty(size(req.cols, req.rows)).map_err(|e| e.to_string())?;
        let mut child = pair.slave.spawn_command(first).map_err(|e| e.to_string())?;
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let killer = Arc::new(Mutex::new(Some(child.clone_killer())));

        let (input, input_rx) = mpsc::channel::<Vec<u8>>();
        let (output, output_rx) = mpsc::channel::<Output>();
        let last_input = Arc::new(Mutex::new(Instant::now()));
        let session = Session { master: pair.master, input, last_input: last_input.clone(), killer: killer.clone() };
        self.live.lock().unwrap().insert(req.id.clone(), session);

        // Writing can block when a program isn't reading, so it gets its own thread.
        thread::spawn(move || {
            for data in input_rx {
                if writer.write_all(&data).and_then(|_| writer.flush()).is_err() {
                    break;
                }
            }
        });

        let read_output = output.clone();
        let reading = thread::spawn(move || {
            let mut buffer = vec![0u8; 32 * 1024];
            while let Ok(n) = reader.read(&mut buffer) {
                if n == 0 || read_output.send(Output::Data(buffer[..n].to_vec())).is_err() {
                    break;
                }
            }
        });

        thread::spawn(move || forward(output_rx, out, &last_input));

        let live = self.live.clone();
        let slave = pair.slave;
        thread::spawn(move || {
            let mut code = child.wait().map_or(1, |s| s.exit_code());
            if let Some(shell) = follow_up {
                let mut killer = killer.lock().unwrap();
                if killer.is_some()
                    && let Ok(mut shell) = slave.spawn_command(shell)
                {
                    *killer = Some(shell.clone_killer());
                    drop(killer);
                    let _ = output.send(Output::Shell);
                    code = shell.wait().map_or(1, |s| s.exit_code());
                }
            }
            // Closing both ends closes the console, which stops anything still in it
            // and lets the reader drain the last output.
            let session = live.lock().unwrap().remove(&req.id);
            drop(session);
            drop(slave);
            let _ = reading.join();
            let _ = output.send(Output::Exit(code));
        });
        Ok(Spawned { reports, prompted })
    }

    pub fn write(&self, id: &str, data: String) {
        if let Some(session) = self.live.lock().unwrap().get(id) {
            *session.last_input.lock().unwrap() = Instant::now();
            let _ = session.input.send(data.into_bytes());
        }
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) {
        if let Some(session) = self.live.lock().unwrap().get(id) {
            let _ = session.master.resize(size(cols, rows));
        }
    }

    pub fn kill(&self, id: &str) {
        let killer = self.live.lock().unwrap().get(id).map(|s| s.killer.clone());
        if let Some(killer) = killer
            && let Some(mut killer) = killer.lock().unwrap().take()
        {
            let _ = killer.kill();
        }
    }

    pub fn kill_all(&self) {
        let ids: Vec<String> = self.live.lock().unwrap().keys().cloned().collect();
        for id in ids {
            self.kill(&id);
        }
    }

    pub fn is_empty(&self) -> bool {
        self.live.lock().unwrap().is_empty()
    }
}

/// Send output to the window in order, merging bursts into one message.
fn forward(rx: mpsc::Receiver<Output>, out: Channel<InvokeResponseBody>, last_input: &Mutex<Instant>) {
    let send_data = |data: &mut Vec<u8>| data.is_empty() || out.send(InvokeResponseBody::Raw(std::mem::take(data))).is_ok();
    while let Ok(first) = rx.recv() {
        let mut data = Vec::new();
        let mut next = Some(first);
        if matches!(next, Some(Output::Data(_))) {
            let typing = last_input.lock().unwrap().elapsed() < TYPING;
            thread::sleep(if typing { BATCH_TYPING } else { BATCH });
        }
        while let Some(item) = next {
            let sent = match item {
                Output::Data(mut chunk) => {
                    data.append(&mut chunk);
                    true
                }
                Output::Shell => send_data(&mut data) && out.send(InvokeResponseBody::Json(r#"{"shell":true}"#.into())).is_ok(),
                Output::Exit(code) => {
                    let _ = send_data(&mut data) && out.send(InvokeResponseBody::Json(format!(r#"{{"exit":{code}}}"#))).is_ok();
                    return;
                }
            };
            if !sent {
                return;
            }
            next = rx.try_recv().ok();
        }
        if !send_data(&mut data) {
            return;
        }
    }
}
