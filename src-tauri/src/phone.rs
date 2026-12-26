//! The user's phone, reached through a Telegram bot of their own.
//!
//! Only one chat is ever listened to: the private one that sent the code shown in Settings.
//! The bot's token stays here, encrypted for this Windows account, and is never given to
//! the page.

use std::path::PathBuf;
use std::ptr::{null, null_mut};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, State};
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData};
use windows_sys::Win32::System::SystemInformation::GetTickCount;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

use crate::https;

const TELEGRAM: &str = "https://api.telegram.org";
/// How long Telegram holds on to a request until something happens.
const POLL_SECS: u64 = 25;
const CODE_LASTS: Duration = Duration::from_secs(10 * 60);
const MAX_TRIES: u32 = 5;
/// Telegram refuses longer messages.
const MAX_TEXT: usize = 4000;

#[derive(Clone, Deserialize, Serialize)]
struct Link {
    token: String,
    bot: String,
    chat: i64,
    name: String,
}

struct Pairing {
    token: String,
    bot: String,
    code: String,
    until: Instant,
    tries: u32,
}

#[derive(Default)]
struct Inner {
    link: Option<Link>,
    pairing: Option<Pairing>,
    listening: bool,
    /// Counts up whenever what is listened to changes, which ends the older listener.
    round: u64,
}

#[derive(Clone)]
pub struct Phone {
    file: PathBuf,
    base: String,
    inner: Arc<Mutex<Inner>>,
}

/// What the page may know.
#[derive(Clone, Serialize)]
pub struct Status {
    bot: Option<String>,
    name: Option<String>,
}

/// Something the user sent from the phone.
#[derive(Clone, Debug, PartialEq, Serialize)]
struct Said {
    text: Option<String>,
    /// The data of a button that was pressed.
    button: Option<String>,
    /// The message it answers, or whose button it was.
    about: Option<i64>,
}

impl Phone {
    /// `base` is only given by tests.
    pub fn new(file: PathBuf, base: Option<String>) -> Self {
        let link = std::fs::read(&file).ok().and_then(|sealed| seal(&sealed, false).ok()).and_then(|open| serde_json::from_slice(&open).ok());
        Self { file, base: base.unwrap_or_else(|| TELEGRAM.into()), inner: Arc::new(Mutex::new(Inner { link, ..Default::default() })) }
    }

    fn status(&self) -> Status {
        let link = self.inner.lock().unwrap().link.clone();
        Status { bot: link.as_ref().map(|l| l.bot.clone()), name: link.map(|l| l.name) }
    }

    fn call(&self, token: &str, method: &str, body: &Value) -> Result<Value, String> {
        let wait = Duration::from_secs(if method == "getUpdates" { POLL_SECS + 15 } else { 20 });
        let (status, mut reply) = https::post(&self.base, &format!("/bot{token}/{method}"), body, wait)?;
        match status {
            200 => Ok(reply["result"].take()),
            401 | 404 => Err("Telegram doesn't know this token. Copy it again from BotFather.".into()),
            409 => Err("Another PC is using this bot. Make a bot of its own for each PC.".into()),
            _ => Err(format!("Telegram refused: {}", reply["description"].as_str().unwrap_or("no reason given"))),
        }
    }

    fn save(&self, link: &Link) -> Result<(), String> {
        let sealed = seal(&serde_json::to_vec(link).map_err(|e| e.to_string())?, true)?;
        std::fs::write(&self.file, sealed).map_err(|e| e.to_string())
    }

