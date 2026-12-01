// Run with: node --test tests/
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildInbox, chatName, groupByProject, pruneDismissed, readMessage } from '../orca/inbox.mjs'

test('a closing question becomes the ask', () => {
  const m = readMessage('Done. I updated the README.\n\nShould I commit it?')
  assert.equal(m.asks, true)
  assert.equal(m.ask, 'Should I commit it?')
  assert.deepEqual(m.options, [])
})

test('numbered choices after the question become options and leave the message', () => {
  const m = readMessage('Two ways.\n\nWhich one do you want?\n\n1. **Retire it.** Disable it.\n2. Fold it in.')
  assert.deepEqual(m.options, ['Retire it. Disable it.', 'Fold it in.'])
  assert.equal(m.body, 'Two ways.\n\nWhich one do you want?')
})

test('an "## Options" heading works with or without a question mark', () => {
  const m = readMessage('Here is the plan.\n\n## Options\n\n1. Ship\n2. Wait')
  assert.equal(m.asks, true)
  assert.deepEqual(m.options, ['Ship', 'Wait'])
  assert.equal(m.body, 'Here is the plan.')
})

test('a numbered list of steps in a report is not a choice', () => {
  const m = readMessage('Steps I took:\n\n1. Read files\n2. Ran tests\n\nAll green.')
  assert.equal(m.asks, false)
  assert.deepEqual(m.options, [])
  assert.equal(m.ask, 'All green.')
})

test('a report list before the question is not a choice', () => {
  const m = readMessage('Changes:\n\n1. Fixed the parser\n2. Added tests\n\nWant me to commit?')
  assert.equal(m.ask, 'Want me to commit?')
  assert.deepEqual(m.options, [])
})

test('a plan after "Plan:" is not a choice', () => {
  const m = readMessage('Should I proceed? Plan:\n\n1. Delete cache\n2. Rebuild')
  assert.equal(m.asks, true)
  assert.deepEqual(m.options, [])
})

test('a "?" in inline code or a URL is not a question', () => {
  assert.equal(readMessage('I updated the endpoint to `/api/items?limit=10`.').asks, false)
  assert.equal(readMessage('See https://example.com/a?b=1 for details.').asks, false)
})

test('abbreviations do not split the question', () => {
  assert.equal(readMessage('Do you want the e.g. variant or the i.e. one?').ask, 'Do you want the e.g. variant or the i.e. one?')
})

test('a damaged dismissal map does not break the inbox', () => {
  assert.doesNotThrow(() => buildInbox([{ orcaSessionId: 'x', state: 'done', updatedAt: 1 }], [], null))
})

test('question marks inside code blocks do not count', () => {
  const m = readMessage('Code:\n\n```js\nconst a = b ? c : d\n```\n\nDone.')
  assert.equal(m.asks, false)
})

test('the old "→ logged" line is dropped', () => {
  const m = readMessage('Should I push?\n\n→ 1 logged: Thread (1)')
  assert.equal(m.body, 'Should I push?')
})

test('Spanish and Japanese question marks', () => {
  assert.equal(readMessage('¡Hola! ¿En qué empiezo?').ask, '¿En qué empiezo?')
  assert.equal(readMessage('移行しますか？').asks, true)
})

test('chat name: a generic title falls back to the workspace', () => {
  assert.equal(chatName({ title: 'Claude', workspace: 'main' }), 'main')
  assert.equal(chatName({ title: 'JOR-001', workspace: 'explora/JOR-001' }), 'explora/JOR-001 · JOR-001')
  assert.equal(chatName({ title: 'Bandeja', workspace: 'main' }), 'Bandeja')
})

const agents = [
  { orcaSessionId: 'a', kind: 'terminal', state: 'done', repo: 'P1', paneKey: 't1:l1', updatedAt: 300, lastAssistantMessage: 'Ok?' },
  { orcaSessionId: 'b', kind: 'terminal', state: 'working', repo: 'P1', paneKey: 't2:l2', updatedAt: 100 },
  { orcaSessionId: 'c', kind: 'terminal', state: 'blocked', repo: 'P2', paneKey: 't3:l3', updatedAt: 200, lastAssistantMessage: 'Shall I?\n\n1. Yes\n2. No' },
  { orcaSessionId: 'd', kind: 'terminal', state: 'waiting', repo: 'P2', paneKey: 't4:l4', updatedAt: 50 },
  { orcaSessionId: 'e', kind: 'terminal', state: 'done', repo: 'P1', paneKey: 'gone:gone', updatedAt: 400, lastAssistantMessage: 'Finished.' }
]
const terminals = [
  { handle: 'h1', tabId: 't1', leafId: 'l1' },
  { handle: 'h3', tabId: 't3', leafId: 'l3' }
]

test('only blocked and done agents are in the inbox', () => {
  const rows = buildInbox(agents, terminals)
  assert.deepEqual(rows.map((r) => r.id).sort(), ['a', 'c', 'e'])
})

test('a blocked agent cannot take a typed reply; a closed terminal cannot either', () => {
  const rows = Object.fromEntries(buildInbox(agents, terminals).map((r) => [r.id, r]))
  assert.equal(rows.a.canReply, true)
  assert.equal(rows.c.canReply, false)
  assert.deepEqual(rows.c.options, [])
  assert.equal(rows.e.handle, null)
  assert.equal(rows.e.canReply, false)
})

test('a dismissed row stays hidden until the agent says something new', () => {
  assert.equal(buildInbox(agents, terminals, { a: 300 }).some((r) => r.id === 'a'), false)
  assert.equal(buildInbox(agents, terminals, { a: 299 }).some((r) => r.id === 'a'), true)
})

test('groups: the project with the oldest waiting chat first', () => {
  const groups = groupByProject(buildInbox(agents, terminals))
  assert.deepEqual(groups.map((g) => g.project), ['P2', 'P1'])
  assert.deepEqual(groups[1].rows.map((r) => r.id), ['a', 'e'])
})

test('dismissals of agents Orca no longer lists are dropped after a week', () => {
  const now = 10 * 86_400_000
  assert.deepEqual(pruneDismissed({ a: 1, old: 2, recent: now - 1000 }, agents, now), { a: 1, recent: now - 1000 })
})
