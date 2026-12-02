// One-shot check: serve dist briefly, screenshot the views given once the page is ready, exit.
// node tools/shots.mjs <outDir> "view=Front" "view=Face&size=820,1180" ...
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const [out, ...queries] = process.argv.slice(2)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const port0 = Number(process.env.TESTPORT ?? 5199)
const server = spawn(process.execPath, [path.join(root, '..', 'tools', 'server.mjs')], { env: { ...process.env, PORT: port0 }, stdio: 'inherit' })
for (let i = 0; i < 40; i++) { try { await fetch('http://localhost:' + port0 + '/'); break } catch { await wait(200) } }

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((f) => fs.existsSync(f))
const profile = path.join(out, 'profile-' + process.pid)
spawn(exe, ['--headless=new', '--disable-extensions', '--disable-component-extensions-with-background-pages', '--no-first-run', '--disable-sync', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
let port
for (let i = 0; i < 80 && !port; i++) {
  await wait(250)
  try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0] } catch {}
}
const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && t.url === 'about:blank')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let n = 0
const pending = new Map()
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (m.id) { pending.get(m.id)?.(m.result ?? m); pending.delete(m.id) }
  if (m.method === 'Runtime.exceptionThrown') console.log('PAGE ERROR', m.params.exceptionDetails.exception?.description?.slice(0, 300))
}
const send = (method, params = {}) => new Promise((r) => { pending.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })) })
await send('Runtime.enable')
await send('Page.enable')
for (const [i, q] of queries.entries()) {
  const [, w, h] = /size=(\d+),(\d+)/.exec(q) ?? [0, 900, 1000]
  await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: 'http://localhost:' + port0 + (q.startsWith('/') ? q : '/?' + q) })
  let ok = false
  for (let k = 0; k < Number(process.env.TRIES ?? 160) && !ok; k++) {
    await wait(250)
    ok = (await send('Runtime.evaluate', { expression: "document.documentElement.dataset.ready === '1'" })).result?.value
  }
  if (!ok) console.log('NOT READY', q)
  await wait(500)
  if (process.env.JS) {
    const r = await send('Runtime.evaluate', { expression: fs.readFileSync(process.env.JS, 'utf8'), awaitPromise: true, returnByValue: true })
    console.log(JSON.stringify(r.result?.value ?? r.exceptionDetails?.exception?.description ?? r, null, 1))
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(out, `shot${i}.png`), Buffer.from(shot.data, 'base64'))
}
await Promise.race([send('Browser.close'), wait(2000)])
server.kill()
process.exit(0)
