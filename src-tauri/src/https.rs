//! JSON requests with Windows' own HTTP client, which knows the user's proxy and certificates.

use std::ffi::c_void;
use std::ptr::{null, null_mut};
use std::time::Duration;

use serde_json::Value;
use windows_sys::Win32::Networking::WinHttp::*;

const MAX_REPLY: usize = 4 * 1024 * 1024;

struct Handle(*mut c_void);

impl Handle {
    fn new(raw: *mut c_void) -> Result<Self, String> {
        if raw.is_null() { Err(offline()) } else { Ok(Self(raw)) }
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: the handle is open, and this is its only owner.
        unsafe { WinHttpCloseHandle(self.0) };
    }
}

fn offline() -> String {
    format!("There is no connection (Windows error {}).", std::io::Error::last_os_error().raw_os_error().unwrap_or_default())
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

/// Post JSON and return the status and the JSON that came back. Errors never contain the
/// address, which may hold a secret.
pub fn post(base: &str, path: &str, body: &Value, wait: Duration) -> Result<(u32, Value), String> {
    let url: tauri::Url = base.parse().map_err(|_| "Unknown address")?;
    let secure = url.scheme() == "https";
    let host = wide(url.host_str().ok_or("Unknown address")?);
    let port = url.port_or_known_default().ok_or("Unknown address")?;
    let (agent, verb, path, headers) = (wide("Physarum"), wide("POST"), wide(path), wide("Content-Type: application/json"));
    let body = body.to_string();
    let length = u32::try_from(body.len()).map_err(|_| "Too much to send")?;

    // SAFETY: every string is terminated and outlives the calls, the handles are open until
    // they are dropped, and the buffers are as long as stated.
    unsafe {
        let session = Handle::new(WinHttpOpen(agent.as_ptr(), WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, null(), null(), 0))?;
        WinHttpSetTimeouts(session.0, 10_000, 10_000, 15_000, i32::try_from(wait.as_millis()).unwrap_or(i32::MAX));
        let connection = Handle::new(WinHttpConnect(session.0, host.as_ptr(), port, 0))?;
        let request = Handle::new(WinHttpOpenRequest(connection.0, verb.as_ptr(), path.as_ptr(), null(), null(), null(), if secure { WINHTTP_FLAG_SECURE } else { 0 }))?;
        if WinHttpSendRequest(request.0, headers.as_ptr(), u32::MAX, body.as_ptr().cast(), length, length, 0) == 0 || WinHttpReceiveResponse(request.0, null_mut()) == 0 {
            return Err(offline());
        }
        let (mut status, mut size) = (0u32, 4u32);
        if WinHttpQueryHeaders(request.0, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, null(), (&raw mut status).cast(), &mut size, null_mut()) == 0 {
            return Err(offline());
        }
        let mut reply = Vec::new();
        let mut part = [0u8; 16 * 1024];
        loop {
            let mut read = 0;
            if WinHttpReadData(request.0, part.as_mut_ptr().cast(), part.len() as u32, &mut read) == 0 {
                return Err(offline());
            }
            if read == 0 {
                break;
            }
            reply.extend_from_slice(&part[..read as usize]);
            if reply.len() > MAX_REPLY {
                return Err("The reply is too long.".into());
            }
        }
        Ok((status, serde_json::from_slice(&reply).unwrap_or(Value::Null)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use tiny_http::{Response, Server};

    #[test]
    fn posts_json_and_hides_the_address_in_errors() {
        let server = Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let echo = thread::spawn(move || {
            let mut request = server.recv().unwrap();
            let mut body = String::new();
            request.as_reader().read_to_string(&mut body).unwrap();
            let answer = format!("{{\"path\":{:?},\"got\":{body}}}", request.url());
            request.respond(Response::from_string(answer).with_status_code(409)).unwrap();
        });
        let base = format!("http://127.0.0.1:{port}");
        let sent = serde_json::json!({ "text": "Здравей \"you\"" });
        let (status, reply) = post(&base, "/bot1/x", &sent, Duration::from_secs(5)).unwrap();
        assert_eq!((status, &reply["path"], &reply["got"]), (409, &Value::from("/bot1/x"), &sent));
        echo.join().unwrap();
        let error = post(&base, "/secret", &sent, Duration::from_secs(5)).unwrap_err();
        assert!(!error.contains("secret") && error.contains("no connection"), "{error}");
    }
}
