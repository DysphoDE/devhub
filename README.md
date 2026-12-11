# DevHub

DevHub is a local dashboard for finding, opening, running, and maintaining the projects on your development machine. Point it at the folder that contains your repositories and it builds a visual workbench from the files that are already there—no per-project registration required.

DevHub runs on **Windows, macOS, and Linux**. It integrates with the local web stack you already use: [Laragon](https://laragon.org/) on Windows, [Herd](https://herd.laravel.com/) on macOS and Windows, or [Laravel Valet](https://laravel.com/docs/valet) on macOS and Linux.

The server binds to your loopback interface by default. Project paths, Git state, process output, and configuration stay on your computer.

## What it does

- Discovers every project below a workspace folder, several category levels deep.
- Watches the workspace and refreshes projects and Git state live over server-sent events—no manual reload, and unchanged rows are left untouched so the UI never flickers. A changed file or a commit in the terminal only re-reads the Git state of that one repository; the whole workspace is scanned again only when its structure changes (new or removed project folders, manifests such as `package.json`, README or start scripts).
- Stays quiet when idle: background `git status` runs with `GIT_OPTIONAL_LOCKS=0` so it never rewrites the index (which would wake the watcher again), service status is polled only while a DevHub tab is visible and shared between tabs, and GitHub data is not refreshed in hidden tabs.
- Detects common stacks such as Node.js, React, Vue, Next.js, PHP, Laravel, Symfony, Python, Docker, and static HTML.
- Creates launch actions from `package.json` scripts, `start.sh` (macOS/Linux), `start.bat`/`start.cmd` (Windows), `start.ps1`, static sites, and PHP entry points.
- Recognises composite scripts: a `dev` script that starts other scripts through `concurrently`, `npm-run-all`, `run-p`, or `run-s` appears as one starter with its parts, and fixed ports are read from commands such as `php -S 127.0.0.1:8787` or `vite --port 5174`.
- Starts and stops development processes, assigns free preview ports, and streams their output.
- Notices missing or outdated dependencies: when `node_modules` or `vendor` is missing, or the lockfile (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, `composer.lock`) is newer than the installation, the project shows a hint and runs `npm install`, `pnpm install`, `yarn install`, `bun install` or `composer install` with one click, with its output streamed like any starter. A missing installation becomes the row's main action only when it affects the folder of the preferred starter.
- Shows Git branch, sync state, changed files, diffs, commits, and pushes in one workbench. Changed files are checked by default; uncheck files to exclude them and commit directly.
- Opens projects in the file manager, terminal, or a detected editor on every platform.
- The whole interface sits on one night sky that is rendered live in WebGL (`public/launcher-scene.js`: a slowly turning planet, drifting nebula, twinkling stars and strands of light that sway, carry sparks and send a wave of light when something starts; more running projects mean more light; without WebGL2 a painted sky takes its place, and reduced-motion settings get a still frame). A header carries only a few things in one row: the two places as tabs (projects, Git control center), where a chevron in the projects tab opens its filters (running, favorites, recently opened; the tab then names the active one) and an amber sign next to the tabs shows what needs attention; one field for search and commands (on pages with their own search, such as the Git control center, it holds that input with ⌘K beside it, elsewhere the whole field opens the command palette); the view switch; and the workspace menu, which holds everything rarely needed (switch or rescan the workspace, the local stack with its services and actions, the background). The dot on that menu shows whether the local stack is running. Where you orient yourself the sky is bright; behind lists, diffs and logs the planet slides almost out of view, the light dims and the scene drops to 12 frames per second. The sky is paced to be easy on GPU and battery: 30 frames per second regardless of the display's refresh rate, up to 60 only while the pointer moves over the orbits or something happens (opening, a start, a change of place or world); after 75 seconds without input, or 4 seconds after the window loses focus, it rests as a still frame and costs nothing until something stirs. Every few seconds it measures what a frame really costs the GPU and steps down a quality tier if that stays above 12 ms, and it leaves the choice of GPU to the browser.
- “Hintergrund wählen” in the workspace menu chooses the world the sky shows (`public/background-picker.js`, remembered in the browser): Orbit (nebula and strands of light, the original), Dünenlicht (a backlit desert planet inside wide rings of sand: every ringlet circles at its own speed, grains glitter, shepherd moons draw tails, the rings cast their shadow on the lit crescent, and a start sends a wave of light outward through them), Eismeer (a scene with a horizon: the planet sinks into a polar sea that mirrors everything above it, aurora curtains with rays and violet crowns hang over icebergs, ice floes drift on the water, rings run over it under the pointer, and a start sends a surge through the aurora), Graphit (monochrome: a lathe-turned metal sphere above a terrain drawn in silver contour lines and stacked like cut paper; the lines circle the sphere like orbits and turn into landscape further out, lights run along them, a hill rises under the pointer, and a start sends a ring of light across the map) and Brandung (no planet: a coast at night seen from above. The land only roughly follows the circle, with a spit, a bay and a cape; on it stand a forest of single tree crowns with glades, palms along the beach, dune grass, a village and a lighthouse on the spit whose beam sweeps over land and water and flashes on a start. Near the shore the seabed shows through as lagoon, reef and sandbar, further out lie shoals; waves roll in from the right, bend around the coast, break and leave a drifting web of glowing foam; a fishing boat lies at anchor, moonlight glitters on the swell, and rings run over the water under the pointer). Only Orbit has strands; the other worlds draw everything in the sky shader. Every world is rendered live by the same scene around the same circle, so orbits, list and Git control center stand exactly where they do in Orbit, and each keeps the intro, the start wave, the group tint and the dimming behind lists. The picker shows a still of each world rendered by the scene itself; arrow keys switch the world behind it at once. Without WebGL2 each world has its own painted sky.
- Projects have two views. The default, orbits ("Bahnen", `public/launcher.js`), places the groups on orbits around the planet and shows every project as an icon with name and short description, grouped by category folder or, without categories, by stack. Clicking a project opens its action menu, a glass card tinted in the group's colour: header with icon, status, branch and address, then every starter (start, stop, restart, log), dependency installs, scripts with their last result, open in editor, terminal or file manager, copy path, Git control center, details and favourite. The primary action sits on top and is highlighted. The filter chosen at the projects tab (attention, running, favorites, recently opened) decides which projects stand on the orbits. Typing filters, Enter opens the menu of the first hit, ⌘↵ / Ctrl+Enter (or ⌘/Ctrl-click) runs its primary action directly (open the address, start the preferred starter, or install missing dependencies; never a stop). Arrow keys move through the menu, Escape closes it; on phones it opens as a bottom sheet. Project icons are found automatically (`favicon.svg`, `icon.svg`, `apple-touch-icon.png`, `favicon.ico`, `logo.svg` … in the project folder, `public/`, `assets/`, `img/` and similar); projects without one get a coloured tile with their initials.
- The list puts all projects on a single orbit: every row starts where the orbit runs at its height and glides along it while scrolling. The order ("Zuletzt bearbeitet", "Empfohlen", "Zuletzt geöffnet", "Name") stands as type on the planet, with search and the filters for category and technology below; sorted by last change, nodes on the orbit mark today, this week and the months. The selected project unfolds in its row with its primary action (start, open, or stop), station, editor, terminal and Git; arrow keys move along the orbit, Enter runs the primary action. A double click on a row, its "Station" button, or the "Station" action or Alt-click on the orbits opens the project station: a place of its own with the project on the left and, as glass cards, the last lines of running output, all starters, scripts, the Git state and missing dependencies on the right. Escape returns to where you came from.
- The attention place ("Was braucht dich?") puts everything that needs you on the innermost orbit as a card with the next step: a web server that is off, aborted starters, Git conflicts, unpushed or missing commits, open changes. All other projects stay visible as dimmed icons on the outer orbits.
- Supports favorites, recently opened projects, technology and category filters, a compact density, a list filter (`/`), and a command palette (`⌘K` on macOS, `Ctrl+K` elsewhere) that searches projects, actions, and GitHub repositories that are not yet in the workspace.
- There is one appearance, written dark from the start: black glass over the night sky, with white light as the only accent (primary actions, selection, focus). Colour comes only from the sky, from the groups (the same tones on orbits, list and cards) and from state: mint for running, amber for changes and warnings, blue for unpushed or missing commits, red for errors and conflicts. All tokens live in `public/base.css` (`--l-*`).
- Includes a Git control center with two places. In a repository, working copy and history hang on one thread: the working copy with the commit form on top, below it the commits that only exist locally (blue, dashed), then the state of the remote with the one sync action that is due (fetch, pull, push, publish, or resolve), then the history; merged branches run as side strands. Clicking the working copy shows the changes, clicking a commit shows its content. A guidance strip explains the current state in one sentence. Branches switch from a popover whose search field doubles as "create branch"; branches, stashes and tags are reachable from the header, remotes and identity from the repository menu.
- Changes show status marks (M/A/D/R/!), added and removed line counts per file, folder groups and hover actions; the commit button reports what is missing ("Zusammenfassung fehlt") instead of going grey, and a length meter flags summaries above 50/72 characters. Optional hunk staging, history search and file diffs, branch comparison, merge/rebase with per-file conflict resolution (keep mine / take theirs / editor), pull with rebase or merge for diverged branches, stashes, tags, remotes, local identity, cherry-pick, revert, clone and init are included. File menus can add files or parent folders to `.gitignore`, optionally ending tracking while retaining local files.
- In the overview the planet is the remote. Repositories that need you hang on a leash at the planet: blue beads at the repository are commits that still lie with you, white beads at the planet wait there for you; each names its state and the one action that is due. Clean repositories stand quietly on the outer orbits and show branch, last commit, commit activity of the last 30 days and their next step next to them on hover or focus. "Fetch all" is always there, "push all" only when something is waiting to be pushed.
- "Fetch all" opens a dialog with overall progress, a live transfer bar per repository and a summary of what came in: new commits per branch, new or deleted branches and tags, force pushes, plus a Pull button where the branch is now behind. For GitHub remotes DevHub first compares all branch and tag heads in a few parallel GraphQL requests and only runs `git fetch` where something changed, using the GitHub CLI token instead of the Git Credential Manager. With nothing new, 40 repositories are checked in about two seconds. Projects without Git get a card with "Git anlegen".
- The overview entries link to stale local branches ("alte Branches") when branches are already merged into the default branch or their remote branch was deleted. The branches view offers to delete them: merged ones are preselected, unmerged ones with a deleted remote only on request.
- The overview entries also show open pull requests and the state of the latest GitHub Actions run for repositories on GitHub, read from the GitHub API with the token of the GitHub CLI and cached for two minutes.
- Inside a repository the other repositories stand as icons on the rim of the planet, those needing attention first, with a mark for their state (changed, unpushed, behind, conflict); a leash leads from the selected one to the state of the remote on the thread. The header search filters these icons and the overview.
- "Repository hinzufügen" lists the repositories of the GitHub account that is signed in to the GitHub CLI (`gh auth login`), including organisations, marks the ones already in the workspace, and clones a selected one through `gh repo clone`, so private repositories work without extra credential setup. Cloning by URL and initialising Git in an existing project remain available.
- Keeps its styles in five files by area: `public/base.css` (fonts, tokens, elements, buttons, diff, dialogs, toasts), `public/sky.css` (sky, header with the places, frame of the Git control center), `public/projects.css` (list, project station, stack panel, command palette), `public/git.css` and `public/launcher.css` (orbits, action menu, attention cards). The typography system lives in `base.css`: Inter for the interface, JetBrains Mono for code, 14px body text, 13px controls/code and at least 12px metadata.
- Supports switching and creating branches, undoing the last unpushed commit (changes stay staged), and moving discarded new files to the system trash (Windows Recycle Bin, macOS Trash, Linux via `gio`) instead of deleting them permanently.
- Shows the state of your local stack—Laragon, Herd, or Valet—as a dot on the workspace menu in the header, with services and actions inside the menu, links projects to their local domains (`http://project.test`), and starts, stops, or reloads the web server from its panel. A notice appears only when a project's domain is unreachable because the web server is off.
- Can start silently when you sign in: Task Scheduler on Windows, a LaunchAgent on macOS, a systemd user unit on Linux.

## Requirements

- [Node.js](https://nodejs.org/) 20 or newer
- npm
- Git for repository status and Git actions
- Optional: Laragon (Windows), Herd (macOS/Windows), or Valet (macOS/Linux) for local domains and service controls

## Quick start

```bash
git clone https://github.com/DysphoDE/DevHub.git
cd DevHub
npm install
npm run setup
npm run dev
```

`npm run setup` is the interactive setup assistant. It detects your operating system, local stack, editor, and terminal, asks for the folder that contains your projects, and writes `devhub.config.json`. It can also install the autostart for your platform and, when Herd is present, expose DevHub at `http://devhub.test`. Pass `--yes` to accept every suggestion without prompts.

Open [http://localhost:7331](http://localhost:7331).

Without the assistant, DevHub uses the parent folder of the repository as its workspace. Click the workspace path in the top-left corner to choose a different folder. Windows and macOS offer the native folder picker, Linux uses `zenity` or `kdialog` when installed, and every platform accepts an absolute path (a leading `~` is allowed).

The selection is saved in a local `devhub.config.json` file. That file is ignored by Git, so machine-specific paths are never committed.

> Moving between machines? Do not copy `node_modules` from one operating system to another—run `npm install` again on the new machine, since some dependencies contain platform-specific binaries.

## Workspace layout

Every folder is classified in three steps, which lets projects sit several levels below the workspace root:

1. **Own traces** — a manifest, a `.git` directory, source files, or an `index.html`/`index.php` make the folder a project. Its subfolders belong to it (monorepos stay one project).
2. **Bundles projects** — a folder without traces of its own whose children are projects becomes a category, and the search continues one level deeper.
3. **Code somewhere below** — otherwise the folder is only a project if any source file exists underneath. Folders holding nothing but documents, exports, or images are skipped.

```text
~/Herd/                       (or F:\ on Windows)
├── projects/                ← category
│   ├── customer-portal/     ← project
│   └── docs-site/           ← project
├── clients/                 ← category
│   └── bernd-stapfner/      ← category
│       ├── website/         ← project (named after the client folder)
│       ├── variants/        ← project
│       ├── uebergabe/       ← skipped (PDFs and HTML exports, no code)
│       └── resources/       ← skipped (images)
├── pizza-recipe/            ← project (source files, no category)
└── DevHub/                  ← listed for Git and project actions
```

Loose `.html`, `.css`, or `.md` files do not count as source code — otherwise every documentation folder would show up as a project. Conventional subfolder names (`src`, `public`, `assets`, `docs`, …) never become projects of their own.

Categories appear as filters in the sidebar. Set `categoryDepth` to `0` to disable the grouping and read every direct child as a project again, or lower it to limit how deep categories may nest.

Project metadata and launchers may be discovered recursively within each project. Large dependency and build directories are skipped automatically.

### Browser button

The green *Open in browser* action only appears when a running web server can actually answer. A local domain counts only if its document root holds an `index.php`, or an `index.html` that is not raw source — a bundler config or a `package.json` next to a `src/` directory means the folder still needs a build. Projects that only run through `npm run dev` therefore show their launcher instead of a link that would lead to a directory listing.

When DevHub itself is inside the selected workspace, it remains visible so you can open it and use the Git workbench. Its own launch actions are hidden to prevent starting a second DevHub server on the same port.

## Local stacks

DevHub talks to your local web stack through a small provider model, so the dashboard looks the same everywhere while the commands differ per platform.

| Stack | Platforms | Local domains | Service controls |
| --- | --- | --- | --- |
| Laragon | Windows | Apache virtual hosts (`auto.*.conf`) and paths below the Apache `DocumentRoot` | Start/stop Apache, open Laragon, reload virtual hosts |
| Herd | macOS, Windows | Parked paths and linked sites from Herd's Valet configuration, HTTPS when a certificate exists | `herd start`, `herd stop`, `herd restart`, open Herd |
| Valet | macOS, Linux | Parked paths and linked sites from `~/.config/valet` | `valet start`, `valet stop`, `valet restart` |

Set `stack` to `auto` (default) to pick whatever is installed—Laragon first on Windows, then Herd, then Valet—or force one of `laragon`, `herd`, `valet`, or `none`.

## Production mode

Build and run the compiled server:

```bash
npm run build
npm start
```

The default address is [http://localhost:7331](http://localhost:7331). DevHub only accepts local connections unless remote access is explicitly enabled.

## Configuration

Most users only need `npm run setup` and the workspace control in the UI. For manual changes, copy the example configuration:

```bash
cp devhub.config.example.json devhub.config.json
```

On Windows (PowerShell):

```powershell
Copy-Item devhub.config.example.json devhub.config.json
```

Important options:

| Option | Default | Purpose |
| --- | --- | --- |
| `host` | `127.0.0.1` | Address the local server binds to |
| `publicHost` | `devhub` | Hostname used by the Windows installer and accepted in the `Host` header |
| `publicUrl` | `null` | Address shown in the UI when DevHub is reachable through a proxy such as `http://devhub.test` |
| `port` | `7331` | DevHub HTTP port |
| `scanRoot` | `..` | Workspace containing the project folders (`~` is allowed) |
| `categoryDepth` | `3` | Levels of category folders above the projects (`0` disables grouping) |
| `maxDepth` | `5` | Maximum metadata scan depth per project |
| `maxEntriesPerProject` | `15000` | Safety limit for scanned entries |
| `stack` | `auto` | `auto`, `laragon`, `herd`, `valet`, or `none` |
| `laragonRoot` | `C:\laragon` | Laragon installation directory (Windows) |
| `herdRoot` | platform default | Herd data directory (`~/Library/Application Support/Herd` on macOS, `~/.config/herd` on Windows) |
| `editor` | `auto` | Editor: command, absolute path, or macOS app name (`Cursor`, `Visual Studio Code`) |
| `terminal` | `auto` | Terminal: command, absolute path, or macOS app name (`iTerm`, `Terminal`) |
| `autostartMode` | `dev` | `dev` for the watcher or `production` for the compiled server |
| `ignore` | `[]` | Additional directory names to ignore |

Environment variables override file configuration:

- `DEVHUB_ROOT`
- `DEVHUB_PORT`
- `DEVHUB_HOST`
- `DEVHUB_PUBLIC_HOST`
- `DEVHUB_PUBLIC_URL`
- `DEVHUB_STACK`
- `DEVHUB_AUTOSTART_MODE`

When `DEVHUB_ROOT` is set, the workspace is intentionally locked and cannot be changed from the UI. Binding to a non-loopback address additionally requires `DEVHUB_ALLOW_REMOTE=1`.

## Autostart

```bash
npm run autostart:install
npm run autostart:uninstall
```

The installer picks the mechanism for your platform and writes its output to `.devhub/autostart.log`:

- **Windows** — creates the `DevHub Node` scheduled task for the current user, adds the configured `publicHost` to the hosts file, and starts DevHub without a visible terminal window. Requires a UAC confirmation. `npm run windows:install` and `npm run windows:uninstall` remain available as aliases.
- **macOS** — writes `~/Library/LaunchAgents/de.devhub.node.plist` and loads it with `launchctl`. The agent inherits your current `PATH`, so `npm`, `php`, `git`, and `herd` stay reachable.
- **Linux** — writes `~/.config/systemd/user/devhub.service` and enables it with `systemctl --user`.

With Herd, the setup assistant can additionally run `herd proxy devhub http://127.0.0.1:7331`, which makes DevHub available at `http://devhub.test` without touching the hosts file.

## Project discovery

DevHub uses existing project files instead of a central registry. Among other signals, it reads:

- `package.json` scripts and dependencies;
- `composer.json` packages;
- Git metadata;
- README headings and descriptions;
- HTML and PHP entry points;
- `start.sh`, `start.bat`, `start.cmd`, and `start.ps1`; and
- optional `thumbnail.jpg`, `thumbnail.png`, `thumbnail.webp`, or `thumbnail.gif` files.

Only scripts and files inside the selected workspace are considered. Launch actions still execute local code with your user permissions, so only start projects you trust.

## Development

```bash
npm run check    # TypeScript type-check
npm test         # Node test suite
npm run build    # Compile to dist/
npm run verify   # Run all checks above
```

Repository structure:

```text
public/      Browser UI (HTML, CSS, JavaScript)
runtime/     Static preview server
scripts/     Windows autostart helpers (PowerShell)
src/         TypeScript server, scanner, Git, process management,
             stack providers (laragon.ts, herd.ts), platform helpers,
             setup assistant, and autostart installers
tests/       Scanner, configuration, Git, process, stack, and setup tests
```

## Security model

- The server binds to a loopback address and rejects non-local clients by default.
- State-changing API requests require a session-specific token.
- The UI is served with a restrictive Content Security Policy.
- Absolute project paths are not included in public project API objects.
- Local configuration, logs, build output, and dependencies are excluded from Git.

If you intentionally expose DevHub beyond your own machine, review the security implications first. It can launch processes, access repositories, and perform Git operations with the permissions of the DevHub process.

## Contributing

Issues and pull requests are welcome. Please run `npm run verify` before submitting a change.
