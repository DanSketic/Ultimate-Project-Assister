import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import * as api from "./api";
import { dict, type T } from "./i18n";
import { bindToProjects, cmdKey, isExcluded, newId, size, todayIso } from "./format";
import { ensurePermission as requestOsPermission, send as sendOsNotification } from "./notify";
import type {
  ClaudeMessage,
  ClaudeStats,
  GitHubRelease,
  GitHubStatus,
  PullRequest,
  RepoCi,
  RepoInfo,
  WorkflowRun,
  CleanProgress,
  CommandDef,
  CompactReport,
  CompactStep,
  Container,
  ContainerAction,
  DockerStatus,
  Feature,
  Goal,
  Lang,
  LogLine,
  Note,
  NoteColor,
  PortConflict,
  ProcessInfo,
  Project,
  PruneReport,
  PruneTarget,
  RebaseReport,
  Settings,
  SyncStatus,
  Theme,
  ToolStatus,
  UpdateInfo,
  View,
} from "./types";

/**
 * The Docker dialog: a prune or a compaction, from the question through the
 * work to what it gave back.
 */
export interface DockerTask {
  mode: "prune" | "compact";
  phase: "ask" | "busy" | "done";
  /** The compaction step under way. */
  step?: CompactStep;
  prune?: PruneReport;
  compact?: CompactReport;
  error?: string;
}

/**
 * What a prune starts with ticked: the two that cost nothing - dangling images
 * and the build cache. Stopped containers, every unused image and anonymous
 * volumes all take something somebody may still want, so they are opt-in.
 */
const PRUNE_DEFAULT: PruneTarget[] = ["images", "cache"];

/**
 * Where the app stands with its own updates. `off` means no public key is
 * configured, so the updater is not loaded and nothing can be checked.
 */
export interface UpdateState {
  phase: "idle" | "off" | "checking" | "none" | "available" | "downloading" | "installing" | "error";
  info?: UpdateInfo;
  done?: number;
  total?: number;
  error?: string;
}

/** Default width each view asks for, before the sidebar is added. */
const VIEW_WIDTH: Record<View, number> = {
  projects: 1030,
  detail: 1220,
  clean: 1160,
  goals: 1030,
  board: 1740,
  cmd: 1120,
  procs: 1120,
  containers: 1180,
  claude: 1240,
  actions: 1240,
  set: 840,
};

const NAV_OPEN = 214;
const NAV_CLOSED = 58;
const MAX_LOG_LINES = 400;
/** How many finished runs keep their output before the oldest is let go. */
const MAX_LOG_STREAMS = 12;

/**
 * Bounds how many streams are retained. Insertion order is the order runs first
 * produced output, so dropping from the front lets the oldest go first.
 */
function capStreams(streams: Record<string, LogEntry[]>): Record<string, LogEntry[]> {
  const keys = Object.keys(streams);
  if (keys.length <= MAX_LOG_STREAMS) return streams;
  const kept: Record<string, LogEntry[]> = {};
  for (const key of keys.slice(keys.length - MAX_LOG_STREAMS)) kept[key] = streams[key]!;
  return kept;
}
/** Ignore recorded widths this far from sane - a stale file should not trap
 *  the window at 40 px. */
const MIN_CONTENT_WIDTH = 600;
const MAX_CONTENT_WIDTH = 4000;

/**
 * Width the window should have for a view: whatever the user last dragged it
 * to on that view, otherwise the design's default. Stored widths exclude the
 * sidebar so collapsing it still narrows the window by exactly its width.
 */
function widthFor(view: View, navOpen: boolean, settings: Settings | null): number {
  const saved = settings?.window?.widths?.[view];
  const content =
    saved && saved >= MIN_CONTENT_WIDTH && saved <= MAX_CONTENT_WIDTH ? saved : VIEW_WIDTH[view];
  return content + (navOpen ? NAV_OPEN : NAV_CLOSED);
}

/**
 * Startup overrides read from the query string, used when the UI is opened in a
 * browser: `?view=clean&lang=en&theme=light`. They only seed the initial state
 * and are never written back to the settings file. A packaged app is loaded
 * without a query string, so this is inert in production - it exists so the
 * documentation screenshots can be regenerated without hand-driving the app.
 */
function startupParam(name: string): string | null {
  if (typeof location === "undefined") return null;
  return new URLSearchParams(location.search).get(name);
}

export interface LogEntry {
  time: string;
  text: string;
  fg: string;
}

export type NoticeKind = "success" | "info" | "warn" | "error";

export interface Notice {
  id: string;
  kind: NoticeKind;
  title: string;
  body?: string;
}

/**
 * How long a notice stays before it goes on its own. A failure never does: an
 * error that vanishes after three seconds is an error nobody read.
 */
const NOTICE_LIFE: Record<NoticeKind, number> = {
  success: 3600,
  info: 3600,
  warn: 6000,
  error: 0,
};

/** How many notices are on screen at once before the oldest is dropped. */
const MAX_NOTICES = 4;

export interface GoalRatio {
  all: number;
  done: number;
  pct: number;
}

function logColour(line: LogLine): string {
  if (line.stream === "cmd") return "var(--acc)";
  if (line.stream === "exit") return "var(--danTx2)";
  const text = line.text.toLowerCase();
  if (text.includes("warn")) return "var(--warnTx)";
  if (line.stream === "err" || text.includes("error")) return "var(--danTx)";
  return "rgba(var(--trgb),.8)";
}

/** A repository nothing is known about yet, so a failure has a shape. */
const EMPTY_REPO: RepoInfo = {
  slug: "",
  url: "",
  private: false,
  archived: false,
  description: "",
  license: "",
  topics: [],
  stars: 0,
  forks: 0,
  openIssues: 0,
  defaultBranch: "",
  pushedAt: "",
  homepage: "",
  protectedDefault: null,
  secrets: [],
  orgSecrets: [],
  secretsNote: "",
  protectionNote: "",
  minutesUsed: 0,
  minutesIncluded: 0,
  error: "",
};

