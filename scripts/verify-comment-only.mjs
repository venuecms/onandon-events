// Proves a comment cleanup changed no code: strips comments and normalises
// whitespace through esbuild, then compares against a base git ref. Typecheck
// does not catch a deleted line that happens to stay well-typed.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const esbuild = require('/Users/scazan/.paperclip/instances/default/projects/721f4d48-dceb-472d-b323-e74f647183f2/0b9facce-5021-423d-8200-4908972bfea0/venue-events/node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild')

const baseRef = process.argv[2]
const files = process.argv.slice(3)
if (!baseRef || files.length === 0) {
  console.error('usage: verify-comment-only.mjs <base-ref> <file>...')
  process.exit(2)
}

const loaderFor = (f) => {
  if (f.endsWith('.tsx')) return 'tsx'
  if (f.endsWith('.ts')) return 'ts'
  if (f.endsWith('.jsx')) return 'jsx'
  if (f.endsWith('.js') || f.endsWith('.mjs')) return 'js'
  if (f.endsWith('.css')) return 'css'
  return null
}

const strip = (code, loader, label) => {
  const out = esbuild.transformSync(code, {
    loader,
    minifyWhitespace: true,
    minifyIdentifiers: false,
    minifySyntax: false,
    legalComments: 'none',
    target: 'esnext',
    jsx: 'preserve',
    sourcemap: false,
  })
  if (out.warnings?.length) {
    for (const w of out.warnings) console.error(`  warn (${label}): ${w.text}`)
  }
  return out.code
}

let failed = 0
let skipped = 0
for (const f of files) {
  const loader = loaderFor(f)
  if (!loader) {
    console.log(`SKIP ${f} (unsupported extension)`)
    skipped++
    continue
  }
  let base
  try {
    base = execFileSync('git', ['show', `${baseRef}:${f}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  } catch {
    console.log(`SKIP ${f} (not in ${baseRef})`)
    skipped++
    continue
  }
  const now = readFileSync(f, 'utf8')
  let a, b
  try {
    a = strip(base, loader, 'base')
    b = strip(now, loader, 'new')
  } catch (e) {
    console.log(`ERROR ${f}: ${e.message}`)
    failed++
    continue
  }
  if (a === b) {
    console.log(`OK   ${f}`)
  } else {
    failed++
    console.log(`DIFF ${f}  (code changed, not comment-only)`)
    // Minified output is one long line; split on statement edges so the
    // removed/added report points at something readable.
    const chunk = (s) => s.replace(/([;{}])/g, '$1\n').split('\n')
    const al = chunk(a)
    const bl = chunk(b)
    const bSet = new Set(bl.map((l) => l.trim()))
    const aSet = new Set(al.map((l) => l.trim()))
    const gone = al.map((l) => l.trim()).filter((l) => l && !bSet.has(l))
    const added = bl.map((l) => l.trim()).filter((l) => l && !aSet.has(l))
    for (const l of gone.slice(0, 8)) console.log(`     - ${l.slice(0, 200)}`)
    for (const l of added.slice(0, 8)) console.log(`     + ${l.slice(0, 200)}`)
    if (gone.length > 8 || added.length > 8) {
      console.log(`     ...(${gone.length} removed, ${added.length} added code lines)`)
    }
  }
}
console.log(`\n${files.length - failed - skipped} ok, ${failed} changed code, ${skipped} skipped`)
process.exit(failed ? 1 : 0)
