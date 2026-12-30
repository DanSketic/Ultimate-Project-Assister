//! The IPC surface exposed to the TypeScript frontend.
//!
//! Anything that touches the disk in bulk (scanning, deleting) runs on a
//! blocking thread so the webview stays responsive and the async runtime is
//! never parked on filesystem work.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use tauri::{AppHandle, Emitter, State};

use crate::model::{
    ClaudeMessage, ClaudeStats, CleanProgress, CompactReport, Container, DeleteReport, DockerStatus,
    GitHubRelease, GitHubStatus,
    PortConflict, PortUser, ProcessInfo, Project, PruneReport, PullRequest, RebaseReport, RepoCi,
    RepoInfo,
    ScanProgress, ScanResult, SyncStatus, SysStats, ToolStatus,
};
use crate::store::{Goal, Note, Settings, Store};
use crate::{
    claude, clean, docker, github, platform, ports, procs, runner::Runner, scan, tools,
    watcher::Watcher,
};

pub const SCAN_PROGRESS: &str = "upa://scan-progress";
pub const SCAN_DONE: &str = "upa://scan-done";
pub const CLEAN_PROGRESS: &str = "upa://clean-progress";
/// The step a Docker disk compaction has reached: `trim`, `stop`, `detach`,
/// `compact`, `start`.
pub const DOCKER_COMPACT: &str = "upa://docker-compact";
/// Reuses `ScanProgress`: "this many of that many, currently on X" is the
/// same report, and the status bar renders it the same way.
pub const SYNC_PROGRESS: &str = "upa://sync-progress";

pub struct AppState {
    pub store: Store,
    pub projects: Mutex<Vec<Project>>,
    pub runner: Runner,
    pub watcher: Watcher,
    /// The view the user is looking at, and the sidebar width in logical
    /// pixels. The geometry watcher needs both to record a window width
    /// against the right view.
    pub view: Mutex<String>,
    pub nav_width: Mutex<u32>,
    /// Set once the app is on its way out, so a close that would otherwise be
    /// turned into a hide is allowed through.
    pub quitting: Mutex<bool>,
    /// How far each Claude Code session log has been read, so a second look at
    /// the history only costs the lines written since the first.
    pub claude: claude::Index,
    /// Answers GitHub has already given, with their ETags.
    pub github: github::Client,
}

impl AppState {
    pub fn new(store: Store) -> Self {
        // Seed from the previous session so the first paint is not an empty list.
        let cached = store.load_projects();
        Self {
            store,
            projects: Mutex::new(cached),
            runner: Runner::new(),
            watcher: Watcher::new(),
            view: Mutex::new("projects".into()),
            nav_width: Mutex::new(214),
            quitting: Mutex::new(false),
            claude: claude::Index::new(),
            github: github::Client::new(),
        }
    }

    fn project_by_id(&self, id: &str) -> Option<Project> {
        self.projects.lock().unwrap().iter().find(|p| p.id == id).cloned()
    }
}

fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

#[allow(clippy::too_many_arguments)]
fn progress(
    app: &AppHandle,
    phase: &str,
    done: usize,
    total: usize,
    current: &str,
    freed: u64,
    total_bytes: u64,
) {
    let _ = app.emit(
        CLEAN_PROGRESS,
        CleanProgress {
            phase: phase.to_string(),
            done,
            total,
            current: current.to_string(),
            freed_bytes: freed,
            total_bytes,
        },
    );
}

// ---------------------------------------------------------------------------
// Settings, goals, notes
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.store.settings()
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Settings,
) -> Result<Settings, String> {
    // The tray menu is drawn by the operating system, so a language change has
    // to be carried to it rather than re-rendered.
    let relabel = state.store.settings().lang != settings.lang;
    state.store.set_settings(settings)?;
    if relabel {
        crate::tray::relabel(&app, &state.store.settings().lang);
    }
    Ok(state.store.settings())
}

/// Leaves for good, however the window is set to behave. This is the one way
/// out that a hidden window cannot swallow.
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    crate::tray::quit(&app);
}

