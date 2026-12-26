// Read-only guard: shared design tokens stay defined, imported by all three
// windows, and legacy hardcoded colors do not come back.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFileSync(join(root, path), 'utf8')

const requiredTokens = [
  '--bg-0', '--bg-1', '--bg-2', '--bg-3', '--rule',
  '--mint', '--loss', '--gold', '--warn', '--ally', '--dim', '--text',
  '--space-1', '--space-2', '--space-3', '--space-4', '--space-6',
  '--radius-xs', '--radius-sm', '--radius-md', '--radius-lg',
  '--page-max-wide', '--page-max-narrow',
]

const bannedColors = [
  // old mints
  '#73e8ca', '#61dec7', '#65dec5', '#78f2d6',
  // old golds
  '#ebc878', '#f9cd7a', '#ffc663', '#f3c778', '#f5c578',
  // old loose reds
  '#ff8e98', '#ff9aaa', '#ff9fa8', '#ff899e', '#ff96a0', '#ff99a3', '#ff8a98', '#ff91a0',
  // old preload background
  '#0c131b',
]

function sourceFiles(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir + '/' + entry.name
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(css|tsx?|cts|html)$/.test(entry.name) ? [path] : []
  })
}

test('tokens.css defines every shared design token', () => {
  const tokens = read('src/tokens.css')
  for (const name of requiredTokens) {
    assert.match(tokens, new RegExp(name + '\\s*:'), name + ' missing in src/tokens.css')
  }
})

test('all three windows import the shared tokens', () => {
  for (const file of ['src/style.css', 'src/panel.css', 'src/respawn.css']) {
    assert.match(read(file), /@import '\.\/tokens\.css';/, file + ' must import tokens.css')
  }
})

test('legacy hardcoded colors do not regress in src/ or desktop/', () => {
  const files = [...sourceFiles('src'), ...sourceFiles('desktop'), 'index.html', 'ongoing.html', 'respawn.html']
  const hits = []
  for (const file of files) {
    const text = read(file).toLowerCase()
    for (const color of bannedColors) {
      if (text.includes(color)) hits.push(file + ' ' + color)
    }
  }
  assert.deepEqual(hits, [])
})
