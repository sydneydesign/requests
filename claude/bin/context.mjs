#!/usr/bin/env node
// Run by the SessionStart hook. Whatever it prints goes into Claude's context: the short rules
// that let the Orca panel read the question at the end of each reply.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
console.log(fs.readFileSync(path.join(here, '..', 'INSTRUCTIONS.md'), 'utf8').trim())
