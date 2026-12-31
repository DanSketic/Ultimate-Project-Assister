# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Every change is recorded here as it lands, under `Unreleased`. Version numbers
are assigned when a release is cut — see [CONTRIBUTING.md](CONTRIBUTING.md).

## [Unreleased]

## [1.14.0] - 2026-12-31

### Added

- **The app updates itself.** Every release so far had to be downloaded and
  installed by hand. Settings now has an Updates card: the installed version,
  a check, the new version's notes, and one button that downloads, verifies
  and installs it, then starts the new version. The check also runs once at
  start - one request for a small JSON file on GitHub, switchable off - and a
  new version is announced once and marked on the Settings item. Every
  download is checked against a public key built into the app, so a release
  someone else put in its place is refused. A build without that key runs as
  before and says updates are not configured, rather than failing to start.
  `npm run updater-manifest` writes the `latest.json` a release carries.
- **Releases are built on GitHub.** Pushing a version tag runs the checks,
  builds the installers signed for the updater, writes `latest.json`, and
  drafts the release with all four attached, to be read and published by
  hand. The tag has to match the version in all three files, or nothing is
  built. A machine with Windows Smart App Control no longer has to be able to
  run the build tools for a release to happen.
- Tauri moved to 2.13 along with the updater plugin, and the dialog plugin
  and the CLI with it, since the build refuses mismatched versions.

## [1.13.0] - 2026-11-10

### Added

- **A containers view.** Docker Desktop lists containers by stack, and a stack
  whose database has died just keeps going round: the rest of it fails on
  start, the `always` policy brings it back, and it does so again after every
  reboot — a thousand restarts and counting, with nothing in Docker Desktop
  able to make it stop. The new view lists every container, running or not,
  under the project it belongs to, or under its compose stack when no project
  claims it. Each row shows its state, how many times it has been restarted,
  its health and restart policy, its ports, and the tail of its log, stdout
  and stderr merged back into order. A container, or a whole stack at once,
  can be started, stopped, restarted or removed. A stop is made to last: a
  container with the `always` policy is switched to `unless-stopped` first, so
  Docker no longer brings it back on its next start. A removal is
  `docker rm -f`, so a restarting container goes too; volumes are kept, and
  the stack's networks go once nothing uses them. Failing stacks come first,
  a filter narrows to running, failing or stopped, and the sidebar shows the
  failing count in red.

### Changed

- **Stopping a container from the running view uses the same lasting stop.**

## [1.12.0] - 2026-11-09

### Added

- **Docker containers in the running view, under their projects.** The list
  showed processes only, so a project's database or queue running in Docker
  was nowhere next to its dev server. Running containers now sit in the same
  project groups, with their published ports, uptime and a stop button, and the
  same two filters apply: belonging to a project, and holding a port. A
  container is placed by the directory its compose file was started from, the
  folder a dev container was opened on, or a bind mount; a compose file kept
  deep inside a project still lands on that project. Only a container with no
  path at all falls back to its compose project name, and only when exactly one
  project fits it. The project detail's stack uses the same matching, so a
  stack named unlike its directory is found there too.
- **Docker's disk on the cleanup view.** A card beside the totals says how large
  Docker Desktop's disk file is, how much of it Docker actually uses, what only
  a compaction gives back, and what a prune would free. Two actions go with it.
  *Prune* deletes what Docker no longer uses, picked per kind: dangling images
  and the build cache by default; stopped containers, every unused image and
  anonymous volumes on request — named volumes, where databases keep their data,
  are never touched. *Compact* gives the space back to the machine: Docker
  Desktop mounts its data disk without `discard`, so the file never shrinks on
  its own. It trims the free blocks inside Docker's VM, stops Docker Desktop,
  compacts the file with `diskpart` behind a Windows administrator prompt, and
  starts Docker Desktop again whatever the compaction did — and with it the
  containers that were running, since one without a restart policy would
  otherwise stay down. A `docker desktop stop` that gives up on its timeout
  while the shutdown is still finishing does not end the run: what counts is
  the disk being let go. WSL is shut down
  only if it is still holding the disk, and the dialog says so before anything
  starts.

### Fixed

- **A project no longer claims a sibling directory that starts with its name.**
  A process working in `C:\dev\shop-old` was filed under the project at
  `C:\dev\shop`, because the match did not have to end on a directory
  boundary. The test that covered this asserted the wrong answer, and has been
  corrected along with it.
