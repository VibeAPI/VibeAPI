import { createElement } from 'react'
import { createRoot } from 'react-dom/client'

import { installMock } from './mock'

const mock = installMock()

async function start() {
  await import('../src/main.tsx')
  const { PreviewOverlay } = await import('./PreviewOverlay')
  const host = document.createElement('div')
  document.body.append(host)
  createRoot(host).render(createElement(PreviewOverlay, { mock }))
}

void start()
