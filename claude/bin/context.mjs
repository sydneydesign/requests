#!/usr/bin/env node
// Run by the Claude Code hooks. Whatever it prints goes into Claude's context.
//   start    → when a session starts: the instructions and the open requests.
//   message  → with every user message: marks this chat's updates as read, plus a short reminder.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { STALE_MINUTES, STATUS_NAME, age, filePath, isForgotten, isStale, isUnread, markChatSeen, modify, originFromEnv, read, sameChat, sameProject } from './store.mjs'
import { detectProject, language } from './project.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const cli = `node "${path.join(here, 'requests.mjs')}"`

// Claude Code sends the hook's data as JSON on stdin. For "message" it holds the prompt.
let input = {}
try {
  input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}')
} catch {}
const prompt = typeof input.prompt === 'string' ? input.prompt : ''

// The project this session works in: the same one the CLI logs to.
let project
try {
  project = detectProject(input.cwd || process.cwd(), read())
} catch {
  project = detectProject(input.cwd || process.cwd())
}

// Prompts that no person typed: subagent hand-backs, task notifications, messages from other
// sessions and Orca orchestration. They must not mark anything as read or repeat the reminders.
const MACHINE_PROMPT = [
  /^\s*<task-notification>/,
  /^\s*\[SYSTEM NOTIFICATION/,
  /<agent-message\b/,
  /^\s*Another Claude session sent a message/,
  /^\s*You have \d+ (new )?orchestration messages?/i
]
const isMachinePrompt = (p) => MACHINE_PROMPT.some((re) => re.test(p))

// A worker that an orchestrator dispatched. Its coordinator logs the user's requests, so the
// worker must not log its brief as a request of its own.
const isWorkerPrompt = (p) => /You are a dispatched worker/i.test(p) || /Your task ID is:?\s*task_/i.test(p)

const short = (s, n) => (s.length > n ? s.slice(0, n - 3) + '…' : s)

function openRequests() {
  let data
  try {
    data = read()
  } catch (error) {
    return `(Couldn't read the list: ${error.message})`
  }
  // This goes into every new session's context, so it is capped:
  // at most 12 threads and 4 requests per thread, the ones waiting on the user first.
  const MAX_THREADS = 12
  const MAX_ITEMS = 4
  const order = { need: 0, run: 1, queue: 2 }
  const lines = []
  let hiddenThreads = 0
  const threads = [...data.threads].sort((a, b) => b.updated.localeCompare(a.updated))
  for (const t of threads) {
    const items = data.items
      .filter((i) => i.thread === t.id && i.status !== 'done')
      .sort((a, b) => order[a.status] - order[b.status])
    if (!items.length) continue
    if (lines.length >= MAX_THREADS) {
      hiddenThreads++
      continue
    }
    let l = `- ${t.topic} (${t.project}): ` + items.slice(0, MAX_ITEMS).map((i) => `${i.id} ${short(i.title, 60)} [${STATUS_NAME[i.status]}]`).join('; ')
    if (items.length > MAX_ITEMS) l += `; and ${items.length - MAX_ITEMS} more`
    lines.push(l)
  }
  if (hiddenThreads) lines.push(`- and ${hiddenThreads} more threads with open requests (see them with "list")`)
  let out = lines.length ? `Threads with open requests:\n${lines.join('\n')}` : 'No open requests.'

  // Finished threads of this project, so a new request about the same topic reuses the name.
  const week = Date.now() - 7 * 86_400_000
  const finished = threads
    .filter((t) => sameProject(t.project, project) && Date.parse(t.updated) > week)
    .filter((t) => data.items.some((i) => i.thread === t.id) && data.items.every((i) => i.thread !== t.id || i.status === 'done'))
    .slice(0, 10)
    .map((t) => t.topic)
  if (finished.length) out += `\nThreads in ${project} finished this week (reuse the name if a request fits): ${finished.join('; ')}`

  // Requests of this project that nobody has touched for over a day: probably done or abandoned.
  const forgotten = data.items
    .filter((i) => isForgotten(i) && inThisProject(data, i))
    .sort((a, b) => a.updated.localeCompare(b.updated))
  if (forgotten.length) {
    const shown = forgotten.slice(0, 6).map((i) => `${i.id} ${short(i.title, 50)} [${STATUS_NAME[i.status]}, ${age(i.updated)}]`)
    out += `\n\nIn ${project}, untouched for over a day: ${shown.join('; ')}${forgotten.length > 6 ? `, and ${forgotten.length - 6} more` : ''}. When the user's work touches one, close it if it is addressed.`
  }
  return out
}

function inThisProject(data, item) {
  const t = data.threads.find((t) => t.id === item.thread)
  return Boolean(t) && sameProject(t.project, project)
}

const mode = process.argv[2]
if (mode === 'start') {
  const lang = language(filePath())
  const languageRule = lang
    ? `Write titles, answers and questions in ${lang}, whatever language the user or the project's instructions use.`
    : "Write titles, answers and questions in the language the user writes to you in, even when the project's instructions use another one."
  const instructions = fs
    .readFileSync(path.join(here, '..', 'INSTRUCTIONS.md'), 'utf8')
    .replaceAll('{{CLI}}', cli)
    .replaceAll('{{LANGUAGE}}', languageRule)
  console.log(`${instructions}\nThis session's project: ${project}.\n${openRequests()}`)
} else if (mode === 'message') {
  if (isWorkerPrompt(prompt)) {
    console.log('[requests] You are a dispatched worker. Do not log or update requests: your coordinator does that for the user.')
  } else if (!isMachinePrompt(prompt)) {
    markThisChatSeen()
    console.log(`[requests] If this message brings new requests or moves an existing one, log it with ${cli} (instructions at the start of the session). If the list changes, end your reply with the → line.`)
    const waiting = waitingOnUser()
    if (waiting) console.log(waiting)
    const stale = staleInThisChat()
    if (stale) console.log(stale)
  }
}

// The user just wrote in this chat, so they have read what Claude said here: mark this chat's
// unread requests as read. Only writes when there is something to mark.
function markThisChatSeen() {
  const origin = originFromEnv()
  if (!origin) return
  try {
    const data = read()
    if (!data.items.some((i) => isUnread(i) && sameChat(i.origin, origin))) return
    modify((d) => markChatSeen(d, origin))
  } catch {}
}

// Reminds Claude, with every message, what is still waiting on the user, so a reply about
// something else never closes it by accident. Names only this chat's and this project's
// requests; the rest is a count. Prints nothing when nothing is waiting.
function waitingOnUser() {
  let data
  try {
    data = read()
  } catch {
    return ''
  }
  const origin = originFromEnv()
  const waiting = data.items
    .filter((i) => i.status === 'need')
    .sort((a, b) => b.updated.localeCompare(a.updated))
  if (!waiting.length) return ''
  const here = waiting.filter((i) => (origin && sameChat(i.origin, origin)) || inThisProject(data, i))
  const elsewhere = waiting.length - here.length
  const others = elsewhere ? `${elsewhere} more in other projects` : ''
  if (!here.length) return `[requests] ${elsewhere} ${elsewhere > 1 ? 'requests' : 'request'} in other projects ${elsewhere > 1 ? 'wait' : 'waits'} on the user. Not this chat's: leave them alone.`
  const shown = here.slice(0, 5).map((i) => `[${i.id}] ${short(i.title, 50)}`)
  const more = [here.length > 5 ? `${here.length - 5} more here` : '', others].filter(Boolean).join(', ')
  return `[requests] Still waiting on the user: ${shown.join('; ')}${more ? ` (and ${more})` : ''}. Keep them open unless this message answers them.`
}

// Work handed to workers or other sessions often finishes in a later turn, and then nothing
// reminds Claude to close it. Lists this chat's requests in progress with no update for a while.
// Outside Orca there is no chat to match, so it lists this project's.
function staleInThisChat() {
  let data
  try {
    data = read()
  } catch {
    return ''
  }
  const origin = originFromEnv()
  const stale = data.items
    .filter((i) => isStale(i) && (origin ? sameChat(i.origin, origin) : inThisProject(data, i)))
    .sort((a, b) => a.updated.localeCompare(b.updated))
  if (!stale.length) return ''
  const shown = stale.slice(0, 5).map((i) => `[${i.id}] ${short(i.title, 50)}`)
  const more = stale.length > 5 ? `, and ${stale.length - 5} more` : ''
  return `[requests] In progress with no update for over ${STALE_MINUTES} min (3 h when handed off): ${shown.join('; ')}${more}. Close the ones that are done; leave the rest.`
}
