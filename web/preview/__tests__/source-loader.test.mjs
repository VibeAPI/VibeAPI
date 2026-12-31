import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import annotate from '../source-loader.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))

function transform(file, input) {
  return annotate.call(
    {
      resourcePath: path.join(root, file),
      getOptions: () => ({ root }),
    },
    input
  )
}

test('labels native JSX with its original owner, path, coordinates and caption', () => {
  const input = [
    'const Toolbar = () => (',
    '  <Menu>',
    '    <button aria-label=" Save | draft ">Ignore child label</button>',
    '    <span> Status   ready </span>',
    '    <img title="Preview" />',
    '  </Menu>',
    ')',
  ].join('\n')
  assert.equal(
    transform('src/features/Toolbar.tsx', input),
    [
      'const Toolbar = () => (',
      '  <Menu>',
      '    <button data-preview-source={"Toolbar|src/features/Toolbar.tsx:3:5|Save · draft"} aria-label=" Save | draft ">Ignore child label</button>',
      '    <span data-preview-source={"Toolbar|src/features/Toolbar.tsx:4:5|Status ready"}> Status   ready </span>',
      '    <img data-preview-source={"Toolbar|src/features/Toolbar.tsx:5:5|Preview"} title="Preview" />',
      '  </Menu>',
      ')',
    ].join('\n')
  )
})

test('preserves angle-bracket type assertions in TypeScript files', () => {
  const input = 'const text = <string>value\nconst isShort = text.length < 3'
  assert.equal(transform('src/features/assertion.ts', input), input)
})