export function useApp() {
  // --- persisted state ----------------------------------------------------
  const [settings, setSettings] = useState<Settings | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);

  // --- view state ---------------------------------------------------------
  const [view, setViewRaw] = useState<View>(startupParam("view") as View ?? "projects");
  const [selId, setSelId] = useState<string>("");
  const [q, setQ] = useState("");
  const [stack, setStack] = useState("all");
  const [sort, setSort] = useState<"recent" | "name" | "size" | "dirty">("recent");
  const [maxed, setMaxed] = useState(false);
  const [scanRot, setScanRot] = useState(0);

  // The geometry listener is installed once, so it reads the live view here
  // rather than closing over the value it saw at mount.
  const viewRef = useRef<View>("projects");
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  // --- cleaner ------------------------------------------------------------
  const [cat, setCat] = useState("all");
  const [onlyOld, setOnlyOld] = useState(false);
  const [onlyBig, setOnlyBig] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean> | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [cleanProgress, setCleanProgress] = useState<CleanProgress | null>(null);
  const [ruleDraft, setRuleDraft] = useState("");

  // --- docker and toolchains ----------------------------------------------
  const [docker, setDocker] = useState<DockerStatus | null>(null);
  const [containers, setContainers] = useState<Container[]>([]);
  /** Null while the check is still running, so the card can say so. */
  const [requirements, setRequirements] = useState<ToolStatus[] | null>(null);
  const [installing, setInstalling] = useState<Set<string>>(new Set());

  // --- goals / board / commands ------------------------------------------
  const [goalSel, setGoalSel] = useState("");
  const [boardFilter, setBoardFilter] = useState("all");
  const [cmdSel, setCmdSel] = useState("");
  const [running, setRunning] = useState<Set<string>>(new Set());
  /** One stream per run, keyed the same way a running command is. */
  const [logs, setLogs] = useState<Record<string, LogEntry[]>>({});
  const [logTab, setLogTab] = useState("");
  /** A start held back until the user decides what to do about the port. */
  const [portAsk, setPortAsk] = useState<{
    project: Project;
    command: CommandDef;
    conflict: PortConflict;
  } | null>(null);
  const [processes, setProcesses] = useState<ProcessInfo[] | null>(null);
  /**
   * Which processes the list is about: the ones belonging to a watched project
   * or started from here, or everything the snapshot found. The narrow view is
   * the default, because a port holder from a checkout that is not on the list
   * is context, not something the user came here to act on.
   */
  const [procFilter, setProcFilter] = useState("direct");
  /**
   * The other axis: a port is what makes a process collide with the next one
   * you want to start, so the port holders are what the list opens on. The
   * other two settings are there for the rest.
   */
  const [procPorts, setProcPorts] = useState("ports");
  const [stopping, setStopping] = useState<Set<number>>(new Set());
  /** Running containers, each with its project; null until Docker has answered once. */
  const [dockers, setDockers] = useState<Container[] | null>(null);
  const [stoppingContainers, setStoppingContainers] = useState<Set<string>>(new Set());
  const [dockerTask, setDockerTask] = useState<DockerTask | null>(null);
  /** Every container, for the containers view; null until Docker has answered. */
  const [boxes, setBoxes] = useState<Container[] | null>(null);
  const [update, setUpdate] = useState<UpdateState>({ phase: "idle" });
  const updateChecked = useRef(false);
  /** `all`, `running`, `problem`, `stopped`. */
  const [boxFilter, setBoxFilter] = useState("all");
  /** Container ids with an action under way. */
  const [boxBusy, setBoxBusy] = useState<Set<string>>(new Set());
  /** Log tails that are open, by container id; null while one loads. */
  const [boxLogs, setBoxLogs] = useState<Record<string, string | null>>({});
  /** A removal waiting for its confirmation. */
  const [boxRemove, setBoxRemove] = useState<{ ids: string[]; label: string } | null>(null);
  const [pruneTargets, setPruneTargets] = useState<Set<PruneTarget>>(new Set(PRUNE_DEFAULT));

  // --- Claude Code history -------------------------------------------------
  /** Null until the logs have been read once, so the view can say so. */
  const [claude, setClaude] = useState<ClaudeStats | null>(null);
  const [claudeBusy, setClaudeBusy] = useState(false);
  /** Project id the list is narrowed to; empty is every project. */
  const [claudeSel, setClaudeSel] = useState("");
  const [claudeQuery, setClaudeQuery] = useState("");
  /** The session whose conversation is open; empty when the list is. */
  const [claudeOpen, setClaudeOpen] = useState("");
  const [claudeTurns, setClaudeTurns] = useState<ClaudeMessage[] | null>(null);
  /** The session whose transcript is being waited for, so a slow read that has
   *  been navigated away from does not land in the panel afterwards. */
  const claudeWanted = useRef("");

  // --- GitHub -------------------------------------------------------------
  /** Null until asked once; `available: false` is an answer, not a failure. */
  const [github, setGithub] = useState<GitHubStatus | null>(null);
  const [ci, setCi] = useState<RepoCi[] | null>(null);
  const [ciBusy, setCiBusy] = useState(false);
  const [actionsFilter, setActionsFilter] = useState("all");
  /**
   * How the runs are ordered. The default keeps what the view has always
   * opened on - what is still going, then what broke - and the other three are
   * the same axes the projects list offers.
   */
  const [actionsSort, setActionsSort] = useState("state");
  /** How far back the runs are worth looking at: everything, a day, a week. */
  const [actionsWhen, setActionsWhen] = useState("any");
  /** Null until the list has been asked for once. */
  const [pulls, setPulls] = useState<PullRequest[] | null>(null);
  /** Runs whose re-run or cancel has been sent and not yet answered. */
  const [runBusy, setRunBusy] = useState<Set<number>>(new Set());
  /** Releases of the open project, keyed by project id; null while unknown. */
  const [releases, setReleases] = useState<Record<string, GitHubRelease[]>>({});
  const [releaseBusy, setReleaseBusy] = useState("");
  /** Repository housekeeping, keyed by project id. */
  const [repoInfo, setRepoInfo] = useState<Record<string, RepoInfo>>({});
  /** The run whose log is open, and the log itself while it is being read. */
  const [logRun, setLogRun] = useState<{ projectId: string; run: WorkflowRun } | null>(null);
  const [runLog, setRunLog] = useState<string | null>(null);
  /** The run the open panel is waiting for, so a slow read that was navigated
   *  away from does not land in it afterwards. */
  const logWanted = useRef(0);
  /**
   * What each run was doing when it was last seen, so a run that finishes
   * while the view is open can be reported. A ref rather than state: it is
   * read to compare, never to render.
   */
  const runStates = useRef<Map<number, string>>(new Map());

  // --- git sync -----------------------------------------------------------
  /** The project the sync dialog is open on; empty when it is closed. */
  const [syncFor, setSyncFor] = useState("");
  /** Null while the first read is still running, so the dialog can say so. */
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [syncReport, setSyncReport] = useState<RebaseReport | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  /** Progress of a run across every project, for the status bar. */
  const [syncNote, setSyncNote] = useState("");
  /**
   * Held in a ref because a scan can ask for it, and `rescan` is written above
   * the action itself. The ref is what lets the scan reach the current one
   * rather than the copy that existed when it was first built.
   */
  const checkAllRef = useRef<() => Promise<void>>(async () => {});

  // --- chrome -------------------------------------------------------------
  const [notices, setNotices] = useState<Notice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState("");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [rss, setRss] = useState(0);
  const [sysLight, setSysLight] = useState(false);

  /** Read through a ref so `notify` stays stable as the setting changes. */
  const osNotifications = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);

  const lang: Lang = settings?.lang ?? "hu";
  const theme: Theme = settings?.theme ?? "auto";
  const t: T = useMemo(() => dict(lang), [lang]);
  const resolvedTheme = theme === "auto" ? (sysLight ? "light" : "dark") : theme;
  const navOpen = !(settings?.navCollapsed ?? false);

  const dismissNotice = useCallback((id: string) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  /**
   * The one way anything in the app says something.
   *
   * `os` asks for a desktop notification as well, which is only sent when the
   * user has turned them on in Settings - the in-app notice always appears
   * either way, so nothing is lost when they are off.
   */
  const notify = useCallback(
    (kind: NoticeKind, title: string, body?: string, os = false) => {
      const id = newId("n");
      setNotices((prev) => [...prev, { id, kind, title, body }].slice(-MAX_NOTICES));

      const life = NOTICE_LIFE[kind];
      if (life > 0) window.setTimeout(() => dismissNotice(id), life);

      if (os && osNotifications.current) void sendOsNotification(title, body ?? "");
    },
    [dismissNotice],
  );

  /** Kept as the short form for the many places that just report success. */
  const flash = useCallback(
    (message: string) => notify("success", message),
    [notify],
  );

  // --- boot ---------------------------------------------------------------
  useEffect(() => {
    let alive = true;

    (async () => {
      const [loaded, loadedGoals, loadedNotes, cached] = await Promise.all([
        api.getSettings(),
        api.getGoals(),
        api.getNotes(),
        api.cachedProjects(),
      ]);
      if (!alive) return;

      // Put the window back before it is shown, so the restore is never
      // visible as a jump.
      const navOpenAtBoot = !loaded.navCollapsed;
      await api.restoreWindow(loaded.window, widthFor("projects", navOpenAtBoot, loaded));
      setMaxed(loaded.window.maximized);

      const langParam = startupParam("lang");
      // The theme too, because "auto" follows the machine the capture runs on:
      // the same script at night produced a dark set of screenshots.
      const themeParam = startupParam("theme");
      const seeded: Settings = {
        ...loaded,
        ...(langParam === "en" || langParam === "hu" ? { lang: langParam } : {}),
        ...(themeParam === "light" || themeParam === "dark" || themeParam === "auto"
          ? { theme: themeParam }
          : {}),
      };

      setSettings(seeded);
      setGoals(loadedGoals);
      setNotes(loadedNotes);
      setProjects(cached);
      // The cache is enough to rebind against, so goals and notes resolve
      // before the first scan finishes.
      rebindSavedData(cached);
      await api.showWindow();

      const keys = await api.runningCommands();
      if (alive) setRunning(new Set(keys));

      if (loaded.toggles.scanStart || cached.length === 0) {
        void rescan(loaded);
      }
    })();

    return () => {
      alive = false;
      window.clearTimeout(saveTimer.current);
    };
    // Boot runs once; `rescan` is stable enough for this single call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Desktop notifications are opt-in; the ref keeps `notify` stable.
  useEffect(() => {
    osNotifications.current = settings?.osNotifications ?? false;
  }, [settings?.osNotifications]);

  // --- system theme -------------------------------------------------------
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    setSysLight(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setSysLight(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // --- live process output ------------------------------------------------
  useEffect(() => {
    const push = (line: LogLine) => {
      // Each run keeps its own stream. Two dev servers in one project used to
      // interleave into a single pane, which made both unreadable.
      setLogs((prev) => {
        const entry: LogEntry = { time: line.time, text: line.text, fg: logColour(line) };
        const next = { ...prev, [line.key]: [...(prev[line.key] ?? []), entry].slice(-MAX_LOG_LINES) };
        return capStreams(next);
      });
      if (line.stream === "exit") {
        setRunning((prev) => {
          const next = new Set(prev);
          next.delete(line.key);
          return next;
        });
      }
    };

    const stops: Array<() => void> = [api.onMockLog(push)];
    let alive = true;

    void api.onLog(push).then((un) => (alive ? stops.push(un) : un()));
    void api
      .onCmdExit((key) =>
        setRunning((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        }),
      )
      .then((un) => (alive ? stops.push(un) : un()));

    return () => {
      alive = false;
      stops.forEach((s) => s());
    };
  }, []);

  // --- scan progress and filesystem changes -------------------------------
  useEffect(() => {
    const stops: Array<() => void> = [];
    let alive = true;

    void api
      .onScanProgress((p) => setScanNote(`${p.done} / ${p.total}`))
      .then((un) => (alive ? stops.push(un) : un()));

    void api
      .onCleanProgress((p) => setCleanProgress(p.phase === "done" ? null : p))
      .then((un) => (alive ? stops.push(un) : un()));

    void api
      .onSyncProgress((p) =>
        setSyncNote(p.done >= p.total ? "" : `${p.current} · ${p.done} / ${p.total}`),
      )
      .then((un) => (alive ? stops.push(un) : un()));

    void api
      .onProjectsChanged(async (ids) => {
        for (const id of ids) {
          const updated = await api.rescanProject(id);
          if (updated) {
            setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          }
        }
      })
      .then((un) => (alive ? stops.push(un) : un()));

    return () => {
      alive = false;
      stops.forEach((s) => s());
    };
  }, []);

  // --- memory readout -----------------------------------------------------
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const bytes = await api.rssBytes();
      if (alive) setRss(bytes);
    };
    void tick();
    const id = window.setInterval(tick, 8000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  // --- window sizing per view ---------------------------------------------
  useEffect(() => {
    if (maxed || !settings) return;
    void api.setWindowWidth(widthFor(view, navOpen, settings), settings.anchor);
    // Only the view, the sidebar and the anchor drive a resize. Reacting to
    // `settings.window` here would fight the user mid-drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, navOpen, maxed, settings?.anchor]);

  // The backend watcher records the geometry; it only needs to know which view
  // a remembered width belongs to.
  useEffect(() => {
    void api.setWindowContext(view, navOpen ? NAV_OPEN : NAV_CLOSED);
  }, [view, navOpen]);

  // --- docker -------------------------------------------------------------
  // Asking the daemon is slow when it is not listening, so this is deliberately
  // demand-driven: on the views that show it, and on an explicit refresh.
  const refreshDocker = useCallback(async () => {
    setDocker(null);
    setDocker(await api.dockerStatus());
  }, []);

  useEffect(() => {
    if (view !== "detail" && view !== "cmd" && view !== "clean" && view !== "containers") return;
    let alive = true;
    void api.dockerStatus().then((s) => alive && setDocker(s));
    return () => {
      alive = false;
    };
  }, [view]);

  // --- persistence helpers ------------------------------------------------
  const patchSettings = useCallback(
    (partial: Partial<Settings>) => {
      setSettings((prev) => {
        if (!prev) return prev;
        const next = { ...prev, ...partial };
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => void api.saveSettings(next), 250);
        return next;
      });
    },
    [],
  );

  const commitGoals = useCallback((next: Goal[]) => {
    setGoals(next);
    void api.saveGoals(next);
  }, []);

  const notesSaveTimer = useRef<number | undefined>(undefined);
  const commitNotes = useCallback((next: Note[], immediate = false) => {
    setNotes(next);
    window.clearTimeout(notesSaveTimer.current);
    if (immediate) {
      void api.saveNotes(next);
    } else {
      notesSaveTimer.current = window.setTimeout(() => void api.saveNotes(next), 400);
    }
  }, []);

  /**
   * Goals and notes used to be filed under a project name. Once a scan tells
   * us which projects exist, rewrite those to ids - otherwise two projects
   * sharing a name would share each other's goals.
   */
  const rebindSavedData = useCallback((scanned: Project[]) => {
    if (scanned.length === 0) return;

    setGoals((prev) => {
      const bound = bindToProjects(prev, scanned);
      if (bound) void api.saveGoals(bound);
      return bound ?? prev;
    });
    setNotes((prev) => {
      const bound = bindToProjects(prev, scanned);
      if (bound) void api.saveNotes(bound);
      return bound ?? prev;
    });
  }, []);

  // --- scanning -----------------------------------------------------------
  const rescan = useCallback(
    async (using?: Settings) => {
      const active = using ?? settings;
      if (!active) return;
      if (active.folders.length === 0) {
        setProjects([]);
        return;
      }

      setScanning(true);
      setScanRot((r) => r + 360);
      try {
        const result = await api.scanProjects();
        setProjects(result.projects);
        setElapsedMs(result.elapsedMs);
        // Drop back to the remembered selection rather than to this session's
        // in-memory copy of it.
        setPicked(null);
        rebindSavedData(result.projects);

        // A remembered selection outlives a rescan on purpose, but not the
        // project it belongs to. Keys read `<project id>|<category>|<path>`,
        // so once a project is gone its keys are dead weight.
        const live = new Set(result.projects.map((p) => p.id));
        const remembered = active.cleanPicked;
        if (remembered) {
          const kept = remembered.filter((key) => live.has(key.split("|")[0] ?? ""));
          if (kept.length !== remembered.length) patchSettings({ cleanPicked: kept });
        }
        const d = dict(active.lang);
        flash(
          `${d.rescanToast} ${result.projects.length} ${d.rescanIn} · ${(result.elapsedMs / 1000).toFixed(1)} s`,
        );

        // Only when asked for. A scan reads the disk; this reaches the network
        // once per project, which on twenty repositories is the slow part - and
        // it carries on behind the scan rather than holding it open.
        if (active.toggles.fetchOnScan) void checkAllRef.current();
      } catch (e) {
        flash(String(e));
      } finally {
        setScanning(false);
        setScanNote("");
      }
    },
    [settings, flash, patchSettings],
  );

  // --- derived data -------------------------------------------------------
  const current = useMemo(
    () => projects.find((p) => p.id === selId) ?? projects[0],
    [projects, selId],
  );

  // Projects are addressed by id throughout: two checkouts can share a name.
  const goalsFor = useCallback(
    (projectId: string) => goals.filter((g) => g.project === projectId),
    [goals],
  );

  const goalRatio = useCallback(
    (projectId: string): GoalRatio => {
      const mine = goals.filter((g) => g.project === projectId);
      const all = mine.reduce((a, g) => a + g.features.length, 0);
      const done = mine.reduce((a, g) => a + g.features.filter((f) => f.done).length, 0);
      return { all, done, pct: all ? Math.round((done / all) * 100) : 0 };
    },
    [goals],
  );

  // --- per-project requirements and containers ------------------------------
  const project = current?.id;
  useEffect(() => {
    if (!project || view !== "detail") return;
    let alive = true;
    setRequirements(null);
    void api.projectRequirements(project).then((r) => alive && setRequirements(r));
    void api.projectContainers(project).then((c) => alive && setContainers(c));
    return () => {
      alive = false;
    };
  }, [project, view]);

  const refreshProjectEnv = useCallback(async () => {
    if (!project) return;
    const [tools, running] = await Promise.all([
      api.projectRequirements(project),
      api.projectContainers(project),
    ]);
    setRequirements(tools);
    setContainers(running);
  }, [project]);

  /**
   * Runs a toolchain's installer. Only the id is sent - the backend owns the
   * command - and the output lands in the same log the project commands use.
   */
  const installTool = useCallback(
    async (tool: { id: string; name: string }) => {
      setInstalling((prev) => new Set(prev).add(tool.id));
      try {
        const cmd = await api.installTool(tool.id);
        flash(`${tool.name}: ${cmd}`);
      } catch (e) {
        flash(`${tool.name}: ${e}`);
      } finally {
        setInstalling((prev) => {
          const next = new Set(prev);
          next.delete(tool.id);
          return next;
        });
      }
    },
    [flash],
  );

  const allCleanRows = useMemo(
    () => projects.flatMap((p) => p.cleanTargets).sort((a, b) => b.bytes - a.bytes),
    [projects],
  );

  /**
   * What is ticked in the cleaner.
   *
   * The selection the user last left is restored, including keys whose
   * directory is currently absent - a `target/` that was cleaned and has since
   * built up again comes back already ticked, which is the whole point of
   * remembering it. Only when there is nothing remembered at all does this fall
   * back to the age-and-rules default.
   */
  const pickedSet = useMemo(() => {
    if (picked) return picked;

    // Null, not empty: clearing the selection is itself a choice, and must not
    // be read as "never chosen" and overwritten by the age default.
    const saved = settings?.cleanPicked;
    if (saved) {
      const restored: Record<string, boolean> = {};
      for (const key of saved) restored[key] = true;
      return restored;
    }

    const auto: Record<string, boolean> = {};
    const threshold = settings?.ageDays ?? 30;
    const rules = settings?.rules ?? [];
    for (const row of allCleanRows) {
      if (row.ageDays >= threshold && !isExcluded(row, rules)) auto[row.key] = true;
    }
    return auto;
  }, [picked, allCleanRows, settings?.ageDays, settings?.rules, settings?.cleanPicked]);

  const selectedRows = useMemo(
    () => allCleanRows.filter((r) => pickedSet[r.key]),
    [allCleanRows, pickedSet],
  );
  const selectedBytes = useMemo(
    () => selectedRows.reduce((a, r) => a + r.bytes, 0),
    [selectedRows],
  );

  // --- actions ------------------------------------------------------------
  const setView = useCallback((next: View) => setViewRaw(next), []);

  const openProject = useCallback((project: Project) => {
    setSelId(project.id);
    setGoalSel(project.id);
    setCmdSel(project.id);
    setViewRaw("detail");
  }, []);

  const toggleNav = useCallback(
    () => patchSettings({ navCollapsed: navOpen }),
    [patchSettings, navOpen],
  );

  const favourites = useMemo(
    () => new Set(settings?.favourites ?? []),
    [settings?.favourites],
  );

  const toggleFavourite = useCallback(
    (projectId: string) => {
      const next = new Set(favourites);
      if (!next.delete(projectId)) next.add(projectId);
      patchSettings({ favourites: [...next] });
    },
    [favourites, patchSettings],
  );

  /** Pinned commands, keyed the same way a running command is: id|cwd|cmd. */
  const cmdFavourites = useMemo(
    () => new Set(settings?.cmdFavourites ?? []),
    [settings?.cmdFavourites],
  );

  const toggleCmdFavourite = useCallback(
    (key: string) => {
      const next = new Set(cmdFavourites);
      if (!next.delete(key)) next.add(key);
      patchSettings({ cmdFavourites: [...next] });
    },
    [cmdFavourites, patchSettings],
  );

  const favouritesOnly = settings?.favouritesOnly ?? false;

  const toggleFavouritesOnly = useCallback(
    () => patchSettings({ favouritesOnly: !favouritesOnly }),
    [patchSettings, favouritesOnly],
  );

  /**
   * Folded group headings, remembered across sessions.
   *
   * Namespaced by view: the same folder heads a block in Projects, Goals and
   * Commands, and folding it in one is not a statement about the others.
   */
  const collapsedGroups = useMemo(
    () => new Set(settings?.collapsedGroups ?? []),
    [settings?.collapsedGroups],
  );

  /**
   * Whether a group is folded.
   *
   * `byDefault` lets a block start closed — the processes that belong to no
   * project, say, which are context rather than work. Because "absent" then no
   * longer means "open", an explicit choice to open such a group is recorded
   * under an `open:` prefix; the two together give three states out of one list.
   */
  const isCollapsed = useCallback(
    (view: string, key: string, byDefault = false) => {
      const id = `${view}:${key}`;
      if (collapsedGroups.has(id)) return true;
      if (collapsedGroups.has(`open:${id}`)) return false;
      return byDefault;
    },
    [collapsedGroups],
  );

  const toggleGroup = useCallback(
    (view: string, key: string, byDefault = false) => {
      const id = `${view}:${key}`;
      const next = new Set(collapsedGroups);
      // Whichever way it was decided, the old answer goes before the new one.
      next.delete(id);
      next.delete(`open:${id}`);
      if (isCollapsed(view, key, byDefault)) next.add(`open:${id}`);
      else next.add(id);
      patchSettings({ collapsedGroups: [...next] });
    },
    [collapsedGroups, isCollapsed, patchSettings],
  );

  /** Opens a tag on the hosting service; reports why when it cannot. */
  const openTag = useCallback(
    async (projectId: string, tag: string) => {
      try {
        await api.openTag(projectId, tag);
      } catch (e) {
        flash(String(e));
      }
    },
    [flash],
  );

  /**
   * Turns desktop notifications on or off.
   *
   * Turning them on asks the operating system first and says so if it refuses,
   * rather than leaving a switch that looks on and does nothing. A confirmation
   * notice is sent on success, so the switch proves itself.
   */
  const setOsNotifications = useCallback(
    async (on: boolean) => {
      if (!on) {
        osNotifications.current = false;
        patchSettings({ osNotifications: false });
        return;
      }
      const granted = await requestOsPermission();
      if (!granted) {
        notify("warn", t.osNotifyDenied);
        patchSettings({ osNotifications: false });
        return;
      }
      osNotifications.current = true;
      patchSettings({ osNotifications: true });
      notify("success", t.osNotifyTest, undefined, true);
    },
    [patchSettings, notify, t],
  );

  const toggleMax = useCallback(async () => {
    setMaxed(await api.toggleMaximizeWindow());
  }, []);

  /**
   * Records the selection so the next session opens with it. Only the ticked
   * keys are stored; an unticked one is simply absent.
   */
  const commitPicked = useCallback(
    (next: Record<string, boolean>) => {
      setPicked(next);
      patchSettings({ cleanPicked: Object.keys(next).filter((key) => next[key]) });
    },
    [patchSettings],
  );

  const toggleClean = useCallback(
    (key: string) => commitPicked({ ...pickedSet, [key]: !pickedSet[key] }),
    [pickedSet, commitPicked],
  );

  /**
   * Ticks or unticks the rows currently on screen. Rows hidden by a filter are
   * left as they are, so switching category never silently drops a selection
   * the user cannot see.
   */
  const setCleanSelection = useCallback(
    (rows: { key: string }[], on: boolean) => {
      const next = { ...pickedSet };
      for (const r of rows) next[r.key] = on;
      commitPicked(next);
    },
    [pickedSet, commitPicked],
  );

  const doClean = useCallback(async () => {
    // The dialog closes at once and the work carries on behind it. A cleanup
    // can run for minutes, and holding a modal over the whole app for that long
    // means the one thing you cannot do while tidying up is use the app. The
    // status bar carries the progress instead, and a notification says when it
    // is done - including a desktop one, since the window will not be in front.
    setConfirmOpen(false);
    setCleanProgress({
      phase: "delete",
      done: 0,
      total: selectedRows.length,
      current: "",
      freedBytes: 0,
      totalBytes: selectedBytes,
    });
    try {
      const keys = selectedRows.map((r) => r.key);
      const report = await api.deleteTargets(keys);
      const fresh = await api.cachedProjects();
      setProjects(fresh);
      // The selection is deliberately left alone. The rows just removed are no
      // longer in `allCleanRows`, so nothing shows as selected - but the keys
      // stay remembered, and a directory that builds up again comes back
      // already ticked. A row whose deletion failed also stays ticked, which
      // is right: it still needs cleaning.

      // The backend owns the "freed today" counter; read it back rather than
      // recomputing it here. In browser mode there is no backend to ask.
      if (api.IS_TAURI) {
        setSettings(await api.getSettings());
      } else if (settings) {
        patchSettings({
          freedBytes:
            (settings.freedDate === todayIso() ? settings.freedBytes : 0) + report.freedBytes,
          freedDate: todayIso(),
        });
      }

      // Worth reaching the desktop for: a cleanup can run for minutes, and
      // the window is usually not the one being looked at by then.
      if (report.errors.length) {
        notify("error", t.cleanFailed, report.errors[0], true);
      } else {
        notify(
          "success",
          `${size(report.freedBytes)} ${t.freedToast}`,
          `${report.removed.length} ${t.removedDirs}`,
          true,
        );
      }
    } catch (e) {
      notify("error", t.deleteFailed, String(e), true);
    } finally {
      setCleanProgress(null);
    }
  }, [selectedRows, selectedBytes, settings, patchSettings, notify, t]);

  // --- running processes ----------------------------------------------------
  /** The rows the view actually shows, and what the header counts. */
  const visibleProcesses = useMemo(() => {
    if (!processes) return processes;
    return processes.filter((p) => {
      if (procFilter === "direct" && !p.projectId && !p.commandKey) return false;
      if (procPorts === "ports" && p.ports.length === 0) return false;
      if (procPorts === "free" && p.ports.length > 0) return false;
      return true;
    });
  }, [processes, procFilter, procPorts]);

  /**
   * The containers, through the same two filters: one belongs to a project when
   * its compose directory, dev container folder or a bind mount is inside one,
   * and it holds a port when it publishes one on the host.
   */
  const visibleContainers = useMemo(() => {
    if (!dockers) return dockers;
    return dockers.filter((c) => {
      if (procFilter === "direct" && !c.projectId) return false;
      if (procPorts === "ports" && c.hostPorts.length === 0) return false;
      if (procPorts === "free" && c.hostPorts.length > 0) return false;
      return true;
    });
  }, [dockers, procFilter, procPorts]);

  const refreshProcesses = useCallback(async () => {
    try {
      const [found, boxes] = await Promise.all([
        api.runningProcesses(),
        api.runningContainers().catch(() => []),
      ]);
      setProcesses(found);
      setDockers(boxes);
    } catch (e) {
      flash(String(e));
    }
  }, [flash]);

  /**
   * Polled only while the list is on screen. Reading the whole process table
   * and the socket tables is not free, and a panel nobody is looking at has no
   * business doing it every few seconds.
   */
  useEffect(() => {
    if (view !== "procs") return;
    let alive = true;

    const tick = async () => {
      // Docker is asked alongside, not after: with the daemon down the answer
      // comes back at once, and with it up it should not hold the list back.
      const [found, boxes] = await Promise.all([
        api.runningProcesses().catch(() => null),
        api.runningContainers().catch(() => null),
      ]);
      if (!alive) return;
      if (found) setProcesses(found);
      if (boxes) setDockers(boxes);
    };
    void tick();
    const id = window.setInterval(tick, 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [view]);

  /**
   * Stops a process. One this app started goes through the runner that owns it,
   * so its bookkeeping and its log tab stay correct; anything else is stopped
   * by pid, with the backend refusing system processes.
   */
  const stopProcess = useCallback(
    async (process: ProcessInfo) => {
      setStopping((prev) => new Set(prev).add(process.pid));
      try {
        if (process.commandKey) {
          const [projectId = "", cwd = "", cmd = ""] = process.commandKey.split("|");
          await api.stopCommand(projectId, cmd, cwd);
          setRunning((prev) => {
            const next = new Set(prev);
            next.delete(process.commandKey);
            return next;
          });
        } else {
          const name = await api.stopProcess(process.pid);
          flash(`${name} · PID ${process.pid} — ${t.stopped}`);
        }
      } catch (e) {
        flash(String(e));
      } finally {
        setStopping((prev) => {
          const next = new Set(prev);
          next.delete(process.pid);
          return next;
        });
        await refreshProcesses();
      }
    },
    [flash, t, refreshProcesses],
  );

  const stopContainer = useCallback(
    async (container: Container) => {
      setStoppingContainers((prev) => new Set(prev).add(container.id));
      try {
        const name = await api.stopContainer(container.id);
        flash(`${name} — ${t.stopped}`);
      } catch (e) {
        flash(String(e));
      } finally {
        setStoppingContainers((prev) => {
          const next = new Set(prev);
          next.delete(container.id);
          return next;
        });
        await refreshProcesses();
      }
    },
    [flash, t, refreshProcesses],
  );

  // --- updates ----------------------------------------------------------------
  /**
   * Looks for a newer version. `quiet` is the check at start: a failure there
   * (offline, GitHub down) stays in the Settings card instead of interrupting,
   * and a new version is announced once.
   */
  const checkUpdate = useCallback(
    async (quiet = false) => {
      if (!(await api.updaterConfigured())) {
        setUpdate({ phase: "off" });
        return;
      }
      setUpdate({ phase: "checking" });
      try {
        const info = await api.checkUpdate();
        if (!info) {
          setUpdate({ phase: "none" });
          return;
        }
        setUpdate({ phase: "available", info });
        if (quiet) notify("info", `${t.updNotice} v${info.version}`, t.updNoticeBody);
      } catch (e) {
        setUpdate({ phase: "error", error: String(e) });
      }
    },
    [notify, t],
  );

  const installUpdate = useCallback(async () => {
    setUpdate((u) => ({ ...u, phase: "downloading", done: 0, total: 0 }));
    try {
      await api.installUpdate((done, total) =>
        setUpdate((u) => ({ ...u, phase: done >= total && total > 0 ? "installing" : "downloading", done, total })),
      );
      // The browser build ends up here; the real one is replaced before it does.
      setUpdate((u) => ({ ...u, phase: "installing" }));
    } catch (e) {
      setUpdate((u) => ({ ...u, phase: "error", error: String(e) }));
    }
  }, []);

  // Once per session, when the settings say so.
  useEffect(() => {
    if (!settings || updateChecked.current) return;
    updateChecked.current = true;
    if (settings.toggles.updateCheck) void checkUpdate(true);
  }, [settings, checkUpdate]);

  // --- containers -------------------------------------------------------------
  const refreshBoxes = useCallback(async () => {
    setBoxes(await api.allContainers().catch(() => []));
  }, []);

  // Once at start, so the sidebar can flag a failing container before the view
  // is ever opened.
  useEffect(() => {
    void refreshBoxes();
  }, [refreshBoxes]);

  /** Polled while the view is open: a crash loop changes state every few seconds. */
  useEffect(() => {
    if (view !== "containers") return;
    let alive = true;
    const tick = async () => {
      const found = await api.allContainers().catch(() => null);
      if (alive && found) setBoxes(found);
    };
    void tick();
    const id = window.setInterval(tick, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [view]);

  /**
   * One action on one container or a whole stack. A removal is never run from
   * here directly: it is asked first, through `askRemove`.
   */
  const boxAct = useCallback(
    async (ids: string[], action: ContainerAction) => {
      setBoxBusy((prev) => new Set([...prev, ...ids]));
      try {
        await api.containerAction(ids, action);
      } catch (e) {
        flash(String(e));
      } finally {
        setBoxBusy((prev) => {
          const next = new Set(prev);
          ids.forEach((id) => next.delete(id));
          return next;
        });
        await refreshBoxes();
      }
    },
    [flash, refreshBoxes],
  );

  const askRemove = useCallback((ids: string[], label: string) => setBoxRemove({ ids, label }), []);
  const cancelRemove = useCallback(() => setBoxRemove(null), []);
  const confirmRemove = useCallback(async () => {
    const ask = boxRemove;
    setBoxRemove(null);
    if (ask) await boxAct(ask.ids, "remove");
  }, [boxRemove, boxAct]);

  /** Opens a log tail, or closes it when it is open. */
  const toggleBoxLogs = useCallback(
    async (id: string) => {
      if (id in boxLogs) {
        setBoxLogs((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        return;
      }
      setBoxLogs((prev) => ({ ...prev, [id]: null }));
      const text = await api.containerLogs(id).catch((e) => String(e));
      setBoxLogs((prev) => (id in prev ? { ...prev, [id]: text } : prev));
    },
    [boxLogs],
  );

  const reloadBoxLogs = useCallback(async (id: string) => {
    setBoxLogs((prev) => ({ ...prev, [id]: null }));
    const text = await api.containerLogs(id).catch((e) => String(e));
    setBoxLogs((prev) => (id in prev ? { ...prev, [id]: text } : prev));
  }, []);

  // --- Docker disk ------------------------------------------------------------
  const openDockerTask = useCallback((mode: DockerTask["mode"]) => {
    setDockerTask({ mode, phase: "ask" });
  }, []);

  /** Closing is refused while the work runs: there is nothing to cancel it with. */
  const closeDockerTask = useCallback(() => {
    setDockerTask((task) => (task?.phase === "busy" ? task : null));
  }, []);

  const togglePruneTarget = useCallback((target: PruneTarget) => {
    setPruneTargets((prev) => {
      const next = new Set(prev);
      if (next.has(target)) next.delete(target);
      else next.add(target);
      return next;
    });
  }, []);

  const runPrune = useCallback(async () => {
    setDockerTask({ mode: "prune", phase: "busy" });
    try {
      const report = await api.dockerPrune([...pruneTargets]);
      setDockerTask({ mode: "prune", phase: "done", prune: report });
    } catch (e) {
      setDockerTask({ mode: "prune", phase: "done", error: String(e) });
    }
    await refreshDocker();
  }, [pruneTargets, refreshDocker]);

  const runCompact = useCallback(async () => {
    setDockerTask({ mode: "compact", phase: "busy", step: "trim" });
    const stop = await api.onDockerCompact((step) =>
      setDockerTask((task) => (task?.phase === "busy" ? { ...task, step } : task)),
    );
    try {
      const report = await api.dockerCompact();
      setDockerTask({ mode: "compact", phase: "done", compact: report });
    } catch (e) {
      setDockerTask({ mode: "compact", phase: "done", error: String(e) });
    } finally {
      stop();
    }
    await refreshDocker();
  }, [refreshDocker]);

  // --- GitHub ---------------------------------------------------------------
  /**
   * Asks GitHub about every project that has a remote.
   *
   * Requests are conditional in the backend, so refreshing costs almost
   * nothing against the hourly allowance - which is why this can be polled
   * while a run is in flight without spending the budget on it.
   */
  const refreshCi = useCallback(
    async (quiet = false) => {
      if (!quiet) setCiBusy(true);
      try {
        const rows = await api.githubCi();

        // A run that was going and is now finished is worth saying out loud;
        // one that was already finished when first seen is not news.
        for (const row of rows) {
          for (const run of row.runs) {
            const before = runStates.current.get(run.id);
            runStates.current.set(run.id, run.status);
            if (!before || before === "completed" || run.status !== "completed") continue;

            const failed = run.conclusion !== "success" && run.conclusion !== "skipped";
            notify(
              failed ? "error" : "success",
              `${failed ? t.runFailedNote : t.runDoneNote}: ${row.project}`,
              `${run.name} · ${run.branch} · ${run.conclusion}`,
              true,
            );
          }
        }
        setCi(rows);
      } catch (e) {
        if (!quiet) flash(String(e));
      } finally {
        if (!quiet) setCiBusy(false);
      }
    },
    [flash, notify, t],
  );

  /** The state of the tooling, asked once and re-asked with the list. */
  const refreshGithub = useCallback(async () => {
    try {
      setGithub(await api.githubStatus());
    } catch (e) {
      flash(String(e));
    }
  }, [flash]);

  useEffect(() => {
    if (view !== "actions") return;
    void refreshGithub();
    if (ci === null) void refreshCi();
  }, [view, ci, refreshCi, refreshGithub]);

  /**
   * While something is actually running, and only while the view is on screen,
   * the list keeps itself current. Nothing is polled when everything has
   * finished: the answer would not change.
   */
  const anyRunning = useMemo(
    () => (ci ?? []).some((row) => row.runs.some((run) => run.status !== "completed")),
    [ci],
  );

  useEffect(() => {
    if (view !== "actions" || !anyRunning) return;
    const id = window.setInterval(() => void refreshCi(true), 20_000);
    return () => window.clearInterval(id);
  }, [view, anyRunning, refreshCi]);

  /**
   * Pull requests are a search, and search has an allowance of its own - a
   * thirtieth of the ordinary one - so this is only asked for when the list
   * is actually looked at.
   */
  const refreshPulls = useCallback(async () => {
    try {
      setPulls(await api.githubPulls());
    } catch (e) {
      flash(String(e));
    }
  }, [flash]);

  useEffect(() => {
    if (view !== "actions" || actionsFilter !== "pulls" || pulls !== null) return;
    void refreshPulls();
  }, [view, actionsFilter, pulls, refreshPulls]);

  /**
   * Asks GitHub to run a failed run again, or to stop one that is going.
   *
   * The answer is a sentence, not a state: what actually happened shows up in
   * the list on the next refresh, which is why one is asked for straight
   * after. Runs being acted on are tracked so a button cannot be pressed twice
   * while the first press is still in the air.
   */
  const runAction = useCallback(
    async (projectId: string, runId: number, action: "rerun" | "cancel") => {
      setRunBusy((prev) => new Set(prev).add(runId));
      try {
        const what = await api.githubRunAction(projectId, runId, action);
        notify("success", t.runQueuedNote, what);
        await refreshCi(true);
      } catch (e) {
        notify("error", String(e));
      } finally {
        setRunBusy((prev) => {
          const next = new Set(prev);
          next.delete(runId);
          return next;
        });
      }
    },
    [notify, refreshCi, t],
  );

  /**
   * Which versions of the open project GitHub already has a release for.
   * Asked for the project on screen only - a list of releases is of no use
   * for a project nobody is looking at.
   */
  const refreshReleases = useCallback(
    async (projectId: string) => {
      try {
        const rows = await api.githubReleases(projectId);
        setReleases((prev) => ({ ...prev, [projectId]: rows }));
      } catch {
        // A repository that has no releases, or that the token cannot see
        // that far into, is not worth a notice on a card nobody asked for.
      }
    },
    [],
  );

  /**
   * Writes a changelog section to GitHub as a draft release and opens it.
   *
   * Deliberately a draft: this app can prepare a release, but publishing one
   * is an announcement, and announcements stay the user's to make.
   */
  const draftRelease = useCallback(
    async (projectId: string, version: string) => {
      setReleaseBusy(version);
      try {
        const url = await api.githubDraftRelease(projectId, version);
        notify("success", t.relDone, url);
        await refreshReleases(projectId);
      } catch (e) {
        notify("error", String(e));
      } finally {
        setReleaseBusy("");
      }
    },
    [notify, refreshReleases, t],
  );

  /**
   * Reads the tail of a failed run's log into a panel.
   *
   * Only the failed jobs, and only the end of them: a whole CI log is
   * megabytes of things that went right, and what went wrong is at the bottom.
   */
  const openRunLog = useCallback(
    async (projectId: string, run: WorkflowRun) => {
      setLogRun({ projectId, run });
      setRunLog(null);
      logWanted.current = run.id;
      try {
        const text = await api.githubRunLog(projectId, run.id);
        if (logWanted.current === run.id) setRunLog(text);
      } catch (e) {
        if (logWanted.current !== run.id) return;
        setRunLog(String(e));
      }
    },
    [],
  );

  const closeRunLog = useCallback(() => {
    logWanted.current = 0;
    setLogRun(null);
    setRunLog(null);
  }, []);

  /**
   * Puts the failure on the clipboard as something worth pasting: which
   * project, which run, which branch, and the log - the message somebody
   * would type anyway before asking for help with it.
   */
  const copyRunPrompt = useCallback(async () => {
    if (!logRun || runLog === null) return;
    const { run, projectId } = logRun;
    const project = projects.find((p) => p.id === projectId);

    const text = [
      `${project?.name ?? ""} · ${run.name} #${run.number} · ${run.branch} · ${run.sha}: ${t.runPromptIntro}`,
      "",
      t.runPromptLog,
      "",
      "```",
      runLog,
      "```",
    ].join("\n");

    try {
      await navigator.clipboard.writeText(text);
      flash(t.runCopied);
    } catch {
      notify("error", t.runCopyFailed);
    }
  }, [logRun, runLog, projects, flash, notify, t]);

  /**
   * The repository's own facts, for the project on screen. Several small
   * questions, three of which the token may not be allowed to ask - so a
   * failure here is recorded on the card rather than shouted about.
   */
  const refreshRepoInfo = useCallback(async (projectId: string) => {
    try {
      const info = await api.githubRepo(projectId);
      setRepoInfo((prev) => ({ ...prev, [projectId]: info }));
    } catch (e) {
      setRepoInfo((prev) => ({
        ...prev,
        [projectId]: { ...EMPTY_REPO, error: String(e) },
      }));
    }
  }, []);

  /**
   * Puts a pull request on the board as a note.
   *
   * The board is where things that need doing already live, and a review
   * waiting on you is one of those. Only for a repository that has a project
   * here - a note has to belong to something.
   */
  const noteFromPull = useCallback(
    (pull: PullRequest) => {
      if (!pull.projectId) {
        notify("warn", t.pullNoteNoProject, pull.repo);
        return;
      }
      const z = notes.reduce((a, n) => Math.max(a, n.z), 0) + 1;
      commitNotes(
        [
          ...notes,
          {
            id: newId("n"),
            x: 40 + (notes.length % 6) * 40,
            y: 40 + (notes.length % 4) * 36,
            project: pull.projectId,
            text: `#${pull.number} ${pull.title}\n${pull.url}`,
            due: "",
            color: "accent" as NoteColor,
            z,
          },
        ],
        true,
      );
      flash(t.pullNoteDone);
    },
    [notes, commitNotes, flash, notify, t],
  );

  /** What GitHub last said about one project. */
  const ciFor = useCallback(
    (projectId: string) => (ci ?? []).find((row) => row.projectId === projectId),
    [ci],
  );

  /**
   * The build state is wanted in the lists as much as in the Actions view, so
   * it is fetched once the projects are known rather than when that view is
   * opened - quietly, and only when the setting allows it.
   */
  const ciAsked = useRef(false);
  useEffect(() => {
    if (ciAsked.current || projects.length === 0) return;
    if (!(settings?.toggles.github ?? true)) return;
    ciAsked.current = true;
    void (async () => {
      const status = await api.githubStatus().catch(() => null);
      setGithub(status);
      if (status?.authenticated) void refreshCi(true);
    })();
  }, [projects.length, settings?.toggles.github, refreshCi]);

  /**
   * Puts the scope-widening command on the clipboard, and opens a terminal to
   * paste it into. The command is interactive - it opens a browser and waits -
   * so it belongs in a terminal rather than in this app's runner, and the
   * token it refreshes stays with gh either way.
   */
  const copyGithubFix = useCallback(async () => {
    const command = github?.fixCommand;
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      flash(t.ghCmdCopied);
    } catch {
      notify("error", t.runCopyFailed);
    }
  }, [github, flash, notify, t]);

  const openHomeTerminal = useCallback(async () => {
    const anywhere = projects[0]?.path ?? "";
    if (!anywhere) return;
    try {
      await api.openTerminal(anywhere);
    } catch (e) {
      flash(String(e));
    }
  }, [projects, flash]);

  /** Ends the app, whatever the close button is set to do. */
  const quitApp = useCallback(async () => {
    await api.quitApp();
  }, []);

  /** Opens a run's page. The backend resolves the address from the project. */
  const openRun = useCallback(
    async (projectId: string, runId: number) => {
      try {
        await api.githubOpenRun(projectId, runId);
      } catch (e) {
        flash(String(e));
      }
    },
    [flash],
  );

  // --- Claude Code history --------------------------------------------------
  /**
   * Reads the session logs. Costly the first time - the files run to tens of
   * megabytes - and cheap afterwards, because the backend only reads what has
   * been appended since. Hence a view that loads once and a button to re-read,
   * rather than a poll.
   */
  const refreshClaude = useCallback(async () => {
    setClaudeBusy(true);
    try {
      setClaude(await api.claudeStats());
    } catch (e) {
      flash(String(e));
    } finally {
      setClaudeBusy(false);
    }
  }, [flash]);

  useEffect(() => {
    if (view !== "claude" || claude !== null) return;
    void refreshClaude();
  }, [view, claude, refreshClaude]);

  /** Opens one session's conversation; the list stays where it was behind it. */
  const openClaudeSession = useCallback(
    async (id: string) => {
      setClaudeOpen(id);
      setClaudeTurns(null);
      claudeWanted.current = id;
      try {
        const turns = await api.claudeSession(id);
        // A long file can still be being read when the user goes back, or
        // opens another session; only the one still wanted is shown.
        if (claudeWanted.current === id) setClaudeTurns(turns);
      } catch (e) {
        if (claudeWanted.current !== id) return;
        flash(String(e));
        setClaudeOpen("");
      }
    },
    [flash],
  );

  const closeClaudeSession = useCallback(() => {
    claudeWanted.current = "";
    setClaudeOpen("");
    setClaudeTurns(null);
  }, []);

  /** Drops one run's output, and moves off its tab if it was the open one. */
  const closeLog = useCallback((key: string) => {
    setLogs((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setLogTab((current) => (current === key ? "" : current));
  }, []);

  /** Empties the open stream, leaving the tab in place while it still runs. */
  const clearLog = useCallback(() => {
    setLogs((prev) => (logTab && prev[logTab] ? { ...prev, [logTab]: [] } : {}));
  }, [logTab]);

  /** Starts a command for real, optionally moved to another port. */
  const startCommand = useCallback(
    async (project: Project, command: CommandDef, port?: number) => {
      const key = cmdKey(project.id, command);
      try {
        await api.runCommand(project.id, command.cmd, command.cwd, port);
        setRunning((prev) => new Set(prev).add(key));
        setLogTab(key);
      } catch (e) {
        flash(`${t.cmdFailed}: ${e}`);
      }
    },
    [flash, t],
  );

  const stopCommand = useCallback(
    async (project: Project, command: CommandDef) => {
      const key = cmdKey(project.id, command);
      try {
        await api.stopCommand(project.id, command.cmd, command.cwd);
        setRunning((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      } catch (e) {
        flash(`${t.cmdFailed}: ${e}`);
      }
    },
    [flash, t],
  );

  /**
   * Starting asks first whether the port is free. Half a dozen projects on one
   * machine all default to 3000 or 5173, and the alternative is a dev server
   * that dies with EADDRINUSE several seconds after it looked like it started.
   */
  const toggleCommand = useCallback(
    async (project: Project, command: CommandDef) => {
      const key = cmdKey(project.id, command);
      if (running.has(key)) {
        await stopCommand(project, command);
        return;
      }

      // A failed check used to be swallowed and the command started anyway,
      // which looks exactly like the feature not existing: no dialog, then the
      // command dies on a port it was never asked about. Say so instead.
      const conflict = await api
        .checkPort(project.id, command.cmd, command.cwd)
        .catch((e) => {
          flash(`${t.portCheckFailed}: ${e}`);
          return null;
        });

      if (conflict?.taken) {
        // The decision is the user's; the dialog carries what is known about
        // who holds the port and what can be done about it.
        setPortAsk({ project, command, conflict });
        return;
      }
      await startCommand(project, command);
    },
    [running, startCommand, stopCommand, flash, t],
  );

  /**
   * Frees the port and starts the waiting command.
   *
   * A command this app started is stopped through the runner that owns it. A
   * process it did not start is ended by the backend, which resolves the holder
   * itself and refuses system processes — only the port number is sent.
   */
  const resolvePortAndStart = useCallback(async () => {
    const ask = portAsk;
    if (!ask) return;
    setPortAsk(null);

    const { holder, port } = ask.conflict;
    if (holder) {
      const [, cwd = "", cmd = ""] = holder.key.split("|");
      try {
        await api.stopCommand(holder.projectId, cmd, cwd);
        setRunning((prev) => {
          const next = new Set(prev);
          next.delete(holder.key);
          return next;
        });
      } catch (e) {
        flash(`${t.cmdFailed}: ${e}`);
        return;
      }
      // A socket is not released the instant the process is asked to stop.
      await new Promise((r) => setTimeout(r, 400));
    } else {
      try {
        const name = await api.freePort(port);
        flash(`${name} — ${t.portFreed} :${port}`);
      } catch (e) {
        flash(String(e));
        return;
      }
    }
    await startCommand(ask.project, ask.command);
  }, [portAsk, startCommand, flash, t]);

  const startAnyway = useCallback(async () => {
    const ask = portAsk;
    if (!ask) return;
    setPortAsk(null);
    await startCommand(ask.project, ask.command);
  }, [portAsk, startCommand]);

  /**
   * Runs the command on the free port next door instead, leaving whatever holds
   * the wanted one alone. Usually the answer nobody has to think about.
   */
  const startOnFreePort = useCallback(async () => {
    const ask = portAsk;
    if (!ask?.conflict.suggestedPort) return;
    setPortAsk(null);
    await startCommand(ask.project, ask.command, ask.conflict.suggestedPort);
    flash(`${ask.command.name} → :${ask.conflict.suggestedPort}`);
  }, [portAsk, startCommand, flash]);

  // --- git sync -------------------------------------------------------------
  /** Pulls the backend's refreshed copy of the projects into the UI. */
  const reloadProjects = useCallback(async () => {
    setProjects(await api.cachedProjects());
  }, []);

  const checkRemoteFor = useCallback(
    async (projectId: string) => {
      setSyncBusy(true);
      try {
        const status = await api.gitFetch(projectId);
        setSync(status);
        await reloadProjects();
        if (status.error) notify("warn", t.syncFetchFailed, status.error);
      } catch (e) {
        notify("error", t.syncFetchFailed, String(e));
      } finally {
        setSyncBusy(false);
      }
    },
    [notify, reloadProjects, t],
  );

  /**
   * Reads the state from disk, opens the dialog on it, and only then goes to
   * the remote - and only when what it read is stale.
   *
   * `behind` is counted against a ref that moves on a fetch and at no other
   * time, so a number from last month is not an answer to "am I behind". One
   * from today is, and re-fetching it would be a round trip nobody asked for.
   */
  const openSync = useCallback(
    async (project: Project) => {
      setSyncFor(project.id);
      setSyncReport(null);
      setSync(null);

      const status = await api.gitSyncStatus(project.id);
      setSync(status);

      const stale = status.fetchDays === null || status.fetchDays >= 1;
      const worth = status.state !== "not-a-repo" && status.state !== "no-remote";
      if (stale && worth) await checkRemoteFor(project.id);
    },
    [checkRemoteFor],
  );

  const closeSync = useCallback(() => {
    setSyncFor("");
    setSync(null);
    setSyncReport(null);
  }, []);

  const checkRemote = useCallback(async () => {
    if (syncFor) await checkRemoteFor(syncFor);
  }, [syncFor, checkRemoteFor]);

  /**
   * Fetches every project that has a remote.
   *
   * This is what makes the badge in the list worth anything: without it a
   * project is only as behind as it was the last time somebody happened to
   * fetch it by hand, which for most of them is the day they were cloned.
   */
  const checkAllRemotes = useCallback(async () => {
    setSyncBusy(true);
    try {
      const all = await api.gitFetchAll();
      await reloadProjects();

      const behind = all.filter((s) => s.behind > 0);
      const failed = all.filter((s) => s.error);
      if (behind.length === 0) {
        notify(
          "success",
          t.syncAllCurrent,
          failed.length ? `${failed.length} · ${t.syncFetchFailed}` : undefined,
        );
      } else {
        // Naming them is the point: the summary is what sends the user to the
        // project that has moved, rather than to a number.
        notify(
          "warn",
          `${behind.length} ${t.syncBehindSummary}`,
          behind
            .slice(0, 6)
            .map((s) => `${s.project} ↓${s.behind}`)
            .join(" · "),
          true,
        );
      }
    } catch (e) {
      notify("error", t.syncFetchFailed, String(e));
    } finally {
      setSyncBusy(false);
      setSyncNote("");
    }
  }, [notify, reloadProjects, t]);

  /** What to say about a finished attempt, by outcome. */
  const reportNotice = useCallback(
    (report: RebaseReport) => {
      switch (report.outcome) {
        case "up-to-date":
          return notify("info", t.syncUpToDate);
        case "fast-forward":
          return notify("success", t.syncFfDone, report.status.branch, true);
        case "rebased":
          return notify("success", t.syncRebasedDone, report.status.branch, true);
        case "conflict":
          return notify("warn", t.syncConflictNote, report.conflicts.join(", "), true);
        case "stash-conflict":
          return notify("warn", t.syncStashConflictB, report.conflicts.join(", "), true);
        case "aborted":
          return notify("info", t.syncAbortedNote);
        default:
          return notify("error", t.syncFailedNote, report.output);
      }
    },
    [notify, t],
  );

  const runRebase = useCallback(
    async (attempt: (id: string) => Promise<RebaseReport>) => {
      if (!syncFor) return;
      setSyncBusy(true);
      try {
        const report = await attempt(syncFor);
        setSyncReport(report);
        setSync(report.status);
        await reloadProjects();
        reportNotice(report);
      } catch (e) {
        notify("error", t.syncFailedNote, String(e));
      } finally {
        setSyncBusy(false);
      }
    },
    [syncFor, notify, reloadProjects, reportNotice, t],
  );

  const rebaseProject = useCallback(() => runRebase(api.gitRebase), [runRebase]);
  const abortRebase = useCallback(() => runRebase(api.gitRebaseAbort), [runRebase]);

  useEffect(() => {
    checkAllRef.current = checkAllRemotes;
  }, [checkAllRemotes]);

  // --- goals --------------------------------------------------------------
  const addGoal = useCallback(
    (project: string, title: string) => {
      if (!title.trim()) return;
      commitGoals([
        ...goals,
        { id: newId("g"), project, title: title.trim(), sub: "", features: [] },
      ]);
    },
    [goals, commitGoals],
  );

  const removeGoal = useCallback(
    (id: string) => commitGoals(goals.filter((g) => g.id !== id)),
    [goals, commitGoals],
  );

  const addFeature = useCallback(
    (goalId: string, title: string) => {
      if (!title.trim()) return;
      const feature: Feature = { id: newId("f"), title: title.trim(), done: false, est: "" };
      commitGoals(
        goals.map((g) => (g.id === goalId ? { ...g, features: [...g.features, feature] } : g)),
      );
    },
    [goals, commitGoals],
  );

  const toggleFeature = useCallback(
    (goalId: string, featureId: string) => {
      commitGoals(
        goals.map((g) =>
          g.id === goalId
            ? {
                ...g,
                features: g.features.map((f) =>
                  f.id === featureId ? { ...f, done: !f.done } : f,
                ),
              }
            : g,
        ),
      );
    },
    [goals, commitGoals],
  );

  const removeFeature = useCallback(
    (goalId: string, featureId: string) => {
      commitGoals(
        goals.map((g) =>
          g.id === goalId ? { ...g, features: g.features.filter((f) => f.id !== featureId) } : g,
        ),
      );
    },
    [goals, commitGoals],
  );

  // --- notes --------------------------------------------------------------
  const addNote = useCallback(
    (project: string) => {
      const z = notes.reduce((a, n) => Math.max(a, n.z), 0) + 1;
      commitNotes(
        [
          ...notes,
          {
            id: newId("n"),
            x: 40 + (notes.length % 6) * 40,
            y: 40 + (notes.length % 4) * 36,
            project,
            text: "",
            due: "",
            color: "paper" as NoteColor,
            z,
          },
        ],
        true,
      );
    },
    [notes, commitNotes],
  );

  const patchNote = useCallback(
    (id: string, partial: Partial<Note>, immediate = false) => {
      commitNotes(
        notes.map((n) => (n.id === id ? { ...n, ...partial } : n)),
        immediate,
      );
    },
    [notes, commitNotes],
  );

  const removeNote = useCallback(
    (id: string) => commitNotes(notes.filter((n) => n.id !== id), true),
    [notes, commitNotes],
  );

  const raiseNote = useCallback(
    (id: string) => {
      const z = notes.reduce((a, n) => Math.max(a, n.z), 0) + 1;
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, z } : n)));
    },
    [notes],
  );

  return {
    // data
    settings,
    projects,
    goals,
    notes,
    current,
    // docker and toolchains
    docker,
    refreshDocker,
    containers,
    requirements,
    refreshProjectEnv,
    installing,
    installTool,
    // i18n / theme
    t,
    lang,
    theme,
    resolvedTheme,
    // view
    view,
    setView,
    selId,
    openProject,
    navOpen,
    toggleNav,
    favourites,
    toggleFavourite,
    favouritesOnly,
    toggleFavouritesOnly,
    setOsNotifications,
    isCollapsed,
    toggleGroup,
    openTag,
    maxed,
    toggleMax,
    // list controls
    q,
    setQ,
    stack,
    setStack,
    sort,
    setSort,
    // cleaner
    cat,
    setCat,
    onlyOld,
    setOnlyOld,
    onlyBig,
    setOnlyBig,
    allCleanRows,
    pickedSet,
    toggleClean,
    setCleanSelection,
    selectedRows,
    selectedBytes,
    confirmOpen,
    setConfirmOpen,
    cleanProgress,
    doClean,
    ruleDraft,
    setRuleDraft,
    // goals
    goalSel,
    setGoalSel,
    goalsFor,
    goalRatio,
    addGoal,
    removeGoal,
    addFeature,
    toggleFeature,
    removeFeature,
    // board
    boardFilter,
    setBoardFilter,
    addNote,
    patchNote,
    removeNote,
    raiseNote,
    // commands
    cmdSel,
    setCmdSel,
    running,
    toggleCommand,
    cmdFavourites,
    toggleCmdFavourite,
    logs,
    logTab,
    setLogTab,
    closeLog,
    processes,
    visibleProcesses,
    procFilter,
    setProcFilter,
    procPorts,
    setProcPorts,
    refreshProcesses,
    stopProcess,
    stopping,
    visibleContainers,
    update,
    checkUpdate,
    installUpdate,
    boxes,
    boxFilter,
    setBoxFilter,
    boxBusy,
    boxAct,
    boxLogs,
    toggleBoxLogs,
    reloadBoxLogs,
    boxRemove,
    askRemove,
    cancelRemove,
    confirmRemove,
    refreshBoxes,
    stopContainer,
    stoppingContainers,
    dockerTask,
    openDockerTask,
    closeDockerTask,
    pruneTargets,
    togglePruneTarget,
    runPrune,
    runCompact,
    portAsk,
    dismissPortAsk: () => setPortAsk(null),
    // GitHub
    github,
    ci,
    ciBusy,
    ciFor,
    anyRunning,
    actionsFilter,
    setActionsFilter,
    actionsSort,
    setActionsSort,
    actionsWhen,
    setActionsWhen,
    pulls,
    refreshPulls,
    noteFromPull,
    runAction,
    runBusy,
    logRun,
    runLog,
    openRunLog,
    closeRunLog,
    copyRunPrompt,
    repoInfo,
    refreshRepoInfo,
    releases,
    releaseBusy,
    refreshReleases,
    draftRelease,
    refreshCi,
    openRun,
    quitApp,
    refreshGithub,
    copyGithubFix,
    openHomeTerminal,
    // Claude Code history
    claude,
    claudeBusy,
    claudeSel,
    setClaudeSel,
    claudeQuery,
    setClaudeQuery,
    claudeOpen,
    claudeTurns,
    openClaudeSession,
    closeClaudeSession,
    refreshClaude,
    // git sync
    syncFor,
    sync,
    syncReport,
    syncBusy,
    syncNote,
    openSync,
    closeSync,
    checkRemote,
    checkAllRemotes,
    rebaseProject,
    abortRebase,
    resolvePortAndStart,
    startAnyway,
    startOnFreePort,
    clearLog,
    // chrome
    notices,
    notify,
    dismissNotice,
    flash,
    scanning,
    scanNote,
    scanRot,
    elapsedMs,
    rss,
    rescan,
    patchSettings,
  };
}

export type App = ReturnType<typeof useApp>;
