// Orca plugin worker. Every few seconds it asks Orca which agents wait on the user, hands that
// inbox to the panel and keeps the status bar counter up to date. It also sends the user's
// replies to the right chat. Orca starts it when the plugin is enabled (because it has a status
// bar item) and keeps it running.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildInbox, pruneDismissed } from './inbox.mjs'

const POLL_MS = 5000

// The worker talks to Orca through Orca's own command-line tool, which ships with the app.
// The worker runs as the user, so it can call it.
function orcaBin() {
  const win = process.platform === 'win32'
  const candidates = [
    process.env.ORCA_CLI_BIN_DIR && path.join(process.env.ORCA_CLI_BIN_DIR, win ? 'orca.exe' : 'orca'),
    // The worker runs in Orca's own executable, and the CLI ships next to it. The worker's
    // environment has no LOCALAPPDATA, so this is how it finds the CLI on Windows.
    win && path.join(path.dirname(process.execPath), 'resources', 'bin', 'orca.exe'),
    !win && path.join(path.dirname(process.execPath), '..', 'Resources', 'bin', 'orca'),
    '/Applications/Orca.app/Contents/Resources/bin/orca'
  ].filter(Boolean)
  return candidates.find((c) => fs.existsSync(c)) || 'orca'
}

function cliEnv() {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  // Orca gives the worker a trimmed Windows environment without APPDATA, and the CLI needs it
  // to find the running app.
  if (process.platform === 'win32' && env.USERPROFILE) {
    env.APPDATA ||= path.join(env.USERPROFILE, 'AppData', 'Roaming')
    env.LOCALAPPDATA ||= path.join(env.USERPROFILE, 'AppData', 'Local')
  }
  return env
}

// Runs the CLI with --json and returns its `result`, or throws with Orca's own message.
function orcaJson(args, timeout = 8000) {
  return new Promise((resolve, reject) =>
    // The worker runs inside Orca's Electron with ELECTRON_RUN_AS_NODE set. The CLI launcher
    // would pass it on and Orca would start as plain Node, so drop it.
    execFile(orcaBin(), [...args, '--json'], { timeout, env: cliEnv(), maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      let parsed = null
      try {
        parsed = JSON.parse(String(stdout || ''))
      } catch {}
      if (parsed?.ok) return resolve(parsed.result)
      const message = parsed?.error?.message || parsed?.error || String(stderr || error?.message || 'No answer from Orca').trim()
      reject(new Error(typeof message === 'string' ? message : JSON.stringify(message)))
    })
  )
}

// What the user dismissed, by agent session ID: ~/.requests/inbox.json.
function stateFile() {
  return process.env.REQUESTS_INBOX_FILE || path.join(os.homedir(), '.requests', 'inbox.json')
}
function readState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
    // Keeps only well-formed entries, so a damaged file can't break the inbox.
    const d = s && s.dismissed && typeof s.dismissed === 'object' ? s.dismissed : {}
    return { dismissed: Object.fromEntries(Object.entries(d).filter(([, at]) => Number.isFinite(at))) }
  } catch {
    return { dismissed: {} }
  }
}
// Never throws: a dismissal that fails to save only comes back after a restart.
function writeState(state, log = () => {}) {
  try {
    saveState(state)
  } catch (error) {
    log(`Couldn't save ${stateFile()}: ${error.message}`)
  }
}
function saveState(state) {
  const file = stateFile()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n')
  fs.renameSync(tmp, file)
}

let stopAll = () => {}

