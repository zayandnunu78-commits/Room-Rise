import './styles/main.css'
import { Audio } from './engine/audio'
import { BootLoader } from './engine/boot-loader'
import { I18n, resolveLocale } from './engine/i18n'
import { Input } from './engine/input'
import { SaveStore } from './engine/save'
import { Ui } from './ui/ui'

async function boot(): Promise<void> {
  const save = new SaveStore()
  const i18n = new I18n(resolveLocale(save.data.locale, navigator.languages))
  const input = new Input()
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

  ui = new Ui(i18n, () => { void run() })
  loader = new BootLoader(ui, () => new Audio())
  void run()

  const frame = () => {
    input.update()
    if (ui.screen === 'complete' && input.consume('confirm')) ui.replay()
    input.endFrame()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  ;(window as unknown as { __roomRiseApp: unknown }).__roomRiseApp = { ui, input, save }
}

boot().catch(error => {
  console.error(error)
  const root = document.getElementById('ui')
  if (root) root.textContent = `Room Rise boot failed: ${String((error as Error)?.message ?? error)}`
})
