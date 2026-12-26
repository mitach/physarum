#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod attachments;
mod awake;
mod browser;
mod calls;
mod claude;
mod command;
mod family;
mod hooks;
mod https;
mod jobs;
mod longtask;
mod mcp;
mod memory;
mod phone;
mod ptys;
mod shells;
mod store;
mod usage;
mod windows;
mod work;
mod worktree;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::Value;
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use attachments::Attachments;
use hooks::{AgentHooks, Questions};
use jobs::{Finished, Jobs};
use longtask::LongTasks;
use ptys::{Ptys, SpawnRequest, Spawned};
use shells::Shell;
use store::Store;
use windows::{Window, Windows};

/// None when the listener couldn't start. Panes still work without it.
struct Hooks(Option<AgentHooks>);

/// Where reports are kept that were opened as a page.
struct Reports(PathBuf);

#[tauri::command]
fn load_state(store: State<Store>) -> Option<Value> {
    store.load()
}

#[tauri::command]
fn save_state(store: State<Store>, state: Value) -> Result<(), String> {
    store.save(&state).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn other_windows(windows: State<Windows>) -> Vec<Window> {
    windows.find()
}

#[tauri::command(async)]
fn window_in(windows: State<Windows>, dir: String) -> Result<Window, String> {
    windows.look(Path::new(&dir))
}

/// What another window holds, with the files of its tasks copied over here.
#[tauri::command(async)]
fn take_window(windows: State<Windows>, dir: String) -> Result<Window, String> {
    windows.take(Path::new(&dir))
}

/// Set its data aside once this window has saved it.
#[tauri::command(async)]
fn retire_window(windows: State<Windows>, dir: String) -> Result<String, String> {
    windows.retire(Path::new(&dir))
}

#[tauri::command]
fn data_folder(windows: State<Windows>) -> String {
    windows.own.to_string_lossy().into_owned()
}

/// The file is the request's body, which avoids encoding it as JSON.
#[tauri::command]
fn save_attachment(attachments: State<Attachments>, request: Request) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("No file was sent".into()) };
    let header = |name| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default();
    attachments.save(header("x-folder"), header("x-name"), bytes)
}

#[tauri::command(async)]
fn keep_attachments(attachments: State<Attachments>, folders: Vec<String>) {
    attachments.keep_only(&folders);
}

#[tauri::command]
fn list_shells(shells: State<Vec<Shell>>) -> Vec<Shell> {
    shells.inner().clone()
}

#[tauri::command]
async fn pick_folder(window: WebviewWindow, current: Option<String>) -> Option<String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_parent(&window);
    if let Some(dir) = current.filter(|d| !d.is_empty()) {
        dialog = dialog.set_directory(dir);
    }
    Some(dialog.pick_folder().await?.path().to_string_lossy().into_owned())
}

#[tauri::command(async)]
fn pty_spawn(
    ptys: State<Ptys>,
    shells: State<Vec<Shell>>,
    hooks: State<Hooks>,
    tasks: State<LongTasks>,
    request: SpawnRequest,
    output: Channel<InvokeResponseBody>,
) -> Result<Spawned, String> {
    ptys.spawn(request, &shells, hooks.0.as_ref(), &tasks, output)
}

// These run on the main thread, which keeps keystrokes in order. None of them block.
#[tauri::command]
fn pty_write(ptys: State<Ptys>, id: String, data: String) {
    ptys.write(&id, data);
}

#[tauri::command]
fn pty_resize(ptys: State<Ptys>, id: String, cols: u16, rows: u16) {
    ptys.resize(&id, cols, rows);
}

#[tauri::command]
fn pty_drawn(id: String, bytes: usize, ptys: State<Ptys>) {
    ptys.drawn(&id, bytes);
}

#[tauri::command]
fn pty_kill(app: AppHandle, ptys: State<Ptys>, questions: State<Questions>, id: String) {
    ptys.kill(&id);
    for question in questions.forget(&id) {
        let _ = app.emit("question:answered", question);
    }
}

