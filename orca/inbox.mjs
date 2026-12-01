// The inbox: which Orca agents wait on the user, and what each one asks.
// Pure functions, no I/O, so they can be tested with plain Node. The worker feeds them
// what `orca agent list` and `orca terminal list` return.

// Orca's agent states. `blocked`: a permission or trust menu is open. `done`: the turn ended and
// the agent waits for the user. `working` and `waiting` (busy on background work) are not the
// user's turn, so they stay out of the inbox.
export const YOUR_TURN = new Set(['blocked', 'done'])

// Titles that say nothing about the chat: the agent's own name, or empty.
const GENERIC = new Set(['', 'claude', 'claude code', 'codex', 'terminal', 'shell'])

const clean = (s) =>
  String(s || '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^#+\s*/, '')
    .replace(/^[-*]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()

// Paragraphs of a Markdown message, outside code blocks. A heading is its own paragraph.
function paragraphs(text) {
  const out = []
  let block = []
  let inCode = false
  const flush = () => {
    if (block.length) out.push(block)
    block = []
  }
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inCode = !inCode
      flush()
      continue
    }
    if (inCode) continue
    if (!line.trim()) flush()
    else if (/^\s*#{1,6}\s/.test(line)) {
      flush()
      out.push([line])
    } else block.push(line)
  }
  flush()
  return out
}

const OPTION = /^\s*(\d+)[.)]\s+(.+)$/

