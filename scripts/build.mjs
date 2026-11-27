import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as esbuild from 'esbuild'

const root = process.cwd()
const distDir = join(root, 'dist')
mkdirSync(distDir, { recursive: true })

await esbuild.build({
  entryPoints: [join(root, 'src/server/mcpServer.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: join(distDir, 'mcp-server.mjs'),
  banner: { js: '#!/usr/bin/env node' },
  sourcemap: false,
  minify: true,
})

await esbuild.build({
  entryPoints: [join(root, 'src/hooks/trackContext.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: join(distDir, 'track-context.mjs'),
  banner: { js: '#!/usr/bin/env node' },
  sourcemap: false,
  minify: true,
})

const uiRes = await esbuild.build({
  entryPoints: [join(root, 'src/client/main.tsx'), join(root, 'src/client/styles.css')],
  bundle: true,
  write: false,
  outdir: 'out',
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  minify: true,
  define: {
    'process.env.NODE_ENV': '"production"',
  },
})

let jsCode = ''
let cssCode = ''
for (const f of uiRes.outputFiles) {
  if (f.path.endsWith('.js')) jsCode += f.text
  else if (f.path.endsWith('.css')) cssCode += f.text
}

const html = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>AGY Context</title>
<style>${cssCode}</style>
</head>
<body>
<div id="root"></div>
<script type="module">${jsCode}</script>
</body>
</html>
`

writeFileSync(join(distDir, 'app.html'), html, 'utf8')
console.log(`Built dist/mcp-server.mjs, dist/track-context.mjs, dist/app.html (${Math.round(html.length / 1024)} KB)`)
