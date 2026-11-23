#!/usr/bin/env node
// The command Claude uses to log and update the user's requests.
// Help: node requests.mjs help
import path from 'node:path'
import { STATUS_NAME, add, age, archive, clean, count, filePath, findItem, modify, originFromEnv, read, remove, sameProject, threadOf, update } from './store.mjs'

const HELP = `Usage: node requests.mjs <command> [options]

  new      --thread T --title X [--project P] [--said "..."] [--status working]
           [--via V] [--answer A] [--question Q] [--file F]... [--quiet]
           Logs a request. Creates the thread (thread + project) if it doesn't exist.
           --quiet prints only the new id.
  update   <id> [--status needs-you|working|queued|done] [--answer A] [--question Q]
           [--clear-question] [--title X] [--via V] [--file F]... [--quiet]
  show     <id>                        Everything about one request: said, question, answer, files.
  list     [--project P] [--done] [--needs-you]
           Open requests, grouped by thread, with their ids and the open questions.
           Also names the threads changed in the last 7 days whose requests are all done.
  remove   <id>
  clean    [--days 14] [--project P] [--yes]
           Deletes requests done more than N days ago. Below 1 day it needs --yes.
           Deleted requests are kept in removed.jsonl next to the list.
  path                                 Where the file is.

Statuses: needs-you (waiting on the user), working, queued, done.`

// Options that take a value, and flags that don't.
const VALUED = ['thread', 'title', 'project', 'said', 'status', 'via', 'answer', 'question', 'file', 'days']
const FLAGS = ['done', 'needs-you', 'quiet', 'clear-question', 'yes', 'help']

// A valued option always takes the next argument, even when it starts with "--" ("--column
// comes back"), unless that argument is itself an option name. Windows PowerShell 5.1 drops
// empty strings, so `--question ""` arrives as `--question` followed by the next option.
function parseArgs(argv) {
  const positional = []
  const options = { files: [] }
  const isOption = (a) => typeof a === 'string' && /^--[a-z-]+(=|$)/.test(a) && [...VALUED, ...FLAGS].includes(a.slice(2).split('=')[0])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) {
      positional.push(a)
      continue
    }
    const eq = a.indexOf('=')
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2)
    let value
    if (eq > 0) value = a.slice(eq + 1)
    else if (FLAGS.includes(name)) value = true
    else if (argv[i + 1] === undefined || isOption(argv[i + 1])) value = true
    else value = argv[++i]
    if (name === 'file') options.files.push(String(value))
    else options[name] = value
  }
  return { command: positional[0], positional: positional.slice(1), options }
}

const ALLOWED = {
  new: ['thread', 'title', 'project', 'said', 'status', 'via', 'answer', 'question', 'quiet', 'files'],
  update: ['status', 'answer', 'question', 'clear-question', 'title', 'via', 'quiet', 'files'],
  show: ['files'],
  list: ['project', 'done', 'needs-you', 'files'],
  remove: ['files'],
  clean: ['days', 'project', 'yes', 'files'],
  path: ['files'],
  help: ['files']
}

function checkOptions(command, options) {
  for (const k of Object.keys(options)) {
    if (!ALLOWED[command].includes(k)) throw new Error(`"--${k}" doesn't apply to "${command}". See: node requests.mjs help`)
  }
  for (const [k, v] of Object.entries(options)) {
    if (v !== true || FLAGS.includes(k)) continue
    if (k === 'question') throw new Error('Missing a value for --question. To remove the question, use --clear-question.')
    throw new Error(`Missing a value for --${k}.`)
  }
}

const line = (item, thread) => `${item.id}  ${thread ? thread.topic + ' — ' : ''}${item.title}  [${STATUS_NAME[item.status]}]`

