// Step 2 production-browser smoke test. Build first with `pnpm build`, then run `pnpm smoke`.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 500)
const url = `http://127.0.0.1:${port}/`
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--config', 'scripts/manus-game-assets/vite.config.mjs', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' })
let browser
const guard = setTimeout(() => fail('timed out'), 150_000)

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
function check(condition, message) {
  if (!condition) throw new Error(message)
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
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('ResizeObserver loop')) errors.push(message.text())
  })
  page.on('pageerror', error => errors.push(String(error)))
  page.on('response', response => {
    if (response.status() >= 400 && !response.url().endsWith('/audio/menu-theme.mp3')) errors.push(`HTTP ${response.status()} ${response.url()}`)
  })
  await page.goto(url, { waitUntil: 'commit' })
  return page
}
async function waitMenu(page) {
  await page.waitForSelector('[data-screen="menu"].is-active', { timeout: 15_000 })
  await page.waitForSelector('[data-card="main"].is-current, [data-card="create"].is-current', { timeout: 5_000 })
  await page.waitForFunction(() => window.__roomRiseApp?.ui?.menu?.avatarReady === true, { timeout: 10_000 })
}
async function waitMain(page) {
  await page.waitForSelector('[data-card="main"].is-current', { timeout: 5_000 })
}
async function waitCreate(page) {
  await page.waitForSelector('[data-card="create"].is-current', { timeout: 5_000 })
}
async function bootToMenu(page) {
  await page.waitForSelector('[data-screen="boot"].is-active', { timeout: 10_000 })
  await waitMenu(page)
  await page.waitForFunction(() => !document.querySelector('[data-screen="boot"]').classList.contains('is-active'), { timeout: 3_000 })
  const result = await page.evaluate(() => ({
    value: document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'),
    percent: document.querySelector('.boot-percent')?.textContent,
    bootVisible: document.querySelector('[data-screen="boot"]')?.classList.contains('is-active'),
    menuVisible: document.querySelector('[data-screen="menu"]')?.classList.contains('is-active'),
    menuAria: document.querySelector('[data-screen="menu"]')?.getAttribute('aria-hidden'),
    logoWidth: document.querySelector('.menu-logo')?.naturalWidth,
    avatar: Boolean(document.querySelector('.avatar-canvas')),
    avatarReady: window.__roomRiseApp?.ui?.menu?.avatarReady,
    copyright: document.querySelector('.menu-copyright')?.textContent,
    progress: window.__bootProgress,
    viewport: [innerWidth, innerHeight],
    overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
    gameplay: Boolean(document.querySelector('#game, [data-screen="hud"]')) || '__game' in window,
    bg: getComputedStyle(document.querySelector('[data-screen="menu"] .boot-wallpaper')).backgroundImage,
  }))
  if (result.value !== '100' || result.percent !== '100%') throw new Error(`did not reach exact 100%: ${JSON.stringify(result)}`)
  check(!result.bootVisible, 'the boot screen did not fade out')
  check(result.menuVisible && result.menuAria === 'false', 'the menu did not become active')
  check(Boolean(result.logoWidth), 'the supplied Room Rise logo did not decode on the menu')
  check(result.avatar && result.avatarReady, 'the Three.js avatar canvas did not initialize')
  check(result.copyright === '© 2026 Room Rise', `wrong copyright: ${result.copyright}`)
  check(result.bg.includes('data:image/png'), 'the cached rainbow-visor wallpaper is missing')
  check(!result.overflow, `menu layout overflowed ${result.viewport.join('x')}`)
  check(!result.gameplay, 'gameplay code or a HUD was mounted')
  const start = result.progress.lastIndexOf(0)
  const values = result.progress.slice(Math.max(0, start)).filter(Number.isFinite)
  check(values.length >= 6 && values.at(-1) === 100 && values.every((v, i) => i === 0 || v >= values[i - 1]), `boot milestones were missing or not monotonic: ${JSON.stringify(values)}`)
  return result
}
async function pressPad(page, index, pressed) {
  await page.evaluate(({ index, pressed }) => {
    const pad = window.__smokePad
    if (!pad) throw new Error('smoke gamepad is missing')
    pad.buttons[index] = { pressed, touched: pressed, value: pressed ? 1 : 0 }
  }, { index, pressed })
  await page.waitForTimeout(110)
}
async function focusedAction(page) {
  return page.evaluate(() => document.activeElement?.dataset?.action ?? '')
}
async function assertNoOverflow(page, label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight)
  check(!overflow, `${label} layout overflowed ${await page.evaluate(() => `${innerWidth}x${innerHeight}`)}`)
}