    /// Listen until the round is over. `said` gets what the linked chat sends.
    fn listen(&self, round: u64, linked: impl Fn(Result<Status, String>), said: impl Fn(Said)) {
        let token = {
            let inner = self.inner.lock().unwrap();
            if inner.round != round {
                return;
            }
            match (&inner.pairing, &inner.link) {
                (Some(p), _) => p.token.clone(),
                (None, Some(l)) => l.token.clone(),
                _ => return,
            }
        };
        // What was sent while nobody listened is no longer about what the user thinks it is.
        let mut offset = None;
        let mut pause = 2;
        loop {
            let request = match offset {
                None => json!({ "offset": -1, "timeout": 0 }),
                Some(offset) => json!({ "offset": offset, "timeout": POLL_SECS, "allowed_updates": ["message", "callback_query"] }),
            };
            let updates = self.call(&token, "getUpdates", &request);
            {
                let mut inner = self.inner.lock().unwrap();
                if inner.round != round {
                    return;
                }
                if inner.pairing.as_ref().is_some_and(|p| p.until < Instant::now()) {
                    inner.pairing = None;
                    drop(inner);
                    return linked(Err("Nobody sent the code in time. Start again for a new one.".into()));
                }
            }
            let updates = match updates {
                Ok(updates) => updates,
                Err(e) => {
                    if self.inner.lock().unwrap().pairing.is_some() {
                        linked(Err(e));
                    }
                    thread::sleep(Duration::from_secs(pause));
                    pause = (pause * 2).min(60);
                    continue;
                }
            };
            pause = 2;
            let list = updates.as_array().map(Vec::as_slice).unwrap_or_default();
            let first = offset.is_none();
            if first && self.inner.lock().unwrap().pairing.is_none() {
                // Telegram lists these when someone types a slash.
                let commands = json!([
                    { "command": "status", "description": "See your agents and write to one" },
                    { "command": "inbox", "description": "What waits for you" },
                    { "command": "tasks", "description": "How far every project is" },
                    { "command": "new", "description": "Put a task on the board: /new Fix the login" },
                    { "command": "screen", "description": "See the end of an agent's terminal" },
                    { "command": "stop", "description": "Interrupt an agent, or pause a lead" },
                    { "command": "report", "description": "What got done in the last 24 hours" },
                    { "command": "quiet", "description": "No sounds for a while: /quiet 2" },
                    { "command": "help", "description": "Everything you can do here" }
                ]);
                let _ = self.call(&token, "setMyCommands", &json!({ "commands": commands }));
            }
            let next = list.iter().filter_map(|u| u["update_id"].as_i64()).max().map(|id| id + 1);
            offset = next.or(offset).or(Some(0));
            for update in list {
                let pairing = self.inner.lock().unwrap().pairing.is_some();
                if pairing {
                    if first {
                        continue;
                    }
                    match self.pair(update) {
                        Some(Ok(status)) => {
                            // Or the next listener would take the code for a message.
                            let _ = self.call(&token, "getUpdates", &json!({ "offset": next, "timeout": 0 }));
                            return linked(Ok(status));
                        }
                        Some(Err(e)) => return linked(Err(e)),
                        None => {}
                    }
                    continue;
                }
                let Some(link) = self.inner.lock().unwrap().link.clone() else { return };
                let Some(heard) = read(update, link.chat) else { continue };
                if let Some(id) = update["callback_query"]["id"].as_str() {
                    // Otherwise the button keeps spinning.
                    let _ = self.call(&token, "answerCallbackQuery", &json!({ "callback_query_id": id }));
                }
                if first {
                    let text = "Physarum wasn't listening when you sent that, so nothing was done. Send it again if it still matters.";
                    let _ = self.call(&token, "sendMessage", &json!({ "chat_id": link.chat, "text": text }));
                } else {
                    said(heard);
                }
            }
        }
    }

    /// Link the chat that sends the code. None when nothing was decided yet.
    fn pair(&self, update: &Value) -> Option<Result<Status, String>> {
        let message = &update["message"];
        let chat = message["chat"]["id"].as_i64()?;
        // Everyone in a group could answer, so it has to be a private chat.
        if message["chat"]["type"] != "private" || message["from"]["id"].as_i64() != Some(chat) {
            return None;
        }
        let text = message["text"].as_str()?.trim();
        // Opening the bot sends this.
        if text.starts_with('/') {
            return None;
        }
        let mut inner = self.inner.lock().unwrap();
        let pairing = inner.pairing.as_mut()?;
        pairing.tries += 1;
        let right = text.replace(' ', "") == pairing.code && pairing.until > Instant::now();
        if !right {
            if pairing.tries < MAX_TRIES && pairing.until > Instant::now() {
                return None;
            }
            inner.pairing = None;
            return Some(Err("That code is no longer good. Start again for a new one.".into()));
        }
        let Pairing { token, bot, .. } = inner.pairing.take()?;
        let name = message["from"]["first_name"].as_str().unwrap_or("your phone").chars().take(60).collect();
        let link = Link { token, bot, chat, name };
        if let Err(e) = self.save(&link) {
            return Some(Err(format!("Could not save the connection. {e}")));
        }
        inner.link = Some(link.clone());
        drop(inner);
        let text = "Connected to Physarum. You will hear from it here.";
        let _ = self.call(&link.token, "sendMessage", &json!({ "chat_id": chat, "text": text }));
        Some(Ok(self.status()))
    }