/// Tells the geometry watcher which view is on screen, so a remembered width
/// is filed against the right one.
#[tauri::command]
pub fn set_window_context(state: State<'_, AppState>, view: String, nav_width: u32) {
    *state.view.lock().unwrap() = view;
    *state.nav_width.lock().unwrap() = nav_width;
}

#[tauri::command]
pub fn get_goals(state: State<'_, AppState>) -> Vec<Goal> {
    state.store.goals()
}

#[tauri::command]
pub fn save_goals(state: State<'_, AppState>, goals: Vec<Goal>) -> Result<(), String> {
    state.store.set_goals(goals)
}

#[tauri::command]
pub fn get_notes(state: State<'_, AppState>) -> Vec<Note> {
    state.store.notes()
}

#[tauri::command]
pub fn save_notes(state: State<'_, AppState>, notes: Vec<Note>) -> Result<(), String> {
    state.store.set_notes(notes)
}

// ---------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn cached_projects(state: State<'_, AppState>) -> Vec<Project> {
    state.projects.lock().unwrap().clone()
}

#[tauri::command]
pub async fn scan_projects(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ScanResult, String> {
    let settings = state.store.settings();
    let roots = settings.folders.clone();
    let progress_app = app.clone();

    let (projects, elapsed_ms) = tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        let projects = scan::scan_all(&settings, |done, total, current| {
            let _ = progress_app.emit(
                SCAN_PROGRESS,
                ScanProgress { done, total, current: current.to_string() },
            );
        });
        (projects, started.elapsed().as_millis())
    })
    .await
    .map_err(|e| e.to_string())?;

    *state.projects.lock().unwrap() = projects.clone();
    let _ = state.store.save_projects(&projects);

    if state.store.settings().toggles.watch_fs {
        let pairs = projects
            .iter()
            .map(|p| (p.id.clone(), PathBuf::from(&p.path)))
            .collect();
        let _ = state.watcher.rewatch(app.clone(), pairs);
    } else {
        state.watcher.stop();
    }

    let result = ScanResult { projects, elapsed_ms, roots };
    let _ = app.emit(SCAN_DONE, &result);
    Ok(result)
}