#[tauri::command]
fn read_clipboard() -> String {
    arboard::Clipboard::new().and_then(|mut c| c.get_text()).unwrap_or_default()
}

#[tauri::command]
fn write_clipboard(text: String) -> Result<(), String> {
    arboard::Clipboard::new().and_then(|mut c| c.set_text(text)).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return Err("Only web links can be opened".into());
    }
    open::that_detached(url).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn git_project(dir: String) -> Option<worktree::Project> {
    worktree::project(Path::new(&dir))
}

#[tauri::command(async)]
fn create_worktree(dir: String, label: String) -> Result<worktree::Created, String> {
    worktree::create(Path::new(&dir), &label)
}

#[tauri::command(async)]
fn list_worktrees(dir: String) -> Result<Vec<worktree::Worktree>, String> {
    worktree::list(Path::new(&dir))
}

#[tauri::command(async)]
fn merge_worktree(dir: String, branch: String) -> Result<Option<worktree::Conflict>, String> {
    worktree::merge(Path::new(&dir), &branch)
}

#[tauri::command(async)]
fn remove_worktree(dir: String, branch: String, discard: bool) -> Result<Option<worktree::Worktree>, String> {
    worktree::remove(Path::new(&dir), &branch, discard)
}

#[tauri::command(async)]
fn list_changes(dir: String, branch: Option<String>) -> Result<worktree::Changes, String> {
    worktree::changes(Path::new(&dir), branch.as_deref())
}

// These can take minutes, so they stay off the threads that serve other commands.
#[tauri::command]
async fn run_check(app: AppHandle, id: String, cwd: String, command: String) -> Result<Finished, String> {
    let run = move || app.state::<Jobs>().check(&id, &cwd, &command, Duration::from_secs(20 * 60));
    tauri::async_runtime::spawn_blocking(run).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_review(app: AppHandle, id: String, cwd: String, command: String, prompt: String) -> Result<Finished, String> {
    let argv = command::plan_review(&command).ok_or("Only Claude and Codex can do this.")?;
    let run = move || app.state::<Jobs>().answer(&id, &cwd, &argv, &prompt, Duration::from_secs(15 * 60));
    tauri::async_runtime::spawn_blocking(run).await.map_err(|e| e.to_string())?
}

/// `from` is an ISO time in UTC with milliseconds.
#[tauri::command(async)]
fn tokens_used(session: String, from: String) -> usage::Tokens {
    claude::config_dir().map_or_else(Default::default, |config| usage::since(&config, &session, &from))
}

/// What Claude used on this PC in the last days.
#[tauri::command(async)]
fn usage_history(days: u64, from: String) -> Vec<usage::Used> {
    claude::config_dir().map_or_else(Vec::new, |config| usage::history(&config, days, &from))
}

/// What was committed in the repositories of some folders. `from` is in milliseconds.
#[tauri::command(async)]
fn work_since(dirs: Vec<String>, from: u64, count_lines: bool) -> Vec<work::Repo> {
    work::since(dirs, from, count_lines)
}

/// Save a report as a page, show it in the browser, and return its path.
#[tauri::command(async)]
fn open_report(reports: State<Reports>, name: String, html: String) -> Result<String, String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Unknown report name".into());
    }
    let path = reports.0.join(format!("{name}.html"));
    std::fs::create_dir_all(&reports.0).and_then(|()| std::fs::write(&path, html)).map_err(|e| e.to_string())?;
    // Tests would leave a browser tab behind each time.
    if std::env::var_os("PHYSARUM_DATA_DIR").is_none() {
        open::that_detached(&path).map_err(|e| e.to_string())?;
    }
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn answer_call(calls: State<calls::Calls>, id: u64, ok: bool, text: String) {
    calls.answer(id, if ok { Ok(text) } else { Err(text) });
}

