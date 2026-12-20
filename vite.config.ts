import { fileURLToPath } from 'node:url'
import { defineConfig, normalizePath, type Plugin } from 'vite'

// The npm override patches the installed tree. The SDK also ships a second,
// embedded Zod copy and uses two private v3 properties. Adapt only that SDK.
function discordValidator(): Plugin {
  const sdk = '/node_modules/@discord/embedded-app-sdk/output/'
  const adapter = normalizePath(fileURLToPath(new URL('./src/client/discordZod.ts', import.meta.url)))
  return {
    name: 'waystone-discord-validator',
    enforce: 'pre',
    resolveId(source, importer) {
      if (importer?.includes(sdk) && source.endsWith('/lib/zod/lib/index.mjs')) return adapter
    },
    transform(code, id) {
      if (!id.includes(sdk)) return
      const replacements = [
        ['generated/schemas.mjs', 'import z from', 'import * as z from'],
        [
          'schema/common.mjs',
          'overlayType._def.innerType.options[0].Values',
          'overlayType.unwrap().options[0].enum',
        ],
        ['utils/zodUtils.mjs', 'schema._def.defaultValue()', 'schema.parse(undefined)'],
      ]
      const patch = replacements.find(([path]) => id.endsWith(sdk + path))
      if (!patch) return
      const [, before, after] = patch
      if (!code.includes(before)) this.error('Review Discord SDK compatibility in ' + id)
      return code.replace(before, after)
    },
    generateBundle() {
      const paths = [...this.getModuleIds()]
      if (
        !paths.includes(adapter) ||
        !paths.some((id) => id.includes('/node_modules/zod/v4/')) ||
        paths.some((id) => id.includes(sdk + 'lib/zod/') || id.includes('/node_modules/zod/v3/'))
      )
        this.error('Discord must use the reviewed Zod 4 adapter.')
    },
  }
}

// c8 defaults unrepresented source-map lines to covered. Keep unused project
// functions in the measurement build so V8 records their zero-hit ranges.
function coverageModules(): Plugin {
  const project = normalizePath(fileURLToPath(new URL('./src/', import.meta.url)))
  return {
    name: 'waystone-coverage-modules',
    apply: (_, env) => env.command === 'build' && env.mode === 'coverage',
    transform(_, id) {
      if (id.startsWith(project) && /\.[jt]sx?$/.test(id)) return { moduleSideEffects: 'no-treeshake' }
    },
  }
}

export default defineConfig({
  root: 'src/client',
  plugins: [discordValidator(), coverageModules()],
  optimizeDeps: { exclude: ['@discord/embedded-app-sdk'] },
  build: { outDir: '../../dist', emptyOutDir: true, target: 'es2022' },
  esbuild: { jsx: 'automatic' },
})