    /// Start a listener if there is something to listen to, and end the one before.
    fn restart(&self, app: &AppHandle) {
        let round = {
            let mut inner = self.inner.lock().unwrap();
            inner.round += 1;
            if inner.pairing.is_none() && !(inner.listening && inner.link.is_some()) {
                return;
            }
            inner.round
        };
        let (phone, app) = (self.clone(), app.clone());
        thread::spawn(move || {
            let (one, other) = (app.clone(), app.clone());
            phone.listen(
                round,
                move |result| drop(match result {
                    Ok(status) => one.emit("phone:linked", status),
                    Err(e) => one.emit("phone:failed", e),
                }),
                move |said| drop(other.emit("phone:said", said)),
            );
            // Linked just now, and answers may already be wanted.
            let done = phone.inner.lock().unwrap().round == round;
            if done {
                phone.restart(&app);
            }
        });
    }
}

/// What the linked chat sent. Everyone else is ignored.
fn read(update: &Value, chat: i64) -> Option<Said> {
    let press = &update["callback_query"];
    let (message, from) = if press.is_object() { (&press["message"], &press["from"]) } else { (&update["message"], &update["message"]["from"]) };
    if message["chat"]["id"].as_i64() != Some(chat) || from["id"].as_i64() != Some(chat) {
        return None;
    }
    if press.is_object() {
        return Some(Said { text: None, button: Some(press["data"].as_str()?.into()), about: message["message_id"].as_i64() });
    }
    Some(Said { text: Some(message["text"].as_str()?.trim().into()), button: None, about: message["reply_to_message"]["message_id"].as_i64() })
}

/// Encrypt for this Windows account, or undo that.
fn seal(data: &[u8], close: bool) -> Result<Vec<u8>, String> {
    let input = CRYPT_INTEGER_BLOB { cbData: u32::try_from(data.len()).map_err(|e| e.to_string())?, pbData: data.as_ptr().cast_mut() };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // SAFETY: the input is only read and outlives the call. Windows allocates the output,
    // which is copied before it is freed.
    unsafe {
        let done = if close {
            CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        };
        if done == 0 || output.pbData.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Ok(result)
    }
}

fn is_token(token: &str) -> bool {
    token.split_once(':').is_some_and(|(id, key)| !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) && key.len() >= 20 && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
}

fn new_code() -> Result<String, String> {
    let mut random = [0u8; 8];
    getrandom::fill(&mut random).map_err(|e| e.to_string())?;
    Ok(format!("{:08}", u64::from_le_bytes(random) % 100_000_000))
}

#[tauri::command]
pub fn phone_status(phone: State<Phone>) -> Status {
    phone.status()
}

#[derive(Serialize)]
pub struct Code {
    bot: String,
    code: String,
}

/// Begin to connect a bot. The chat that sends it the code is linked.
#[tauri::command(async)]
pub fn phone_pair(app: AppHandle, phone: State<Phone>, token: String) -> Result<Code, String> {
    let token = token.trim().to_string();
    if !is_token(&token) {
        return Err("That doesn't look like a token. It has a number, a colon and a long row of letters.".into());
    }
    let me = phone.call(&token, "getMe", &json!({}))?;
    let bot = me["username"].as_str().ok_or("Telegram sent no name for this bot.")?.to_string();
    let code = new_code()?;
    phone.inner.lock().unwrap().pairing = Some(Pairing { token, bot: bot.clone(), code: code.clone(), until: Instant::now() + CODE_LASTS, tries: 0 });
    phone.restart(&app);
    Ok(Code { bot, code })
}

#[tauri::command]
pub fn phone_cancel(app: AppHandle, phone: State<Phone>) {
    phone.inner.lock().unwrap().pairing = None;
    phone.restart(&app);
}