- **A screenshot run no longer reports images it did not take.** Edge's launcher
  can exit before the image is on disk, so `scripts/shoot.mjs` printed a capture
  while last time's file was still in place — the cause of the stale images seen
  before. Each capture is now waited for and checked against the clock, retried
  up to three times, and a view that never lands fails the run.

## [1.11.0] - 2026-11-02

### Added

- **Ordering and a time window on the Actions view.** The runs arrived in one
  fixed order — what is going, then what broke, then the rest by date — and
  every run the API returned was on screen, however old. The list now offers
  the same ordering the projects list does, on the axes a run has: state,
  recency, project name, or how long it took. Beside it, a window: any time,
  the last day, or the last week. The running, failed and passed counters above
  the list follow the window, so what they say and what is below them agree;
  the repository count, the header line and the sidebar badge stay on every run
  fetched. The browser build's sample data gained two older runs, so both
  windows have something to leave out.

### Fixed

- **Port holders are found again on recent Windows builds.** The list of who
  holds which port came from `netstat`, and on Windows build 26300 the OS reports
  listening sockets with a state `netstat` leaves out, so every port looked
  unclaimed: the processes view had no port holders to show, and a taken port
  could not name what held it. The listeners are read from the system's TCP
  table now, for IPv4 and IPv6, without starting a process to do it.

- **The documentation screenshots no longer depend on the time of day.**
  `scripts/shoot.mjs` loaded each view with the theme left on `auto`, which
  follows the machine the capture runs on, so a set taken after dark came out
  dark while the rest of the README was light. The capture URL pins the theme
  now, the same way it already pinned the view and the language.

## [1.10.0] - 2026-09-03

### Added

- **Filters on the running processes.** The list gathered everything worth
  knowing about — what the app started, what holds a port, what works inside a
  watched project — and showed all of it at once, so a stray port holder from a
  checkout that is not on the list sat next to the dev server the user came
  here for. Two chip groups now decide what is on screen: whose process it is
  (belonging to a watched project, or every process found) and whether it is
  holding a port (any, holding one, holding none). It opens on the project's
  own port holders, which is the list the question "what is on that port"
  actually needs. The header count, the total and the sidebar badge follow the
  filters, so the numbers and the rows below them are about the same
  processes.

### Changed

- **The browser build's sample data reads in English.** The demo dataset behind
  `npm run dev:vite` — project descriptions, goals, board notes, Claude session
  titles and the sample conversation — was written in Hungarian, so the
  screenshots in the README showed an English interface wrapped around
  Hungarian content. It is English now, the way the interface around it is.
  Only the team's names stay as they were; a name is not translated.

## [1.9.1] - 2026-08-27

### Fixed

- **A README's HTML is rendered, not printed.** Half the repositories on GitHub
  open with a centred block — a logo, the title, a row of badges, a line of
  small print — and the description panel showed the markup itself: `<div
  align="center">` as a line of text, then the `<img>` tag, then the heading.

  A small, closed subset of HTML is understood now: alignment carried by `div`,
  `p` and `center`; headings; line breaks; bold, italic, code and strikethrough;
  links; `details`/`summary`; and comments, which are dropped. Anything else
  loses its tags and keeps its text, because showing the markup is worse than
  either rendering it or leaving it out. Nothing is injected as HTML — every
  element is still a React node, so a README cannot bring markup of its own into
  the app.

  Images cannot be fetched: the paths are relative to a folder the webview does
  not serve, and a badge is a remote request this app does not make. Both leave
  their label behind — an image its alt text, a badge its name as a small chip —
  which is the part that carried the meaning anyway.

## [1.9.0] - 2026-08-27

### Changed

- **Private repositories, said properly.** They were already readable — that is
  what the `repo` scope on the `gh` token is for — but GitHub does not refuse a
  private repository politely: it answers `404`, exactly as it would for one
  that does not exist. The app repeated that, so a permission problem read as a
  missing repository.

  Every refusal is now read for its cause and said with its remedy: not logged
  in, an organisation demanding single sign-on (with the URL that authorises the
  token), a paid feature on a private repository, or a scope that is missing —
  with the `gh auth refresh` command that adds it.

  Settings gained a **GitHub connection** card: who the token belongs to, the
  scopes it has, the ones it lacks, and that command, with a button to copy it
  and one to open a terminal. Nothing is run for you, and the token stays with
  `gh`.

- **Two silences that were lies.** Branch protection on a private repository is
  a paid feature, so GitHub refuses the question — the Repo card now says that
  rather than showing nothing, because "unknown" and "unprotected" are different
  answers. And an empty Actions secrets list is only reported as empty when it
  really is; if the token may not look, the card says so. Organisation secrets
  are read as well, where the repository belongs to one — a private repo's
  workflows usually take their credentials from there.

