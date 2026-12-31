import { defineConfig, mergeRsbuildConfig } from '@rsbuild/core'

import baseConfig from './rsbuild.config'

export default defineConfig((params) =>
  mergeRsbuildConfig(baseConfig({ ...params, envMode: 'production' }), {
    mode: 'production',
    source: {
      define: {
        'import.meta.env.VIBEAPI_DEBUG_BUILD': 'true',
      },
    },
    output: {
      distPath: { root: 'build/debug' },
      sourceMap: false,
    },
  })
)
