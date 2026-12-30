// Mirrors src-tauri/src/model.rs and src-tauri/src/store.rs.

export type View =
  | "projects"
  | "detail"
  | "clean"
  | "goals"
  | "board"
  | "cmd"
  | "procs"
  | "containers"
  | "claude"
  | "actions"
  | "set";
export type Lang = "hu" | "en";
export type Theme = "auto" | "light" | "dark";
export type NoteColor = "paper" | "accent" | "ink";
/** Which window edge stays put while the window is resized per view. */
export type Anchor = "left" | "right";

export interface LangShare {
  name: string;
  pct: number;
}

export interface Commit {
  sha: string;
  msg: string;
  days: number;
  date: string;
  /** Who wrote it; empty on a project cached before this was recorded. */
  author: string;
}

export interface Release {
  ver: string;
  date: string;
  notes: string[];
}

/** One version section of a CHANGELOG.md; `body` is still markdown. */
export interface ChangeEntry {
  ver: string;
  date: string;
  body: string;
}

export interface GitInfo {
  isRepo: boolean;
  branch: string;
  dirty: number;
  ahead: number;
  behind: number;
  /** Days since the last commit; -1 when the repo has no commits. */
  days: number;
  tag: string;
  tags: string[];
  commits: Commit[];
  releases: Release[];
  firstCommit: string;
  lastCommit: string;
  /**
   * The remote as a browsable page, e.g. `https://github.com/owner/repo`.
   * Empty when there is no remote, or none with a web page.
   */
  remote: string;
  /**
   * Days since the last fetch; null when the repo has never been fetched, and
   * on a project cached before this was recorded. `behind` is only as fresh as
   * this, because the ref it is counted against moves on a fetch and at no
   * other time.
   */
  fetchDays: number | null;
}

/** Where a checkout stands against the branch it tracks. */
export interface SyncStatus {
  projectId: string;
  project: string;
  /**
   * The whole situation in one word. `ok` is level with the remote; `behind`
   * means somebody else has pushed; `diverged` means both sides have moved,
   * which is the case a rebase is for.
   */
  state:
    | "ok"
    | "behind"
    | "ahead"
    | "diverged"
    | "detached"
    | "no-upstream"
    | "no-remote"
    | "not-a-repo"
    | "unborn"
    | "rebasing"
    | "merging"
    | "busy";
  branch: string;
  /** `origin/main`, or empty when the branch tracks nothing. */
  upstream: string;
  ahead: number;
  behind: number;
  /** Uncommitted changes; a rebase has to move these aside first. */
  dirty: number;
  /** Commits the remote has and this checkout does not. */
  incoming: Commit[];
  /** Local commits a rebase would replay on top of them. */
  outgoing: Commit[];
  /** Everyone who wrote the incoming commits, most recent first. */
  authors: string[];
  fetchDays: number | null;
  /** Files git reports as conflicted; only after a rebase has stopped. */
  conflicts: string[];
  /** Why the last remote check failed; empty when it did not. */
  error: string;
}

export interface RebaseReport {
  outcome:
    | "up-to-date"
    | "fast-forward"
    | "rebased"
    | "conflict"
    | "aborted"
    | "stash-conflict"
    | "failed";
  /** Git's own output, kept whole: when a rebase stops, that is the instruction. */
  output: string;
  conflicts: string[];
  status: SyncStatus;
}

export interface CleanTarget {
  key: string;
  /** Identity of the owning project; two projects can share a name. */
  projectId: string;
  project: string;
  /** Package this directory belongs to; empty for a single-package project. */
  part: string;
  cat: string;
  path: string;
  bytes: number;
  ageDays: number;
}

export interface CommandDef {
  kind: "npm" | "cargo" | "docker" | "make" | "py";
  name: string;
  cmd: string;
  /** Directory to run in, relative to the project root; empty means the root. */
  cwd: string;
  /** Display label of the part this command belongs to. */
  part: string;
  /** Manifest the command was read out of; the commands list groups by this. */
  source: string;
  /** A headline operation: starts, builds or checks the project. */
  primary: boolean;
}

/** One package inside a project. More than one part means a monorepo. */
export interface ProjectPart {
  name: string;
  rel: string;
  path: string;
  stack: string;
  manifests: string[];
  sizeBytes: number;
  reclaimBytes: number;
  sourceBytes: number;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  stack: string;
  langs: LangShare[];
  files: number;
  loc: number;
  sizeBytes: number;
  reclaimBytes: number;
  version: string;
  /** One-line summary for the lists. */
  desc: string;
  /** The whole README, still markdown; empty when there is none. */
  readme: string;
  /** CHANGELOG.md split into version sections, newest first. */
  changelog: ChangeEntry[];
  manifests: string[];
  /** Always at least one entry. */
  parts: ProjectPart[];
  commands: CommandDef[];
  /** Workflow names read from `.github/workflows`; known without a network. */
  workflows: string[];
  cleanTargets: CleanTarget[];
  git: GitInfo;
  scannedAt: number;
}