## [1.8.0] - 2026-08-26

### Added

- **The app can stay running with its window closed.** An icon in the
  notification area brings the window back — by clicking it, or from its menu —
  and leaves for good from the same menu. Whether the close button hides or
  quits is a setting, with the two named as what they do rather than as a
  switch: *to the tray* and *quits*.

  Hiding is the default, because closing a dashboard is not the same as being
  finished with it: a scan carries on, a dev server started from Commands keeps
  serving, and its log is still there when the window comes back. The first time
  a close hides the window rather than ending the app, a desktop notification
  says so — once, and never again.

  Launching the app while it is already in the tray now raises the window
  instead of starting a second copy over the same settings file.

## [1.7.0] - 2026-08-24

### Added

- **The GitHub side of the dashboard.** For every project with a GitHub remote:
  whether the build passed, what is deployed to which environment, which pull
  requests are waiting on you, and the housekeeping a checkout cannot show —
  licence, topics, branch protection, the names of the Actions secrets, the
  month's Actions minutes.

  It shows up where each answer is wanted rather than only in one place: a dot
  before a project's name in the lists, an Actions view for the runs and the
  environments, cards on the project detail, a line in the sync window saying
  whether the commits you are about to pull in built, a mark on each changelog
  version saying whether it was ever released, and a build state on the Claude
  sessions, against the branch each worked on.

  A red run offers the tail of its failed jobs' log and one button that puts the
  failure on the clipboard as a message worth pasting. A pull request can be put
  on the board as a note. A changelog section can be written to GitHub as a
  **draft** release — publishing stays the user's to do.

  It speaks through the `gh` CLI, so the token stays where `gh auth login` put
  it and this app never holds a secret; a missing or logged-out `gh` is reported
  the way a missing Docker daemon is. Requests are conditional, so a `304` costs
  nothing against the hourly allowance, and the list only polls itself while
  something is actually running. Writing is a closed set of three, each behind a
  second press: re-run the failed jobs, cancel a run, draft a release.

  The workflows in `.github/workflows` are read during a scan as well, so a
  project's workflows are known without a network, a token, or a single run.

## [1.6.0] - 2026-08-19

### Added

- **A Claude view: what Claude Code has been doing in these projects.** It reads
  the session logs under `~/.claude/projects` and reports the shape of the work
  — sessions, messages and tool calls, tokens split between what went in and
  what came back, thirty days of activity, and which models and tools did it.
  Sessions are grouped by the project they were run in, filtered by project or
  by name, and any one of them opens as a readable transcript: the prompts, the
  answers and the tools each turn reached for, with long messages cut short and
  tool results left out unless they failed.

  The cost is an estimate against Anthropic's published API rates, labelled as
  such: a subscription is not billed that way, so the number is a measure of
  size rather than an invoice. The logs are only ever read. A log file is parsed
  once and then only from where the last read stopped, so opening the view a
  second time costs the lines that have been appended since — which matters,
  because a long session's log runs to tens of megabytes.

## [1.5.0] - 2026-08-18

### Added

- **A project says when somebody else has been working on it.** `behind` is
  counted against a ref that only a fetch moves, so a project could sit weeks
  out of date and still report itself level with the remote. One button in
  Projects fetches every remote, the projects that have moved get a badge with
  the count, and the summary names them. Checking after every scan is a setting,
  off until asked for — it is the one thing here that reaches the network.

- **A window that explains the rebase and then does it.** It says what happened
  in words, lists the commits that arrived and who wrote them, shows what of
  yours would be replayed, and prints the commands before running them. It
  offers the one operation that fits: a fast-forward when nothing of yours is in
  the way, a rebase when both sides have moved. Uncommitted work is stashed and
  put back. A rebase that stops on a conflict names the files, opens a terminal
  on the project, and can be undone in one click, which puts the branch back
  exactly where it was.

### Changed

- **The window controls match Ultimate Network Assister.** They were a
  full-height slab each, so the hover tint read as a column of the title bar
  rather than as a button. Now they are the same 26×26 chip with the same small
  radius, centred in the bar.

### Fixed

- **The project detail view no longer scrolls sideways.** The main column was
  sized by its widest line, so one long commit subject or a code block in the
  README pushed the layout past the window and put a horizontal scrollbar under
  the whole page. The column now takes the room that is left, and the toolbar
  above it wraps like every other toolbar in the app instead of running off the
  edge in a narrow window.

## [1.4.0] - 2026-08-18

### Added

