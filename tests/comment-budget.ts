import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { REPO_ROOT, isOwnCheckout } from './workspace-layout'

/** AGENTS.md: "three is already long, and anything past that needs a reason". */
export const LONG_COMMENT_LINES = 3

export type CommentBlock = {
  /** 1-based line the block starts on. */
  line: number
  /** Lines carrying prose, so a JSDoc is not charged for its own delimiters. */
  lines: number
}

// The `{`/`}` of a JSX container are punctuation too, or `{/*` would read as
// prose and charge a conforming comment two lines it does not have.
const DELIMITER = /^\s*\{?\s*(\/\*+|\*+\/|\*|\/\/+)\s*/
const TRAILING_CLOSE = /\*+\/\s*\}?\s*$/
const BARE_CLOSE = /^\s*\}\s*$/

function prose(line: string): string {
  let rest = line
  for (let next = rest.replace(DELIMITER, ''); next !== rest;) {
    rest = next
    next = rest.replace(DELIMITER, '')
  }
  return rest.replace(TRAILING_CLOSE, '').replace(BARE_CLOSE, '').trim()
}

export type LongComment = CommentBlock & { file: string }

function scriptKind(fileName: string): ts.ScriptKind {
  return /\.[jt]sx$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
}

/**
 * Comments grouped into the runs of lines they occupy, through the TypeScript
 * parser so a `//` inside a string is not one. One opened after code starts a
 * run of its own, so trailing notes do not read as a single comment.
 */
export function commentBlocks(
  text: string,
  fileName: string,
): Array<CommentBlock> {
  const source = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(fileName),
  )

  const ranges = new Map<number, ts.CommentRange>()
  const collect = (found: Array<ts.CommentRange> | undefined) => {
    for (const range of found ?? []) ranges.set(range.pos, range)
  }
  // getChildren, not forEachChild: a comment at the tail of a block or inside
  // a `{/* … */}` is trivia of a punctuation token, which forEachChild skips.
  const visit = (node: ts.Node) => {
    collect(ts.getLeadingCommentRanges(text, node.getFullStart()))
    collect(ts.getTrailingCommentRanges(text, node.end))
    for (const child of node.getChildren(source)) visit(child)
  }
  visit(source)

  const lineStarts = source.getLineStarts()
  const occupied = new Map<number, { afterCode: boolean }>()
  for (const range of ranges.values()) {
    const first = source.getLineAndCharacterOfPosition(range.pos).line
    const last = source.getLineAndCharacterOfPosition(range.end).line
    // A lone `{` is the JSX expression container, punctuation rather than the
    // code that makes a comment a trailing note.
    const before = text.slice(lineStarts[first], range.pos).trim()
    const ownsFirst = before === '' || before === '{'
    for (let line = first; line <= last; line++) {
      if (!occupied.has(line)) {
        occupied.set(line, { afterCode: line === first && !ownsFirst })
      }
    }
  }

  const lineText = (line: number) =>
    text.slice(lineStarts[line], lineStarts[line + 1] ?? text.length)

  const runs: Array<CommentBlock & { last: number }> = []
  for (const [line, { afterCode }] of [...occupied].sort(([a], [b]) => a - b)) {
    const carries = prose(lineText(line)) !== '' ? 1 : 0
    const current = runs.at(-1)
    // A comment opening after code starts its own block: a run of trailing
    // notes is not one comment.
    if (current && current.last === line - 1 && !afterCode) {
      current.last = line
      current.lines += carries
    } else {
      runs.push({ line: line + 1, last: line, lines: carries })
    }
  }
  return runs
    .filter((run) => run.lines > 0)
    .map(({ line, lines }) => ({ line, lines }))
}

/** Generated, so its comments are not anyone's to shorten. */
const GENERATED = /(^|\/)routeTree\.gen\.ts$/

const SOURCE = /\.([cm]?[jt]s|[jt]sx)$/

/** Repo-relative source paths, committed or not, minus `.trees/` checkouts. */
export function sourceFiles(): Array<string> {
  const listed = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  )
  const paths = listed.split('\0').filter(
    (path) =>
      SOURCE.test(path) &&
      !path.includes('node_modules/') &&
      !GENERATED.test(path) &&
      !isOwnCheckout(path) &&
      // `--cached` lists a file deleted but not staged, and lists a conflicted
      // path once per stage.
      existsSync(resolve(REPO_ROOT, path)),
  )
  return [...new Set(paths)].sort()
}

/**
 * The area a file is budgeted under. Per area rather than one total, so an
 * essay added in one package cannot hide behind a cleanup in another.
 */
export function areaOf(path: string): string {
  const segments = path.split('/')
  if (segments.length < 2) return 'root'
  const [first, second] = segments
  if (first === 'apps' || first === 'packages') {
    // `apps/vitest.shared.ts` belongs to no package.
    return segments.length > 2 ? `${first}/${second}` : 'root'
  }
  return first
}

/** A Map, not an object: an area is a path segment, and `constructor` is one. */
export function longCommentsByArea(): Map<string, Array<LongComment>> {
  const byArea = new Map<string, Array<LongComment>>()
  for (const file of sourceFiles()) {
    // Listed a moment ago; a branch switch underneath the run can still take
    // it away before the read.
    let text: string
    try {
      text = readFileSync(resolve(REPO_ROOT, file), 'utf8')
    } catch {
      continue
    }
    const long = commentBlocks(text, file).filter(
      (block) => block.lines > LONG_COMMENT_LINES,
    )
    const area = areaOf(file)
    const found = byArea.get(area) ?? []
    found.push(...long.map((block) => ({ ...block, file })))
    byArea.set(area, found)
  }
  return byArea
}

/**
 * A ratchet, not a target. Moving a module between areas moves its share from
 * one cap to another, which `TOTAL` holds to no net growth.
 */
export const BUDGET: Record<string, number> = {
  'apps/api': 1,
  'apps/web': 1076,
  'packages/api-client': 0,
  'packages/contracts': 56,
  'packages/core': 275,
  root: 1,
  tests: 6,
}

/** What the caps may add up to, so raising one means lowering another. */
export const TOTAL = 1415