#[tauri::command]
fn keep_awake(awake: State<awake::Awake>, on: bool) -> Result<(), String> {
    awake.set(on)
}

#[tauri::command]
fn stop_job(jobs: State<Jobs>, id: String) {
    jobs.stop(&id);
}

/// How much memory is free, and with `panes` also what each of them uses.
#[tauri::command(async)]
fn memory_left(ptys: State<Ptys>, panes: bool) -> Option<memory::Memory> {
    memory::look(&if panes { ptys.programs() } else { vec![] })
}

/// Show a Windows notification. Clicking it brings the pane forward.
#[tauri::command(async)]
fn notify(app: AppHandle, title: String, body: String, pane: String) -> Result<(), String> {
    use tauri_winrt_notification::Toast;
    // Windows only shows notifications for ids that the installer registered.
    let installed = std::env::current_exe().is_ok_and(|exe| exe.with_file_name("uninstall.exe").exists());
    let id = if installed { app.config().identifier.clone() } else { Toast::POWERSHELL_APP_ID.to_string() };
    Toast::new(&id)
        .title(&title)
        .text1(&body)
        .on_activated(move |_| {
            show_window(&app);
            let _ = app.emit("notification:click", &pane);
            Ok(())
        })
        .show()
        .map_err(|e| e.to_string())
}

/// Whether questions of Claude's can be answered from here, as well as in the terminal.
#[tauri::command]
fn hold_questions(questions: State<Questions>, on: bool) {
    questions.turn(on);
}

/// False when the question was answered already.
#[tauri::command]
fn answer_question(questions: State<Questions>, id: u64, decision: Value) -> bool {
    questions.answer(id, &decision)
}

/// Whether the page has said that the window stays open, since it was last asked to close.
#[derive(Default)]
struct Staying(AtomicBool);