- **One notification system for the whole app.** Notices stack instead of
  replacing one another, carry a kind, and can be dismissed. A failure now stays
  until it is read rather than disappearing after three seconds like every other
  message — the single-slot toast gave a freed-space report and a delete failure
  exactly the same weight and the same three seconds.
- **Windows notifications, off until asked for.** A switch in Settings lets the
  system announce the end of longer jobs, so a cleanup that runs for minutes
  reaches you when the window is not in front. Turning it on asks the operating
  system first and says so if it refuses, rather than leaving a switch that
  looks on and does nothing; a confirming notification is sent so the switch
  proves itself.

### Changed

- **A cleanup no longer holds the app hostage.** The confirmation dialog used to
  stay open as a progress view for the whole removal, which meant the one thing
  you could not do while tidying up was use the app. It closes as soon as you
  confirm, the work carries on behind it, and the status bar reports from every
  view. When it finishes you get a notification — including a desktop one, since
  the window will not be the one you are looking at.
- **Deletion progress is measured in bytes, not directories.** A single
  three-gigabyte `node_modules` was one step out of the total, so the bar sat
  still for the whole removal. Directories are now walked and removed a file at
  a time, and the running total is reported as it goes.
- A read-only file no longer stops a removal: the attribute is cleared and the
  file removed, rather than leaving behind junk the cleaner said it had taken.

## [1.3.0] - 2026-08-15

### Fixed

- **A dev server listening on IPv6 was invisible to the port check.** Node
  resolves `localhost` to `::1` before `127.0.0.1`, so a Vite dev server holds
  IPv6 loopback and nothing else. The check bound only the two IPv4 addresses,
  found them genuinely free, and reported the port available while the server
  was plainly running on it — so no warning appeared and the command was started
  straight into `Port 1420 is already in use`. All four addresses are tried now,
  and only a refusal that actually says "in use" counts, so a machine without an
  IPv6 stack is not mistaken for a busy port.

  The same blind spot hid the holder: `netstat -ano -p TCP` means IPv4 only on
  Windows, so the process was never found either. The protocol filter is gone
  and the protocol column is read instead.

- **The port a script will use is read from the script, not from its name.**
  `npm run dev` told us nothing, so every Node project was guessed at 3000 —
  wrong for Vite, which serves on 5173, and a wrong port means the check finds
  it free and says nothing. The script body is now resolved out of package.json
  first, so `dev` is recognised as whatever it actually runs.
- **A failed port check no longer passes silently.** It was caught and
  discarded, and the command started anyway — indistinguishable from the
  feature not being there at all: no dialog, then a command that dies on a port
  nobody asked about. It now says what went wrong.
- **A build is no longer mistaken for a server.** The framework defaults matched
  on substrings, so `vite build` looked like Vite and `vitest` looked like it
  too — both answered 5173, and both quietly. Matching is on the program and its
  sub-command now, with build, lint, test and friends excluded outright.

### Added

- **A running-processes view, in the sidebar under Commands.** What is actually
  running: which project each process belongs to, the ports it holds, how much
  memory it is using, how long it has been up, and its PID — with a stop button
  on each. Processes that belong to no project start folded, since they are
  context for the ones that do rather than the thing being looked at; opening
  one is remembered, so a group can now default to closed and still keep
  whichever answer you gave it.

  Deliberately not a task manager. Three things earn a row: this app started it,
  it is listening on a port, or it is working inside a project you watch.
  Everything else on the machine is somebody else's business while you are
  looking at your projects. Processes are grouped by project, with per-group
  port and memory totals, and anything belonging to no project falls to the
  bottom under its own heading.

  Children count as well, so a `npm run dev` is followed through the shell to
  the node process that actually holds the port — that relationship is the whole
  reason a stray dev server is hard to find otherwise. A process this app
  started is stopped through the runner that owns it, so its log tab and its
  Run button stay correct; anything else is stopped by PID, with system
  processes refused and shown without a button at all. The list refreshes while
  it is on screen and stops polling when it is not.

- **A busy port can be stepped around instead of fought over.** The first thing
  the dialog now offers is running the command on the free port next door — the
  wanted port stays with whoever has it, and nothing is stopped. The rewritten
  command line is shown before it runs, because the app is inferring how that
  particular command accepts a port and you should be able to see whether it
  inferred correctly.

  The rewrite handles the forms these commands actually take: `npm run dev`
  gets the `--` separator npm insists on, the other package managers do not,
  Django takes a bare address, `php -S` carries its port inside the address, and
  a port already on the line is replaced rather than a second one appended.
  `PORT` and its variants are exported too, for servers that read the
  environment rather than a flag. A compose stack is never quietly moved: its
  published ports are in its file, and rewriting the command would be claiming
  something untrue.

  The command stays filed under what you pressed, so the row still shows as the
  one running, and its log echoes the line that actually ran.

