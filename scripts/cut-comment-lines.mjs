// Deletes given 1-indexed line ranges from a file, but refuses to write if the
// deletion changed any code: both versions go through esbuild with comments
// stripped and whitespace normalised, and they must come out identical.
// Typecheck does not catch a dropped line that happens to stay well-typed.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const esbuild = require('/Users/scazan/.paperclip/instances/default/projects/721f4d48-dceb-472d-b323-e74f647183f2/0b9facce-5021-423d-8200-4908972bfea0/venue-events/node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild')

const [file, ...rangeArgs] = process.argv.slice(2)
if (!file || rangeArgs.length === 0) {
  console.error('usage: cut-comment-lines.mjs <file> <start-end|line>...')
  process.exit(2)
}

const loaderFor = (f) =>
  f.endsWith('.tsx') ? 'tsx'
  : f.endsWith('.ts') ? 'ts'
  : f.endsWith('.jsx') ? 'jsx'
  : f.endsWith('.js') || f.endsWith('.mjs') ? 'js'
  : f.endsWith('.css') ? 'css'
  : null

const loader = loaderFor(file)
if (!loader) {
  console.error(`unsupported extension: ${file}`)
  process.exit(2)
}

const strip = (code) =>
  esbuild.transformSync(code, {
    loader,
    minifyWhitespace: true,
    minifyIdentifiers: false,
    minifySyntax: false,
    legalComments: 'none',
    target: 'esnext',
    jsx: 'preserve',
  }).code

const cut = new Set()
for (const r of rangeArgs) {
  const m = /^(\d+)(?:-(\d+))?$/.exec(r)
  if (!m) {
    console.error(`bad range: ${r}`)
    process.exit(2)
  }
  const a = Number(m[1])
  const b = m[2] ? Number(m[2]) : a
  for (let i = a; i <= b; i++) cut.add(i)
}

const before = readFileSync(file, 'utf8')
const lines = before.split('\n')
const removed = []
const kept = []
lines.forEach((l, i) => {
  if (cut.has(i + 1)) removed.push(`${i + 1}: ${l}`)
  else kept.push(l)
})
const after = kept.join('\n')

let a, b
try {
  a = strip(before)
  b = strip(after)
} catch (e) {
  console.error(`REFUSED ${file}: result does not parse — ${e.message}`)
  process.exit(1)
}

if (a !== b) {
  console.error(`REFUSED ${file}: those ranges change code, not just comments`)
  const chunk = (s) => s.replace(/([;{}])/g, '$1\n').split('\n').map((x) => x.trim())
  const bSet = new Set(chunk(b))
  const gone = chunk(a).filter((l) => l && !bSet.has(l))
  for (const l of gone.slice(0, 10)) console.error(`  lost: ${l.slice(0, 200)}`)
  console.error('  --- lines the ranges would have removed ---')
  for (const l of removed) console.error(`  ${l.slice(0, 200)}`)
  process.exit(1)
}

writeFileSync(file, after)
console.log(`${file}: cut ${removed.length} lines, code identical`)
