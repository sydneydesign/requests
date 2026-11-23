// Works out which project a session belongs to, so Claude doesn't have to type it (and spell
// it three ways). Order: REQUESTS_PROJECT, then the git repository's main folder (the same for
// every worktree of the repo), then the folder name. An existing project with the same name in
// another case or spacing keeps its spelling.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function repoName(cwd = process.cwd()) {
  try {
    const dir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
      windowsHide: true
    }).trim()
    if (!dir) return null
    // Usually <repo>/.git; a bare repository is <name>.git or just <name>.
    const base = path.basename(dir)
    if (base === '.git') return path.basename(path.dirname(dir))
    return base.replace(/\.git$/, '')
  } catch {
    return null
  }
}

const loose = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[\s_-]+/g, ' ').trim()

export function detectProject(cwd = process.cwd(), data = null) {
  const name = process.env.REQUESTS_PROJECT || repoName(cwd) || path.basename(cwd)
  return canonicalProject(name, data)
}

// Reuses the spelling of a project already in the list: "easy-one" becomes "Easy One".
export function canonicalProject(name, data) {
  if (!data) return name
  const match = data.threads.find((t) => loose(t.project) === loose(name))
  return match ? match.project : name
}

// User settings live next to the list: ~/.requests/config.json. REQUESTS_LANGUAGE wins over it.
export function configPath(listFile) {
  return path.join(path.dirname(listFile || path.join(os.homedir(), '.requests', 'requests.json')), 'config.json')
}

export function readConfig(listFile) {
  try {
    return JSON.parse(fs.readFileSync(configPath(listFile), 'utf8')) || {}
  } catch {
    return {}
  }
}

export function writeConfig(listFile, changes) {
  const file = configPath(listFile)
  const config = { ...readConfig(listFile), ...changes }
  for (const [k, v] of Object.entries(config)) if (v === '' || v == null) delete config[k]
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n')
  return config
}

export function language(listFile) {
  return process.env.REQUESTS_LANGUAGE || readConfig(listFile).language || ''
}
