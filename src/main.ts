import './styles/main.css'
import { ProfileStore } from './engine/accounts'
import { Audio } from './engine/audio'
import { BootLoader } from './engine/boot-loader'
import { I18n, resolveLocale } from './engine/i18n'
import { Input } from './engine/input'
import { SaveStore } from './engine/save'
import { Ui } from './ui/ui'

async function boot(): Promise<void> {
  const save = new SaveStore()
  const profiles = new ProfileStore()
  const i18n = new I18n(resolveLocale(save.data.locale, navigator.languages))
  const input = new Input()
  let audio: Audio | undefined
  try {
    audio = new Audio()
  } catch (error) {
    console.warn('Room Rise audio is unavailable:', error)
  }
  let ui: Ui
  let loader: BootLoader
  let running = false

  // Browsers may deny this request; the iOS host also declares landscape-only support.
  const orientation = screen.orientation as unknown as { lock?: (value: 'landscape') => Promise<void> }
  void orientation.lock?.('landscape').catch(() => undefined)

  const run = async () => {
    if (running) return
    running = true
    try {
      await loader.run()
    } catch (error) {
      console.error('Room Rise boot initialization failed:', error)
      ui.bootFailed(error instanceof Error ? error.message : String(error))
    } finally {
      running = false
      ui.replayFinished()
    }
  }

  ui = new Ui(i18n, { save, profiles, audio, onReplay: () => { void run() } })
  loader = new BootLoader(ui, audio)
  void run()

  let last = performance.now()
  const frame = (now: number) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
    last = now
    input.update()
    ui.update(input, dt)
    input.endFrame()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  ;(window as unknown as { __roomRiseApp: unknown }).__roomRiseApp = { ui, input, save, profiles, audio }
}

boot().catch(error => {
  console.error(error)
  const root = document.getElementById('ui')
  if (root) root.textContent = `Room Rise boot failed: ${String((error as Error)?.message ?? error)}`
})
