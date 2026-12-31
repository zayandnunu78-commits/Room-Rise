// Production-browser smoke test. Build first with `pnpm build`, then run `pnpm smoke`.
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 500)
const url = `http://127.0.0.1:${port}/`
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--config', 'scripts/manus-game-assets/vite.config.mjs', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' })
let browser
const guard = setTimeout(() => fail('timed out'), 90_000)
function cleanup() { clearTimeout(guard); try { server.kill('SIGTERM') } catch {} }
async function fail(message) { console.error(`smoke: FAIL — ${message}`); await browser?.close().catch(() => {}); cleanup(); process.exit(1) }
async function waitForServer() { for (let i = 0; i < 80; i += 1) { try { if ((await fetch(url)).ok) return } catch {} await new Promise(resolve => setTimeout(resolve, 250)) } throw new Error('preview server did not start') }
function testGlb() {
  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, 0], max: [0.5, 1.5, 0] }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 }], buffers: [{ byteLength: 36 }] }))
  const jsonLength = Math.ceil(json.length / 4) * 4
  const binary = new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 1.5, 0])
  const totalLength = 12 + 8 + jsonLength + 8 + binary.byteLength
  const buffer = new ArrayBuffer(totalLength)
  const view = new DataView(buffer)
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, totalLength, true)
  view.setUint32(12, jsonLength, true); view.setUint32(16, 0x4e4f534a, true)
  new Uint8Array(buffer, 20, json.length).set(json); new Uint8Array(buffer, 20 + json.length, jsonLength - json.length).fill(0x20)
  const binaryOffset = 20 + jsonLength
  view.setUint32(binaryOffset, binary.byteLength, true); view.setUint32(binaryOffset + 4, 0x004e4942, true)
  new Uint8Array(buffer, binaryOffset + 8).set(new Uint8Array(binary.buffer))
  return buffer
}
async function createPage(context, errors) {
  await context.addInitScript(() => {
    const values = []
    Object.defineProperty(window, '__bootProgress', { value: values })
    new MutationObserver(records => { for (const record of records) { if (record.type !== 'attributes') continue; const target = record.target; if (target instanceof HTMLElement && target.getAttribute('role') === 'progressbar') values.push(Number(target.getAttribute('aria-valuenow')) ) } }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-valuenow'] })
  })
  const page = await context.newPage()
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', error => errors.push(String(error)))
  page.on('response', response => { if (response.status() >= 400 && !response.url().endsWith('/audio/menu-theme.mp3')) errors.push(`HTTP ${response.status()} ${response.url()}`) })
  await page.goto(url, { waitUntil: 'commit' })
  return page
}
async function finishBoot(page) {
  await page.waitForFunction(() => Boolean(document.querySelector('[data-screen="boot"].is-active, [data-screen="menu"].is-active')), { timeout: 10_000 })
  await page.waitForSelector('[data-screen="menu"].is-active', { timeout: 20_000 })
  const result = await page.evaluate(() => ({
    value: document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'),
    percent: document.querySelector('.boot-percent')?.textContent,
    lang: document.documentElement.lang,
    logoWidth: document.querySelector('.boot-logo')?.naturalWidth,
    avatarCanvas: Boolean(document.querySelector('.avatar-canvas')),
    bg: getComputedStyle(document.querySelector('.screen-menu .boot-wallpaper')).backgroundImage,
    progress: window.__bootProgress,
    viewport: [innerWidth, innerHeight],
    overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
  }))
  if (result.value !== '100' || result.percent !== '100%') throw new Error(`did not reach exact 100%: ${JSON.stringify(result)}`)
  if (!result.logoWidth || !result.avatarCanvas) throw new Error('Room Rise logo or Three.js avatar preview did not render')
  if (!result.bg.includes('data:image/png')) throw new Error('canvas-cached visor pattern was not applied')
  if (result.overflow) throw new Error(`layout overflowed viewport ${result.viewport.join('x')}`)
  const start = result.progress.lastIndexOf(0)
  const values = result.progress.slice(Math.max(0, start)).filter(Number.isFinite)
  if (values.length < 6 || values.at(-1) !== 100 || values.some((v, i) => i > 0 && v < values[i - 1])) throw new Error(`boot milestones were missing or not monotonic: ${JSON.stringify(values)}`)
  return result
}

try {
  await waitForServer()
  const args = ['--ignore-gpu-blocklist', '--enable-gpu', '--enable-unsafe-swiftshader']
  browser = await chromium.launch({ args }).catch(() => chromium.launch({ args, channel: 'chrome' }))
  const errors = []
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' })
  const page = await createPage(desktop, errors)
  const result = await finishBoot(page)
  const manifest = await page.evaluate(async () => await (await fetch('/manifest.webmanifest')).json())
  if (manifest.orientation !== 'landscape') throw new Error(`PWA manifest is not landscape: ${manifest.orientation}`)
  if (await page.locator('[data-screen="complete"]').count()) throw new Error('the old completion placeholder remains')
  console.log(`smoke: actual device boot reached ${result.progress.filter(Number.isFinite).join(' → ')} and faded to menu (${result.viewport.join('x')})`)

  await page.locator('#username').fill('@SizzlingMouse')
  await page.locator('#use-pin').check()
  await page.locator('#new-pin').fill('1234')
  await page.locator('[data-panel="create"] .tier-choice[data-tier="9-12"]').click()
  await page.locator('[data-panel="create"] [data-action="save-profile"]').click()
  await page.waitForSelector('[data-panel="main"].is-active')
  const stored = await page.evaluate(() => ({ record: JSON.parse(localStorage.getItem('roomrise.local-profiles.v1')), legacy: localStorage.getItem('game3d.save') }))
  if (stored.record.profiles.length !== 1 || stored.record.profiles[0].username !== 'SizzlingMouse' || stored.record.profiles[0].tier !== '9-12') throw new Error('local profile did not save with selected handle/tier')
  if (JSON.stringify(stored.record).includes('1234')) throw new Error('PIN was stored as plaintext')
  if (stored.legacy !== null) throw new Error('profile flow wrote or changed legacy game3d.save')

  await page.locator('[data-panel="main"].is-active [data-action="switch"]').click()
  await page.locator('[data-panel="switch"].is-active .profile-tile').click()
  await page.locator('#unlock-pin').fill('0000')
  await page.locator('[data-panel="pin"].is-active [data-action="pin-continue"]').click()
  await page.waitForFunction(() => Boolean(document.querySelector('[data-role="pin-error"]')?.textContent), { timeout: 5000 })
  if (!await page.locator('[data-role="pin-error"]').innerText()) throw new Error('incorrect local PIN was accepted')
  await page.locator('#unlock-pin').fill('1234')
  await page.locator('[data-panel="pin"].is-active [data-action="pin-continue"]').click()
  await page.waitForSelector('[data-panel="main"].is-active')
  await page.locator('[data-panel="main"].is-active [data-action="play"]').click()
  await page.waitForSelector('[data-screen="social-hub"].is-active')
  await page.waitForSelector('[data-role="hub-canvas"] canvas.hub-canvas')
  await page.keyboard.press('m')
  await page.waitForSelector('[data-hub-panel="watch"].is-active')
  await page.locator('[data-hub-panel="watch"] [data-action="hub-locker"]').click()
  await page.waitForSelector('[data-hub-panel="locker"].is-active')
  if (await page.locator('.locker-avatar-preview canvas.avatar-canvas').count() !== 1) throw new Error('locker did not reuse the live 3D avatar preview')
  if (!await page.locator('[data-role="locker-profile-name"]').innerText().then(text => text.includes('@SizzlingMouse'))) throw new Error('locker did not show the active local profile')
  await page.locator('[data-hub-panel="locker"] [data-action="upload-avatar"]').click()
  await page.locator('#avatar-model').setInputFiles({ name: 'locker-avatar.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from(testGlb()) })
  await page.waitForFunction(() => document.querySelector('[data-hub-panel="locker"] [data-role="avatar-upload-status"]')?.textContent?.includes('saved on this device'))
  const modelSize = await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('roomrise.avatar-models.v1', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => { const request = open.result.transaction('models').objectStore('models').get(JSON.parse(localStorage.getItem('roomrise.local-profiles.v1')).activeId); request.onsuccess = () => resolve(request.result?.byteLength ?? 0); request.onerror = () => reject(request.error) }
  }))
  if (!modelSize) throw new Error('locker avatar GLB was not saved per profile')
  await page.locator('[data-hub-panel="locker"] [data-action="reset-avatar"]').click()
  await page.waitForFunction(() => document.querySelector('[data-hub-panel="locker"] [data-role="avatar-upload-status"]')?.textContent?.includes('restored'))
  await page.locator('[data-hub-panel="locker"] [data-action="hub-back"]').click()
  await page.locator('[data-hub-panel="watch"] [data-action="hub-doors"]').click()
  await page.waitForSelector('[data-hub-panel="doors"].is-active')
  if (await page.locator('[data-hub-panel="doors"] [data-action="hub-door-select"]').count() !== 4) throw new Error('door browser did not list all four Commons destinations')
  await page.locator('[data-hub-panel="doors"] [data-door-index="1"]').click()
  await page.waitForSelector('[data-hub-panel="activity"].is-active')
  if (!(await page.locator('[data-role="door-title"]').innerText()).includes('Creative Lab')) throw new Error('door details did not reflect the selected activity')
  if (!(await page.locator('[data-hub-panel="activity"]').innerText()).includes('not playable mini-games yet')) throw new Error('prototype door limitations were not disclosed')
  await page.locator('[data-hub-panel="activity"] [data-action="hub-door-enter"]').click()
  if (await page.locator('.hub-watch-panel.is-active').count()) throw new Error('visiting an activity door did not return to the hub view')
  await page.keyboard.press('m')
  await page.locator('[data-hub-panel="watch"] [data-action="hub-online"]').click()
  await page.waitForSelector('[data-panel="lobby"].is-active', { timeout: 10_000 })
  const lobbyNote = await page.locator('[data-panel="lobby"].is-active').innerText()
  if (!lobbyNote.includes('Online Lobby') || !lobbyNote.includes('Junior profiles stay offline')) throw new Error(`Lobby is missing safety copy: ${lobbyNote}`)
  if (!lobbyNote.includes('FIND A PUBLIC LOBBY') || !lobbyNote.toLowerCase().includes('age tier')) throw new Error(`Lobby is missing automatic age-matched matchmaking copy: ${lobbyNote}`)
  if (await page.locator('[data-panel="lobby"] #room-code').count()) throw new Error('Public matchmaking UI still exposes manual room-code entry')
  await page.waitForFunction(() => document.querySelector('[data-panel="lobby"].is-active [data-role="lobby-status"]')?.textContent?.includes('Not connected to RoomServer'), { timeout: 15_000 })
  if (await page.locator('[data-panel="lobby"] [data-role="lobby-room"]').isVisible()) throw new Error('unauthenticated smoke session entered an online room')
  await page.locator('[data-panel="lobby"] [data-action="back"]').click()
  await page.waitForSelector('[data-panel="main"].is-active')
  console.log('smoke: local account storage, GLB upload/reset, salted PIN gate, hub-first play, and online lobby ok')
  await desktop.close()

  const mobile = await browser.newContext({ viewport: { width: 844, height: 390 }, locale: 'zh-CN' })
  const mobilePage = await createPage(mobile, errors)
  await finishBoot(mobilePage)
  const translated = await mobilePage.locator('[data-panel="create"] h2').innerText()
  if (!translated.includes('创建账户')) throw new Error(`Chinese create-account label did not load: ${translated}`)
  await mobilePage.locator('#username').fill('@NeonOtter')
  await mobilePage.locator('[data-panel="create"] [data-action="save-profile"]').click()
  await mobilePage.waitForSelector('[data-panel="main"].is-active')
  const playCopy = await mobilePage.locator('[data-panel="main"] [data-action="play"]').innerText()
  if (!playCopy.includes('开始')) throw new Error(`Chinese menu copy did not load: ${playCopy}`)
  console.log('smoke: landscape mobile viewport, translated create/menu flow, safe-area layout ok')
  await mobile.close()

  if (errors.length) throw new Error(`browser errors:\n  ${errors.join('\n  ')}`)
  await browser.close(); cleanup(); console.log('smoke: OK')
} catch (error) { await fail(error?.message ?? String(error)) }
