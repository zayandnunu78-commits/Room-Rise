// Step 1 production-browser smoke test. Build first with `pnpm build`, then run `pnpm smoke`.
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 500)
const url = `http://127.0.0.1:${port}/`
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--config', 'scripts/manus-game-assets/vite.config.mjs', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' })
let browser
const guard = setTimeout(() => fail('timed out'), 90_000)

function cleanup() {
  clearTimeout(guard)
  try { server.kill('SIGTERM') } catch {}
}
async function fail(message) {
  console.error(`smoke: FAIL — ${message}`)
  await browser?.close().catch(() => {})
  cleanup()
  process.exit(1)
}
async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(url)).ok) return } catch {}
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error('preview server did not start')
}
async function createPage(context, errors) {
  await context.addInitScript(() => {
    const values = []
    Object.defineProperty(window, '__bootProgress', { value: values })
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type !== 'attributes') continue
        const target = record.target
        if (target instanceof HTMLElement && target.getAttribute('role') === 'progressbar') values.push(Number(target.getAttribute('aria-valuenow')))
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-valuenow'] })
  })
  const page = await context.newPage()
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', error => errors.push(String(error)))
  page.on('response', response => {
    if (response.status() >= 400 && !response.url().endsWith('/audio/menu-theme.mp3')) errors.push(`HTTP ${response.status()} ${response.url()}`)
  })
  await page.goto(url, { waitUntil: 'commit' })
  return page
}
async function finishBoot(page) {
  await page.waitForSelector('[data-screen="boot"].is-active', { timeout: 10_000 })
  await page.waitForSelector('[data-screen="complete"].is-active', { timeout: 15_000 })
  const result = await page.evaluate(() => ({
    value: document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'),
    percent: document.querySelector('.boot-percent')?.textContent,
    title: document.querySelector('#complete-title')?.textContent,
    lang: document.documentElement.lang,
    logoWidth: document.querySelector('.boot-logo')?.naturalWidth,
    iconWidth: document.querySelector('.complete-icon')?.naturalWidth,
    bg: getComputedStyle(document.querySelector('.boot-wallpaper')).backgroundImage,
    progress: window.__bootProgress,
    viewport: [innerWidth, innerHeight],
    overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
    gameplay: Boolean(document.querySelector('#game, canvas, [data-screen="hud"]')) || '__game' in window,
  }))
  if (result.value !== '100' || result.percent !== '100%') throw new Error(`did not reach exact 100%: ${JSON.stringify(result)}`)
  const titleOk = result.lang === 'zh-CN'
    ? result.title?.includes('启动完成') && result.title.includes('第 2 步')
    : result.title?.includes('Boot Complete') && result.title.includes('Step 2')
  if (!titleOk) throw new Error(`wrong completion message: ${result.title}`)
  if (!result.logoWidth || !result.iconWidth) throw new Error('a supplied Room Rise image did not decode')
  if (!result.bg.includes('data:image/png')) throw new Error('the canvas-cached visor pattern was not applied')
  if (result.overflow) throw new Error(`boot layout overflowed viewport ${result.viewport.join('x')}`)
  if (result.gameplay) throw new Error('gameplay code or canvas was mounted')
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
  if (await page.locator('[data-screen="age-gate"], [data-screen="title"], [data-screen="settings"]').count()) throw new Error('a deferred age/main-menu screen remains')
  console.log(`smoke: device tasks reached ${result.progress.filter(Number.isFinite).join(' → ')} → Boot Complete (${result.viewport.join('x')})`)

  await page.locator('[data-action="replay"]').click()
  await page.waitForSelector('[data-screen="boot"].is-active')
  await finishBoot(page)
  console.log('smoke: Replay Boot reran fonts, artwork, optional audio and WebGL warmup')
  await desktop.close()

  const mobile = await browser.newContext({ viewport: { width: 844, height: 390 }, locale: 'zh-CN' })
  const mobilePage = await createPage(mobile, errors)
  await finishBoot(mobilePage)
  const translated = await mobilePage.locator('#complete-title').innerText()
  if (!translated.includes('第 2 步')) throw new Error(`Chinese completion copy did not load: ${translated}`)
  await mobilePage.locator('[data-action="replay"]').focus()
  await mobilePage.keyboard.press('Enter')
  await finishBoot(mobilePage)
  console.log('smoke: landscape mobile viewport, Chinese copy and keyboard replay ok')
  await mobile.close()

  if (errors.length) throw new Error(`browser errors:\n  ${errors.join('\n  ')}`)
  await browser.close()
  cleanup()
  console.log('smoke: OK')
} catch (error) {
  await fail(error?.message ?? String(error))
}
