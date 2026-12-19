import './styles/main.css'
import { Audio } from './engine/audio'
import { BootLoader } from './engine/boot-loader'
import { I18n, resolveLocale } from './engine/i18n'
import { Input } from './engine/input'
import { DormSaveStore } from './engine/dorm-save'
import { ProfileStore } from './engine/profiles'
import { SaveStore } from './engine/save'
import { Ui } from './ui/ui'

async function boot(): Promise<void> {
  const save = new SaveStore()
  const profiles = new ProfileStore()
  const i18n = new I18n(resolveLocale(save.data.locale, navigator.languages))
  const input = new Input()
  const dormSave = new DormSaveStore()
  let ui: Ui
  let loader: BootLoader
  let audio: Audio | undefined
  let running = false

  const orientation = screen.orientation as unknown as { lock?: (value: 'landscape') => Promise<void> }
  void orientation.lock?.('landscape').catch(() => undefined)
  const audioFactory = () => (audio ??= new Audio())

  const run = async () => {
    if (running) return
    running = true
    try {
      await loader.run()
      ui.menuReady(loader.audio, loader.musicAvailable, save.data.muted)
    } catch (error) {
      console.error('Room Rise boot initialization failed:', error)
      ui.bootFailed(error instanceof Error ? error.message : String(error))
    } finally {
      running = false
      ui.replayFinished()
    }
  }

  ui = new Ui(i18n, profiles, dormSave, () => { void run() })
  loader = new BootLoader(ui, audioFactory)
  void run()

  const frame = () => {
    input.update()
    if (ui.screen === 'menu') {
      ui.setHubMovement(input.move.x, input.move.y)
      ui.navigate(input.move.x, input.move.y)
      if (input.consume('confirm')) ui.confirmFocused()
      if (input.consume('back')) ui.goBack()
    }
    input.endFrame()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  ;(window as unknown as { __roomRiseApp: unknown }).__roomRiseApp = { ui, input, save, profiles, dormSave }
}

boot().catch(error => {
  console.error(error)
  const root = document.getElementById('ui')
  if (root) root.textContent = `Room Rise boot failed: ${String((error as Error)?.message ?? error)}`
})