// The question sentences of a paragraph: from the last sentence that holds a "?", back to one
// more if it also asks. Sentences end at ". ", "! " or "? " before a capital or an opening mark,
// so "e.g. variant" stays whole.
function question(text) {
  const sentences = text.split(/(?<=[.!?？])\s+(?=[¿¡"“(\p{Lu}])/u)
  let last = -1
  for (let i = sentences.length - 1; i >= 0; i--) if (/[?？]/.test(sentences[i])) { last = i; break }
  if (last < 0) return text
  const start = last > 0 && /[?？]/.test(sentences[last - 1]) ? last - 1 : last
  return sentences.slice(start, last + 1).join(' ').trim()
}

// A numbered list 1, 2, 3… with 2 to 9 short items: the choices Claude offers.
function optionsIn(lines) {
  const items = []
  for (const line of lines) {
    const m = line.match(OPTION)
    if (m) {
      if (Number(m[1]) !== items.length + 1) return null
      items.push(clean(m[2]))
    } else if (items.length && /^\s{2,}\S/.test(line)) {
      continue // an item's second line
    } else return null
  }
  if (items.length < 2 || items.length > 9 || items.some((i) => !i || i.length > 200)) return null
  return items
}

// Reads Claude's last message. Returns:
//   ask      the question to show on the row (or the message's first line when it asks nothing)
//   asks     true when the message ends by asking the user something
//   options  numbered choices right after the question, else []
//   body     the message without trailing bookkeeping lines, and without the options list
export function readMessage(text) {
  const body = String(text || '')
    .split(/\r?\n/)
    // The requests plugin's own "→ 2 logged…" line from older versions.
    .filter((l) => !/^\s*→\s/.test(l))
    .join('\n')
    .trim()
  const paras = paragraphs(body)
  if (!paras.length) return { ask: '', asks: false, options: [], body }

  // The question: the last prose paragraph with a question mark, among the last four. A "?" in
  // inline code or a URL doesn't count.
  const prosaic = (s) => s.replace(/`[^`]*`/g, '').replace(/\b\w+:\/\/\S+/g, '')
  let qi = -1
  for (let i = paras.length - 1; i >= Math.max(0, paras.length - 4); i--) {
    const joined = prosaic(paras[i].join(' '))
    if (!optionsIn(paras[i]) && /[?？]/.test(joined)) {
      qi = i
      break
    }
  }
  let options = []
  // The panel shows the options as buttons, so their list (and a "## Options" heading) leaves
  // the message.
  let shown = body
  const without = (...blocks) =>
    blocks.reduce((t, b) => t.replace(b.join('\n'), ''), body.replace(/\r\n/g, '\n')).replace(/\n{3,}/g, '\n\n').trim()
  const isHeading = (p) => p && /^\s*#+\s*options\b/i.test(p[0])
  if (qi >= 0) {
    const next = paras[qi + 1]
    // Only a list right after a paragraph that ends with the question counts as choices. A list
    // before the question, or after "Plan:", is a report or a set of steps.
    const endsAsking = /[?？]\s*$/.test(prosaic(paras[qi].join(' ')))
    if (endsAsking && next && optionsIn(next)) [options, shown] = [optionsIn(next), without(next)]
    else if (endsAsking && isHeading(next) && paras[qi + 2] && optionsIn(paras[qi + 2])) [options, shown] = [optionsIn(paras[qi + 2]), without(next, paras[qi + 2])]
    return { ask: question(clean(paras[qi].join(' '))), asks: true, options, body: shown }
  }
  // A "## Options" list with no question mark still asks for a choice.
  const oi = paras.findIndex(isHeading)
  if (oi >= 0 && paras[oi + 1] && optionsIn(paras[oi + 1])) [options, shown] = [optionsIn(paras[oi + 1]), without(paras[oi], paras[oi + 1])]
  // The first prose paragraph that is not a heading, a list, a lead-in ending in ":" or a lone
  // word such as "DONE".
  const prose = (p) =>
    !/^\s*#/.test(p[0]) && !OPTION.test(p[0]) && !/^\s*[-*]\s/.test(p[0]) && !/:\s*$/.test(p.join(' ')) && /\S\s+\S/.test(p.join(' '))
  const first = paras.find(prose) || paras.find((p) => !/^\s*#/.test(p[0])) || paras[0]
  const firstLine = clean(first.join(' ')).match(/^.*?[.!](\s|$)/)?.[0]?.trim() || clean(first.join(' '))
  return { ask: firstLine, asks: options.length > 0, options, body: shown }
}

// The chat's name for the row: its tab title when it says something, otherwise the workspace.
export function chatName(agent) {
  const title = String(agent.title || '').trim()
  const workspace = String(agent.workspace || '').trim()
  if (GENERIC.has(title.toLowerCase()) || title === workspace) return workspace || title || 'Chat'
  return workspace && workspace !== 'main' ? `${workspace} · ${title}` : title
}

// The live terminal handle of a terminal agent: its pane is `<tabId>:<leafId>`.
export function handleFor(agent, terminals) {
  if (agent.kind !== 'terminal' || !agent.paneKey) return null
  const [tabId, leafId] = agent.paneKey.split(':')
  const t = terminals.find((t) => t.tabId === tabId && t.leafId === leafId && t.connected !== false && !t.orphaned)
  return t ? t.handle : null
}

// Builds the inbox from Orca's lists. `dismissed` maps an agent's session ID to the updatedAt
// the user dismissed it at; the row comes back when the agent says something new.
export function buildInbox(agents, terminals, dismissed = {}) {
  dismissed = dismissed && typeof dismissed === 'object' ? dismissed : {}
  const rows = []
  for (const a of agents) {
    if (!YOUR_TURN.has(a.state)) continue
    if (dismissed[a.orcaSessionId] && dismissed[a.orcaSessionId] >= (a.updatedAt || 0)) continue
    const handle = handleFor(a, terminals)
    const msg = readMessage(a.lastAssistantMessage)
    rows.push({
      id: a.orcaSessionId,
      project: a.repo || (a.kind === 'chat' ? 'Chats' : 'Other'),
      chat: chatName(a),
      agent: a.agent || '',
      kind: a.kind,
      state: a.state,
      updatedAt: a.updatedAt || 0,
      handle,
      // A permission menu takes keys, not a typed reply, so it gets answered in the chat.
      canReply: Boolean(handle) && a.state !== 'blocked',
      ask: a.state === 'blocked' ? 'Waiting for a permission' : msg.ask || 'Finished its turn',
      asks: a.state === 'blocked' || msg.asks,
      options: a.state === 'blocked' ? [] : msg.options,
      body: msg.body
    })
  }
  return rows
}

// Groups rows by project. The project with the oldest waiting row goes first, and so do its rows.
export function groupByProject(rows) {
  const groups = new Map()
  for (const r of [...rows].sort((a, b) => a.updatedAt - b.updatedAt)) {
    if (!groups.has(r.project)) groups.set(r.project, [])
    groups.get(r.project).push(r)
  }
  return [...groups.entries()].map(([project, rows]) => ({ project, rows }))
}

// Drops dismissals of agents Orca no longer lists and whose last message is over a week old,
// so the file doesn't grow forever. The age limit keeps dismissals through a moment when Orca
// lists fewer agents, such as a restart.
export function pruneDismissed(dismissed, agents, now = Date.now()) {
  const ids = new Set(agents.map((a) => a.orcaSessionId))
  const week = 7 * 86_400_000
  return Object.fromEntries(Object.entries(dismissed || {}).filter(([id, at]) => ids.has(id) || now - at < week))
}
