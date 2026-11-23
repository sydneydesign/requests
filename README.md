<div align="center">

# Requests

**Follow what you ask Claude for, one thread at a time.**

A Claude Code plugin and an Orca panel. Claude splits your messages into requests, groups them by project and topic, and keeps their status up to date.

[![Version](https://img.shields.io/badge/version-0.8.0-2f6feb)](https://github.com/sydneydesign/requests/commits/main)
[![License: MIT](https://img.shields.io/badge/license-MIT-2f6feb)](LICENSE)
[![Node.js 18+](https://img.shields.io/badge/node-%E2%89%A518-2f6feb)](https://nodejs.org)
[![Orca 1.4.248+](https://img.shields.io/badge/orca-%E2%89%A51.4.248-2f6feb)](https://github.com/stablyai/orca)
[![No dependencies](https://img.shields.io/badge/dependencies-none-2f6feb)](#how-it-works)

[Install](#install) · [Usage](#usage) · [Statuses](#statuses) · [Command reference](#command-reference) · [Settings](#settings) · [How it works](#how-it-works) · [Development](#development)

![The Requests panel, grouped by project, in light and dark themes](docs/panel.png)

</div>

## Why

You send Claude Code several things in one message. Some get done right away. Some need a decision from you. Some wait for other work. A few days later, nobody remembers which. Requests keeps that list for you. Each request stays open until it is addressed, even after the chat it came from has closed.

## Features

- **One request per ask.** Claude splits each message into separate requests and logs them before it starts work.
- **Threads by topic.** Requests group into threads, such as "Pricing page" or "Login bug", inside each project.
- **Live status.** Each request is *needs you*, *in progress*, *queued* or *done*. Claude updates it as the work moves.
- **Reply from the panel.** **Reply** opens the chat the request came from and copies its reference.
- **List and board views.** Group by project or by status, or see the requests as columns.
- **Status bar counter.** The counter turns orange only when something new needs you.
- **Idle detection.** The panel flags work with no update for a while. Claude gets the same reminder.
- **Local and dependency-free.** Everything stays in one JSON file on your computer. The plugin uses Node.js built-ins only.

## Requirements

| Tool | Version |
| --- | --- |
| [Orca](https://github.com/stablyai/orca) | 1.4.248 or later |
| [Claude Code](https://claude.com/claude-code) | Any current version |
| [Node.js](https://nodejs.org) | 18 or later |

## Install

### 1. Orca

Orca has no command that installs a plugin from GitHub. Load a copy of this repository as a development folder:

```sh
git clone https://github.com/sydneydesign/requests
orca plugin dev load requests
```

Orca shows what the plugin needs. The plugin runs only its own code. Orca then prints the same command with `--approve`. Run it to confirm.

### 2. Claude Code

```text
/plugin marketplace add sydneydesign/requests
/plugin install requests@requests
```

### 3. Start a new Claude Code session

The plugin loads its instructions when a session starts.

## Usage

1. Talk to Claude as usual. When the list changes, Claude ends its reply with a line such as `→ 2 logged, 1 closed: Pricing page (2), Login bug (1)`.
2. Open the flag icon in Orca's right sidebar.
3. To answer a request, press **Reply**. Orca switches to the chat the request came from and copies its reference. Paste it and write your answer after it: `[k3fp] the second option`. Claude then moves the request on.

### List view

- The list groups requests by project.
- Inside each project, requests that need you come first. In-progress requests come next, then queued ones.
- Done requests fold into one line per project.
- The display button (the sliders icon) groups by status, filters to one project, or shows all done requests instead of today's.
- New updates from Claude show in bold with a dot. They count as read when you open them in the panel or write in their chat.

### Board view

Press **Board** at the top of the panel. The board shows one column per status. **List** switches back. The panel remembers the last view.

![The Requests board in light and dark themes](docs/board.png)

- Each card shows the request ID, the time since its last change, the title, and Claude's question or the thread.
- Click a card to see what you said and Claude's answer. The card offers **Reply** (or **Go to chat** when there is no question) and **Mark done**.
- Widen the right sidebar to fit more columns. In a narrow sidebar, the columns scroll sideways.

## Statuses

| Status | Meaning |
| --- | --- |
| **Needs you** | Claude waits for a decision, an answer, or a task only you can do. |
| **In progress** | Claude, a subagent or another session works on it. |
| **Queued** | It waits for other work, for another person, or is parked for later. |
| **Done** | It is addressed. You can reopen it from the panel. |

**Idle requests.** An in-progress request with no update for 30 minutes shows "idle" in orange. For work handed to a subagent or another session, the limit is 3 hours. An idle request is probably finished and never closed. Mark it done, or tell Claude.

Claude also gets reminders:

- With every message you type, Claude sees its own idle requests in that chat.
- With every message you type, Claude sees what waits on you in that chat and project. Other projects appear only as a count.
- When a session starts, Claude sees the project's requests that nobody touched for over a day, and the threads finished this week, so it reuses their names.

**What Claude logs.** Claude logs anything that involves work, even work it finishes in the same reply. It skips quick questions it answers on the spot.

## Command reference

Claude uses this command. You can run it too:

```sh
node claude/bin/requests.mjs <command> [options]
```

| Command | What it does |
| --- | --- |
| `new --thread T --title X [--said S] [--context C] [--status S] [--quiet]` | Logs a request. Creates the thread if it does not exist. Warns when a similar thread exists. `--quiet` prints only the ID. |
| `update <id> [--status S] [--answer A] [--question Q \| --clear-question]` | Changes a request. Also takes `--title`, `--thread` (moves it), `--context`, `--via`, `--file` and `--quiet`. |
| `show <id>` | Prints one request in full: what you said, the question, the answer and the files. |
| `list [--project P] [--done] [--needs-you]` | Lists open requests by thread, with their IDs, ages and open questions. |
| `remove <id>` | Deletes one request. |
| `clean [--days 14] [--project P] [--yes]` | Deletes requests done more than N days ago. Below one day, it needs `--yes`. |
| `config [--language L]` | Shows the settings and this folder's project. `--language` sets the language; `none` removes it. |
| `path` | Prints the location of the list file. |

`--context` records what a short reply agreed to. For example, `--said "yes" --context "the second layout"`. The panel shows it above what you said.

The command takes the statuses `needs-you`, `working`, `queued` and `done`. The file stores them as `need`, `run`, `queue` and `done`.

## How it works

Requests has two parts. Both share one file, `~/.requests/requests.json`.

```mermaid
flowchart LR
  A["Claude Code plugin<br/>instructions, reminders,<br/>requests.mjs"] -- "new, update" --> F[("~/.requests/<br/>requests.json")]
  F -- "watches" --> B["Orca plugin<br/>panel, status bar counter"]
  B -- "Mark done, reopen, remove" --> F
```

- **The Claude Code plugin** gives Claude its instructions when a session starts, plus the command that logs and updates requests. Each request records the Orca chat that last updated it.
- **The Orca plugin** watches the file. It shows the panel in the right sidebar and the counter in the status bar.
- **Writes are safe.** A lock stops two sessions from overwriting each other. Each write replaces the file in one step, so Orca never reads half a file.
- **Only your messages count.** Subagent reports, task notifications and messages from other sessions do not trigger reminders and do not mark anything as read.
- **Workers stay quiet.** A worker that an orchestrator dispatches does not log requests. Its coordinator does.

## Settings

**Project.** The command takes the project name from the git repository. Every worktree of a repository logs to the same project. An existing project keeps its spelling, so `easy-one` logs to `Easy One`. To override it, set `REQUESTS_PROJECT` or pass `--project`.

**Language.** By default, Claude writes titles, answers and questions in the language you write in. To fix one language for every project, run:

```sh
node claude/bin/requests.mjs config --language English
```

The setting goes to `~/.requests/config.json`. The `REQUESTS_LANGUAGE` environment variable overrides it.

## Privacy

Requests runs on your computer only. It makes no network calls. The list does not sync between machines.

## Updating

**Orca.** In the folder you cloned, run:

```sh
git pull
```

Orca reloads the plugin when its files change. If the new version asks for new access, the panel stops until you approve it. `orca plugin list` then shows the plugin as `pending`. Run `orca plugin dev load <folder>` and confirm with the `--approve` command it prints.

**Claude Code.** Run `/plugin marketplace update requests`, then start a new session.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Claude Code asks for permission each time it logs a request. | Allow `node …/requests.mjs` in `/permissions`. |
| You deleted a request by mistake. | Find it in `~/.requests/removed.jsonl`. Deletes from the panel and from `clean` both go there. |
| A request offers **Copy reference** instead of **Reply**. | It was logged before version 0.4.0 and does not know its chat. |
| **Reply** does not jump to the exact message. | **Reply** and **Go to chat** open the chat's tab, not a message in it. |
| Clicking the counter does not open the panel. | Orca does not let plugins open their own panel. Use the flag icon in the right sidebar. |

## Development

Load this folder in both apps:

- **Orca:** Settings → Plugins → Development folders, or `orca plugin dev load <folder>`.
- **Claude Code:** `claude plugin marketplace add <folder>`, then `claude plugin install requests@requests`.

Orca reloads the plugin when its files change.

`dev/panel-harness.html` renders the panel against test data in any browser, without Orca. It is not part of the plugin. It takes these URL parameters:

| Parameter | Values |
| --- | --- |
| `data` | `demo`, `worst`, `empty`, `one`, `huge` |
| `view` | `board`, `list` |
| `group` | `project`, `status` |
| `theme` | `light`, `dark` |

```text
claude/              Claude Code plugin
  INSTRUCTIONS.md    What Claude reads when a session starts
  bin/context.mjs    SessionStart and UserPromptSubmit hooks
  bin/requests.mjs   The command Claude uses
  bin/store.mjs      Reads and writes the list (shared with Orca)
orca/                Orca plugin
  worker.mjs         Watches the file, serves the panel
  panel/             Panel UI
dev/                 Panel test harness
```

## License

[MIT](LICENSE) © 2026 Sydney
