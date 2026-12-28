<div align="center">

# Requests

> **Legacy.** This plugin is retired as of December 2026. Orca now covers this natively. The code stays here for reference.

**Answer your waiting Claude chats from one inbox.**

An Orca panel and a small Claude Code plugin. The panel lists every chat whose turn has ended, grouped by project, with the question it asks. Pick an option or type a reply, and the panel sends it to that chat.

[![Version](https://img.shields.io/badge/version-0.9.0-2f6feb)](https://github.com/sydneydesign/requests/commits/main)
[![License: MIT](https://img.shields.io/badge/license-MIT-2f6feb)](LICENSE)
[![Node.js 18+](https://img.shields.io/badge/node-%E2%89%A518-2f6feb)](https://nodejs.org)
[![Orca 1.4.248+](https://img.shields.io/badge/orca-%E2%89%A51.4.248-2f6feb)](https://github.com/stablyai/orca)
[![No dependencies](https://img.shields.io/badge/dependencies-none-2f6feb)](#how-it-works)

[Install](#install) · [Usage](#usage) · [How it works](#how-it-works) · [Updating](#updating) · [Troubleshooting](#troubleshooting) · [Development](#development)

![The Requests panel in light and dark themes, with one chat open and its two options as buttons](docs/panel.png)

</div>

## Why

You run several Claude chats at once, in several projects. Each one stops when it finishes or needs a decision. To find out which ones wait on you, you have to visit every tab. Requests collects them in one list. You answer each one without leaving the list.

## Features

- **Only what waits on you.** A chat shows up when its turn ends or when it waits for a permission. Chats that are still working stay out.
- **Grouped by project.** The project that has waited longest comes first.
- **The question, not the whole reply.** Each row shows the chat's name and the question it ends with. Open a row to read the full message.
- **Answer in place.** Numbered choices become buttons. Press `1` to `9`, or type a reply and press Enter. The panel sends it to the chat.
- **Dismiss.** Hide a chat until it says something new.
- **Status bar counter.** It shows how many chats wait on you. It turns orange when a chat waits for a permission.
- **No logging.** Claude does no bookkeeping. The panel reads Orca's own agent list.
- **Local and dependency-free.** Node.js built-ins only. No network calls.

## Requirements

| Tool | Version |
| --- | --- |
| [Orca](https://github.com/stablyai/orca) | 1.4.248 or later, with `orca agent list` |
| [Claude Code](https://claude.com/claude-code) | Any current version |
| [Node.js](https://nodejs.org) | 18 or later |

## Install

### 1. Orca

Orca has no command that installs a plugin from GitHub. Load a copy of this repository as a development folder:

```sh
git clone https://github.com/sydneydesign/requests
orca plugin dev load requests
```

Orca shows what the plugin needs. Orca then prints the same command with `--approve`. Run it to confirm.

### 2. Claude Code (optional)

```text
/plugin marketplace add sydneydesign/requests
/plugin install requests@requests
```

The Claude Code plugin is optional. It tells Claude to end each reply with one question and numbered choices. The panel works without it, but it finds fewer questions and fewer buttons.

### 3. Start a new Claude Code session

The plugin loads its instructions when a session starts.

## Usage

1. Work with Claude in Orca as usual.
2. Open the flag icon in Orca's right sidebar.
3. Click a row to open it. The row shows Claude's last message.
4. Answer the chat:
   - Press a numbered button, or press `1` to `9`.
   - Or type a reply and press Enter. Shift+Enter adds a new line.
5. The panel sends the answer. The chat starts working, and the row leaves the list.

Other actions:

- **Go to chat** switches Orca to the chat's terminal.
- **Dismiss** hides the chat until it says something new. **Undo** in the toast brings it back.
- `j` and `k` move between chats.
- The display button (the sliders icon) filters the list to one project.

### What each dot means

| Dot | Meaning |
| --- | --- |
| Orange | The chat waits for a permission. Answer it in the chat. |
| Blue | The chat ends with a question. |
| Grey ring | The chat finished its turn and asks nothing. |

### When you cannot reply from the panel

| Case | What the panel shows |
| --- | --- |
| The chat waits for a permission | A note to answer the menu in the chat, plus **Go to chat**. |
| The chat's terminal is closed or asleep | A note to reopen its workspace in Orca. |
| The chat is an Orca chat, not a terminal | A note to answer it in Orca. |

## How it works

```mermaid
flowchart LR
  O["Orca<br/>agent list, terminal list"] -- "every 5 s" --> W["Worker<br/>orca/worker.mjs"]
  W -- "rows" --> P["Panel<br/>and status bar counter"]
  P -- "reply" --> W
  W -- "terminal send" --> O
  C["Claude Code plugin<br/>INSTRUCTIONS.md"] -. "question last,<br/>numbered choices" .-> O
```

- **The worker** runs `orca agent list` and `orca terminal list` every 5 seconds. It keeps the agents in state `done` or `blocked`. Agents that are `working`, or `waiting` on background work, stay out.
- **The question.** The worker reads each agent's last message. The question is the last paragraph with a question mark. A numbered list right after the question becomes the options. A `## Options` heading also works.
- **The reply.** The worker finds the chat's live terminal and runs `orca terminal send --enter` with your text.
- **Dismissals** go to `~/.requests/inbox.json`. Each one stores the time of the chat's last message. A newer message brings the chat back. `REQUESTS_INBOX_FILE` overrides the location.
- **The Claude Code plugin** prints `claude/INSTRUCTIONS.md` when a session starts. It has no other hooks and no command.

## Privacy

Requests runs on your computer only. It makes no network calls. It talks only to your local Orca.

## Updating

**Orca.** In the folder you cloned, run:

```sh
git pull
```

Orca reloads the plugin when its files change. If the new version asks for new access, the panel stops until you approve it. `orca plugin list` then shows the plugin as `pending`. Run `orca plugin dev load <folder>` and confirm with the `--approve` command it prints.

**Claude Code.** Run `/plugin marketplace update requests`, then start a new session.

**From 0.8.0 and earlier.** The old request list stays in `~/.requests/requests.json`. The panel no longer reads it. Delete it when you no longer need it.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| The panel shows "Couldn't read Orca's agents". | Run `orca agent list --json` in a terminal. Update Orca if the command is unknown. |
| A chat that waits on you is missing. | Orca lists a terminal agent only after it first reports. Send it one message from its tab. |
| A row shows the first line of the reply instead of a question. | Claude did not end with a question mark. Install the Claude Code plugin. |
| **Send** says the chat is closed. | Its terminal is gone. Reopen its workspace in Orca, then answer there. |
| Clicking the counter does not open the panel. | Orca does not let plugins open their own panel. Use the flag icon in the right sidebar. |

## Development

Load this folder in both apps:

- **Orca:** Settings → Plugins → Development folders, or `orca plugin dev load <folder>`.
- **Claude Code:** `claude plugin marketplace add <folder>`, then `claude plugin install requests@requests`.

Orca reloads the plugin when its files change.

Run the tests:

```sh
node --test tests/inbox.test.mjs
```

`dev/inbox-harness.html` renders the panel against fake agents, without Orca. It is not part of the plugin. It loads ES modules, so serve the folder first, for example with `npx --yes serve -l 4173 .`. Then open `http://localhost:4173/dev/inbox-harness.html`. It takes these URL parameters:

| Parameter | Values |
| --- | --- |
| `data` | `demo`, `worst`, `empty` |
| `theme` | `light`, `dark` |
| `open` | `1` for the first row, or an agent ID such as `a1` |

```text
claude/              Claude Code plugin
  INSTRUCTIONS.md    What Claude reads when a session starts
  bin/context.mjs    SessionStart hook
orca/                Orca plugin
  inbox.mjs          Turns Orca's agents into rows (no I/O)
  worker.mjs         Polls Orca, serves the panel, sends replies
  panel/             Panel UI
tests/               Tests for inbox.mjs
dev/                 Panel test harness
```

## License

[MIT](LICENSE) © 2026 Sydney