- **A port conflict can now actually be resolved.** Warning about a port and
  then offering nothing but *cancel* was not much better than the error it
  replaced. When the holder is a process this app did not start, it is named —
  process, PID and the executable path, which is what tells two `node.exe`
  apart — and can be stopped from the dialog, after which the waiting command
  starts. The port is confirmed free before that happens, rather than assumed:
  a process can refuse to die, and reporting success while the port is still
  held would send the command straight back into the error.

  System processes are refused outright, whatever they are holding. The
  frontend sends only a port number; the backend resolves the holder itself and
  applies that guard, so this cannot be asked to end a process of anyone's
  choosing.

- The listening process is read from the operating system's own tables. The
  state column is never matched on, because it is translated on a localised
  Windows — only the local address and the trailing PID are read.

### Changed

- **Settings moved to the foot of the sidebar, under Rescan.** Both are things
  you do to the app rather than places in it, so they belong together.

## [1.2.0] - 2026-08-14

### Added

- **A way through to Commands from the project detail.** It was the one view
  with no route from there — Goals and the board had one, Commands did not. The
  button carries the command count and opens that project's commands.
- **Tags link to the release they name.** Clicking one opens its page on
  whichever service the project is hosted on: GitHub gets the releases page,
  everything else the tree view. The URL is built in the backend from that
  project's own remote and the tag has to be one the project actually has — the
  frontend names a project and a tag, never a URL, so this stays a link to your
  own repository rather than a way to open anything at all. A project with no
  remote shows its tags plainly instead of pretending to be clickable.
- **Group headings fold.** Every grouped list — Projects, Goals, Commands —
  collapses a block from its heading, and which ones are folded is remembered.
  The state is namespaced per list, since the same folder heads a block in all
  three and folding it in one says nothing about the others.
- **A favourites-only filter**, on all three lists and driven by one setting, so
  the answer is the same wherever it is asked. Also remembered: it is a way of
  working rather than a momentary filter.

## [1.1.0] - 2026-08-14

### Fixed

- **The window opened empty even though the previous session had scanned.** The
  cache carried a version tag, and any release that added a field bumped it and
  threw the whole file away — so the very releases that added the most were the
  ones that opened to nothing. It never needed to: every field of a cached
  project already tolerates being absent, so an older file reads back with the
  new fields empty and the rescan fills them in. The tag is still written, but
  nothing is rejected for it.

### Added

- **A cache that gives up much less easily.** One unreadable entry is skipped
  instead of costing the other thirty-six. A project whose folder has gone is
  only dropped when the watched folder it lives under is itself reachable — an
  unplugged external disk or an offline share no longer erases the list, since
  only a reachable root can prove a project deleted. The cache is also written
  on the way out, not just after a scan.
- **The command log is tabbed, one tab per run.** Two dev servers in the same
  project used to interleave into a single pane, which made both unreadable.
  Tabs belong to the open project, carry a live dot while the process runs, and
  can be closed individually; the pane follows the tail of whichever is on
  screen. Twelve streams are kept, four hundred lines each.
- **A port that is already taken is now a question, not a surprise.** Half a
  dozen projects on one machine all default to 3000 or 5173, and the second dev
  server of the day would die with `EADDRINUSE` several seconds in, in a log
  nobody was watching. Before starting, the port the command will ask for is
  worked out from the project's own files — an explicit `--port`, a `.env`, a
  vite/nuxt/astro config, a compose file's host-side mappings, and only then a
  framework default — and checked by trying to bind it, which is exactly the
  question the command itself is about to ask.

  When it is taken, a dialog says so before anything runs. If the holder is a
  command this app started, it is named and can be stopped and replaced in one
  click. If it is anything else, that is said plainly and the only offers are
  *start anyway* or *cancel* — stopping a process the app did not start is not
  something to do from a dialog.

### Changed

- Sample data in the browser build keys running commands by project id, the way
  the backend always did. Keying by name meant the running indicator matched
  nothing there.

## [1.0.0] - 2026-08-14

The first stable release. Everything the app was meant to do is in place, and
the last gap — being told *why* a project will not start — is closed.

### Added