/// Re-measures a single project, used after a filesystem change or a cleanup.
#[tauri::command]
pub async fn rescan_project(state: State<'_, AppState>, id: String) -> Result<Option<Project>, String> {
    let Some(existing) = state.project_by_id(&id) else { return Ok(None) };
    let settings = state.store.settings();
    let root = PathBuf::from(&existing.path);

    let updated = tauri::async_runtime::spawn_blocking(move || scan::measure(&root, &settings))
        .await
        .map_err(|e| e.to_string())?;

    if let Some(ref project) = updated {
        let snapshot = {
            let mut cache = state.projects.lock().unwrap();
            if let Some(slot) = cache.iter_mut().find(|p| p.id == id) {
                *slot = project.clone();
            }
            cache.clone()
        };
        let _ = state.store.save_projects(&snapshot);
    }

    Ok(updated)
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn delete_targets(
    app: AppHandle,
    state: State<'_, AppState>,
    keys: Vec<String>,
) -> Result<DeleteReport, String> {
    let projects = state.projects.lock().unwrap().clone();
    let settings = state.store.settings();

    // Pair every requested key with the project root that owns it.
    let jobs: Vec<(crate::model::CleanTarget, PathBuf)> = projects
        .iter()
        .flat_map(|p| {
            p.clean_targets
                .iter()
                .filter(|t| keys.contains(&t.key))
                .map(|t| (t.clone(), PathBuf::from(&p.path)))
                .collect::<Vec<_>>()
        })
        .collect();

    let touched: Vec<String> = jobs
        .iter()
        .map(|(t, _)| t.project.clone())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();

    let total = jobs.len();
    // What the run is expected to free, so progress can be measured in bytes
    // rather than in directories completed.
    let total_bytes: u64 = jobs.iter().map(|(t, _)| t.bytes).sum();
    let delete_app = app.clone();

    let report = tauri::async_runtime::spawn_blocking(move || {
        let mut report = DeleteReport { freed_bytes: 0, removed: Vec::new(), errors: Vec::new() };

        for (done, (target, root)) in jobs.into_iter().enumerate() {
            // Announce the directory before removing it: a multi-gigabyte
            // node_modules can take a while, and the UI should say which one.
            let before = report.freed_bytes;
            progress(&delete_app, "delete", done, total, &target.path, before, total_bytes);

            // Reported from inside the removal, so the bar keeps moving while a
            // single huge directory is being walked.
            let mut on_progress = |so_far: u64, path: &std::path::Path| {
                progress(
                    &delete_app,
                    "delete",
                    done,
                    total,
                    &path.to_string_lossy(),
                    before + so_far,
                    total_bytes,
                );
            };

            match clean::delete_target(&target, &root, &mut on_progress) {
                Ok(freed) => {
                    report.freed_bytes += freed;
                    report.removed.push(target.path.clone());
                }
                Err(e) => report.errors.push(e),
            }
        }

        report
    })
    .await
    .map_err(|e| e.to_string())?;

    state.store.add_freed(report.freed_bytes, &today());

    // Refresh the affected projects so the sizes in the UI stay honest.
    let to_refresh: Vec<PathBuf> = projects
        .iter()
        .filter(|p| touched.contains(&p.name))
        .map(|p| PathBuf::from(&p.path))
        .collect();

    let rescan_total = to_refresh.len();
    let rescan_app = app.clone();
    let freed = report.freed_bytes;

    let refreshed = tauri::async_runtime::spawn_blocking(move || {
        to_refresh
            .iter()
            .enumerate()
            .filter_map(|(done, root)| {
                // Re-measuring is the other half of the wait, so it reports too.
                progress(&rescan_app, "rescan", done, rescan_total, &root.to_string_lossy(), freed, freed);
                scan::measure(root, &settings)
            })
            .collect::<Vec<Project>>()
    })
    .await
    .map_err(|e| e.to_string())?;

    progress(&app, "done", rescan_total, rescan_total, "", freed, freed);

    let snapshot = {
        let mut cache = state.projects.lock().unwrap();
        for project in refreshed {
            if let Some(slot) = cache.iter_mut().find(|p| p.id == project.id) {
                *slot = project;
            }
        }
        cache.clone()
    };
    let _ = state.store.save_projects(&snapshot);

    Ok(report)
}

// ---------------------------------------------------------------------------
// Docker and toolchains
// ---------------------------------------------------------------------------

/// Whether the updater has a public key to check downloads against. Without
/// one it is not loaded at all, and the frontend says so instead of offering a
/// check that cannot run.
#[tauri::command]
pub fn updater_configured(app: AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}

#[tauri::command]
pub async fn docker_status() -> Result<DockerStatus, String> {
    // `docker info` waits on a named pipe that may not be listening, so this
    // never runs on the async runtime's thread.
    tauri::async_runtime::spawn_blocking(docker::status)
        .await
        .map_err(|e| e.to_string())
}

/// The containers belonging to one project, running or not.
#[tauri::command]
pub async fn project_containers(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<Container>, String> {
    let projects = state.projects.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut list = docker::containers(&projects, true);
        list.retain(|c| c.project_id == project_id);
        list
    })
    .await
    .map_err(|e| e.to_string())
}

/// Every running container, each with the project it belongs to.
#[tauri::command]
pub async fn running_containers(state: State<'_, AppState>) -> Result<Vec<Container>, String> {
    let projects = state.projects.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || docker::containers(&projects, false))
        .await
        .map_err(|e| e.to_string())
}

/// Every container, running or not, each with its project and stack.
#[tauri::command]
pub async fn all_containers(state: State<'_, AppState>) -> Result<Vec<Container>, String> {
    let projects = state.projects.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || docker::containers(&projects, true))
        .await
        .map_err(|e| e.to_string())
}

