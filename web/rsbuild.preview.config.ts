import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss'

const root = path.dirname(fileURLToPath(import.meta.url))
const resolveFromWeb = (...parts: string[]) => path.join(root, ...parts)

export default defineConfig({
  root,
  plugins: [pluginReact(), pluginTailwindcss({ optimize: false })],
  source: {
    entry: { index: './preview/start.ts' },
    define: {
      __PREVIEW_PROJECT__: JSON.stringify('VibeAPI'),
      __PREVIEW_BUILD__: JSON.stringify(new Date().toISOString()),
    },
  },
  resolve: {
    alias: {
      '@': resolveFromWeb('src'),
      react: resolveFromWeb('node_modules/react'),
      'react-dom': resolveFromWeb('node_modules/react-dom'),
    },
  },
  html: {
    template: './index.html',
    favicon: './public/favicon.ico',
  },
  server: { host: '127.0.0.1', port: 4173, strictPort: true },
  output: { distPath: { root: 'node_modules/.cache/vibeapi-preview' } },
  tools: {
    rspack(_config, { appendRules }) {
      // Use the checked-in route tree so the preview never regenerates web/src.
      appendRules({
        test: /\.tsx?$/,
        include: resolveFromWeb('src'),
        exclude: resolveFromWeb('src/devtools'),
        enforce: 'pre',
        use: {
          loader: resolveFromWeb('preview/source-loader.mjs'),
          options: { root },
        },
      })
    },
  },
})