- **A requirements card on every project.** The toolchains a project needs are
  read off the manifests already found by the scanner — Node and the package
  manager its lockfile names, cargo, Python, Go, Docker, Make, CMake, PHP and
  Composer, Elixir, Ruby, Java with Gradle or Maven, Flutter, .NET — and each
  is checked against PATH. Present ones show their version and the executable
  actually being used, which is the answer when a machine has two Pythons.
  Missing ones say which manifest asked for them and come first in the list.
  `npm run dev` failing because Node is simply absent is the most common reason
  a freshly cloned project will not start, and now the app says so.
- **One-click install for what is missing.** Where the tool is packaged, the
  card offers the install command; clicking *Install* shows the exact command
  before anything runs, and the installer's output streams into the same log
  the project commands use. The frontend sends only a tool id — the command is
  owned by the backend, so this cannot be talked into running something else.
  Every winget id was checked against the public repository; Composer, Elixir,
  Gradle and Maven are not packaged there, so those point at the documentation
  rather than offering a command that would fail.
- **Docker status.** Whether the CLI is installed, whether the daemon is
  answering, its version, container and image counts, and what it is holding.
  "Installed but not started" is its own state with its own hint, rather than
  being folded into "unavailable". A chip in the Commands view carries the same
  state next to the buttons that would start a stack, because that is where a
  stopped daemon is about to bite.
- **A project's own containers.** The compose stack belonging to the open
  project is listed with each service's state, matched by the project name
  compose itself would derive from the directory.
- **The changelog card shows five versions**, with the rest one click away, so a
  long history no longer pushes the commit list off the page.

### Changed

- Docker's numbers moved out of the cleaner into a module of their own, and the
  cleaner is now only about deletion.

## [0.11.0] - 2026-08-14

### Added

- **The description card reads the whole README**, rendered as markdown —
  headings, lists, tables, fenced code, quotes and emphasis. It opens clamped
  to about the height the old one-line summary took, so nothing on the page
  grew; a *Read all of it* toggle expands the rest. Whether the toggle appears
  at all is measured from the laid-out height rather than guessed from a
  character count. Links are shown with their address in the tooltip, not
  followed — the app has no business opening URLs out of a file it merely
  scanned.
- **A `CHANGELOG.md` is read and shown per version**, each section collapsed to
  its first couple of lines with the same toggle. The file wins over the git
  tags, which stay as the fallback for a project that keeps no changelog.
- **Commands are grouped by the file they were read out of** — `package.json`,
  `Cargo.toml`, `docker-compose.yml`, a `Makefile`. In a monorepo the directory
  is part of the heading, so `frontend/package.json` and `backend/go.mod` are
  plainly separate.
- **Headline operations stand out.** The commands that start, build or check a
  project are tinted, outlined and sorted to the top of their group; the
  housekeeping around them stays flat. A variant such as `test:e2e` is not
  promoted alongside `test` — promoting everything would promote nothing.
- **Commands can be pinned**, the way projects already could. Pinned ones
  gather in a block above the file groups and lead the detail view's quick-run
  card. They still appear under their own file as well: one command in two
  places, not a command that has moved somewhere unexpected.
- **The cleanup selection is remembered.** What was ticked comes back on the
  next launch, including entries whose directory is currently gone — so a
  `target/` that was cleaned and has since built up again returns already
  selected. Keys belonging to a project that no longer exists are pruned.
  Clearing the selection is stored as a real answer, not as "never chosen".

### Fixed

- **Most buttons had no hover or pressed state at all.** The rules were written
  as a `background` on a class, but nearly every control sets its background
  inline, and an inline style beats any class rule — so the declarations never
  applied and the interface felt dead under the pointer. The tint is now an
  inset `box-shadow`, which paints over whatever background is already there,
  needs no `!important`, and leaves a selected row still looking selected.
  Every interactive class now has both a hover and a pressed state, buttons
  that carried no class at all were given one, and a disabled button no longer
  answers as though it could act.

## [0.10.0] - 2026-08-12

### Added

- **A search box above the project rail in Goals and Commands**, matching the
  one the projects list already had. It sits outside the scrolling list, so it
  stays put however far down you are. Filtering the rail does not change which
  project is open on the right.

### Fixed

- **Only the first six package.json scripts were offered.** Every script is now
  listed. They are written by hand, so a cap only hid something the developer
  deliberately put there; the ones reached for most often still sort first.
  Makefile rules keep a bound, since those are recognised heuristically.
- **Dev server output showed raw colour codes**, so a Nuxt or Vite line arrived
  as `[90m[[90mnuxt:tailwindcss[90m][39m` instead of `[nuxt:tailwindcss]`. ANSI
  escape sequences are stripped before a line reaches the log, which applies its
  own colours anyway.