/// `start`, `stop`, `restart` or `remove`, on one container or a stack.
#[tauri::command]
pub async fn container_action(ids: Vec<String>, action: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || docker::act(&ids, &action))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn container_logs(id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || docker::logs(&id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn stop_container(id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || docker::stop(&id))
        .await
        .map_err(|e| e.to_string())?
}

/// Runs the asked-for prunes; the backend owns what each one runs.
#[tauri::command]
pub async fn docker_prune(targets: Vec<String>) -> Result<PruneReport, String> {
    tauri::async_runtime::spawn_blocking(move || docker::prune(&targets))
        .await
        .map_err(|e| e.to_string())
}

/// Shrinks Docker Desktop's disk file, reporting each step as it begins.
#[tauri::command]
pub async fn docker_compact(app: AppHandle) -> Result<CompactReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        docker::compact(|step| {
            let _ = app.emit(DOCKER_COMPACT, step);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn project_requirements(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ToolStatus>, String> {
    let Some(project) = state.project_by_id(&project_id) else { return Ok(Vec::new()) };

    tauri::async_runtime::spawn_blocking(move || tools::requirements(&project))
        .await
        .map_err(|e| e.to_string())
}

/// Installs a toolchain, streaming the installer's output to the log.
///
/// The command is looked up here from the tool id rather than being passed in.
/// The frontend can ask for "install node"; it cannot ask this to run an
/// arbitrary command with the app's privileges.
#[tauri::command]
pub fn install_tool(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<String, String> {
    let command = tools::install_command(&id);
    if command.is_empty() {
        return Err(format!("no packaged installer for {id}"));
    }
    // Run from the home directory: an installer has no business being started
    // inside whichever project happens to be selected.
    let dir = dirs_home().unwrap_or_else(std::env::temp_dir);

    state
        .runner
        .start(&app, TOOLS_KEY, "tools", &dir, "", &command, &command, None)
        .map(|()| command)
}

/// The key installs are filed under, so their output is distinguishable from a
/// project's own commands in the log and in the running set.
pub const TOOLS_KEY: &str = "__tools__";

fn dirs_home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

// ---------------------------------------------------------------------------
// Command runner
// ---------------------------------------------------------------------------

/// Resolves a command's working directory, refusing anything that would escape
/// the project root.
fn work_dir(project_path: &str, cwd: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(project_path);
    if cwd.is_empty() {
        return Ok(root);
    }
    if cwd.contains("..") {
        return Err("invalid working directory".into());
    }
    Ok(root.join(cwd.replace('/', std::path::MAIN_SEPARATOR_STR)))
}

/// Whether the port this command wants is free, and who has it if not.
///
/// Called before starting, so a clash is a question the user answers rather
/// than an `EADDRINUSE` several seconds into a dev server's output.
#[tauri::command]
pub async fn check_port(
    state: State<'_, AppState>,
    project_id: String,
    cmd: String,
    cwd: Option<String>,
) -> Result<PortConflict, String> {
    let Some(project) = state.project_by_id(&project_id) else {
        return Ok(PortConflict::default());
    };
    let rel = cwd.unwrap_or_default();
    let dir = work_dir(&project.path, &rel)?;

    // Manifests of the package the command runs in, not of the whole project:
    // a Rust backend next to a Vite frontend must not inherit its defaults.
    let manifests = project
        .parts
        .iter()
        .find(|p| p.rel == rel)
        .map(|p| p.manifests.clone())
        .unwrap_or_else(|| project.manifests.clone());

    let Some(port) = ports::port_for(&cmd, &dir, &manifests) else {
        return Ok(PortConflict::default());
    };

    // A port held by a command this app started is the case it can actually
    // offer to resolve, so that is what is looked for: the same derivation,
    // applied to everything currently running.
    let holder = state.runner.running_keys().into_iter().find_map(|key| {
        let (id, rest) = key.split_once('|')?;
        let (other_cwd, other_cmd) = rest.split_once('|')?;
        let other = state.project_by_id(id)?;
        let other_dir = work_dir(&other.path, other_cwd).ok()?;
        let other_manifests = other
            .parts
            .iter()
            .find(|p| p.rel == other_cwd)
            .map(|p| p.manifests.clone())
            .unwrap_or_else(|| other.manifests.clone());

        (ports::port_for(other_cmd, &other_dir, &other_manifests) == Some(port)).then(|| PortUser {
            key: key.clone(),
            project_id: other.id,
            project: other.name,
            cmd: other_cmd.to_string(),
        })
    });

    let taken = tauri::async_runtime::spawn_blocking(move || ports::conflict_for(port, &cmd, holder))
        .await
        .map_err(|e| e.to_string())?;

    Ok(taken)
}

/// Ends whatever is holding a port, so a dev server can have it.
///
/// Deliberately narrow: it resolves the holder itself and refuses to touch a
/// system process, so the frontend can ask to free port 1420 but cannot ask
/// this to end a process of its choosing.
#[tauri::command]
pub async fn free_port(port: u16) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ports::free(port))
        .await
        .map_err(|e| e.to_string())?
}

/// Starts a command, optionally moved to another port.
///
/// The rewrite happens here rather than in the frontend, so the key the command
/// is filed under stays the one the user pressed while the line that actually
/// runs carries the new port.
#[tauri::command]
pub fn run_command(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    cmd: String,
    cwd: Option<String>,
    port: Option<u16>,
) -> Result<(), String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let rel = cwd.unwrap_or_default();
    let dir = work_dir(&project.path, &rel)?;

    let line = port
        .and_then(|p| ports::with_port(&cmd, p))
        .unwrap_or_else(|| cmd.clone());

    state
        .runner
        .start(&app, &project.id, &project.name, &dir, &rel, &cmd, &line, port)
}

#[tauri::command]
pub fn stop_command(
    state: State<'_, AppState>,
    project_id: String,
    cmd: String,
    cwd: Option<String>,
) -> Result<(), String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    state.runner.stop(&project.id, &cwd.unwrap_or_default(), &cmd)
}

#[tauri::command]
pub fn running_commands(state: State<'_, AppState>) -> Vec<String> {
    state.runner.running_keys()
}

/// Everything running that belongs to a project, holds a port, or was started
/// from here - with what it is using and what it belongs to.
#[tauri::command]
pub async fn running_processes(state: State<'_, AppState>) -> Result<Vec<ProcessInfo>, String> {
    let projects = state.projects.lock().unwrap().clone();
    let ours = state.runner.spawned();

    // Reading the whole process table is not instant, and neither is the port table.
    tauri::async_runtime::spawn_blocking(move || procs::snapshot(&projects, &ours))
        .await
        .map_err(|e| e.to_string())
}

/// Stops a process by pid, refusing system processes.
///
/// A command this app started is stopped through the runner instead, so its
/// bookkeeping stays correct; the frontend picks that path when the row has a
/// command key.
#[tauri::command]
pub async fn stop_process(pid: u32) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || procs::stop(pid))
        .await
        .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// Git sync