try {
  await waitForServer()
  const args = ['--ignore-gpu-blocklist', '--enable-gpu', '--enable-unsafe-swiftshader']
  const executablePath = process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
  browser = await chromium.launch({ args, executablePath }).catch(async error => {
    console.error('smoke: local Chromium launch failed:', error.message)
    return chromium.launch({ args, channel: 'chrome' })
  })
  const errors = []

  const desktop = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' })
  const page = await createPage(desktop, errors)
  await bootToMenu(page)
  await waitCreate(page)
  check(await page.locator('[data-card="create"].is-current').count() === 1, 'first run did not open the Create Account panel')

  // Username validation and random-name generator.
  await page.locator('[data-input="username"]').fill('fuck')
  await page.locator('[data-action="save"]').click()
  check((await page.locator('[data-form-error]').innerText()).includes('not allowed'), 'profanity filter did not reject the username')
  await page.locator('[data-input="username"]').fill('ab')
  await page.locator('[data-action="save"]').click()
  check((await page.locator('[data-form-error]').innerText()).includes('3–16'), 'username length validation did not run')
  const beforeRandom = await page.locator('[data-input="username"]').inputValue()
  await page.locator('[data-action="random"]').click()
  const afterRandom = await page.locator('[data-input="username"]').inputValue()
  check(afterRandom !== beforeRandom && /^[A-Za-z][A-Za-z0-9_]{2,15}$/.test(afterRandom), 'random username generator did not produce a valid name')

  await page.locator('[data-input="username"]').fill('@SmokeRiser')
  await page.locator('[data-tier-option="youth"]').click()
  await page.locator('[data-action="save"]').click()
  await waitMain(page)
  const firstProfile = await page.evaluate(() => ({
    name: document.querySelector('[data-profile-name]').textContent,
    pill: document.querySelector('[data-tier-pill]').textContent,
    tier: document.querySelector('[data-tier-pill]').dataset.tier,
    description: document.querySelector('[data-profile-tier]').textContent,
    chip: document.querySelector('[data-avatar-chip]').textContent,
    stored: JSON.parse(localStorage.getItem('roomrise.profiles.v1') || '{}'),
    focused: document.activeElement?.dataset?.action,
  }))
  check(firstProfile.name === '@SmokeRiser' && firstProfile.pill === '9–12' && firstProfile.tier === 'youth', `profile did not update the card: ${JSON.stringify(firstProfile)}`)
  check(firstProfile.description.includes('Quick-Chat/Emotes'), 'youth tier description is missing')
  check(firstProfile.chip === '@SmokeRiser', 'the avatar chip did not update')
  check(firstProfile.stored.profiles?.length === 1 && firstProfile.stored.activeId === firstProfile.stored.profiles[0].id, 'profile was not saved to localStorage')
  check(firstProfile.focused === 'play', 'SAVE & PLAY did not return focus to PLAY')
  console.log('smoke: created @SmokeRiser (9–12), saved locally, and updated the 3D avatar')

  // PLAY opens the Step 3 lobby placeholder; B/Escape closes it.
  await page.locator('[data-action="play"]').click()
  await page.waitForSelector('[data-modal-layer].is-open')
  const lobby = await page.evaluate(() => ({
    title: document.querySelector('#lobby-title').textContent,
    body: document.querySelector('[data-modal="lobby"] .modal-body').textContent,
    focused: document.activeElement?.dataset?.action,
  }))
  check(lobby.title === 'Lobby Ready' && lobby.body === 'Step 3 Coming Soon', `lobby modal copy is wrong: ${JSON.stringify(lobby)}`)
  check(lobby.focused === 'close-modal', 'lobby modal did not focus its close control')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[data-modal-layer]').classList.contains('is-open'))
  console.log('smoke: PLAY opens the “Lobby Ready — Step 3 Coming Soon” modal')

  // Mute toggle persists through the existing game3d.save record.
  const muteBox = await page.locator('[data-action="mute"]').boundingBox()
  check(muteBox && muteBox.x < 200 && muteBox.y < 120, 'mute control is not top-left')
  await page.locator('[data-action="mute"]').click()
  check(await page.locator('[data-action="mute"]').getAttribute('aria-pressed') === 'true', 'mute did not toggle')
  check((await page.locator('[data-mute-label]').innerText()).toLowerCase() === 'unmute', 'mute label did not update')
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('game3d.save') || '{}').muted) === true, 'mute state was not saved')
  await page.locator('[data-action="mute"]').click()
  check(await page.locator('[data-action="mute"]').getAttribute('aria-pressed') === 'false', 'unmute did not toggle back')
  await page.locator('[data-action="mute"]').focus()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(80)
  check(await page.locator('[data-action="mute"]').getAttribute('aria-pressed') === 'true', 'keyboard Enter double-fired the mute action')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(80)
  check(await page.locator('[data-action="mute"]').getAttribute('aria-pressed') === 'false', 'keyboard Enter did not toggle mute once')
  console.log('smoke: top-left Mute/Unmute control works and persists')

  // Second profile with a PIN, duplicate check, switch panel, and PIN gate.
  await page.locator('[data-action="switch"]').click()
  await page.waitForSelector('[data-card="switch"].is-current')
  check(await page.locator('.profile-tile').count() === 1, 'saved profile tile is missing')
  await page.locator('[data-action="add"]').click()
  await page.waitForSelector('[data-card="create"].is-current')
  await page.locator('[data-input="username"]').fill('SmokeRiser')
  await page.locator('[data-tier-option="junior"]').click()
  await page.locator('[data-action="save"]').click()
  check((await page.locator('[data-form-error]').innerText()).includes('already saved'), 'duplicate username check did not run')
  await page.locator('[data-input="username"]').fill('PinRiser')
  await page.locator('[data-action="pin-toggle"]').click()
  await page.locator('[data-input="pin"]').fill('12')
  await page.locator('[data-tier-option="junior"]').click()
  await page.locator('[data-action="save"]').click()
  check((await page.locator('[data-form-error]').innerText()).includes('4 digits'), 'PIN length validation did not run')
  await page.locator('[data-input="pin"]').fill('2468')
  await page.locator('[data-action="save"]').click()
  await waitMain(page)
  check((await page.locator('[data-profile-name]').innerText()) === '@PinRiser', 'second profile did not become active')
  check((await page.locator('[data-tier-pill]').textContent()) === 'Under-9', 'junior tier pill is wrong')

  await page.locator('[data-action="switch"]').click()
  await page.waitForSelector('[data-card="switch"].is-current')
  check(await page.locator('.profile-tile').count() === 2, 'second saved profile tile is missing')
  await page.locator('.profile-tile', { hasText: '@SmokeRiser' }).click()
  await waitMain(page)
  check((await page.locator('[data-profile-name]').innerText()) === '@SmokeRiser', 'unlocked profile switch failed')

  await page.locator('[data-action="switch"]').click()
  await page.waitForSelector('[data-card="switch"].is-current')
  await page.locator('.profile-tile', { hasText: '@PinRiser' }).click()
  await page.waitForSelector('[data-modal="pin"]:not([hidden])')
  await page.locator('[data-input="pin-entry"]').fill('0000')
  await page.locator('[data-action="pin-submit"]').click()
  await page.waitForFunction(() => document.querySelector('[data-pin-error]')?.textContent.includes('does not match'), { timeout: 3_000 })
  check((await page.locator('[data-pin-error]').innerText()).includes('does not match'), 'wrong PIN was not rejected')
  await page.locator('[data-input="pin-entry"]').fill('2468')
  await page.locator('[data-action="pin-submit"]').click()
  await waitMain(page)
  check((await page.locator('[data-profile-name]').innerText()) === '@PinRiser', 'PIN-protected profile did not unlock')
  console.log('smoke: switch panel, PIN gate, and duplicate/username validation work')

  // Gamepad D-pad + A/B navigation.
  await page.evaluate(() => {
    const pad = { index: 0, id: 'smoke-pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) }
    window.__smokePad = pad
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] })
  })
  await page.waitForTimeout(150)
  check(await focusedAction(page) === 'play', `gamepad did not start on PLAY (${await focusedAction(page)})`)
  await pressPad(page, 13, true)
  await pressPad(page, 13, false)
  check(await focusedAction(page) === 'switch', `D-pad down did not focus Switch Account (${await focusedAction(page)})`)
  await pressPad(page, 0, true)
  await pressPad(page, 0, false)
  await page.waitForSelector('[data-card="switch"].is-current')
  check(await focusedAction(page) === 'select-profile', 'A did not open the switch panel')
  await pressPad(page, 1, true)
  await pressPad(page, 1, false)
  await waitMain(page)
  await page.evaluate(() => { window.__smokePad.axes[1] = 0.9 })
  await page.waitForTimeout(120)
  check(await focusedAction(page) === 'switch', `left stick down did not focus Switch Account (${await focusedAction(page)})`)
  await page.evaluate(() => { window.__smokePad.axes[1] = -0.9 })
  await page.waitForTimeout(120)
  check(await focusedAction(page) === 'play', `left stick up did not focus PLAY (${await focusedAction(page)})`)
  await page.evaluate(() => { window.__smokePad.axes[1] = 0 })
  await page.waitForTimeout(80)
  await pressPad(page, 0, true)
  await pressPad(page, 0, false)
  await page.waitForSelector('[data-modal-layer].is-open')
  await pressPad(page, 1, true)
  await pressPad(page, 1, false)
  await page.waitForFunction(() => !document.querySelector('[data-modal-layer]').classList.contains('is-open'))
  console.log('smoke: Xbox D-pad/left stick focus, A select, and B back work')

  // Persist across reload and preserve game3d.save.
  await page.evaluate(() => localStorage.setItem('game3d.save', JSON.stringify({ version: 1, playerName: 'KEEP', locale: 'en' })))
  await page.reload({ waitUntil: 'commit' })
  await bootToMenu(page)
  await waitMain(page)
  check(await page.locator('[data-card="create"].is-current').count() === 0, 'reload opened Create Account despite saved profiles')
  check((await page.locator('[data-profile-name]').innerText()) === '@PinRiser', 'active profile did not survive reload')
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('game3d.save') || '{}').playerName) === 'KEEP', 'existing game3d.save data was not preserved')
  console.log('smoke: profiles persist across reload and game3d.save is preserved')

  // Replay boot from the menu.
  await page.locator('[data-action="replay"]').click()
  await page.waitForSelector('[data-screen="boot"].is-active')
  await bootToMenu(page)
  console.log('smoke: Replay Boot re-ran the device tasks and returned to the menu')

  // Touch layout at iPhone landscape size, Chinese copy.
  const mobile = await browser.newContext({ viewport: { width: 844, height: 390 }, locale: 'zh-CN', hasTouch: true, isMobile: true })
  const mobilePage = await createPage(mobile, errors)
  await bootToMenu(mobilePage)
  await waitCreate(mobilePage)
  await assertNoOverflow(mobilePage, 'landscape mobile')
  check(await mobilePage.locator('[data-card="create"].is-current').count() === 1, 'mobile first run did not open Create Account')
  check((await mobilePage.locator('#create-card-title').innerText()).includes('创建账号'), 'Chinese create copy did not load')
  const mobileName = await mobilePage.locator('[data-input="username"]').inputValue()
  await mobilePage.locator('[data-tier-option="youth"]').tap()
  await mobilePage.locator('[data-action="save"]').tap()
  await waitMain(mobilePage)
  check((await mobilePage.locator('[data-profile-name]').innerText()) === `@${mobileName}`, 'touch SAVE & PLAY did not keep the username')
  await mobilePage.locator('[data-action="play"]').tap()
  await mobilePage.waitForSelector('[data-modal-layer].is-open')
  check((await mobilePage.locator('[data-modal="lobby"] .modal-body').innerText()).includes('第 3 步'), 'Chinese lobby modal did not load')
  await mobilePage.locator('[data-modal="lobby"] [data-action="close-modal"]').tap()
  console.log('smoke: landscape touch layout, Chinese copy, and tap flow work')
  await mobile.close()

  // Portrait fallback and 1080p/Xbox layout.
  for (const [width, height, label] of [[390, 844, 'portrait'], [1920, 1080, '1080p']]) {
    const context = await browser.newContext({ viewport: { width, height }, locale: 'en-US' })
    const view = await createPage(context, errors)
    await bootToMenu(view)
    await waitCreate(view)
    await assertNoOverflow(view, label)
    check(await view.locator('[data-card="create"].is-current, [data-card="main"].is-current').count() === 1, `${label} did not show a menu card`)
    await context.close()
  }
  console.log('smoke: portrait fallback and 1920×1080 Xbox-sized layouts fit')

  if (errors.length) throw new Error(`browser errors:\n  ${errors.join('\n  ')}`)
  await browser.close()
  cleanup()
  console.log('smoke: OK')
} catch (error) {
  await fail(error?.message ?? String(error))
}
