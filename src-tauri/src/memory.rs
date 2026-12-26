//! How much memory is free, and how much of it the panes use.

use std::collections::HashMap;

use serde::Serialize;
use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

use crate::family;

/// In bytes.
#[derive(Serialize)]
pub struct Memory {
    free: u64,
    total: u64,
    /// By the id of a pane, when that was asked for.
    panes: HashMap<String, u64>,
}

/// `programs` are the panes to look at, with the process each began with.
pub fn look(programs: &[(String, u32)]) -> Option<Memory> {
    let mut status = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    // SAFETY: `status` has its size set, as the call asks.
    if unsafe { GlobalMemoryStatusEx(&raw mut status) } == 0 {
        return None;
    }
    Some(Memory { free: status.ullAvailPhys, total: status.ullTotalPhys, panes: family::memory(programs) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    #[test]
    fn counts_a_program_with_what_it_started() {
        let quiet = |args: &[&str]| Command::new("cmd.exe").args(args).stdout(Stdio::null()).spawn().unwrap();
        let mut alone = quiet(&["/c", "ping", "-n", "30", "127.0.0.1"]);
        std::thread::sleep(std::time::Duration::from_millis(500));
        let found = look(&[("a".into(), alone.id()), ("gone".into(), u32::MAX - 3)]).unwrap();
        // cmd and ping take a few MB each.
        assert!(found.panes["a"] > 4 * 1024 * 1024, "{:?}", found.panes);
        assert!(!found.panes.contains_key("gone"));
        assert!(found.free > 0 && found.free < found.total);
        family::end(alone.id(), &family::Process::open(alone.id()).unwrap());
        alone.wait().unwrap();
    }
}
