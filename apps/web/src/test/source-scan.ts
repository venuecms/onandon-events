import '@tanstack/react-start/server-only'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'

// Reads this app's source for guards that can only be stated about the code.
// Scanning goes through the TypeScript parser: hand-rolled scanners misread
// comments, fragments and generics. Test-only; the server-only import above
// fails `vite build` if a client module reaches this one.

export const SRC = resolve(__dirname, '..')

/** Core's source: a catalog key can travel as data, e.g. in core's starter packs. */
export const CORE_SRC = resolve(SRC, '../../../packages/core/src')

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
    // By extension: in TSX a `.ts` module's `<T>` generic fails to parse, and an
    // unparsed file contributes no nodes, so every guard would pass.
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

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

/** `cn('a', cond && 'b')` gives both. */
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
 * Follows identifiers to their declaration in the same file. Imported
 * constants aren't followed; a caller lends their values through `known`.
 */
export function resolvedClasses(
  source: ts.SourceFile,
  node: ts.Node,
  // A Map: a local named `toString` would find a prototype member on an object.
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
    // One unambiguous declaration that is class text, or a class could be lent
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

export type Element = ts.JsxOpeningElement | ts.JsxSelfClosingElement

/** The elements enclosing `node`, innermost first. */
export function enclosingElements(node: ts.Node): Element[] {
  const out: Element[] = []
  // `parent` is typed non-nullable, but the SourceFile has none.
  const parentOf = (n: ts.Node): ts.Node | undefined => n.parent
  let current = parentOf(node)
  while (current) {
    const element = ts.isJsxElement(current)
      ? current.openingElement
      : ts.isJsxOpeningElement(current) || ts.isJsxSelfClosingElement(current)
        ? current
        : undefined
    // An opening tag and its JsxElement name the same element; count it once.
    if (element && out.at(-1) !== element) out.push(element)
    current = parentOf(current)
  }
  return out
}

export function owningElement(node: ts.Node): Element | undefined {
  return enclosingElements(node)[0]
}