function list(options) {
  const data = read()
  const showDone = Boolean(options.done)
  const onlyNeed = Boolean(options['needs-you'])
  const project = typeof options.project === 'string' ? options.project : null
  const threads = data.threads
    .filter((t) => !project || sameProject(t.project, project))
    .sort((a, b) => b.updated.localeCompare(a.updated))
  const out = []
  const recentDone = []
  const week = Date.now() - 7 * 86_400_000
  for (const t of threads) {
    const all = data.items.filter((i) => i.thread === t.id)
    const items = all.filter((i) => (onlyNeed ? i.status === 'need' : showDone || i.status !== 'done'))
    if (!items.length) {
      if (!onlyNeed && all.length && Date.parse(t.updated) > week) recentDone.push(`${t.topic} (${t.project})`)
      continue
    }
    out.push(`${t.topic}  (${t.project})`)
    for (const i of items) {
      out.push(`  ${line(i)}  ${age(i.updated)} ago`)
      if (i.status === 'need' && i.question) out.push(`      ? ${i.question}`)
    }
  }
  if (recentDone.length) out.push('', `Threads changed in the last 7 days, all done (reuse the name if a new request fits): ${recentDone.join('; ')}`)
  const n = count(data)
  out.push('', `${n.need} need the user, ${n.run} in progress, ${n.queue} queued, ${n.done} done.`)
  if (!threads.length) out.unshift('No threads yet.')
  return out.join('\n')
}

function show(id) {
  const data = read()
  const item = findItem(data, id)
  const t = threadOf(data, item)
  const out = [line(item, t), `Project: ${t ? t.project : '-'}`, `Created ${age(item.created)} ago, updated ${age(item.updated)} ago`]
  if (item.via) out.push(`Via: ${item.via}`)
  if (item.said) out.push(`Said: ${item.said}`)
  if (item.question) out.push(`Question: ${item.question}`)
  if (item.answer) out.push(`Answer: ${item.answer}`)
  if (item.files?.length) out.push(`Files: ${item.files.join(', ')}`)
  return out.join('\n')
}

function main() {
  const { command, positional, options } = parseArgs(process.argv.slice(2))
  if (!command || command === 'help' || options.help) return HELP
  if (!ALLOWED[command]) throw new Error(`Unknown command "${command}".\n\n${HELP}`)
  checkOptions(command, options)
  const quiet = Boolean(options.quiet)
  delete options.quiet

  switch (command) {
    case 'new': {
      const { item, thread } = modify((d) =>
        add(d, { ...options, origin: originFromEnv(), project: options.project || process.env.REQUESTS_PROJECT || path.basename(process.cwd()) })
      )
      return quiet ? item.id : `Logged: ${line(item, thread)}`
    }
    case 'update': {
      const id = positional[0]
      if (!id) throw new Error('Missing the id. Example: update k3fp --status done')
      if (options['clear-question']) {
        if (typeof options.question === 'string') throw new Error('Use --question or --clear-question, not both.')
        options.question = ''
      }
      delete options['clear-question']
      const { item, thread } = modify((d) => update(d, id, options, { by: 'claude', origin: originFromEnv() }))
      return quiet ? item.id : `Updated: ${line(item, thread)}`
    }
    case 'show': {
      if (!positional[0]) throw new Error('Missing the id. Example: show k3fp')
      return show(positional[0])
    }
    case 'list':
      return list(options)
    case 'remove': {
      const id = positional[0]
      if (!id) throw new Error('Missing the id.')
      const item = modify((d) => remove(d, id))
      archive([item])
      return `Removed: ${item.id}  ${item.title} (kept in removed.jsonl)`
    }
    case 'clean': {
      const days = options.days === undefined ? 14 : Number(options.days)
      if (!Number.isFinite(days) || days < 0) throw new Error('--days must be a number.')
      if (days < 1 && !options.yes) {
        throw new Error('That deletes every done request, including today\'s history. To tidy the list, close what is addressed instead. To delete anyway, add --yes.')
      }
      const project = typeof options.project === 'string' ? options.project : null
      const removed = modify((d) => clean(d, days, project))
      archive(removed)
      return `Deleted ${removed.length} requests done more than ${days} days ago${project ? ` in ${project}` : ''} (kept in removed.jsonl).`
    }
    case 'path':
      return filePath()
  }
}

try {
  console.log(main())
} catch (error) {
  console.error(`Error: ${error.message}`)
  process.exit(1)
}