export interface ScanProgress {
  done: number;
  total: number;
  current: string;
}

export interface ScanResult {
  projects: Project[];
  elapsedMs: number;
  roots: string[];
}

export interface LogLine {
  key: string;
  project: string;
  cmd: string;
  text: string;
  stream: "cmd" | "out" | "err" | "exit";
  time: string;
}

export interface CleanProgress {
  phase: "delete" | "rescan" | "done";
  done: number;
  total: number;
  current: string;
  freedBytes: number;
  /** Bytes the whole run expects to free, so the bar can move within one
   *  large directory rather than only between directories. */
  totalBytes: number;
}

export interface DeleteReport {
  freedBytes: number;
  removed: string[];
  errors: string[];
}

/**
 * `installed` and `daemonRunning` are separate: Docker Desktop present but shut
 * down is an ordinary state with an obvious remedy, and collapsing it into
 * "unavailable" would hide that.
 */
export interface DockerStatus {
  installed: boolean;
  cliVersion: string;
  daemonRunning: boolean;
  serverVersion: string;
  containersRunning: number;
  containersTotal: number;
  images: number;
  /** What each kind would give back to a prune, as `docker system df` puts it. */
  imagesBytes: number;
  buildCacheBytes: number;
  volumesBytes: number;
  containersBytes: number;
  /** Everything Docker is holding, reclaimable or not. */
  usedBytes: number;
  /**
   * Docker Desktop's virtual disk and its size on the host. The file grows and
   * never shrinks on its own, so the gap to `usedBytes` is space only a
   * compaction gives back. Empty and zero where there is no such file.
   */
  diskPath: string;
  diskBytes: number;
  /** Why the daemon could not be reached; empty when it could. */
  error: string;
}

/** What a prune gave back, and what it could not do. */
export interface PruneReport {
  freedBytes: number;
  done: string[];
  errors: string[];
}

/** The disk file before and after a compaction. */
export interface CompactReport {
  beforeBytes: number;
  afterBytes: number;
  /** `fstrim`'s own account of what it released inside the disk. */
  trimmed: string;
  /** Set when Docker Desktop could not be started again afterwards. */
  restartError: string;
}

/** What the Docker dialog can prune; the backend owns what each one runs. */
export type PruneTarget = "containers" | "images" | "images-all" | "cache" | "volumes";

/** The steps of a compaction, in order. */
export type CompactStep = "trim" | "stop" | "detach" | "compact" | "start";

/** One container, and the project it belongs to when it belongs to one. */
export interface Container {
  id: string;
  name: string;
  image: string;
  /** `running`, `exited`, `created`, `paused`, ... */
  state: string;
  /** Human status, e.g. `Up 3 hours (healthy)`. */
  status: string;
  ports: string;
  service: string;
  /** Host ports it publishes. */
  hostPorts: number[];
  /** Seconds since it started; zero when it is not running. */
  runSecs: number;
  /** Seconds since it last stopped; zero while it runs, or if it never has. */
  stoppedSecs: number;
  exitCode: number;
  /** How many times Docker has restarted it; a large number is a crash loop. */
  restartCount: number;
  /** `no`, `always`, `unless-stopped`, `on-failure`. */
  restartPolicy: string;
  /** `healthy`, `unhealthy`, `starting`; empty without a health check. */
  health: string;
  /** The compose stack it was started as part of. */
  stack: string;
  projectId: string;
  project: string;
}

/** What can be done to containers; the backend refuses anything else. */
export type ContainerAction = "start" | "stop" | "restart" | "remove";

/** A command this app started that already holds the port. */
export interface PortUser {
  key: string;
  projectId: string;
  project: string;
  cmd: string;
}

/** A process outside this app that is holding a port. */
export interface PortProcess {
  pid: number;
  name: string;
  exe: string;
  /** False for a system process, which will not be stopped whatever it holds. */
  killable: boolean;
}

