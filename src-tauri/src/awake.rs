//! Keeps the PC from going to sleep while agents work through the night. The screen may
//! still turn off.

use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::sync::Mutex;

use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
use windows_sys::Win32::System::Power::{PowerCreateRequest, PowerRequestExecutionRequired, PowerRequestSystemRequired, PowerSetRequest};
use windows_sys::Win32::System::SystemServices::POWER_REQUEST_CONTEXT_VERSION;
use windows_sys::Win32::System::Threading::{POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0};

/// Holds the request. Windows drops it with the handle, even after a crash.
#[derive(Default)]
pub struct Awake(Mutex<Option<OwnedHandle>>);

impl Awake {
    pub fn set(&self, on: bool) -> Result<(), String> {
        let mut held = self.0.lock().unwrap();
        if !on {
            *held = None;
        } else if held.is_none() {
            *held = Some(request().map_err(|e| format!("Could not keep the PC awake. {e}"))?);
        }
        Ok(())
    }
}

fn request() -> std::io::Result<OwnedHandle> {
    let mut reason: Vec<u16> = "Agents are working on tasks\0".encode_utf16().collect();
    let context = REASON_CONTEXT {
        Version: POWER_REQUEST_CONTEXT_VERSION,
        Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
        Reason: REASON_CONTEXT_0 { SimpleReasonString: reason.as_mut_ptr() },
    };
    // SAFETY: the context and its string outlive the call, which copies them.
    let handle = unsafe { PowerCreateRequest(&context) };
    if handle == INVALID_HANDLE_VALUE || handle.is_null() {
        return Err(std::io::Error::last_os_error());
    }
    // SAFETY: the handle was just created and nothing else owns it.
    let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
    // SAFETY: the handle is open.
    if unsafe { PowerSetRequest(handle.as_raw_handle(), PowerRequestSystemRequired) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    // Laptops with modern standby need this as well. Others don't know it, so it may fail.
    // SAFETY: as above.
    unsafe { PowerSetRequest(handle.as_raw_handle(), PowerRequestExecutionRequired) };
    Ok(handle)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn can_be_turned_on_and_off_repeatedly() {
        let awake = Awake::default();
        for on in [true, true, false, false, true] {
            awake.set(on).unwrap();
            assert_eq!(awake.0.lock().unwrap().is_some(), on);
        }
    }
}
