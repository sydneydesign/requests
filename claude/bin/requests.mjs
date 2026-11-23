#!/usr/bin/env node
// The command Claude uses to log and update the user's requests.
// Help: node requests.mjs help
import { STATUS_NAME, add, age, archive, clean, count, filePath, findItem, findThread, modify, originFromEnv, read, remove, sameProject, similarThreads, threadOf, update } from './store.mjs'
import { canonicalProject, detectProject, language, readConfig, writeConfig } from './project.mjs'

const HELP = `Usage: node requests.mjs <command> [options]

  new      --thread T --title X [--said "..."] [--context C] [--status working]
           [--via V] [--answer A] [--question Q] [--file F]... [--project P] [--quiet]
           Logs a request. Creates the thread if it doesn't exist.
           The project comes from the git repository (the same for all its worktrees);
           --project overrides it. --quiet prints only the new id.
           --context says what a short reply ("yes", "the second one") was agreeing to.
  update   <id> [--status needs-you|working|queued|done] [--answer A] [--question Q]
           [--clear-question] [--title X] [--thread T] [--context C] [--via V]
           [--file F]... [--quiet]
           --thread moves the request to another thread of the same project.
  show     <id>                        Everything about one request: said, question, answer, files.
  list     [--project P] [--done] [--needs-you]
           Open requests, grouped by thread, with their ids and the open questions.
           Also names the threads changed in the last 7 days whose requests are all done.
  remove   <id>
  clean    [--days 14] [--project P] [--yes]
           Deletes requests done more than N days ago. Below 1 day it needs --yes.
           Deleted requests are kept in removed.jsonl next to the list.
  config   [--language L]              Shows or sets settings. --language none removes it.
  path                                 Where the file is.

Statuses: needs-you (waiting on the user), working, queued, done.`

// Options that take a value, and flags that don't.
const VALUED = ['thread', 'title', 'project', 'said', 'context', 'status', 'via', 'answer', 'question', 'file', 'days', 'language']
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
  new: ['thread', 'title', 'project', 'said', 'context', 'status', 'via', 'answer', 'question', 'quiet', 'files'],
  update: ['status', 'answer', 'question', 'clear-question', 'title', 'thread', 'context', 'via', 'quiet', 'files'],
  config: ['language', 'files'],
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
  if (item.context) out.push(`About: ${item.context}`)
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
      let similar = []
      let isNewThread = false
      const { item, thread } = modify((d) => {
        const project = typeof options.project === 'string' ? canonicalProject(options.project, d) : detectProject(process.cwd(), d)
        if (!findThread(d, options.thread || '', project)) {
          isNewThread = true
          similar = similarThreads(d, options.thread || '', project)
        }
        return add(d, { ...options, origin: originFromEnv(), project })
      })
      const note = similar.length
        ? `\nNew thread. Similar threads exist in ${thread.project}: ${similar.map((t) => `"${t.topic}"`).join(', ')}. If it belongs there: update ${item.id} --thread "<name>"`
        : ''
      if (quiet) return item.id + note
      return `Logged: ${line(item, thread)}  (${thread.project}${isNewThread ? ', new thread' : ''})${note}`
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
    case 'config': {
      if (typeof options.language === 'string') {
        const value = ['none', 'off', 'default'].includes(options.language.toLowerCase()) ? '' : options.language
        writeConfig(filePath(), { language: value })
      }
      const lang = language(filePath())
      const saved = readConfig(filePath())
      return [
        `Language: ${lang || "the user's (default)"}${process.env.REQUESTS_LANGUAGE ? ' (from REQUESTS_LANGUAGE)' : ''}`,
        `Project here: ${detectProject(process.cwd(), read())}`,
        `Settings file: ${Object.keys(saved).length ? JSON.stringify(saved) : 'none'}`
      ].join('\n')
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