/** The answer to "can this command have its port?". */
export interface PortConflict {
  /** 0 when the command serves nothing and no check applies. */
  port: number;
  taken: boolean;
  /** Set when the holder is a command this app started, and can be stopped cleanly. */
  holder: PortUser | null;
  /** Set when the holder is something else, named from the OS process table. */
  process: PortProcess | null;
  /**
   * A free port next door, and the command rewritten to ask for it. Zero and
   * empty when the port is not the command's to choose — a compose stack
   * publishes what its file says.
   */
  suggestedPort: number;
  suggestedCmd: string;
}

/** One running process worth showing next to the projects. */
export interface ProcessInfo {
  pid: number;
  parentPid: number;
  name: string;
  exe: string;
  cmd: string;
  cwd: string;
  memoryBytes: number;
  /** Seconds since the process started. */
  runSecs: number;
  /** TCP ports it is listening on. */
  ports: number[];
  /** The project it is working inside, when it is inside one. */
  projectId: string;
  project: string;
  /** Key of the command this app started; empty when it started elsewhere. */
  commandKey: string;
  /** False for a system process, which will not be stopped. */
  killable: boolean;
}

/** A toolchain a project needs, and whether this machine has it. */
export interface ToolStatus {
  id: string;
  name: string;
  found: boolean;
  version: string;
  path: string;
  /** The manifests in this project that call for it. */
  requiredBy: string[];
  /** Ready-to-run install command, empty when there is no packaged install. */
  install: string;
  docs: string;
}

export interface Toggles {
  scanStart: boolean;
  watchFs: boolean;
  deepGit: boolean;
  /** Fetch every remote after a scan, so `behind` is real. Off by default. */
  fetchOnScan: boolean;
  /** Ask GitHub about build state and deployments for projects with a remote. */
  github: boolean;
  docker: boolean;
  /** Look for a new version once at start. */
  updateCheck: boolean;
}

/** A newer version, as the release's `latest.json` describes it. */
export interface UpdateInfo {
  version: string;
  notes: string;
  date: string;
}

export interface Rule {
  pattern: string;
  scope: string;
}

/** Where the window was and how big it was when the app last closed. */
export interface WindowState {
  x: number | null;
  y: number | null;
  height: number | null;
  maximized: boolean;
  /** View name -> content width (window width minus the sidebar). */
  widths: Record<string, number>;
}

export interface Settings {
  lang: Lang;
  theme: Theme;
  navCollapsed: boolean;
  anchor: Anchor;
  folders: string[];
  toggles: Toggles;
  ageDays: number;
  rules: Rule[];
  /** Project ids the user pinned; shown first in the lists. */
  favourites: string[];
  /** `<project id>|<cwd>|<command>` for each command the user pinned. */
  cmdFavourites: string[];
  /** Show only pinned projects in the lists. */
  favouritesOnly: boolean;
  /** Post desktop notifications as well as the in-app ones. */
  osNotifications: boolean;
  /**
   * Whether closing the window leaves the app running in the notification
   * area. On by default: the scans, the running commands and the log streams
   * are worth keeping alive after the window is shut.
   */
  closeToTray: boolean;
  /** Whether the user has been told that once. */
  trayNoticed: boolean;
  /** Folded group headings, as `<view>:<group key>`. */
  collapsedGroups: string[];
  /**
   * Cleanup target keys last ticked, kept even while a directory is absent.
   * `null` means never chosen, so the cleaner picks by age instead; an empty
   * array means the user deliberately cleared the selection.
   */
  cleanPicked: string[] | null;
  freedBytes: number;
  freedDate: string;
  window: WindowState;
}

export interface Feature {
  id: string;
  title: string;
  done: boolean;
  est: string;
}

export interface Goal {
  id: string;
  /**
   * Project id. Files written before 0.7.2 hold the project *name* here;
   * `bindToProjects` rewrites those once the projects are known.
   */
  project: string;
  title: string;
  sub: string;
  features: Feature[];
}

export interface Note {
  id: string;
  x: number;
  y: number;
  /** Project id; legacy files hold the project name - see `bindToProjects`. */
  project: string;
  text: string;
  /** `YYYY-MM-DD`, or empty for "no deadline". */
  due: string;
  color: NoteColor;
  z: number;
}

/**
 * What one Claude Code session spent. Cached reads and writes are kept apart
 * from plain input because they are priced apart.
 */
export interface ClaudeTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** A model or a tool, and how often a session reached for it. */
export interface ClaudeUse {
  name: string;
  count: number;
}