#[tauri::command]
fn keep_open(staying: State<Staying>) {
    staying.0.store(true, Ordering::Relaxed);
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

/// The color of the saved theme, so that the window doesn't flash before the page is there.
fn background(dir: &std::path::Path) -> tauri::window::Color {
    let saved = std::fs::read(dir.join("state.json")).ok().and_then(|text| serde_json::from_slice::<serde_json::Value>(&text).ok());
    match saved.as_ref().and_then(|s| s["theme"].as_str()) {
        Some("agar") => tauri::window::Color(236, 233, 224, 255),
        Some("midnight") => tauri::window::Color(10, 13, 21, 255),
        Some("contrast") => tauri::window::Color(0, 0, 0, 255),
        _ => tauri::window::Color(12, 15, 13, 255),
    }
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn main() {
    // Tests use their own folder, and must be able to run beside the real app.
    let test_dir = std::env::var_os("PHYSARUM_DATA_DIR").map(PathBuf::from);

    let mut builder = tauri::Builder::default();
    if test_dir.is_none() {
        // Two instances would overwrite each other's saved state.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| show_window(app)));
    }
    builder
        .manage(Ptys::default())
        .manage(Jobs::default())
        .manage(awake::Awake::default())
        .manage(calls::Calls::default())
        .manage(Staying::default())
        .manage(shells::detect())
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            other_windows,
            window_in,
            take_window,
            retire_window,
            data_folder,
            save_attachment,
            keep_attachments,
            list_shells,
            pick_folder,
            pty_spawn,
            pty_write,
            pty_resize,
            pty_drawn,
            pty_kill,
            read_clipboard,
            write_clipboard,
            open_external,
            git_project,
            create_worktree,
            list_worktrees,
            merge_worktree,
            remove_worktree,
            list_changes,
            run_check,
            run_review,
            stop_job,
            tokens_used,
            usage_history,
            work_since,
            open_report,
            keep_awake,
            memory_left,
            answer_call,
            notify,
            browser::browser_open,
            browser::browser_place,
            browser::browser_go,
            browser::browser_close,
            browser::focus_app,
            phone::phone_status,
            phone::phone_pair,
            phone::phone_cancel,
            phone::phone_unlink,
            phone::phone_listen,
            phone::phone_send,
            phone::idle_seconds,
            hold_questions,
            answer_question,
            keep_open,
            quit
        ])
        .setup(move |app| {
            let dir = match &test_dir {
                Some(dir) => dir.clone(),
                None => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(&dir)?;
            app.manage(Store::new(&dir));
            // Tests must not find the windows of whoever runs them.
            app.manage(match std::env::var_os("PHYSARUM_WINDOWS") {
                Some(beside) => Windows { own: dir.clone(), usual: None, beside: vec![beside.into()] },
                None => Windows {
                    own: dir.clone(),
                    usual: app.path().app_data_dir().ok().zip(app.path().app_local_data_dir().ok()),
                    // Beside the program's folder, and beside this window's own.
                    beside: std::env::current_exe().ok().iter().filter_map(|exe| exe.parent()?.parent()).chain(test_dir.as_deref().and_then(Path::parent)).map(Path::to_path_buf).collect(),
                },
            });
            // Only tests talk to another server than Telegram's.
            let server = test_dir.as_ref().and_then(|_| std::env::var("PHYSARUM_TELEGRAM").ok());
            app.manage(phone::Phone::new(dir.join("phone.bin"), server));
            let questions = Questions::default();
            app.manage(questions.clone());
            app.manage(browser::BrowserDir(dir.join("browser")));
            app.manage(Reports(dir.join("reports")));
            app.manage(Attachments { root: dir.join("attachments") });
            let tasks = LongTasks { root: dir.join("tasks") };
            tasks.forget_old();
            app.manage(tasks);

            let handle = app.handle().clone();
            let task_handle = handle.clone();
            let call_handle = handle.clone();
            let answer_handle = handle.clone();
            let hooks = hooks::start(
                &dir,
                questions,
                move |id| drop(answer_handle.emit("question:answered", id)),
                move |pane, event| drop(handle.emit("agent:event", (pane, event))),
                move |pane, task| drop(task_handle.emit("agent:task", (pane, task))),
                move |pane, tool, arguments| {
                    let send = |id| drop(call_handle.emit("agent:call", (id, pane, tool, arguments)));
                    call_handle.state::<calls::Calls>().ask(Duration::from_secs(50), send)
                },
            );
            if let Err(e) = &hooks {
                eprintln!("Could not start the agent status listener: {e}");
            }
            app.manage(Hooks(hooks.ok()));

            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Physarum")
                .inner_size(1500.0, 920.0)
                .min_inner_size(720.0, 480.0)
                .center()
                .decorations(false)
                .background_color(background(&dir))
                // Otherwise Windows file drops swallow dragging tabs and panes.
                .disable_drag_drop_handler()
                .on_navigation(|url| matches!(url.host_str(), Some("tauri.localhost" | "localhost")) || url.scheme() == "tauri");
            if let Some(dir) = &test_dir {
                window = window.data_directory(dir.join("webview"));
            }
            window.build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // Let the page save first; it then calls `quit`, or `keep_open` if agents still work.
                api.prevent_close();
                window.state::<Staying>().0.store(false, Ordering::Relaxed);
                let _ = window.emit("app:closing", ());
                let app = window.app_handle().clone();
                thread::spawn(move || {
                    thread::sleep(Duration::from_millis(1500));
                    // Without an answer the page has crashed, and the window must still close.
                    if !app.state::<Staying>().0.load(Ordering::Relaxed) {
                        app.exit(0);
                    }
                });
            }
        })
        .build(tauri::generate_context!())
        .expect("could not start Physarum")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                // Give consoles a moment to close so no agent outlives the window.
                let ptys = app.state::<Ptys>();
                ptys.kill_all();
                let start = Instant::now();
                while !ptys.is_empty() && start.elapsed() < Duration::from_secs(2) {
                    thread::sleep(Duration::from_millis(20));
                }
            }
        });
}