export default function activate(orca) {
  let state = readState()
  let agents = []
  let terminals = []
  let snapshot = { rows: [], error: null, at: 0 }
  let lastJson = ''

  function rebuild() {
    snapshot = { ...snapshot, rows: buildInbox(agents, terminals, state.dismissed) }
  }

  // One read at a time: a slow CLI call never stacks up behind the next poll.
  let reading = null
  function refresh() {
    reading ||= read().finally(() => (reading = null))
    return reading
  }

  async function read() {
    try {
      const [a, t] = await Promise.all([orcaJson(['agent', 'list']), orcaJson(['terminal', 'list'])])
      agents = Array.isArray(a?.agents) ? a.agents : []
      terminals = Array.isArray(t?.terminals) ? t.terminals : []
      const pruned = pruneDismissed(state.dismissed, agents)
      if (Object.keys(pruned).length !== Object.keys(state.dismissed).length) {
        state = { ...state, dismissed: pruned }
        writeState(state, orca.log)
      }
      snapshot = { rows: [], error: null, at: Date.now() }
      rebuild()
    } catch (error) {
      snapshot = { ...snapshot, error: `Couldn't read Orca's agents: ${error.message}` }
    }
    publish()
  }

  // Tells the panel and the counter, only when something changed.
  function publish(force = false) {
    const json = JSON.stringify({ rows: snapshot.rows, error: snapshot.error })
    if (!force && json === lastJson) return
    lastJson = json
    orca.panels.post('inbox.changed', snapshot)
    void counter()
  }

  async function counter() {
    if (!orca.host.has('statusBar.update')) return
    const rows = snapshot.rows
    const blocked = rows.filter((r) => r.state === 'blocked').length
    const text = rows.length ? `${rows.length} waiting on you` : 'All clear'
    // Orca refuses a tooltip over 256 characters.
    const fit = (s) => (s.length > 256 ? s.slice(0, 255) + '…' : s)
    const tooltip = fit(
      snapshot.error
        ? `Requests: ${snapshot.error}`
        : rows.length
          ? rows.slice(0, 4).map((r) => `${r.project}: ${r.ask}`).join('\n') + (rows.length > 4 ? '\n…' : '')
          : 'No chat is waiting on you'
    )
    // Orange when an agent is stuck on a permission; calm otherwise.
    const tone = snapshot.error ? 'danger' : blocked ? 'warning' : rows.length ? 'accent' : 'neutral'
    try {
      await orca.host.call('statusBar.update', { id: 'counter', text, tooltip, tone })
    } catch (error) {
      orca.log(`Couldn't update the counter: ${error.message}`)
    }
  }

  const rowById = (id) => snapshot.rows.find((r) => r.id === id) || null
  const agentById = (id) => agents.find((a) => a.orcaSessionId === id) || null

  orca.panels.handle('inbox.read', async () => {
    await refresh()
    return snapshot
  })

  // Types the reply into the chat's terminal and presses Enter. The agent then starts a turn,
  // so the row leaves the inbox until it finishes.
  // result: "sent", "gone" (the chat's terminal is closed), "changed" (the chat said something
  // new since the panel showed it, so the reply may answer the wrong question) or "failed".
  orca.panels.handle('inbox.send', async ({ id, text, seen }) => {
    const reply = String(text || '').trim()
    if (!reply) return { snapshot, result: 'failed', error: 'The reply is empty.' }
    await refresh()
    // Fresh data only: an old terminal handle could point at another program by now.
    if (snapshot.error) return { snapshot, result: 'failed', error: snapshot.error }
    const row = rowById(id)
    if (!row) return { snapshot, result: 'failed', error: 'That chat is no longer waiting.' }
    if (seen && row.updatedAt !== seen) return { snapshot, result: 'changed' }
    if (!row.handle) return { snapshot, result: 'gone' }
    try {
      // One token each (--flag=value): Orca's parser reads a value that starts with -- as a flag.
      await orcaJson(['terminal', 'send', `--terminal=${row.handle}`, `--text=${reply}`, '--enter'], 15000)
    } catch (error) {
      orca.log(`Couldn't send to ${row.handle}: ${error.message}`)
      return { snapshot, result: 'failed', error: error.message }
    }
    // Hide it now; Orca reports the new turn within a few seconds.
    state = { ...state, dismissed: { ...state.dismissed, [id]: row.updatedAt } }
    writeState(state, orca.log)
    rebuild()
    publish()
    return { snapshot, result: 'sent' }
  })

  // Switches Orca to the chat. result: "switched", "gone" or "failed".
  orca.panels.handle('inbox.goto', async ({ id }) => {
    await refresh()
    const row = rowById(id)
    if (!row?.handle) return { snapshot, result: 'gone' }
    try {
      await orcaJson(['terminal', 'switch', `--terminal=${row.handle}`])
      return { snapshot, result: 'switched' }
    } catch (error) {
      return { snapshot, result: 'failed', error: error.message }
    }
  })

  // Hides a row until its agent says something new. `undo` puts it back.
  orca.panels.handle('inbox.dismiss', async ({ id, undo }) => {
    const dismissed = { ...state.dismissed }
    if (undo) delete dismissed[id]
    else dismissed[id] = agentById(id)?.updatedAt || Date.now()
    state = { ...state, dismissed }
    writeState(state, orca.log)
    rebuild()
    publish()
    return snapshot
  })

  void refresh()
  const poll = setInterval(refresh, POLL_MS)

  stopAll = () => clearInterval(poll)
}

export function deactivate() {
  stopAll()
}