## [0.9.0] - 2026-08-12

### Added

- **The sidebar follows the anchored window edge.** Setting *Fixed edge* to the
  right edge now moves the menu column there too, so the thing you click stays
  under the pointer instead of sliding across the screen every time a view
  resizes the window. Its divider and collapse arrow face the content either
  way, and the rail is rendered in visual order so tab order matches what is on
  screen.
- **The side cards in the project detail stay put while the page scrolls.**
  Facts, tags, notes and quick run pin below the toolbar instead of sliding
  away with the changelog and commit history. When they no longer fit the space
  available the column scrolls on its own, so the bottom card stays reachable.
  Both the offset and the space available are measured, not assumed.

## [0.8.0] - 2026-08-12

### Added

- **Favourites, handled the same way in Projects, Goals and Commands.** A star
  on any project pins it, and pinned projects gather in a block above the folder
  groups in all three lists, so a favourite is in the same place whichever list
  you are looking at. Stored with the settings.
- **The board asks which project a new note belongs to.** Opening the board from
  a project still pins it there, and new notes take that project without asking.
  With no project filter there is nothing to infer from, so a picker offers the
  projects — searchable, grouped by folder, favourites first — instead of
  quietly attaching the note to whichever project happened to be open last.
- **A note's project can be changed afterwards** by clicking its label.

### Fixed

- **A sliver of the project list showed above the pinned header while
  scrolling.** The toolbar and the column titles were pinned separately, the
  second offset by a hard-coded 57 pixels. The toolbar is not exactly that
  tall, so the difference left a strip for rows to scroll through. They are now
  pinned as one block, which cannot drift apart.
- The project rows in the Goals and Commands rails were `<button>` elements, so
  the new favourite toggle would have nested a button inside a button. They are
  now focusable rows with the same keyboard behaviour.
- `src/grouping.ts` had picked up a stray NUL byte, the second time that has
  happened. `npm run check` now fails the build on any stray control character
  in a tracked source file.

## [0.7.2] - 2026-08-12

### Fixed

- **Projects that share a name were treated as the same project.** Two
  checkouts each holding a `server` is ordinary — one per monorepo — but the
  app identified projects by name, so selecting one selected the other. The
  same root cause meant they also shared goals and notes, a command started in
  one showed as running in the other, and their build junk was merged into a
  single cleanup block. Projects are now identified by path everywhere:
  selection, goals, notes, running commands and cleanup grouping.
- Goals and notes saved before this release were filed under a project name.
  They are rebound to the owning project the first time the projects are known,
  and written back once. A name shared by several projects can only be resolved
  to one of them — the first by path — which is the most that can be recovered
  from data that never recorded which one it meant.

### Changed

- The sample dataset used by `npm run dev:vite` now contains two folders that
  each hold a `clients` and a `server`, so this class of bug is visible in the
  browser build without a real disk.

## [0.7.1] - 2026-08-11

### Fixed

- **The Goals view scrolled as one page**, so running down the project rail
  carried the goal cards away with it. The two panes now scroll independently,
  matching the Commands view.
- Goal cards no longer compress to fit the pane. Their `overflow: hidden`
  switches off a flex item's automatic minimum size, so once the pane had a
  bounded height the cards shrank and clipped their own features instead of
  letting the pane scroll.

## [0.7.0] - 2026-08-11

### Added

- **Projects, Goals and Commands group by folder**, the way the cleanup list
  already grouped by project. Projects that sit in the same directory are shown
  together under a heading; in the projects list that heading carries the
  project count, the total size and the total reclaimable.
- Folder headings drop the path prefix every group shares, so
  `C:\dev\_GIT\_GITHUB\OWN` and `C:\dev\_TEST` read as `_GIT\_GITHUB\OWN` and
  `_TEST` rather than repeating the common root.
- Folder order follows the active sort chip in the projects list — by newest
  commit, name, total size or dirty count. In Goals the folders with the most
  unfinished features come first; in Commands the folders with something
  running do.

### Changed

- Headings are hidden when every project sits in the same folder, since a
  single heading over the whole list carries no information.

### Fixed

- "1 projects" now reads "1 project". Hungarian keeps the single form.

## [0.6.0] - 2026-08-11

### Added

- **The last scan is cached and shown at startup.** The window opens on the
  previous session's projects instead of an empty list while the rescan runs.
  The status bar reads `From last scan · 2 h ago` until fresh results arrive.
  Projects whose folder has disappeared since are dropped from the cache, and a
  cache written by an incompatible build is discarded rather than half-read.
