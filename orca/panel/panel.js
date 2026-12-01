// Orca panel: the chats that wait on the user, grouped by project. Open one to read Claude's
// last message, pick a numbered option or type a reply, and the worker sends it to that chat.
;(function () {
  const view = {
    snapshot: null,
    project: '',
    open: null, // the session ID of the opened row
    collapsed: new Set(), // projects the user closed
    drafts: new Map(), // unsent replies, by session ID
    sending: null
  }

  try {
    const saved = JSON.parse(localStorage.getItem('requests.inbox') || '{}')
    if (typeof saved.project === 'string') view.project = saved.project
    if (Array.isArray(saved.collapsed)) view.collapsed = new Set(saved.collapsed)
  } catch {}
  function remember() {
    try {
      localStorage.setItem('requests.inbox', JSON.stringify({ project: view.project, collapsed: [...view.collapsed] }))
    } catch {}
  }

  const $ = (id) => document.getElementById(id)
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

  // ---------- Worker
  async function ask(name, input) {
    if (window.orca?.plugin?.request) return window.orca.plugin.request(name, input ?? {}, { timeoutMs: 20000 })
    const r = await window.orca.host.call('plugin.request', { name, input: input ?? {}, timeoutMs: 20000 })
    return r.output
  }
  function listen(name, fn) {
    if (window.orca?.plugin?.on) return window.orca.plugin.on(name, fn)
    if (window.orca?.on) return window.orca.on(name, fn)
  }

  // Short relative time for the row's right edge.
  function when(ms) {
    if (!ms) return ''
    const min = Math.round((Date.now() - ms) / 60000)
    if (min < 1) return 'now'
    if (min < 60) return `${min}m`
    if (min < 1440) return `${Math.round(min / 60)}h`
    if (min < 7 * 1440) return `${Math.round(min / 1440)}d`
    return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  }

  // Claude's message as light Markdown: paragraphs, lists, bold and inline code. Escaped first.
  function markdown(text) {
    const inline = (s) =>
      esc(s)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    const out = []
    let list = null
    let code = null
    const closeList = () => {
      if (list) out.push(`</${list}>`)
      list = null
    }
    for (const line of String(text || '').split(/\r?\n/)) {
      if (/^\s*```/.test(line)) {
        if (code === null) {
          closeList()
          code = []
        } else {
          out.push(`<pre>${esc(code.join('\n'))}</pre>`)
          code = null
        }
        continue
      }
      if (code !== null) {
        code.push(line)
        continue
      }
      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/)
      const ul = line.match(/^\s*[-*]\s+(.*)$/)
      const h = line.match(/^\s*#{1,6}\s+(.*)$/)
      if (ol || ul) {
        const kind = ol ? 'ol' : 'ul'
        if (list !== kind) {
          closeList()
          out.push(`<${kind}>`)
          list = kind
        }
        out.push(`<li>${inline((ol || ul)[1])}</li>`)
      } else if (!line.trim()) {
        closeList()
      } else if (h) {
        closeList()
        out.push(`<h4>${inline(h[1])}</h4>`)
      } else if (list && /^\s{2,}\S/.test(line)) {
        out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ` ${inline(line.trim())}</li>`)
      } else {
        closeList()
        out.push(`<p>${inline(line)}</p>`)
      }
    }
    closeList()
    if (code !== null) out.push(`<pre>${esc(code.join('\n'))}</pre>`)
    return out.join('')
  }

  const chevron = () =>
    `<svg class="chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>`

  // ---------- Rows
  function rows() {
    const all = view.snapshot?.rows || []
    return all.filter((r) => !view.project || r.project === view.project)
  }

  // Same order as the worker: the project with the oldest waiting chat first, oldest rows first.
  function groups(list) {
    const map = new Map()
    for (const r of [...list].sort((a, b) => a.updatedAt - b.updatedAt)) {
      if (!map.has(r.project)) map.set(r.project, [])
      map.get(r.project).push(r)
    }
    return [...map.entries()]
  }

  function detail(r) {
    const options = r.canReply && r.options.length
      ? `<ol class="opts">${r.options
          .map((o, i) => `<li><button class="opt" data-action="pick" data-n="${i}"><kbd>${i + 1}</kbd><span>${esc(o)}</span></button></li>`)
          .join('')}</ol>`
      : ''
    const compose = r.canReply
      ? `<div class="compose">
          <label class="sr-only" for="reply-${esc(r.id)}">Reply to this chat</label>
          <textarea id="reply-${esc(r.id)}" rows="1" placeholder="${r.options.length ? 'Or type a reply…' : 'Type a reply…'}">${esc(view.drafts.get(r.id) || '')}</textarea>
          <button class="send" data-action="send" ${view.drafts.get(r.id)?.trim() && view.sending !== r.id ? '' : 'disabled'}>${view.sending === r.id ? 'Sending…' : 'Send'}</button>
        </div>`
      : `<p class="note">${
          r.state === 'blocked'
            ? 'It shows a permission menu. Answer it in the chat.'
            : r.kind === 'chat'
              ? 'Answer it in its chat in Orca.'
              : 'Its terminal is closed. Reopen its workspace in Orca to answer.'
        }</p>`
    return `<div class="detail">
      <div class="message">${markdown(r.body) || '<p class="muted">No message.</p>'}</div>
      ${options}
      ${compose}
      <div class="actions">
        ${r.handle ? '<button data-action="goto">Go to chat</button>' : ''}
        <button data-action="dismiss" title="Hide it until this chat says something new">Dismiss</button>
      </div>
    </div>`
  }

  function row(r) {
    const open = view.open === r.id
    return `<div class="item${open ? ' open' : ''}" data-id="${esc(r.id)}">
      <div class="row" data-action="expand" role="button" tabindex="0" aria-expanded="${open}">
        <span class="dot ${r.state === 'blocked' ? 'blocked' : r.asks ? 'asks' : 'told'}" title="${r.state === 'blocked' ? 'Needs a permission' : r.asks ? 'Asks you something' : 'Finished its turn'}"></span>
        <span class="body">
          <span class="where">${esc(r.chat)}</span>
          <span class="ask">${esc(r.ask)}</span>
        </span>
        <span class="when">${when(r.updatedAt)}</span>
      </div>
      ${open ? detail(r) : ''}
    </div>`
  }

  // ---------- Drawing
  function drawHeader() {
    const all = view.snapshot?.rows || []
    const n = rows().length
    $('summary').innerHTML = `<span class="ttl">Waiting on you</span>${n ? `<span class="counts"><span class="need">${n}</span></span>` : ''}`
    const projects = [...new Set(all.map((r) => r.project))].sort((a, b) => a.localeCompare(b))
    if (view.project && !projects.includes(view.project)) view.project = ''
    $('project').innerHTML =
      `<option value="">All projects</option>` +
      projects.map((p) => `<option ${p === view.project ? 'selected' : ''} value="${esc(p)}">${esc(p)}</option>`).join('')
    $('displaybtn').classList.toggle('changed-view', Boolean(view.project))
  }

  function draw() {
    if (!view.snapshot) return
    // Keep what the user is typing, and where, across redraws.
    const active = document.activeElement
    const focused = active?.matches?.('textarea') ? active : null
    const caret = focused ? [focused.selectionStart, focused.selectionEnd] : null
    // Where keyboard focus was (a row, an option or a button), to put it back after the redraw.
    const focusKey = !focused && active && $('list').contains(active) ? focusKeyOf(active) : null
    drawHeader()
    const list = rows()
    if (view.open && !list.some((r) => r.id === view.open)) view.open = null
    let html = view.snapshot.error ? `<div class="error" role="alert">${esc(view.snapshot.error)}</div>` : ''
    if (!list.length) {
      html += `<div class="empty"><b>Nothing waits on you</b>A chat shows up here when Claude finishes its turn or needs a permission.</div>`
    } else {
      const gs = groups(list)
      html += gs
        .map(([project, rs]) => {
          const body = rs.map(row).join('')
          if (view.project) return `<section class="project">${body}</section>`
          const closed = view.collapsed.has(project)
          return `<section class="project${closed ? ' collapsed' : ''}">
            <button class="project-head" data-action="collapse" data-key="${esc(project)}" aria-expanded="${!closed}">
              ${chevron()}<span class="project-name">${esc(project)}</span><span class="counts">${rs.length}</span>
            </button>
            ${closed ? '' : body}
          </section>`
        })
        .join('')
    }
    $('list').innerHTML = html
    if (focusKey) $('list').querySelector(focusKey)?.focus()
    const ta = $('list').querySelector('.open textarea')
    if (ta) {
      fit(ta)
      if (focused && caret) {
        ta.focus()
        ta.setSelectionRange(caret[0], caret[1])
      }
    }
  }

  function focusKeyOf(el) {
    const id = el.closest('[data-id]')?.dataset.id
    const action = el.dataset?.action
    if (el.matches('.project-head')) return `.project-head[data-key="${CSS.escape(el.dataset.key)}"]`
    if (!id || !action) return null
    const n = el.dataset.n != null ? `[data-n="${el.dataset.n}"]` : ''
    return `[data-id="${CSS.escape(id)}"] [data-action="${action}"]${n}`
  }

  function fit(ta) {
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight + 2, 160) + 'px'
  }

  function receive(snapshot) {
    if (!snapshot) return
    view.snapshot = snapshot
    draw()
  }

  // ---------- Toast
  let toastTimer = null
  function toast(message, undo) {
    const t = $('toast')
    t.innerHTML = `<span>${esc(message)}</span>${undo ? '<button data-undo>Undo</button>' : ''}`
    t.hidden = false
    t.onclick = async (e) => {
      if (!e.target.closest('[data-undo]')) return
      t.hidden = true
      try {
        receive(await undo())
      } catch (error) {
        toast(`Couldn't undo: ${error.message}`)
      }
    }
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => (t.hidden = true), undo ? 6000 : 4000)
  }

  // ---------- Actions
  const current = () => rows().find((r) => r.id === view.open) || null
  const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

  async function send(r, text) {
    if (!text.trim() || view.sending) return
    view.sending = r.id
    draw()
    try {
      const res = await ask('inbox.send', { id: r.id, text, seen: r.updatedAt })
      view.sending = null
      if (res.result === 'sent') {
        view.drafts.delete(r.id)
        view.open = null
        receive(res.snapshot)
        toast(`Sent to ${r.chat}: ${short(text, 40)}`)
      } else {
        receive(res.snapshot)
        toast(
          res.result === 'gone'
            ? 'That chat is closed. Your reply is still here.'
            : res.result === 'changed'
              ? 'This chat said something new. Read it, then send again.'
              : `Couldn't send: ${res.error || 'unknown error'}`
        )
      }
    } catch (error) {
      view.sending = null
      draw()
      toast(`Couldn't send: ${error.message}`)
    }
  }

  async function dismiss(r) {
    view.open = null
    try {
      receive(await ask('inbox.dismiss', { id: r.id }))
      toast(`Dismissed ${r.chat}`, () => ask('inbox.dismiss', { id: r.id, undo: true }))
    } catch (error) {
      toast(`Couldn't dismiss: ${error.message}`)
    }
  }

  // ---------- Interaction
  function setMenu(open) {
    $('displaymenu').hidden = !open
    $('displaybtn').setAttribute('aria-expanded', String(open))
  }
  $('displaybtn').addEventListener('click', (e) => {
    e.stopPropagation()
    setMenu($('displaymenu').hidden)
  })
  $('displaymenu').addEventListener('click', (e) => e.stopPropagation())
  document.addEventListener('click', () => {
    if (!$('displaymenu').hidden) setMenu(false)
  })
  $('project').addEventListener('change', (e) => {
    view.project = e.target.value
    remember()
    draw()
  })

  $('list').addEventListener('input', (e) => {
    if (!e.target.matches('textarea')) return
    const id = e.target.closest('[data-id]')?.dataset.id
    view.drafts.set(id, e.target.value)
    fit(e.target)
    const btn = e.target.closest('.compose')?.querySelector('.send')
    if (btn) btn.disabled = !e.target.value.trim()
  })

  $('list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-action]')
    if (!b) return
    const action = b.dataset.action
    const id = b.closest('[data-id]')?.dataset.id
    const r = id ? rows().find((x) => x.id === id) : null

    if (action === 'collapse') {
      const key = b.dataset.key
      view.collapsed.has(key) ? view.collapsed.delete(key) : view.collapsed.add(key)
      remember()
      return draw()
    }
    if (!r) return
    if (action === 'expand') {
      view.open = view.open === id ? null : id
      draw()
      $('list').querySelector('.open textarea')?.focus()
      return
    }
    if (action === 'pick') return send(r, r.options[Number(b.dataset.n)])
    if (action === 'send') return send(r, view.drafts.get(id) || '')
    if (action === 'dismiss') return dismiss(r)
    if (action === 'goto') {
      try {
        const res = await ask('inbox.goto', { id })
        if (res.result !== 'switched') toast(res.result === 'gone' ? 'That chat is closed.' : `Couldn't open the chat: ${res.error || ''}`)
      } catch (error) {
        toast(`Couldn't open the chat: ${error.message}`)
      }
    }
  })

  // Keys: Enter sends from the reply box (Shift+Enter for a new line). Outside it, 1–9 pick an
  // option of the opened chat, j and k move between chats, Enter or Space open one.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('displaymenu').hidden) return setMenu(false)
    const r = current()
    if (e.target.matches('textarea')) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && r) {
        e.preventDefault()
        send(r, e.target.value)
      } else if (e.key === 'Escape') e.target.blur()
      return
    }
    if (e.target.matches('select, input')) return
    // Shortcuts only with no modifier, so Ctrl+1 and the like stay Orca's.
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.row[role="button"]')) {
      e.preventDefault()
      return e.target.click()
    }
    // Digits pick an option only when focus is on the chat itself, not on one of its buttons.
    const onChat = e.target === document.body || e.target.matches('.row, .opt')
    if (/^[1-9]$/.test(e.key) && onChat && r?.canReply && r.options[Number(e.key) - 1]) return send(r, r.options[Number(e.key) - 1])
    if (e.key === 'j' || e.key === 'k') {
      const flat = groups(rows()).flatMap(([p, rs]) => (view.collapsed.has(p) && !view.project ? [] : rs))
      if (!flat.length) return
      const i = flat.findIndex((x) => x.id === view.open)
      const next = flat[i < 0 ? 0 : Math.max(0, Math.min(flat.length - 1, i + (e.key === 'j' ? 1 : -1)))]
      view.open = next.id
      draw()
      $('list').querySelector('.open')?.scrollIntoView({ block: 'nearest' })
    }
  })

  // ---------- Start
  async function load() {
    try {
      receive(await ask('inbox.read'))
    } catch (error) {
      receive({ rows: [], error: `Couldn't read the inbox: ${error.message}` })
    }
  }
  listen('inbox.changed', receive)
  // Keeps "3m" fresh without redrawing the list.
  setInterval(() => {
    for (const el of document.querySelectorAll('.item')) {
      const r = (view.snapshot?.rows || []).find((x) => x.id === el.dataset.id)
      const w = el.querySelector('.when')
      if (r && w) w.textContent = when(r.updatedAt)
    }
  }, 60000)
  load()
})()