#[tauri::command]
pub fn phone_unlink(app: AppHandle, phone: State<Phone>) -> Result<(), String> {
    {
        let mut inner = phone.inner.lock().unwrap();
        inner.pairing = None;
        inner.link = None;
        inner.listening = false;
    }
    phone.restart(&app);
    match std::fs::remove_file(&phone.file) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Whether to hear what the user sends.
#[tauri::command]
pub fn phone_listen(app: AppHandle, phone: State<Phone>, on: bool) {
    let was = std::mem::replace(&mut phone.inner.lock().unwrap().listening, on);
    if was != on {
        phone.restart(&app);
    }
}

/// Send a message with rows of buttons, or change an earlier one. Returns its id.
#[tauri::command(async)]
pub fn phone_send(phone: State<Phone>, text: String, buttons: Vec<Vec<(String, String)>>, silent: bool, edit: Option<i64>) -> Result<i64, String> {
    let link = phone.inner.lock().unwrap().link.clone().ok_or("No phone is connected.")?;
    let text: String = text.chars().take(MAX_TEXT).collect();
    let rows: Vec<Vec<Value>> = buttons.iter().map(|row| row.iter().map(|(text, data)| json!({ "text": text, "callback_data": data })).collect()).collect();
    let mut body = json!({ "chat_id": link.chat, "text": text, "link_preview_options": { "is_disabled": true }, "reply_markup": { "inline_keyboard": rows } });
    let method = if let Some(id) = edit {
        body["message_id"] = id.into();
        "editMessageText"
    } else {
        body["disable_notification"] = silent.into();
        "sendMessage"
    };
    Ok(phone.call(&link.token, method, &body)?["message_id"].as_i64().unwrap_or_default())
}

/// For how long nobody has used the keyboard or the mouse.
#[tauri::command]
pub fn idle_seconds() -> u32 {
    let mut last = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    // SAFETY: the struct has the size it states.
    if unsafe { GetLastInputInfo(&mut last) } == 0 {
        return 0;
    }
    // SAFETY: always sound. The count wraps after 49 days, and so does the difference.
    unsafe { GetTickCount() }.wrapping_sub(last.dwTime) / 1000
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(chat: i64, from: i64, kind: &str, text: &str) -> Value {
        json!({ "update_id": 1, "message": { "message_id": 7, "chat": { "id": chat, "type": kind }, "from": { "id": from, "first_name": "Ana" }, "text": text, "reply_to_message": { "message_id": 5 } } })
    }

    fn phone(dir: &std::path::Path) -> Phone {
        // Nothing answers there, which is fine: replies are best effort.
        let phone = Phone::new(dir.join("phone.bin"), Some("http://127.0.0.1:1".into()));
        phone.inner.lock().unwrap().pairing = Some(Pairing { token: "1:abcdefghijklmnopqrstuvwxyz".into(), bot: "b".into(), code: "12345678".into(), until: Instant::now() + CODE_LASTS, tries: 0 });
        phone
    }

    #[test]
    fn only_the_linked_chat_is_heard() {
        assert_eq!(read(&message(3, 3, "private", " hi "), 3), Some(Said { text: Some("hi".into()), button: None, about: Some(5) }));
        assert_eq!(read(&message(4, 4, "private", "hi"), 3), None);
        assert_eq!(read(&message(3, 4, "group", "hi"), 3), None);
        let press = |from: i64| json!({ "callback_query": { "id": "q", "from": { "id": from }, "data": "x:allow", "message": { "message_id": 9, "chat": { "id": 3 } } } });
        assert_eq!(read(&press(3), 3), Some(Said { text: None, button: Some("x:allow".into()), about: Some(9) }));
        assert_eq!(read(&press(4), 3), None);
    }

    #[test]
    fn linking_takes_the_code_from_a_private_chat() {
        let dir = tempfile::tempdir().unwrap();
        let phone = phone(dir.path());
        assert!(phone.pair(&message(3, 3, "private", "/start")).is_none());
        assert!(phone.pair(&message(-3, 3, "group", "12345678")).is_none());
        assert!(phone.pair(&message(9, 9, "private", "00000000")).is_none());
        assert_eq!(phone.pair(&message(3, 3, "private", "1234 5678")).unwrap().unwrap().name.as_deref(), Some("Ana"));
        let file = std::fs::read(dir.path().join("phone.bin")).unwrap();
        assert!(!file.windows(10).any(|w| w == b"abcdefghij"), "the token is encrypted");
        let again = Phone::new(dir.path().join("phone.bin"), None);
        assert_eq!(again.inner.lock().unwrap().link.as_ref().map(|l| l.chat), Some(3));
    }

    #[test]
    fn guessing_the_code_ends_it() {
        let dir = tempfile::tempdir().unwrap();
        let phone = phone(dir.path());
        for _ in 1..MAX_TRIES {
            assert!(phone.pair(&message(9, 9, "private", "00000000")).is_none());
        }
        assert!(phone.pair(&message(9, 9, "private", "00000001")).unwrap().is_err());
        assert!(phone.pair(&message(9, 9, "private", "12345678")).is_none());
        assert!(phone.status().bot.is_none());
    }

    #[test]
    fn tokens_cannot_change_the_address() {
        assert!(is_token("123456:AAH-abcdefghijklmnopq_rs"));
        for bad in ["", "123", "123:short", "12a:abcdefghijklmnopqrstuvwxyz", "1:abcdefghijklmnopqrst/../x", "1:abcdefghijklmnopqrstu?x"] {
            assert!(!is_token(bad), "{bad}");
        }
        assert!(new_code().unwrap().len() == 8);
        assert!(idle_seconds() < 60 * 60 * 24 * 49);
    }
}
