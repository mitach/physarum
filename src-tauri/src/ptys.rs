use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};

use crate::claude;
use crate::command::{Launch, plan, plan_with_prompt, with_model};
use crate::family::{self, Process};
use crate::hooks::AgentHooks;
use crate::longtask::LongTasks;
use crate::mcp::Access;
use crate::shells::{self, Shell};

/// Set when the app itself is launched from an agent's terminal. Passing these on
/// would make each pane believe it is nested inside that session.
pub const DROP_ENV: [&str; 8] = [
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SSE_PORT",
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    "PHYSARUM_DATA_DIR",
    "PHYSARUM_WINDOWS",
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

/// How much output may be on its way to the screen. A program that prints faster than it can
/// be drawn has to wait, as in any terminal. Otherwise the backlog fills the memory, and
/// Ctrl+C seems to do nothing until all of it has been shown.
const MAX_AHEAD: usize = 1024 * 1024;
/// Go on without an answer after this, so a hiccup in the window can't stop a program.
const PATIENCE: Duration = Duration::from_secs(5);
/// Pieces of output read but not sent yet.
const MAX_CHUNKS: usize = 128;

#[derive(Default)]
struct Flow {
    /// Bytes sent and not drawn yet, and whether anyone still wants them.
    ahead: Mutex<(usize, bool)>,
    changed: Condvar,
}

impl Flow {
    fn sent(&self, bytes: usize) {
        self.ahead.lock().unwrap().0 += bytes;
    }
    fn drawn(&self, bytes: usize) {
        let mut ahead = self.ahead.lock().unwrap();
        ahead.0 = ahead.0.saturating_sub(bytes);
        self.changed.notify_all();
    }
    fn close(&self) {
        self.ahead.lock().unwrap().1 = true;
        self.changed.notify_all();
    }
    fn wait(&self) {
        let ahead = self.ahead.lock().unwrap();
        let (mut ahead, waited) = self.changed.wait_timeout_while(ahead, PATIENCE, |(bytes, closed)| *bytes > MAX_AHEAD && !*closed).unwrap();
        if waited.timed_out() {
            ahead.0 = 0;
        }
    }
}

struct Session {
    flow: Arc<Flow>,
    master: Box<dyn MasterPty + Send>,
    input: Sender<Vec<u8>>,
    last_input: Arc<Mutex<Instant>>,
    /// The program in the pane. None once the pane is closed, which also stops the follow-up shell.
    program: Arc<Mutex<Option<(u32, Process)>>>,
}

#[derive(Default)]
pub struct Ptys {
    live: Arc<Mutex<HashMap<String, Session>>>,
    /// Set when the app quits. Held while a program starts, so that none is missed.
    closed: RwLock<bool>,
}

fn program(child: &dyn Child) -> Option<(u32, Process)> {
    let pid = child.process_id()?;
    Some((pid, Process::open(pid)?))
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(2), pixel_width: 0, pixel_height: 0 }
}

