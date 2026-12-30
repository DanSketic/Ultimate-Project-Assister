// Typed bridge to the Rust backend.
//
// Every call degrades to the sample dataset in `mock.ts` when the UI runs in a
// plain browser (`npm run dev:vite`), so the frontend can be iterated on
// without a Rust toolchain in the loop.

import type {
  Anchor,
  ClaudeMessage,
  ClaudeStats,
  GitHubRelease,
  GitHubStatus,
  PullRequest,
  RepoCi,
  RepoInfo,
  CleanProgress,
  CompactReport,
  CompactStep,
  Container,
  ContainerAction,
  DeleteReport,
  DockerStatus,
  Goal,
  LogLine,
  Note,
  PortConflict,
  ProcessInfo,
  Project,
  PruneReport,
  PruneTarget,
  RebaseReport,
  ScanProgress,
  ScanResult,
  Settings,
  SyncStatus,
  ToolStatus,
  UpdateInfo,
} from "./types";
import * as mock from "./mock";

export const IS_TAURI =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in (window as object);

type Unlisten = () => void;

async function core() {
  return await import("@tauri-apps/api/core");
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await core();
  return invoke<T>(cmd, args);
}

// ---------------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------------

/** The update `check` found, kept for the install that may follow. */
let pendingUpdate: import("@tauri-apps/plugin-updater").Update | null = null;

/** False until a public key is configured: the updater is not loaded without one. */
export async function updaterConfigured(): Promise<boolean> {
  if (!IS_TAURI) return true;
  return call<boolean>("updater_configured");
}

/**
 * Asks the release's `latest.json` whether there is a newer version. The
 * signature is not checked here but on install, against the key built in.
 */
export async function checkUpdate(): Promise<UpdateInfo | null> {
  if (!IS_TAURI) return mock.checkUpdate();
  const { check } = await import("@tauri-apps/plugin-updater");
  pendingUpdate = await check();
  if (!pendingUpdate) return null;
  return { version: pendingUpdate.version, notes: pendingUpdate.body ?? "", date: pendingUpdate.date ?? "" };
}

/**
 * Downloads, verifies and installs the update `checkUpdate` found, then starts
 * the new version. On Windows the installer closes the app itself.
 */
export async function installUpdate(progress: (done: number, total: number) => void): Promise<void> {
  if (!IS_TAURI) return mock.installUpdate(progress);
  if (!pendingUpdate) throw new Error("no update to install");
  let done = 0;
  let total = 0;
  await pendingUpdate.downloadAndInstall((event) => {
    if (event.event === "Started") total = event.data.contentLength ?? 0;
    if (event.event === "Progress") done += event.data.chunkLength;
    progress(done, total);
  });
  const { relaunch } = await import("@tauri-apps/plugin-process");
  await relaunch();
}

// ---------------------------------------------------------------------------
// Settings, goals, notes
// ---------------------------------------------------------------------------

export async function getSettings(): Promise<Settings> {
  return IS_TAURI ? call<Settings>("get_settings") : mock.settings();
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  return IS_TAURI ? call<Settings>("save_settings", { settings }) : settings;
}

export async function getGoals(): Promise<Goal[]> {
  return IS_TAURI ? call<Goal[]>("get_goals") : mock.goals();
}

export async function saveGoals(goals: Goal[]): Promise<void> {
  if (IS_TAURI) await call<void>("save_goals", { goals });
}

export async function getNotes(): Promise<Note[]> {
  return IS_TAURI ? call<Note[]>("get_notes") : mock.notes();
}

export async function saveNotes(notes: Note[]): Promise<void> {
  if (IS_TAURI) await call<void>("save_notes", { notes });
}

// ---------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------

export async function cachedProjects(): Promise<Project[]> {
  // The mock hands back its own live array; copying it keeps the identity
  // changing across calls, the way a real IPC response always would.
  return IS_TAURI ? call<Project[]>("cached_projects") : [...mock.projects()];
}

export async function scanProjects(): Promise<ScanResult> {
  if (!IS_TAURI) {
    const projects = mock.projects();
    await new Promise((r) => setTimeout(r, 420));
    return { projects, elapsedMs: 420, roots: mock.settings().folders };
  }
  return call<ScanResult>("scan_projects");
}

