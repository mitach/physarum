//! Ending a program together with what it started.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;

use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};
use windows_sys::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
use windows_sys::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE, QueryFullProcessImageNameW, TerminateProcess,
};

/// A process that stays the same one for as long as this is held, even after it has ended.
pub struct Process(HANDLE);
// SAFETY: a process handle may be used from any thread.
unsafe impl Send for Process {}

impl Process {
    pub fn open(pid: u32) -> Option<Self> {
        // SAFETY: a plain call. The handle is closed on drop.
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, 0, pid) };
        (!handle.is_null()).then_some(Self(handle))
    }
    fn started(&self) -> Option<u64> {
        let mut times = [FILETIME::default(); 4];
        let [start, exit, kernel, user] = &mut times;
        // SAFETY: the handle is open and all four outlive the call.
        if unsafe { GetProcessTimes(self.0, start, exit, kernel, user) } == 0 {
            return None;
        }
        Some(u64::from(start.dwHighDateTime) << 32 | u64::from(start.dwLowDateTime))
    }
    fn image(&self) -> Option<PathBuf> {
        let mut name = [0u16; 1024];
        let mut len = name.len() as u32;
        // SAFETY: `len` is the size of `name`.
        if unsafe { QueryFullProcessImageNameW(self.0, 0, name.as_mut_ptr(), &raw mut len) } == 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&name[..len as usize]).into())
    }
    /// What it holds in memory, in bytes.
    fn memory(&self) -> u64 {
        let size = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
        let mut found = PROCESS_MEMORY_COUNTERS { cb: size, ..Default::default() };
        // SAFETY: the handle is open and `size` is that of `found`.
        if unsafe { GetProcessMemoryInfo(self.0, &raw mut found, size) } == 0 { 0 } else { found.WorkingSetSize as u64 }
    }
    fn end(&self) {
        // SAFETY: the handle is open.
        unsafe { TerminateProcess(self.0, 1) };
    }
}
impl Drop for Process {
    fn drop(&mut self) {
        // SAFETY: closed once, here.
        unsafe { CloseHandle(self.0) };
    }
}

/// Whether a program is made to run in a console, by what its file says.
fn is_console(image: &PathBuf) -> Option<bool> {
    let mut file = File::open(image).ok()?;
    let mut read = |at: u64| {
        let mut bytes = [0u8; 4];
        file.seek(SeekFrom::Start(at)).ok()?;
        file.read_exact(&mut bytes).ok()?;
        Some(u32::from_le_bytes(bytes))
    };
    let header = read(0x3c)?;
    // The subsystem is 68 bytes into the optional header, which follows 24 bytes of others.
    Some(read(u64::from(header) + 24 + 68)? & 0xffff == 3)
}

/// Every process with its parent.
fn all() -> Vec<(u32, u32)> {
    let mut found = Vec::new();
    // SAFETY: `entry` has its size set, as the calls ask, and the snapshot is closed once.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return found;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &raw mut entry) != 0;
        while more {
            found.push((entry.th32ProcessID, entry.th32ParentProcessID));
            more = Process32NextW(snapshot, &raw mut entry) != 0;
        }
        CloseHandle(snapshot);
    }
    found
}

/// End a program and the console programs it started. Programs with windows, such as an
/// editor opened from a terminal, live on.
pub fn end(pid: u32, root: &Process) {
    root.end();
    let mut family = vec![(pid, root.started().unwrap_or(0))];
    let mut spared = Vec::new();
    // One of them may have been starting another just now, so look until there are no more.
    for _ in 0..5 {
        let mut ended = false;
        let processes = all();
        let mut i = 0;
        while let Some(&(parent, since)) = family.get(i) {
            i += 1;
            for &(child, _) in processes.iter().filter(|&&(id, p)| p == parent && id != parent) {
                if spared.contains(&child) || family.iter().any(|&(id, _)| id == child) {
                    continue;
                }
                let Some(process) = Process::open(child) else { continue };
                // Ids are used again, so an older process only seems to be a child.
                let Some(started) = process.started().filter(|&s| s >= since) else { continue };
                if process.image().and_then(|i| is_console(&i)) == Some(true) {
                    process.end();
                    family.push((child, started));
                    ended = true;
                } else {
                    spared.push(child);
                }
            }
        }
        if !ended {
            break;
        }
    }
}

/// What programs use together with everything they started. Those that have ended are left out.
pub fn memory(programs: &[(String, u32)]) -> HashMap<String, u64> {
    if programs.is_empty() {
        return HashMap::new();
    }
    let processes = all();
    let mut found = HashMap::new();
    for (name, pid) in programs {
        let Some(root) = Process::open(*pid) else { continue };
        let mut bytes = root.memory();
        let mut family = vec![(*pid, root.started().unwrap_or(0))];
        let mut i = 0;
        while let Some(&(parent, since)) = family.get(i) {
            i += 1;
            for &(child, _) in processes.iter().filter(|&&(id, p)| p == parent && id != parent) {
                if family.iter().any(|&(id, _)| id == child) {
                    continue;
                }
                let Some(process) = Process::open(child) else { continue };
                // Ids are used again, so an older process only seems to be a child.
                let Some(started) = process.started().filter(|&s| s >= since) else { continue };
                bytes += process.memory();
                family.push((child, started));
            }
        }
        found.insert(name.clone(), bytes);
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    #[test]
    fn tells_console_programs_from_windowed_ones() {
        let system = PathBuf::from(std::env::var("SystemRoot").unwrap()).join("System32");
        assert_eq!(is_console(&system.join("cmd.exe")), Some(true));
        assert_eq!(is_console(&system.join("mmc.exe")), Some(false));
        assert_eq!(is_console(&system.join("nothing.exe")), None);
    }

    #[test]
    fn ends_the_whole_family() {
        // cmd starts another cmd, which starts ping.
        let mut child = Command::new("cmd.exe").raw_arg("/c cmd /c ping -n 60 127.0.0.1").stdout(Stdio::null()).spawn().unwrap();
        let start = Instant::now();
        let line = |pid: u32| {
            let all = all();
            let next = |p: u32| all.iter().filter(|x| x.1 == p).map(|x| x.0).find(|&id| Process::open(id).and_then(|p| p.image()).is_some_and(|i| i.ends_with("cmd.exe") || i.ends_with("PING.EXE")));
            next(pid).and_then(next)
        };
        let ping = loop {
            if let Some(ping) = line(child.id()) {
                break ping;
            }
            assert!(start.elapsed() < Duration::from_secs(10));
            std::thread::sleep(Duration::from_millis(20));
        };
        let began = Instant::now();
        end(child.id(), &Process::open(child.id()).unwrap());
        println!("took {:?}", began.elapsed());
        child.wait().unwrap();
        std::thread::sleep(Duration::from_millis(200));
        assert!(!all().iter().any(|x| x.0 == ping));
    }
}