// ---------------------------------------------------------------------------

/// Re-reads one project's git data into the cache after the refs have moved.
///
/// Cheaper than a rescan on purpose: a fetch changes the refs and nothing on
/// disk, so re-walking the tree to measure sizes again would be work nobody
/// asked for.
fn refresh_git(state: &AppState, id: &str) {
    // Read before taking the project lock rather than inside it: two locks held
    // at once is how the next person to add a caller introduces a deadlock.
    let deep = state.store.settings().toggles.deep_git;
    let root = {
        let cache = state.projects.lock().unwrap();
        let Some(project) = cache.iter().find(|p| p.id == id) else { return };
        PathBuf::from(&project.path)
    };

    let info = crate::git::inspect(&root, deep);
    let snapshot = {
        let mut cache = state.projects.lock().unwrap();
        let Some(slot) = cache.iter_mut().find(|p| p.id == id) else { return };
        slot.git = info;
        cache.clone()
    };
    let _ = state.store.save_projects(&snapshot);
}

/// Where a project stands against the branch it tracks, read from disk.
///
/// No network: this is the state as of the last fetch, which is what the badge
/// in the list is drawn from and what the dialog opens with.
#[tauri::command]
pub fn git_sync_status(state: State<'_, AppState>, project_id: String) -> Result<SyncStatus, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let mut status = crate::git::sync_status(Path::new(&project.path));
    status.project_id = project.id;
    status.project = project.name;
    Ok(status)
}