export async function rescanProject(id: string): Promise<Project | null> {
  if (!IS_TAURI) return mock.projects().find((p) => p.id === id) ?? null;
  return call<Project | null>("rescan_project", { id });
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

export async function deleteTargets(keys: string[]): Promise<DeleteReport> {
  if (!IS_TAURI) return mock.deleteTargets(keys);
  return call<DeleteReport>("delete_targets", { keys });
}

// ---------------------------------------------------------------------------
// Docker and toolchains
// ---------------------------------------------------------------------------

export async function dockerStatus(): Promise<DockerStatus> {
  if (!IS_TAURI) return mock.dockerStatus();
  return call<DockerStatus>("docker_status");
}

export async function projectContainers(projectId: string): Promise<Container[]> {
  if (!IS_TAURI) return mock.containers(projectId);
  return call<Container[]>("project_containers", { projectId });
}

/** Every running container, each with the project it belongs to. */
export async function runningContainers(): Promise<Container[]> {
  if (!IS_TAURI) return mock.runningContainers();
  return call<Container[]>("running_containers");
}

/** Every container, running or not, each with its project and stack. */
export async function allContainers(): Promise<Container[]> {
  if (!IS_TAURI) return mock.allContainers();
  return call<Container[]>("all_containers");
}

export async function containerAction(ids: string[], action: ContainerAction): Promise<void> {
  if (!IS_TAURI) return mock.containerAction(ids, action);
  return call<void>("container_action", { ids, action });
}

/** The last lines a container wrote, stdout and stderr together. */
export async function containerLogs(id: string): Promise<string> {
  if (!IS_TAURI) return mock.containerLogs(id);
  return call<string>("container_logs", { id });
}

/** Stops a container by id; resolves to its name. */
export async function stopContainer(id: string): Promise<string> {
  if (!IS_TAURI) return mock.stopContainer(id);
  return call<string>("stop_container", { id });
}

export async function dockerPrune(targets: PruneTarget[]): Promise<PruneReport> {
  if (!IS_TAURI) return mock.dockerPrune(targets);
  return call<PruneReport>("docker_prune", { targets });
}

/** Shrinks Docker Desktop's disk; the steps arrive through `onDockerCompact`. */
export async function dockerCompact(): Promise<CompactReport> {
  if (!IS_TAURI) return mock.dockerCompact();
  return call<CompactReport>("docker_compact");
}

export async function projectRequirements(projectId: string): Promise<ToolStatus[]> {
  if (!IS_TAURI) return mock.requirements(projectId);
  return call<ToolStatus[]>("project_requirements", { projectId });
}

/**
 * Installs a toolchain. Only the id crosses the boundary — the backend owns the
 * command, so this cannot be talked into running something else.
 */
export async function installTool(id: string): Promise<string> {
  if (!IS_TAURI) return mock.installTool(id);
  return call<string>("install_tool", { id });
}

// ---------------------------------------------------------------------------
// Command runner
// ---------------------------------------------------------------------------

/** Whether the port this command wants is free, and who has it if not. */
export async function checkPort(
  projectId: string,
  cmd: string,
  cwd = "",
): Promise<PortConflict> {
  if (!IS_TAURI) return mock.checkPort(projectId, cmd, cwd);
  return call<PortConflict>("check_port", { projectId, cmd, cwd });
}

/**
 * Ends whatever is holding a port. Only the port number crosses the boundary —
 * the backend resolves the holder and refuses system processes, so this cannot
 * be asked to end a process of the caller's choosing.
 */
export async function freePort(port: number): Promise<string> {
  if (!IS_TAURI) return mock.freePort(port);
  return call<string>("free_port", { port });
}

/**
 * Starts a command. `port` moves it to another one — the backend rewrites the
 * line, so the command stays filed under what the user actually pressed.
 */
export async function runCommand(
  projectId: string,
  cmd: string,
  cwd = "",
  port?: number,
): Promise<void> {
  if (!IS_TAURI) return mock.runCommand(projectId, cmd, cwd, port);
  await call<void>("run_command", { projectId, cmd, cwd, port: port ?? null });
}

export async function stopCommand(projectId: string, cmd: string, cwd = ""): Promise<void> {
  if (!IS_TAURI) return mock.stopCommand(projectId, cmd, cwd);
  await call<void>("stop_command", { projectId, cmd, cwd });
}

/** Everything running that belongs to a project, holds a port, or is ours. */
export async function runningProcesses(): Promise<ProcessInfo[]> {
  if (!IS_TAURI) return mock.runningProcesses();
  return call<ProcessInfo[]>("running_processes");
}

/**
 * Stops a process by pid. Only the pid crosses the boundary — the backend
 * resolves the name and refuses system processes.
 */
export async function stopProcess(pid: number): Promise<string> {
  if (!IS_TAURI) return mock.stopProcess(pid);
  return call<string>("stop_process", { pid });
}

export async function runningCommands(): Promise<string[]> {
  if (!IS_TAURI) return mock.runningCommands();
  return call<string[]>("running_commands");
}

// ---------------------------------------------------------------------------
// Git sync
// ---------------------------------------------------------------------------

/**
 * Where a project stands against the branch it tracks, read from refs on disk.
 * Costs nothing and never touches the network, so it is safe to ask for
 * whenever a view needs it.
 */
export async function gitSyncStatus(projectId: string): Promise<SyncStatus> {
  if (!IS_TAURI) return mock.syncStatus(projectId);
  return call<SyncStatus>("git_sync_status", { projectId });
}

/**
 * Asks the remote what it has. Only the project id crosses the boundary - the
 * path and the remote are the project's own - and nothing in the working tree
 * is touched: a fetch moves remote-tracking refs and nothing else.
 */
export async function gitFetch(projectId: string): Promise<SyncStatus> {
  if (!IS_TAURI) return mock.gitFetch(projectId);
  return call<SyncStatus>("git_fetch", { projectId });
}

/** The same, for every project that has a remote. Reports on `sync-progress`. */
export async function gitFetchAll(): Promise<SyncStatus[]> {
  if (!IS_TAURI) return mock.gitFetchAll();
  return call<SyncStatus[]>("git_fetch_all");
}

/**
 * Replays the project's local commits on top of the remote's. The backend
 * builds the command from that project's own upstream, so this cannot be asked
 * to rebase onto a branch of the caller's choosing.
 */
export async function gitRebase(projectId: string): Promise<RebaseReport> {
  if (!IS_TAURI) return mock.gitRebase(projectId);
  return call<RebaseReport>("git_rebase", { projectId });
}

/** Puts the branch back where it was before a rebase stopped. */
export async function gitRebaseAbort(projectId: string): Promise<RebaseReport> {
  if (!IS_TAURI) return mock.gitRebaseAbort(projectId);
  return call<RebaseReport>("git_rebase_abort", { projectId });
}

// ---------------------------------------------------------------------------
// Claude Code history
// ---------------------------------------------------------------------------

/**
 * Every Claude Code session on this machine, summarised from its logs. The
 * first call reads them whole; later ones only read what has been appended.
 */
export async function claudeStats(): Promise<ClaudeStats> {
  if (!IS_TAURI) return mock.claudeStats();
  return call<ClaudeStats>("claude_stats");
}

/**
 * One session's conversation. Only the session id crosses the boundary - the
 * backend resolves it against the logs it has already seen, so this cannot be
 * asked to open a file of the caller's choosing.
 */
export async function claudeSession(id: string): Promise<ClaudeMessage[]> {
  if (!IS_TAURI) return mock.claudeSession(id);
  return call<ClaudeMessage[]>("claude_session", { id });
}

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

/** Whether GitHub can be asked anything from this machine, and by whom. */
export async function githubStatus(): Promise<GitHubStatus> {
  if (!IS_TAURI) return mock.githubStatus();
  return call<GitHubStatus>("github_status");
}

/**
 * Actions state per project. An empty list asks about every project that has a
 * remote. Only project ids cross the boundary - each request is built from that
 * project's own remote.
 */
export async function githubCi(projectIds: string[] = []): Promise<RepoCi[]> {
  if (!IS_TAURI) return mock.githubCi(projectIds);
  return call<RepoCi[]>("github_ci", { projectIds });
}

/**
 * Opens one run's page. A project and a run id cross the boundary, not a URL:
 * the address is the one GitHub gave for that project's own repository.
 */
export async function githubOpenRun(projectId: string, runId: number): Promise<string> {
  if (!IS_TAURI) return `https://github.com/example/${projectId}/actions/runs/${runId}`;
  return call<string>("github_open_run", { projectId, runId });
}

/**
 * Open pull requests that are yours or are waiting on you, across every
 * repository - not only the ones checked out here.
 */
export async function githubPulls(): Promise<PullRequest[]> {
  if (!IS_TAURI) return mock.githubPulls();
  return call<PullRequest[]>("github_pulls");
}

/**
 * Runs one failed run again, or stops one that is going. The action is one of
 * two words rather than a request the caller composes, and the backend checks
 * the run against the project's own repository first.
 */
export async function githubRunAction(
  projectId: string,
  runId: number,
  action: "rerun" | "cancel",
): Promise<string> {
  if (!IS_TAURI) return mock.githubRunAction(action);
  return call<string>("github_run_action", { projectId, runId, action });
}

/** Releases as GitHub holds them, for one project. */
export async function githubReleases(projectId: string): Promise<GitHubRelease[]> {
  if (!IS_TAURI) return mock.githubReleases(projectId);
  return call<GitHubRelease[]>("github_releases", { projectId });
}

/**
 * Writes one changelog section to GitHub as a draft release and opens it.
 *
 * A project and a version cross the boundary; the notes are the ones already
 * read out of that project's own CHANGELOG.md. It is a draft on purpose:
 * publishing is an announcement, and that stays the user's to make.
 */
export async function githubDraftRelease(
  projectId: string,
  version: string,
): Promise<string> {
  if (!IS_TAURI) return mock.githubDraftRelease(version);
  return call<string>("github_draft_release", { projectId, version });
}

/**
 * The tail of one run's failed-job log. A project and a run id cross the
 * boundary; the backend checks the run against that project's repository.
 */
export async function githubRunLog(projectId: string, runId: number): Promise<string> {
  if (!IS_TAURI) return mock.githubRunLog();
  return call<string>("github_run_log", { projectId, runId });
}

/** The housekeeping GitHub holds about one project's repository. */
export async function githubRepo(projectId: string): Promise<RepoInfo> {
  if (!IS_TAURI) return mock.githubRepo(projectId);
  return call<RepoInfo>("github_repo", { projectId });
}

// ---------------------------------------------------------------------------
// Shell integration
// ---------------------------------------------------------------------------

export async function openEditor(path: string): Promise<void> {
  if (IS_TAURI) await call<void>("open_editor", { path });
}

export async function openTerminal(path: string): Promise<void> {
  if (IS_TAURI) await call<void>("open_terminal", { path });
}

/**
 * Opens a tag's page on the hosting service. Only a project and a tag cross
 * the boundary — the backend builds the URL from that project's own remote,
 * so this cannot be asked to open something else.
 */
export async function openTag(projectId: string, tag: string): Promise<string> {
  if (!IS_TAURI) return `https://github.com/example/${projectId}/releases/tag/${tag}`;
  return call<string>("open_tag", { projectId, tag });
}

export async function reveal(path: string): Promise<void> {
  if (IS_TAURI) await call<void>("reveal", { path });
}

export async function rssBytes(): Promise<number> {
  if (!IS_TAURI) return 38 * 1024 * 1024;
  const stats = await call<{ rssBytes: number }>("sys_stats");
  return stats.rssBytes;
}

/** Native folder picker; returns null when the user cancels. */
export async function pickFolder(): Promise<string | null> {
  if (!IS_TAURI) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ directory: true, multiple: false });
  return typeof picked === "string" ? picked : null;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

