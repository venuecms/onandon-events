import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'

// Reading this package's own source, for the guards that can only be stated
// about the code rather than about a value: what it imports, and which NSIDs
// it can reach the network with.
//
// Through the TypeScript parser, never a hand-rolled scan: a `//` comment
// after code on the same line, an apostrophe inside one, and a template's
// fixed parts all go wrong in a regex, and the guards here are the kind that
// pass silently when they break. apps/web has its own copy with the JSX
// helpers its layout guards need; this one is the string-and-import half, and
// it carries none of the TanStack poison that one does.

/** The `src` directory this module lives in. */
export const SRC = resolve(import.meta.dirname, '..')

/** Every `.ts` under src, tests included, as absolute paths. */
export function sourceFiles(): Array<string> {
  const out: Array<string> = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts')) out.push(path)
    }
  }
  walk(SRC)
  return out
}

export function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )
}

/** The same parse for a fixture string, so a guard can test itself. */
export function parseText(text: string): ts.SourceFile {
  return ts.createSourceFile(
    'fixture.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )
}

function eachNode(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node)
  node.forEachChild((child) => eachNode(child, visit))
}

/** Every string literal in the file — a template's fixed parts included. */
export function stringsIn(node: ts.Node): Array<string> {
  const out: Array<string> = []
  eachNode(node, (child) => {
    if (ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child))
      out.push(child.text)
    else if (ts.isTemplateExpression(child)) {
      out.push(
        child.head.text,
        ...child.templateSpans.map((span) => span.literal.text),
      )
    }
  })
  return out
}

/**
 * Every module specifier the file imports or re-exports, static and dynamic.
 * Type-only imports count: a package that only types reach is still a
 * dependency of this one, and declaring it is the point of the guard.
 */
export function importedSpecifiers(source: ts.SourceFile): Array<string> {
  const out: Array<string> = []
  eachNode(source, (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      out.push(node.moduleSpecifier.text)
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      out.push(node.arguments[0].text)
    }
  })
  return out
}
