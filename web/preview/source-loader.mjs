import path from 'node:path'

import ts from 'typescript'

export default function annotatePreviewSource(code) {
  const { root } = this.getOptions()
  const file = path.relative(root, this.resourcePath).split(path.sep).join('/')
  const scriptKind = file.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS
  const tree = ts.createSourceFile(
    file,
    code,
    ts.ScriptTarget.Latest,
    true,
    scriptKind
  )
  const parts = []
  let cursor = 0

  // Keep the owner, position and caption in the format read by PreviewKit.
  function visit(node, owner) {
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isClassDeclaration(node)) &&
      node.name
    ) {
      owner = node.name.text
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      /^[A-Z]/.test(node.name.text)
    ) {
      owner = node.name.text
    }

    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      /^[a-z]/.test(node.tagName.text)
    ) {
      const { line, character } = tree.getLineAndCharacterOfPosition(
        node.getStart(tree)
      )
      const caption = node.attributes.properties.find(
        (attr) =>
          ts.isJsxAttribute(attr) &&
          ['aria-label', 'title', 'placeholder'].includes(
            attr.name.getText(tree)
          ) &&
          attr.initializer &&
          ts.isStringLiteral(attr.initializer)
      )
      const text = ts.isJsxElement(node.parent)
        ? node.parent.children.find(ts.isJsxText)?.text
        : ''
      const label = (caption?.initializer.text ?? text ?? '')
        .trim()
        .replaceAll(/\s+/g, ' ')
        .replaceAll('|', '·')
        .slice(0, 40)
      const source = `${owner}|${file}:${line + 1}:${character + 1}|${label}`
      const pos = node.tagName.end
      parts.push(
        code.slice(cursor, pos),
        ` data-preview-source={${JSON.stringify(source)}}`
      )
      cursor = pos
    }
    ts.forEachChild(node, (child) => visit(child, owner))
  }

  visit(tree, path.basename(file, path.extname(file)))
  return cursor ? parts.join('') + code.slice(cursor) : code
}