impl Ptys {
    pub fn spawn(&self, req: SpawnRequest, shells: &[Shell], hooks: Option<&AgentHooks>, tasks: &LongTasks, out: Channel<InvokeResponseBody>) -> Result<Spawned, String> {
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
        let prompt = match &req.prompt {
            Some(prompt) => {
                let (prompt, rest) = tasks.shorten(&req.id, prompt)?;
                extra.extend(rest.iter().flat_map(|dir| claude::file_args(command, dir)));
                Some(prompt)
            }
            None => None,
        };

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
        let with_prompt = prompt.as_deref().and_then(|prompt| plan_with_prompt(command, &extra, prompt));
        let prompted = with_prompt.is_some();
        let launch = with_prompt.unwrap_or_else(|| plan(command, &extra));
        let mut first = prepare(launch.builder(&shell));
        if let Some(hooks) = hooks.filter(|_| listens) {
            let (name, key) = hooks.env(&req.id, if req.lead { Access::Lead } else if req.team { Access::Team } else { Access::Agent })?;
            first.env(name, key);
        }
        // Quitting an agent should leave a usable prompt in its folder.
        let follow_up = matches!(launch, Launch::Direct(_)).then(|| prepare(shell.builder()));

        let closed = self.closed.read().unwrap();
        if *closed {
            return Err("Physarum is closing".into());
        }
        let pair = native_pty_system().openpty(size(req.cols, req.rows)).map_err(|e| e.to_string())?;
        let mut child = pair.slave.spawn_command(first).map_err(|e| e.to_string())?;
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let running = Arc::new(Mutex::new(Some(program(&*child).ok_or("The program ended at once")?)));

        let (input, input_rx) = mpsc::channel::<Vec<u8>>();
        let (output, output_rx) = mpsc::sync_channel::<Output>(MAX_CHUNKS);
        let last_input = Arc::new(Mutex::new(Instant::now()));
        let flow = Arc::new(Flow::default());
        let session = Session { flow: flow.clone(), master: pair.master, input, last_input: last_input.clone(), program: running.clone() };
        self.live.lock().unwrap().insert(req.id.clone(), session);
        drop(closed);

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

        thread::spawn(move || forward(output_rx, out, &last_input, &flow));

        let live = self.live.clone();
        let slave = pair.slave;
        thread::spawn(move || {
            let mut code = child.wait().map_or(1, |s| s.exit_code());
            if let Some(shell) = follow_up {
                let mut running = running.lock().unwrap();
                if running.is_some()
                    && let Ok(mut shell) = slave.spawn_command(shell)
                {
                    *running = program(&*shell);
                    drop(running);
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

    /// The window has drawn some of the output.
    pub fn drawn(&self, id: &str, bytes: usize) {
        if let Some(session) = self.live.lock().unwrap().get(id) {
            session.flow.drawn(bytes);
        }
    }

    pub fn kill(&self, id: &str) {
        let program = self.live.lock().unwrap().get(id).map(|s| {
            s.flow.close();
            s.program.clone()
        });
        if let Some(program) = program
            && let Some((pid, process)) = program.lock().unwrap().take()
        {
            family::end(pid, &process);
        }
    }

    /// The panes with the process each began with.
    pub fn programs(&self) -> Vec<(String, u32)> {
        let live = self.live.lock().unwrap();
        live.iter().filter_map(|(id, s)| Some((id.clone(), s.program.try_lock().ok()?.as_ref()?.0))).collect()
    }

    /// End everything, for good.
    pub fn kill_all(&self) {
        *self.closed.write().unwrap() = true;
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
fn forward(rx: mpsc::Receiver<Output>, out: Channel<InvokeResponseBody>, last_input: &Mutex<Instant>, flow: &Flow) {
    let send_data = |data: &mut Vec<u8>| {
        flow.sent(data.len());
        data.is_empty() || out.send(InvokeResponseBody::Raw(std::mem::take(data))).is_ok()
    };
    while let Ok(first) = rx.recv() {
        flow.wait();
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_waits_for_the_screen() {
        let flow = Arc::new(Flow::default());
        let timed = |f: &Flow| {
            let start = Instant::now();
            f.wait();
            start.elapsed()
        };
        flow.sent(MAX_AHEAD);
        assert!(timed(&flow) < Duration::from_millis(50));
        flow.sent(1);
        let other = flow.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(200));
            other.drawn(10);
        });
        let waited = timed(&flow);
        assert!(waited > Duration::from_millis(150) && waited < Duration::from_secs(3), "{waited:?}");
        flow.sent(MAX_AHEAD);
        flow.close();
        assert!(timed(&flow) < Duration::from_millis(50), "a closed pane never waits");
    }

    #[test]
    fn nothing_starts_once_the_app_quits() {
        let ptys = Ptys::default();
        let spawn = |id: &str| {
            let request = serde_json::json!({ "id": id, "cwd": std::env::temp_dir(), "command": "ping -n 60 127.0.0.1", "cols": 80, "rows": 24, "shell": "", "lead": false, "team": false, "canAddTasks": false, "mayCommit": false, "mayEdit": false });
            ptys.spawn(serde_json::from_value(request).unwrap(), &[], None, &LongTasks { root: std::env::temp_dir().join("physarum-no-tasks") }, Channel::new(|_| Ok(())))
        };
        spawn("a").unwrap();
        assert!(!ptys.is_empty());
        ptys.kill_all();
        assert!(spawn("b").is_err());
        let start = Instant::now();
        while !ptys.is_empty() {
            assert!(start.elapsed() < Duration::from_secs(5));
            thread::sleep(Duration::from_millis(20));
        }
    }
}
