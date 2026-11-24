import '@tanstack/react-start/server-only'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'

// Reading this app's own source, for the guards that can only be stated
// about the code rather than about a value: which modules declare a layout
// class, which ones import a server-only package, which element a string
// lands on. Shared by the two layout guards so far — several other suites
// still hand-roll a readdir or a parse of their own, and this is where they
// should come when one of them next needs changing. The first of them
// (src/lib/layout-overflow.test.ts, VEN-990) learned the hard way that the
// scanning must go through the TypeScript parser — its hand-rolled version
// went wrong in five different ways review had to catch: a `//` comment
// inside a tag whose apostrophe opened a string and swallowed the rest of
// the component, a fragment's `</>` popping someone else's element,
// `useState<string | null>` read as an element, a `className` regex that ran
// past the attribute into the next one, and `return <Tag>` mistaken for a
// type argument. None of those exist here: `className` is an attribute node,
// a type argument is not a JSX node at all, and comments are the parser's
// problem.
//
// Test-only, and deliberately not imported by anything the app renders — it
// reads the filesystem and pulls in the TypeScript compiler, neither of which
// belongs in a browser bundle. The server-only poison above is what holds
// that: a client module reaching this one fails `vite build` with the import
// chain named, rather than shipping `node:fs` to a browser (VEN-841, and
// src/lib/client-safe-imports.test.ts).

/** The `src` directory this module lives in. */
export const SRC = resolve(__dirname, '..')

/**
 * `@onandon-events/core`'s source. A guard about this app's copy has to read it too:
 * a catalog key travels through data as well as through a `t(…)` call — a
 * starter pack names its title with one — and since VEN-1112 the packs are
 * core's, so that key's only mention in the workspace is over there.
 */
export const CORE_SRC = resolve(SRC, '../../../packages/core/src')

/** Every `.ts`/`.tsx` under a root, minus the test files, as absolute paths. */
export function sourceFiles(root: string = SRC): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
        out.push(path)
    }
  }
  walk(root)
  return out
}

export function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    // By extension, not TSX for everything: in TSX a `<T>` is the start of an
    // element, so a plain `.ts` module's generic (`identity<T>(…)` in
    // lib/db/client.ts) fails to parse — and a file that fails to parse
    // contributes no nodes, which would let every guard above it pass.
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

/** The same parse for a fixture string, so a guard can test itself. */
export function parseText(text: string): ts.SourceFile {
  return ts.createSourceFile(
    'fixture.tsx',
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
}

export function eachNode(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node)
  node.forEachChild((child) => eachNode(child, visit))
}

/** Any node that can hold class text, including a template's fixed parts. */
export function isClassText(
  node: ts.Node,
): node is
  | ts.StringLiteral
  | ts.NoSubstitutionTemplateLiteral
  | ts.TemplateHead
  | ts.TemplateMiddle
  | ts.TemplateTail {
  return (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  )
}

/** Every string in an expression — `cn('a', cond && 'b')` gives both. */
export function stringsIn(node: ts.Node): string[] {
  const out: string[] = []
  eachNode(node, (child) => {
    if (ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child))
      out.push(child.text)
    else if (ts.isTemplateExpression(child)) {
      out.push(
        child.head.text,
        ...child.templateSpans.map((s) => s.literal.text),
      )
    }
  })
  return out
}

/**
 * The classes an expression resolves to, following identifiers to their
 * declaration in the same file — `className={chip}` and `className={cn(chip,
 * 'transition')}` both reach the `const chip = '…'` a few lines up, so a
 * guard reading only the literals at the call site doesn't miss what a local
 * holds. An imported constant is not followed: this walk sees one file, and
 * a caller that wants one lends its value through `known`.
 */
export function resolvedClasses(
  source: ts.SourceFile,
  node: ts.Node,
  // A Map, not an object: the key is an arbitrary identifier read out of the
  // source, and on a plain object a local named `toString` or `constructor`
  // would find a prototype member — shadowing the real declaration, and
  // putting a function into a declared `string[]`.
  known: ReadonlyMap<string, string> = new Map(),
): string[] {
  const out = stringsIn(node)
  const names = new Set<string>()
  eachNode(node, (child) => {
    if (ts.isIdentifier(child)) names.add(child.text)
  })
  for (const name of names) {
    const lent = known.get(name)
    if (lent !== undefined) {
      out.push(lent)
      continue
    }
    const declarations: ts.VariableDeclaration[] = []
    eachNode(source, (child) => {
      if (
        ts.isVariableDeclaration(child) &&
        ts.isIdentifier(child.name) &&
        child.name.text === name &&
        child.initializer
      ) {
        declarations.push(child)
      }
    })
    // One unambiguous declaration, and one that is class text rather than a
    // structure holding several. Two same-named `const chip`s in a file, or a
    // `const styles = { plain, wrapped }` map, would otherwise lend a class
    // from the wrong value.
    const [declaration] = declarations
    if (declarations.length !== 1 || !declaration.initializer) continue
    if (
      !isClassText(declaration.initializer) &&
      !ts.isTemplateExpression(declaration.initializer) &&
      !ts.isCallExpression(declaration.initializer)
    ) {
      continue
    }
    out.push(...stringsIn(declaration.initializer))
  }
  return out
}

/** The `className` attribute of a JSX element, as an expression node. */
export function classNameOf(
  element: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
): ts.Node | undefined {
  for (const attribute of element.attributes.properties) {
    if (
      ts.isJsxAttribute(attribute) &&
      attribute.name.getText() === 'className'
    ) {
      const value = attribute.initializer
      if (!value) return undefined
      return ts.isJsxExpression(value) ? (value.expression ?? value) : value
    }
  }
  return undefined
}

/** A JSX tag that can carry attributes — an opening tag or a self-closer. */
export type Element = ts.JsxOpeningElement | ts.JsxSelfClosingElement

/**
 * The elements enclosing `node`, innermost first — the one that renders it,
 * then its ancestors. Moved here from layout-overflow.test.ts when the
 * outbound-arrow guard in theme.test.ts became its second caller.
 */
export function enclosingElements(node: ts.Node): Element[] {
  const out: Element[] = []
  // `parent` is declared non-nullable, but the SourceFile at the top of the
  // walk has none.
  const parentOf = (n: ts.Node): ts.Node | undefined => n.parent
  let current = parentOf(node)
  while (current) {
    const element = ts.isJsxElement(current)
      ? current.openingElement
      : ts.isJsxOpeningElement(current) || ts.isJsxSelfClosingElement(current)
        ? current
        : undefined
    // A node inside an opening tag reaches that tag and then its JsxElement,
    // which names the same element — count it once.
    if (element && out.at(-1) !== element) out.push(element)
    current = parentOf(current)
  }
  return out
}

export function owningElement(node: ts.Node): Element | undefined {
  return enclosingElements(node)[0]
}