async function on<T>(event: string, handler: (payload: T) => void): Promise<Unlisten> {
  if (!IS_TAURI) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<T>(event, (e) => handler(e.payload));
}

export const onLog = (h: (line: LogLine) => void) => on<LogLine>("upa://log", h);
export const onCmdExit = (h: (key: string) => void) => on<string>("upa://cmd-exit", h);
export const onCleanProgress = (h: (p: CleanProgress) => void): Promise<Unlisten> =>
  IS_TAURI
    ? on<CleanProgress>("upa://clean-progress", h)
    : Promise.resolve(mock.onCleanProgress(h));
export const onDockerCompact = (h: (step: CompactStep) => void): Promise<Unlisten> =>
  IS_TAURI
    ? on<CompactStep>("upa://docker-compact", h)
    : Promise.resolve(mock.onDockerCompact(h));
export const onScanProgress = (h: (p: ScanProgress) => void) =>
  on<ScanProgress>("upa://scan-progress", h);
export const onSyncProgress = (h: (p: ScanProgress) => void) =>
  on<ScanProgress>("upa://sync-progress", h);
export const onProjectsChanged = (h: (ids: string[]) => void) =>
  on<string[]>("upa://projects-changed", h);

/** Browser-mode log stream, so the Commands view is alive without Tauri. */
export function onMockLog(h: (line: LogLine) => void): Unlisten {
  return IS_TAURI ? () => {} : mock.onLog(h);
}

