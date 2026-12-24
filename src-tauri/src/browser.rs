//! Web pages in panes. Each is a webview of its own on top of the window's page.
//!
//! They are made without Tauri, so a web page has no way to reach the app's commands.
//! All it can do is ask for the few keys below, and say that it was clicked.

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use wry::dpi::{LogicalPosition, LogicalSize};
use wry::{NewWindowResponse, PageLoadEvent, Rect, WebContext, WebView, WebViewBuilder};

/// Where the pages' cookies and cache are kept, apart from the app's own.
pub struct BrowserDir(pub PathBuf);

/// Keys that also work while a page has the keyboard. A page could pretend that they were
/// pressed, so nothing here opens, closes or changes anything.
const KEYS: [&str; 7] = ["focus-left", "focus-right", "focus-up", "focus-down", "next-tab", "prev-tab", "zoom"];

const SCRIPT: &str = r#"(() => {
  const post = window.ipc.postMessage.bind(window.ipc)
  const keys = { ArrowLeft: 'focus-left', ArrowRight: 'focus-right', ArrowUp: 'focus-up', ArrowDown: 'focus-down', Enter: 'zoom', Tab: 'prev-tab' }
  addEventListener('keydown', (e) => {
    if (!e.isTrusted || !e.ctrlKey || e.altKey || e.metaKey) return
    const id = e.shiftKey ? keys[e.code] : e.code === 'Tab' && 'next-tab'
    if (!id) return
    e.preventDefault()
    e.stopImmediatePropagation()
    post(id)
  }, true)
  addEventListener('pointerdown', (e) => e.isTrusted && post('clicked'), true)
})()"#;

#[derive(Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl From<Bounds> for Rect {
    fn from(b: Bounds) -> Self {
        Self { position: LogicalPosition::new(b.x, b.y).into(), size: LogicalSize::new(b.width.max(1.0), b.height.max(1.0)).into() }
    }
}

/// Something happened in a page.
#[derive(Clone, Default, Serialize)]
struct Happened {
    url: Option<String>,
    title: Option<String>,
    loading: Option<bool>,
    /// A link that wanted a window of its own.
    popup: Option<String>,
    /// One of `KEYS`, or `clicked`.
    key: Option<String>,
}

thread_local! {
    // Webviews can only be used on the main thread.
    static PAGES: RefCell<HashMap<String, WebView>> = RefCell::default();
    static CONTEXT: RefCell<Option<WebContext>> = const { RefCell::new(None) };
}

/// Only web pages, and none that WebView2 could serve from the app itself.
fn allowed(address: &str) -> bool {
    let Ok(url) = address.parse::<tauri::Url>() else { return false };
    let host = url.host_str().unwrap_or_default().trim_end_matches('.').to_ascii_lowercase();
    matches!(url.scheme(), "http" | "https") && !host.is_empty() && !matches!(host.as_str(), "tauri.localhost" | "ipc.localhost" | "asset.localhost")
}

fn build(app: &AppHandle, dir: PathBuf, id: &str, url: &str, bounds: Bounds) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("The window is gone")?;
    // Building handles other messages meanwhile, so nothing may stay borrowed.
    let mut context = CONTEXT.take().unwrap_or_else(|| WebContext::new(Some(dir)));
    let tell = |app: &AppHandle| {
        let (app, id) = (app.clone(), id.to_string());
        move |happened: Happened| drop(app.emit("browser:event", (&id, happened)))
    };
    let (loads, titles, popups, keys) = (tell(app), tell(app), tell(app), tell(app));
    let made = WebViewBuilder::new_with_web_context(&mut context)
        .with_url(url)
        .with_bounds(bounds.into())
        .with_visible(false)
        .with_focused(false)
        .with_devtools(true)
        .with_hotkeys_zoom(true)
        .with_initialization_script_for_main_only(SCRIPT, true)
        .with_navigation_handler(|url| url == "about:blank" || allowed(&url))
        .with_new_window_req_handler(move |url, _| {
            if allowed(&url) {
                popups(Happened { popup: Some(url), ..Default::default() });
            }
            NewWindowResponse::Deny
        })
        .with_document_title_changed_handler(move |title| titles(Happened { title: Some(title.chars().take(200).collect()), ..Default::default() }))
        .with_on_page_load_handler(move |event, url| {
            loads(Happened { url: Some(url), loading: Some(matches!(event, PageLoadEvent::Started)), ..Default::default() });
        })
        .with_ipc_handler(move |request| {
            let key = request.body().as_str();
            if key == "clicked" || KEYS.contains(&key) {
                keys(Happened { key: Some(key.into()), ..Default::default() });
            }
        })
        .build_as_child(&window)
        .map_err(|e| format!("Could not open a browser. {e}"));
    CONTEXT.set(Some(context));
    let made = made?;
    // Dropped after the borrow, since closing the old one may handle messages too.
    let old = PAGES.with_borrow_mut(|pages| pages.insert(id.to_string(), made));
    drop(old);
    Ok(())
}

/// Open a page, hidden until `browser_place` shows it.
#[tauri::command]
pub async fn browser_open(app: AppHandle, dir: State<'_, BrowserDir>, id: String, url: String, bounds: Bounds) -> Result<(), String> {
    if !allowed(&url) {
        return Err("Only web pages can be opened here.".into());
    }
    let (tx, rx) = mpsc::channel();
    let (handle, dir) = (app.clone(), dir.0.clone());
    // Not from within a command on the main thread, where WebView2 would wait for itself.
    app.run_on_main_thread(move || drop(tx.send(build(&handle, dir, &id, &url, bounds)))).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv()).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?
}

fn with(id: &str, act: impl FnOnce(&WebView) -> wry::Result<()>) -> Result<(), String> {
    PAGES.with_borrow(|pages| pages.get(id).map_or(Ok(()), act)).map_err(|e| e.to_string())
}

// These run on the main thread, where the pages are.
#[tauri::command]
pub fn browser_place(id: String, bounds: Bounds, visible: bool) -> Result<(), String> {
    with(&id, |page| {
        page.set_bounds(bounds.into())?;
        page.set_visible(visible)
    })
}

#[tauri::command]
pub fn browser_go(id: String, to: String) -> Result<(), String> {
    with(&id, |page| match to.as_str() {
        "back" => page.go_back(),
        "forward" => page.go_forward(),
        "reload" => page.reload(),
        url if allowed(url) => page.load_url(url),
        _ => Ok(()),
    })
}

#[tauri::command]
pub fn browser_close(id: String) {
    drop(PAGES.with_borrow_mut(|pages| pages.remove(&id)));
}

/// Give the keyboard back to the app's own page.
#[tauri::command]
pub fn focus_app(window: tauri::WebviewWindow) {
    let _ = AsRef::<tauri::Webview>::as_ref(&window).set_focus();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_pages_that_are_not_the_app() {
        for url in ["http://localhost:5173/", "https://example.com/a?b=c", "http://[::1]:80/", "http://app.localhost:3000"] {
            assert!(allowed(url), "{url}");
        }
        for url in ["file:///C:/x", "tauri://localhost", "javascript:alert(1)", "data:text/html,x", "", "http://tauri.localhost/", "HTTP://IPC.LOCALHOST/load_state", "http://tauri.localhost.:80/", "http://x@asset.localhost/"] {
            assert!(!allowed(url), "{url}");
        }
    }
}