export interface ClaudeSession {
  id: string;
  title: string;
  /** Empty when the session was held outside a project the app knows about. */
  projectId: string;
  project: string;
  path: string;
  branch: string;
  /** ISO timestamps of the first and the last message. */
  startedAt: string;
  endedAt: string;
  /** User turns plus assistant turns; tool results are not messages. */
  messages: number;
  userMessages: number;
  /** Messages belonging to a subagent rather than to the conversation. */
  sidechains: number;
  toolCalls: number;
  errors: number;
  tokens: ClaudeTokens;
  /** Estimated against published API rates - a subscription is billed by plan. */
  costUsd: number;
  models: ClaudeUse[];
  tools: ClaudeUse[];
  sizeBytes: number;
}

/** `available` is false when Claude Code has never run on this machine. */
export interface ClaudeStats {
  available: boolean;
  root: string;
  sessions: ClaudeSession[];
}

/** One turn of a conversation, trimmed for reading. */
export interface ClaudeMessage {
  role: "user" | "assistant";
  time: string;
  text: string;
  tools: string[];
  thinking: boolean;
  error: boolean;
  sidechain: boolean;
}

/**
 * Whether GitHub can be asked anything from this machine. `available` and
 * `authenticated` are separate: a missing CLI and a logged-out one have
 * different remedies.
 */
export interface GitHubStatus {
  available: boolean;
  authenticated: boolean;
  login: string;
  /** What the token may do, as GitHub reports it. */
  scopes: string[];
  /** The ones this app needs and the token lacks; empty is the usual case. */
  missingScopes: string[];
  /** The command that adds them, ready to run in a terminal. */
  fixCommand: string;
  rateLimit: number;
  rateRemaining: number;
  /** Unix seconds at which the hourly allowance is refilled. */
  rateReset: number;
  error: string;
}

export interface WorkflowRun {
  id: number;
  /** The workflow's name, e.g. `CI`. */
  name: string;
  /** What it ran on - usually the commit subject. */
  title: string;
  branch: string;
  event: string;
  /** `queued` | `in_progress` | `completed`. */
  status: string;
  /** `success` | `failure` | `cancelled` | ...; empty while it is still going. */
  conclusion: string;
  number: number;
  attempt: number;
  actor: string;
  sha: string;
  url: string;
  startedAt: string;
  updatedAt: string;
  elapsedSecs: number;
}

/** The latest deployment to one environment. */
export interface Deployment {
  id: number;
  environment: string;
  refName: string;
  sha: string;
  /** `success` | `failure` | `in_progress` | `queued` | `inactive` | ... */
  state: string;
  description: string;
  createdAt: string;
  url: string;
  creator: string;
}

/** What GitHub says about one project's Actions. */
export interface RepoCi {
  projectId: string;
  project: string;
  /** `owner/name`; empty when the project has no GitHub remote. */
  repo: string;
  url: string;
  available: boolean;
  /** Newest first. */
  runs: WorkflowRun[];
  /** The latest deployment per environment; usually empty. */
  deployments: Deployment[];
  error: string;
  checkedAt: number;
}

/** One open pull request that concerns the signed-in user. */
export interface PullRequest {
  number: number;
  title: string;
  /** `owner/name`. */
  repo: string;
  /** The project it belongs to, empty when that repository is not checked out. */
  projectId: string;
  project: string;
  author: string;
  draft: boolean;
  /** Opened by the signed-in user. */
  mine: boolean;
  /** A review has been asked of the signed-in user. */
  reviewRequested: boolean;
  comments: number;
  updatedAt: string;
  url: string;
}

/** One release as GitHub holds it. */
export interface GitHubRelease {
  tag: string;
  name: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: string;
  url: string;
}

/** The housekeeping GitHub holds about a repository. */
export interface RepoInfo {
  /** `owner/name`; empty when the project has no GitHub remote. */
  slug: string;
  url: string;
  private: boolean;
  archived: boolean;
  description: string;
  /** SPDX id, e.g. `MIT`; empty when the repository names no licence. */
  license: string;
  topics: string[];
  stars: number;
  forks: number;
  openIssues: number;
  defaultBranch: string;
  pushedAt: string;
  homepage: string;
  /** Null when the token may not ask - which is not the same as "no". */
  protectedDefault: boolean | null;
  /** Names only; a secret's value is never readable through the API. */
  secrets: string[];
  /** Organisation secrets, where the repository belongs to one. */
  orgSecrets: string[];
  /** Why the secrets list is empty, when it is empty for want of rights. */
  secretsNote: string;
  /** Why branch protection could not be told - a paid feature on a private repo. */
  protectionNote: string;
  /** Actions minutes this month; zero when the bill is not visible. */
  minutesUsed: number;
  minutesIncluded: number;
  error: string;
}