// ---------------------------------------------------------------------------
// Window control
// ---------------------------------------------------------------------------

async function win() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

export async function showWindow(): Promise<void> {
  if (!IS_TAURI) return;
  await (await win()).show();
}

export async function minimizeWindow(): Promise<void> {
  if (!IS_TAURI) return;
  await (await win()).minimize();
}

export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!IS_TAURI) return false;
  const w = await win();
  await w.toggleMaximize();
  return w.isMaximized();
}

/**
 * Leaves for good, whatever closing the window is set to do. The window's own
 * close button goes through `closeWindow`, which the setting may turn into a
 * hide; this is the way out that cannot be swallowed.
 */
export async function quitApp(): Promise<void> {
  if (!IS_TAURI) return;
  await call<void>("quit_app");
}

export async function closeWindow(): Promise<void> {
  if (!IS_TAURI) return;
  await (await win()).close();
}

export async function isMaximized(): Promise<boolean> {
  if (!IS_TAURI) return false;
  return (await win()).isMaximized();
}

let resizeToken = 0;

/** True when the point is on one of the monitors currently attached. */
async function onSomeMonitor(x: number, y: number, factor: number): Promise<boolean> {
  const { availableMonitors } = await import("@tauri-apps/api/window");
  const monitors = await availableMonitors();
  if (monitors.length === 0) return true;

  return monitors.some((m) => {
    const left = m.position.x / factor;
    const top = m.position.y / factor;
    const right = left + m.size.width / factor;
    const bottom = top + m.size.height / factor;
    // A little slack so a window flush against an edge still counts.
    return x >= left - 32 && x <= right - 64 && y >= top - 32 && y <= bottom - 64;
  });
}