- **Documentation screenshots**, and the app icon in the README.
- **`?view=` and `?lang=` startup overrides** when the UI is opened in a browser,
  so the documentation screenshots can be regenerated without hand-driving the
  app. Inert in the packaged app, which loads no query string.

### Changed

- `Project` now tolerates fields added by a newer build when read back from the
  cache, instead of discarding the whole file.

### Fixed

- `src/format.ts` contained two literal NUL bytes, left over from a placeholder
  used while expanding glob patterns. Git treated the file as binary, so its
  diffs were unreadable. The glob expansion now runs in a single pass and needs
  no placeholder.

## [0.5.0] - 2026-08-11

The first published release. Everything below landed on top of the initial
implementation built from the design.

### Added

- **Monorepo support.** A folder holding several packages is now one project
  with several *parts*, instead of being missed or split into unrelated rows.
  Discovery treats a git repository root as a project even when it carries no
  manifest of its own, which is the common `frontend/` + `backend/` layout.
  Size and reclaimable junk are measured per part, commands run in their own
  directory, and search and the stack filter match parts as well.
- **Window position and size are remembered.** Position, height and maximised
  state are restored on launch. Width is remembered per view, so widening the
  board does not disturb the projects list. A position on a monitor that is no
  longer attached is dropped and the window opens centred, keeping its size.
- **Fixed edge setting.** Chooses which window edge stays put while a view
  resizes the window. Defaults to the left edge.
- **Cleanup progress.** The confirmation dialog stays open and becomes a
  progress view: a bar, a counter, the directory being removed, and a running
  total of what has been freed. Re-measuring is reported as its own phase.
- **Cleanup selection controls.** `Select · All · None` replaces the single
  "select all" button, so a selection can be cleared in one click.
- **`Larger than 1 GB` quick filter**, next to `Older than 30 days`.
- **Cleanup list is grouped by project**, biggest first, with a per-project
  total and a tri-state group checkbox. Rows inside a group are ordered by part
  and then by size, so a monorepo's directories stay together. The confirmation
  dialog groups the same way.
- **Exclusion rules are functional.** Glob patterns keep matching directories
  out of the automatic selection; `keep: <project>` scopes a rule to one project.
- Notes on the board are editable in place, with an auto-growing text area and a
  date picker for the deadline.

### Changed

- Version is now injected from `package.json` at build time instead of being
  hard-coded in the status bar.
- `save_settings` no longer overwrites the stored window geometry with whatever
  the frontend sends, so changing a setting while the window is being dragged
  cannot write back a stale position.
- Cleanup selection actions apply only to the rows currently on screen. Filtered
  out rows keep their state instead of being silently deselected.
- Lines of code no longer counts JSON, YAML, TOML and MDX; those still
  contribute to the language breakdown.

### Fixed

- **A cleanup entry could free more than it claimed.** `target/debug/incremental`
  sat inside `target/debug`, so removing the parent took the child with it while
  the row showed only the parent's size. Nested entries are no longer offered,
  and a test asserts the rule set can never nest again.
- A UTF-8 BOM in `settings.json` made the app silently fall back to defaults —
  it now loads correctly, and a corrupt file no longer discards the rest.
- Elixir and Erlang `deps/` directories are no longer walked, so dependencies
  are not listed as projects of their own.
- Long paths are truncated deterministically instead of relying on a
  `direction: rtl` trick that reordered Windows path separators.
- A wide view can no longer push the window off the edge of the screen.

## [0.4.2] - 2026-08-06

Initial implementation, generated from the Claude Design source. Seven views
(projects, detail, cleanup, goals, board, commands, settings), English and
Hungarian interface, light and dark themes, per-view window sizing, project
scanning with git analysis, guarded cleanup, and a process runner with live log
streaming. Never published.

[1.14.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.14.0
[1.13.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.13.0
[1.12.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.12.0
[1.11.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.11.0
[1.10.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.10.0
[1.9.1]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.9.1
[1.9.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.9.0
[1.8.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.8.0
[1.7.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.7.0
[1.6.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.6.0
[1.5.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.5.0
[1.4.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.4.0
[1.3.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.3.0
[1.2.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.2.0
[1.1.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.1.0
[1.0.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v1.0.0
[0.11.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v0.11.0
[0.10.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v0.10.0
[0.9.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v0.9.0
[0.8.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v0.8.0
[0.7.2]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v0.7.2
[0.7.1]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v0.7.1
[0.7.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v0.7.0
[0.6.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v0.6.0
[0.5.0]: https://github.com/DanSketic/Ultimate-Project-Assister/releases/tag/v0.5.0