/// Asks the remote what it has, then reports where that leaves this checkout.
///
/// Only the project id crosses the boundary; the path and the remote are the
/// project's own, so this cannot be talked into fetching something else. The
/// working tree is not touched - a fetch moves remote-tracking refs and
/// nothing more.
#[tauri::command]
pub async fn git_fetch(state: State<'_, AppState>, project_id: String) -> Result<SyncStatus, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let root = PathBuf::from(&project.path);

    let fetched = tauri::async_runtime::spawn_blocking(move || {
        crate::git::fetch(&root).map(|_| crate::git::sync_status(&root))
    })
    .await
    .map_err(|e| e.to_string())?;

    // A remote that cannot be reached is reported as a status carrying the
    // reason, not as a failed call: the branch, the counts and the last fetch
    // date are all still worth showing while the network is not.
    let mut status = match fetched {
        Ok(status) => {
            refresh_git(&state, &project_id);
            status
        }
        Err(error) => {
            let mut status = crate::git::sync_status(Path::new(&project.path));
            status.error = error;
            status
        }
    };

    status.project_id = project.id;
    status.project = project.name;
    Ok(status)
}

/// Fetches every project that has a remote, reporting as it goes.
///
/// Sequential rather than parallel: twenty repositories asking one host at once
/// is how a fetch turns into a rate limit, and the point of this is to leave
/// the numbers trustworthy, not to be quick.
#[tauri::command]
pub async fn git_fetch_all(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<SyncStatus>, String> {
    let projects: Vec<Project> = state
        .projects
        .lock()
        .unwrap()
        .iter()
        .filter(|p| p.git.is_repo && !p.git.remote.is_empty())
        .cloned()
        .collect();

    let total = projects.len();
    let mut done = Vec::with_capacity(total);

    for (i, project) in projects.into_iter().enumerate() {
        let _ = app.emit(
            SYNC_PROGRESS,
            ScanProgress { done: i, total, current: project.name.clone() },
        );

        let root = PathBuf::from(&project.path);
        let outcome = tauri::async_runtime::spawn_blocking(move || {
            crate::git::fetch(&root).map(|_| crate::git::sync_status(&root))
        })
        .await
        .map_err(|e| e.to_string())?;

        let mut status = match outcome {
            Ok(status) => {
                refresh_git(&state, &project.id);
                status
            }
            Err(error) => {
                let mut status = crate::git::sync_status(Path::new(&project.path));
                status.error = error;
                status
            }
        };
        status.project_id = project.id.clone();
        status.project = project.name.clone();
        done.push(status);
    }

    let _ = app.emit(
        SYNC_PROGRESS,
        ScanProgress { done: total, total, current: String::new() },
    );
    Ok(done)
}

/// Replays this project's local commits on top of the remote's.
///
/// The command is built here from the project's own upstream: the frontend can
/// ask for "rebase this project", it cannot hand this a branch or a flag of its
/// choosing.
#[tauri::command]
pub async fn git_rebase(state: State<'_, AppState>, project_id: String) -> Result<RebaseReport, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let root = PathBuf::from(&project.path);

    let mut report = tauri::async_runtime::spawn_blocking(move || crate::git::rebase(&root))
        .await
        .map_err(|e| e.to_string())?;

    refresh_git(&state, &project_id);
    report.status.project_id = project.id;
    report.status.project = project.name;
    Ok(report)
}

/// Undoes a rebase that stopped, putting the branch back where it was.
#[tauri::command]
pub async fn git_rebase_abort(state: State<'_, AppState>, project_id: String) -> Result<RebaseReport, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let root = PathBuf::from(&project.path);

    let mut report = tauri::async_runtime::spawn_blocking(move || crate::git::rebase_abort(&root))
        .await
        .map_err(|e| e.to_string())?;

    refresh_git(&state, &project_id);
    report.status.project_id = project.id;
    report.status.project = project.name;
    Ok(report)
}

// ---------------------------------------------------------------------------
// Shell integration and stats
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn open_editor(path: String) -> Result<(), String> {
    platform::open_editor(Path::new(&path))
}

#[tauri::command]
pub fn open_terminal(path: String) -> Result<(), String> {
    platform::open_terminal(Path::new(&path))
}

#[tauri::command]
pub fn reveal(path: String) -> Result<(), String> {
    platform::reveal(Path::new(&path))
}

/// Opens a tag's page on whichever service the project is hosted on.
///
/// The URL is built here from the project's own remote, and the tag has to be
/// one this project actually has. The frontend names a project and a tag; it
/// cannot name a URL, so this stays a link to the user's own repository rather
/// than a way to open anything at all.
#[tauri::command]
pub fn open_tag(state: State<'_, AppState>, project_id: String, tag: String) -> Result<String, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;

    if !project.git.tags.contains(&tag) && project.git.tag != tag {
        return Err(format!("{tag} is not a tag of this project"));
    }
    let url = crate::git::tag_url(&project.git.remote, &tag);
    if url.is_empty() {
        return Err("this project has no remote to open".into());
    }

    platform::open_url(&url).map(|()| url)
}

#[tauri::command]
pub async fn sys_stats() -> Result<SysStats, String> {
    tauri::async_runtime::spawn_blocking(|| SysStats { rss_bytes: platform::rss_bytes() })
        .await
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Claude Code history
// ---------------------------------------------------------------------------

/// Every Claude Code session on this machine, bound to the projects they were
/// held in. Reading the logs is filesystem work, so it happens off the async
/// runtime; the second call only reads what has been appended since the first.
#[tauri::command]
pub async fn claude_stats(state: State<'_, AppState>) -> Result<ClaudeStats, String> {
    let projects = state.projects.lock().unwrap().clone();
    let index = state.claude.clone();

    tauri::async_runtime::spawn_blocking(move || index.scan(&projects))
        .await
        .map_err(|e| e.to_string())
}

/// One session's conversation, trimmed for reading.
///
/// Only a session id crosses the boundary, and it is resolved against the logs
/// a scan has already seen - so this can open a session of the user's own and
/// nothing else on the disk.
#[tauri::command]
pub async fn claude_session(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<ClaudeMessage>, String> {
    let path = state.claude.file_of(&id).ok_or("unknown session")?;

    tauri::async_runtime::spawn_blocking(move || claude::transcript(&path))
        .await
        .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

/// Whether GitHub can be asked anything from this machine, and by whom.
#[tauri::command]
pub async fn github_status(state: State<'_, AppState>) -> Result<GitHubStatus, String> {
    let client = state.github.clone();
    tauri::async_runtime::spawn_blocking(move || client.status())
        .await
        .map_err(|e| e.to_string())
}

/// Actions state for the named projects, or for every project with a remote.
///
/// Only project ids cross the boundary: each request is built from that
/// project's own remote, so this cannot be asked about a repository the user
/// does not have checked out.
#[tauri::command]
pub async fn github_ci(
    state: State<'_, AppState>,
    project_ids: Vec<String>,
) -> Result<Vec<RepoCi>, String> {
    let projects = state.projects.lock().unwrap().clone();
    let client = state.github.clone();

    let wanted: Vec<Project> = projects
        .into_iter()
        .filter(|p| project_ids.is_empty() || project_ids.contains(&p.id))
        .filter(|p| !p.git.remote.is_empty())
        .collect();

    // One `gh` process per repository, a few at a time: the answers are small
    // but each one is a process, and thirty at once is a thundering herd.
    tauri::async_runtime::spawn_blocking(move || {
        use rayon::prelude::*;
        let pool = rayon::ThreadPoolBuilder::new().num_threads(6).build();
        let work = || {
            wanted
                .par_iter()
                .map(|p| client.ci(&p.id, &p.name, &p.git.remote))
                .collect::<Vec<RepoCi>>()
        };
        match pool {
            Ok(pool) => pool.install(work),
            Err(_) => work(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Opens one run's page on GitHub.
///
/// A project and a run id cross the boundary, not a URL: the address is the
/// one the API gave for that project's own repository, so this cannot be asked
/// to open something else.
#[tauri::command]
pub async fn github_open_run(
    state: State<'_, AppState>,
    project_id: String,
    run_id: u64,
) -> Result<String, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let client = state.github.clone();

    let url =
        tauri::async_runtime::spawn_blocking(move || client.run_url(&project.git.remote, run_id))
            .await
            .map_err(|e| e.to_string())??;

    platform::open_url(&url).map(|()| url)
}

/// Open pull requests that are the user's own or are waiting on them, tied to
/// the projects on this disk where one of them is that repository.
#[tauri::command]
pub async fn github_pulls(state: State<'_, AppState>) -> Result<Vec<PullRequest>, String> {
    let projects = state.projects.lock().unwrap().clone();
    let client = state.github.clone();

    tauri::async_runtime::spawn_blocking(move || client.pulls(&projects).map_err(|e| e.message))
        .await
        .map_err(|e| e.to_string())?
}

/// Runs one failed run again, or stops one that is going.
///
/// A project, a run id and one of two words cross the boundary. The run is
/// checked against the project's own repository first, and the action is not
/// a string that reaches GitHub - it names one of two fixed requests.
#[tauri::command]
pub async fn github_run_action(
    state: State<'_, AppState>,
    project_id: String,
    run_id: u64,
    action: String,
) -> Result<String, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let client = state.github.clone();

    let action = match action.as_str() {
        "rerun" => github::RunAction::Rerun,
        "cancel" => github::RunAction::Cancel,
        other => return Err(format!("{other} is not something this app does")),
    };

    tauri::async_runtime::spawn_blocking(move || {
        client.act_on_run(&project.git.remote, run_id, action)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Releases as GitHub holds them, for one project.
#[tauri::command]
pub async fn github_releases(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<GitHubRelease>, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let client = state.github.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let Some(repo) = github::Repo::parse(&project.git.remote) else {
            return Ok(Vec::new());
        };
        client.releases(&repo).map_err(|e| e.message)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Writes one changelog section to GitHub as a draft release.
///
/// A project and a version cross the boundary; the notes are the ones this app
/// already read out of that project's own `CHANGELOG.md`, and the result is a
/// draft. Publishing it is a separate act, and it happens on GitHub.
#[tauri::command]
pub async fn github_draft_release(
    state: State<'_, AppState>,
    project_id: String,
    version: String,
) -> Result<String, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let entry = project
        .changelog
        .iter()
        .find(|entry| entry.ver == version)
        .ok_or("that version is not in this project's changelog")?
        .clone();

    // The tag follows whatever this project already tags with, so a repository
    // using `v1.2.3` keeps getting `v1.2.3` and one using bare numbers does
    // not suddenly acquire a prefix.
    let prefixed = project.git.tags.iter().any(|tag| tag.starts_with('v'));
    let tag = if prefixed { format!("v{version}") } else { version.clone() };
    let title = format!("{tag}{}", if entry.date.is_empty() { String::new() } else { format!(" - {}", entry.date) });

    let client = state.github.clone();
    let remote = project.git.remote.clone();
    let body = entry.body.clone();

    let url = tauri::async_runtime::spawn_blocking(move || {
        client.draft_release(&remote, &tag, &title, &body)
    })
    .await
    .map_err(|e| e.to_string())??;

    platform::open_url(&url).map(|()| url)
}

/// The tail of one run's failed-job log.
///
/// A project and a run id cross the boundary. The run is checked against the
/// project's own repository, and what comes back is text to read - nothing is
/// written anywhere.
#[tauri::command]
pub async fn github_run_log(
    state: State<'_, AppState>,
    project_id: String,
    run_id: u64,
) -> Result<String, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let client = state.github.clone();

    tauri::async_runtime::spawn_blocking(move || client.failed_log(&project.git.remote, run_id))
        .await
        .map_err(|e| e.to_string())?
}

/// The housekeeping GitHub holds about one project's repository.
#[tauri::command]
pub async fn github_repo(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<RepoInfo, String> {
    let project = state.project_by_id(&project_id).ok_or("unknown project")?;
    let client = state.github.clone();

    tauri::async_runtime::spawn_blocking(move || {
        client.repo_info(&project.git.remote).map_err(|e| e.message)
    })
    .await
    .map_err(|e| e.to_string())?
}
