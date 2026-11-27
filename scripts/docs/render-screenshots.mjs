import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as esbuild from 'esbuild'

const root = process.cwd()
const docsDir = join(root, 'docs')
const tmpDir = '/tmp/agy-context-docs-render'
const profileDir = '/tmp/agy-context-chrome-profile'
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const debugPort = 9233

mkdirSync(docsDir, { recursive: true })
rmSync(tmpDir, { recursive: true, force: true })
rmSync(profileDir, { recursive: true, force: true })
mkdirSync(tmpDir, { recursive: true })
mkdirSync(profileDir, { recursive: true })

console.log('Bundling synthetic demo harness...')
const res = await esbuild.build({
  entryPoints: [join(root, 'scripts/docs/demo-harness.tsx'), join(root, 'src/client/styles.css')],
  bundle: true,
  write: false,
  outdir: 'out',
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})

let jsCode = ''
let cssCode = ''
for (const f of res.outputFiles) {
  if (f.path.endsWith('.js')) jsCode += f.text
  else if (f.path.endsWith('.css')) cssCode += f.text
}

const html = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>AGY Context Demo</title>
<style>${cssCode}</style>
</head>
<body>
<div id="root"></div>
<script type="module">${jsCode}</script>
</body>
</html>
`
const harnessHtmlPath = join(tmpDir, 'harness.html')
writeFileSync(harnessHtmlPath, html, 'utf8')

const SHOTS = [
  { name: 'context-insights', width: 1200, maxHeight: 1400 },
  { name: 'context-overview', width: 1180, maxHeight: 1120 },
  { name: 'token-timing-stats', width: 1120, maxHeight: 480 },
  { name: 'current-context', width: 1080, maxHeight: 360 },
  { name: 'context-timeline-delta', width: 1120, maxHeight: 620 },
  { name: 'context-browser', width: 1120, maxHeight: 1350 },
  { name: 'context-events', width: 920, maxHeight: 560 },
  { name: 'file-activity-commands', width: 1120, maxHeight: 980 },
  { name: 'trajectory-replay', width: 1160, maxHeight: 1180 },
  { name: 'dsh-mcp-inspector', width: 1200, maxHeight: 1260 },
  { name: 'fleet-overview', width: 1160, maxHeight: 980 },
  { name: 'settings-modal', width: 920, maxHeight: 500 },
]

const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-dev-shm-usage',
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
)

async function waitForCdp() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`)
      if (r.ok) {
        const list = await r.json()
        const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl)
        if (page) return page.webSocketDebuggerUrl
      }
    } catch {
      // retry
    }
    await new Promise(r => setTimeout(r, 150))
  }
  throw new Error('Timed out waiting for Headless Chrome CDP endpoint')
}

function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let nextId = 1
    const pending = new Map()
    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++
          return new Promise((res, rej) => {
            pending.set(id, { res, rej })
            ws.send(JSON.stringify({ id, method, params }))
          })
        },
        close() {
          ws.close()
        },
      })
    })
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) p.rej(new Error(msg.error.message))
        else p.res(msg.result)
      }
    })
    ws.addEventListener('error', err => reject(err))
  })
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

function readPngDimensions(buf) {
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error('Invalid PNG header')
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  }
}

try {
  const wsUrl = await waitForCdp()
  const cdp = await createCdpClient(wsUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')

  for (const shot of SHOTS) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: shot.width,
      height: shot.maxHeight,
      deviceScaleFactor: 2,
      mobile: false,
    })

    const url = `file://${harnessHtmlPath}?shot=${encodeURIComponent(shot.name)}&lang=zh`
    await cdp.send('Page.navigate', { url })

    // Wait for __SHOT_READY__
    let ready = false
    for (let i = 0; i < 40; i++) {
      const ev = await cdp.send('Runtime.evaluate', {
        expression: 'Boolean(window.__SHOT_READY__)',
        returnByValue: true,
      })
      if (ev.result?.value === true) {
        ready = true
        break
      }
      await sleep(100)
    }
    if (!ready) throw new Error(`Shot ${shot.name} did not become ready`)
    await sleep(250)

    const metrics = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const el = document.getElementById('shot-root');
        const r = el.getBoundingClientRect();
        const svgs = document.querySelectorAll('svg').length;
        const textLen = (el.innerText || '').trim().length;
        return { height: Math.ceil(r.height), width: Math.ceil(r.width), svgs, textLen };
      })()`,
      returnByValue: true,
    })
    const m = metrics.result?.value
    const capH = Math.max(120, Math.min(shot.maxHeight, Number(m?.height ?? shot.maxHeight)))

    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: shot.width,
      height: capH,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await sleep(120)

    const cap = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width: shot.width, height: capH, scale: 1 },
    })
    const outPath = join(docsDir, `${shot.name}.png`)
    const pngBuf = Buffer.from(cap.data, 'base64')
    writeFileSync(outPath, pngBuf)
    const dims = readPngDimensions(pngBuf)
    console.log(
      `✓ ${shot.name}.png (${dims.width}x${dims.height}px, ${Math.round(pngBuf.length / 1024)} KB, svgs=${m?.svgs}, text=${m?.textLen})`,
    )
  }

  // Render hero social-preview.png after context-overview.png is in place
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 640,
    deviceScaleFactor: 2,
    mobile: false,
  })
  const socialUrl = `file://${join(root, 'scripts/docs/social-preview.html')}`
  await cdp.send('Page.navigate', { url: socialUrl })
  await sleep(450)
  const socialCap = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width: 1280, height: 640, scale: 1 },
  })
  const socialOut = join(docsDir, 'social-preview.png')
  const socialBuf = Buffer.from(socialCap.data, 'base64')
  writeFileSync(socialOut, socialBuf)
  const socialDims = readPngDimensions(socialBuf)
  console.log(`✓ social-preview.png (${socialDims.width}x${socialDims.height}px, ${Math.round(socialBuf.length / 1024)} KB)`)

  cdp.close()
} finally {
  chrome.kill('SIGKILL')
  rmSync(tmpDir, { recursive: true, force: true })
  rmSync(profileDir, { recursive: true, force: true })
}
