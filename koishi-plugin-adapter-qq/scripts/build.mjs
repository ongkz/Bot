import { build } from 'esbuild'

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.cjs',
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  keepNames: true,
  external: [
    '@satorijs/core',
    'koishi',
    '@cordisjs/plugin-server',
    'crypto',
    'node:*',
  ],
})

console.log('Built lib/index.cjs successfully.')
