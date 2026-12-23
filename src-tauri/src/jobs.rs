//! Commands that run without a terminal: a project's checks, and AI reviews.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
};

use crate::ptys::DROP_ENV;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// The end of the output matters most: that is where errors and summaries are.
const KEEP: usize = 64 * 1024;

#[derive(Debug, Serialize)]
pub struct Finished {
    ok: bool,
    output: String,
}

/// A process and everything it starts. Windows stops them all when the handle
/// closes, so nothing is left running even if the app crashes.
struct Tree(HANDLE);
// SAFETY: a job handle is a kernel object that may be used from any thread.
unsafe impl Send for Tree {}
unsafe impl Sync for Tree {}

impl Tree {
    fn new() -> std::io::Result<Self> {
        // SAFETY: plain Win32 calls. `limits` outlives the call that reads it.
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return Err(std::io::Error::last_os_error());
            }
            let tree = Self(handle);
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let size = size_of_val(&limits) as u32;
            if SetInformationJobObject(handle, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size) == 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(tree)
        }
    }
    fn add(&self, child: &std::process::Child) -> std::io::Result<()> {
        // SAFETY: both handles are open.
        if unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle()) } == 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) }
    }
    fn stop(&self) {
        // SAFETY: the handle is open.
        unsafe { TerminateJobObject(self.0, 1) };
    }
}
impl Drop for Tree {
    fn drop(&mut self) {
        // SAFETY: closed once, here.
        unsafe { CloseHandle(self.0) };
    }
}

#[derive(Default)]
pub struct Jobs {
    running: Mutex<HashMap<String, Arc<Tree>>>,
}

fn collect(mut from: impl Read + Send + 'static, into: &[&Arc<Mutex<Vec<u8>>>]) -> thread::JoinHandle<()> {
    let into: Vec<_> = into.iter().map(|b| Arc::clone(b)).collect();
    thread::spawn(move || {
        let mut chunk = [0u8; 8192];
        while let Ok(n @ 1..) = from.read(&mut chunk) {
            for buffer in &into {
                let mut buffer = buffer.lock().unwrap();
                buffer.extend_from_slice(&chunk[..n]);
                let extra = buffer.len().saturating_sub(KEEP);
                buffer.drain(..extra);
            }
        }
    })
}

impl Jobs {
    /// Run a command line with cmd, the way npm scripts do.
    pub fn check(&self, id: &str, cwd: &str, command: &str, limit: Duration) -> Result<Finished, String> {
        let mut cmd = Command::new("cmd.exe");
        cmd.raw_arg(format!("/d /s /c \"{command}\""));
        self.run(id, cwd, cmd, "", limit, false)
    }

    /// Give an agent a prompt and return its answer.
    pub fn answer(&self, id: &str, cwd: &str, argv: &[String], prompt: &str, limit: Duration) -> Result<Finished, String> {
        let mut cmd = Command::new(&argv[0]);
        cmd.args(&argv[1..]);
        self.run(id, cwd, cmd, prompt, limit, true)
    }

    fn run(&self, id: &str, cwd: &str, mut cmd: Command, input: &str, limit: Duration, answer_only: bool) -> Result<Finished, String> {
        if !Path::new(cwd).is_dir() {
            return Err(format!("Folder not found: {cwd}"));
        }
        for name in DROP_ENV {
            cmd.env_remove(name);
        }
        cmd.current_dir(cwd).creation_flags(CREATE_NO_WINDOW).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let tree = Arc::new(Tree::new().map_err(|e| e.to_string())?);
        let mut child = cmd.spawn().map_err(|e| e.to_string())?;
        if let Err(e) = tree.add(&child) {
            let _ = child.kill();
            return Err(e.to_string());
        }
        self.running.lock().unwrap().insert(id.to_string(), tree.clone());

        let (answer, all) = (Arc::default(), Arc::default());
        let readers = [collect(child.stdout.take().unwrap(), &[&answer, &all]), collect(child.stderr.take().unwrap(), &[&all])];
        let mut stdin = child.stdin.take().unwrap();
        let input = input.to_string();
        thread::spawn(move || stdin.write_all(input.as_bytes()));

        let start = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) if start.elapsed() < limit => thread::sleep(Duration::from_millis(50)),
                _ => break None,
            }
        };
        // Also stops anything the command left behind, which would keep the output open.
        tree.stop();
        self.running.lock().unwrap().remove(id);
        for reader in readers {
            let _ = reader.join();
        }
        let text = |b: &Arc<Mutex<Vec<u8>>>| String::from_utf8_lossy(&b.lock().unwrap()).trim().to_string();
        let ok = status.is_some_and(|s| s.success());
        let mut output = text(if ok && answer_only { &answer } else { &all });
        if status.is_none() {
            output.push_str(&format!("\nStopped after {} minutes.", limit.as_secs() / 60));
        }
        Ok(Finished { ok, output })
    }

    pub fn stop(&self, id: &str) {
        if let Some(tree) = self.running.lock().unwrap().get(id) {
            tree.stop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMIT: Duration = Duration::from_secs(20);
    fn check(command: &str) -> Finished {
        Jobs::default().check("a", ".", command, LIMIT).unwrap()
    }

    #[test]
    fn checks_pass_or_fail_with_their_output() {
        let good = check(r#"echo one && echo "two words" 1>&2"#);
        assert!(good.ok && good.output.contains("one") && good.output.contains("\"two words\""), "{good:?}");
        let bad = check("echo broken && exit 3");
        assert!(!bad.ok && bad.output == "broken", "{bad:?}");
        assert!(Jobs::default().check("a", "Z:/missing", "echo", LIMIT).is_err());
    }

    #[test]
    fn only_the_end_of_long_output_is_kept() {
        let long = check("(for /l %i in (1,1,9000) do @echo line %i) & echo last");
        assert!(long.output.len() <= KEEP && long.output.ends_with("last"));
    }

    #[test]
    fn answers_leave_out_progress_messages() {
        let argv = ["cmd.exe", "/d", "/c", "echo progress 1>&2 & findstr x"].map(String::from);
        let answer = Jobs::default().answer("a", ".", &argv, "xyz\n", LIMIT).unwrap();
        assert_eq!(answer.output, "xyz");
    }

    #[test]
    fn stopping_ends_everything_it_started() {
        let jobs = Arc::new(Jobs::default());
        let start = Instant::now();
        let other = jobs.clone();
        let run = thread::spawn(move || other.check("a", ".", "start /b ping -n 30 127.0.0.1 & ping -n 30 127.0.0.1", LIMIT).unwrap());
        thread::sleep(Duration::from_millis(700));
        jobs.stop("a");
        assert!(!run.join().unwrap().ok);
        let late = Jobs::default().check("b", ".", "ping -n 30 127.0.0.1", Duration::from_secs(1)).unwrap();
        assert!(!late.ok && late.output.contains("Stopped after"));
        assert!(start.elapsed() < Duration::from_secs(8));
    }
}