/**
 * Puts the window back where it was last time. A saved position on a monitor
 * that is no longer attached is dropped, so the window cannot come back
 * off-screen; the size is still restored in that case.
 */
export async function restoreWindow(
  state: { x: number | null; y: number | null; height: number | null; maximized: boolean },
  width: number,
): Promise<void> {
  if (!IS_TAURI) return;
  const w = await win();
  const { LogicalSize, LogicalPosition } = await import("@tauri-apps/api/dpi");
  const factor = await w.scaleFactor();

  const inner = await w.innerSize();
  const height = state.height ?? Math.round(inner.height / factor);
  await w.setSize(new LogicalSize(width, height));

  if (state.x !== null && state.y !== null) {
    if (await onSomeMonitor(state.x, state.y, factor)) {
      await w.setPosition(new LogicalPosition(state.x, state.y));
    }
  }

  if (state.maximized) {
    await w.maximize();
  }
}

/**
 * Tells the backend which view is on screen. The geometry watcher lives in
 * Rust and files a remembered width against the view it was measured on.
 */
export async function setWindowContext(view: string, navWidth: number): Promise<void> {
  if (!IS_TAURI) return;
  await call<void>("set_window_context", { view, navWidth });
}

/**
 * Resizes the window to the width the current view asks for.
 *
 * `anchor` decides which edge stays put: with `left` the window simply grows
 * and shrinks to the right, with `right` it is repositioned every step so the
 * right edge holds still and the window grows leftwards.
 */
export async function setWindowWidth(width: number, anchor: Anchor = "left"): Promise<void> {
  if (!IS_TAURI) return;
  const w = await win();
  if (await w.isMaximized()) return;

  const { LogicalSize, LogicalPosition } = await import("@tauri-apps/api/dpi");
  const factor = await w.scaleFactor();
  const inner = await w.innerSize();
  const outer = await w.outerPosition();

  const fromWidth = Math.round(inner.width / factor);
  const height = Math.round(inner.height / factor);
  const fromX = Math.round(outer.x / factor);
  const top = Math.round(outer.y / factor);
  const right = fromX + fromWidth;

  if (Math.abs(fromWidth - width) < 2) return;

  // Right edge of the screen the window sits on, so a wide view cannot push the
  // window off the display in either anchoring mode.
  const { currentMonitor } = await import("@tauri-apps/api/window");
  const monitor = await currentMonitor();
  const screenRight = monitor
    ? Math.round((monitor.position.x + monitor.size.width) / factor)
    : Number.POSITIVE_INFINITY;

  const token = ++resizeToken;
  const steps = 12;
  const ease = (t: number) => 1 - Math.pow(1 - t, 3);

  for (let i = 1; i <= steps; i++) {
    if (token !== resizeToken) return;
      const next = Math.round(fromWidth + (width - fromWidth) * ease(i / steps));
    await w.setSize(new LogicalSize(next, height));

    const x =
      anchor === "right"
        ? right - next
        : // Left-anchored: hold fromX unless the window would overhang.
          Math.min(fromX, screenRight - next);

    if (x !== fromX || anchor === "right") {
      await w.setPosition(new LogicalPosition(Math.max(0, x), top));
    }
    if (i < steps) await new Promise((r) => requestAnimationFrame(() => r(null)));
  }
}

export async function startDragging(): Promise<void> {
  if (!IS_TAURI) return;
  await (await win()).startDragging();
}
