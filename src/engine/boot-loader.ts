import type { Audio } from './audio'
import type { BootStatusKey, Ui } from '../ui/ui'

const mark = (ui: Ui, value: number, label: BootStatusKey) => ui.setProgress(value, label)
const paintMilestone = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => { void image.decode().then(() => resolve(image)).catch(reject) }
    image.onerror = () => reject(new Error(`Could not preload ${url}`))
    image.src = url
    if (image.complete && image.naturalWidth) void image.decode().then(() => resolve(image)).catch(reject)
  })
}

function cachePattern(icon: HTMLImageElement): void {
  const tile = document.createElement('canvas')
  tile.width = 256
  tile.height = 256
  const context = tile.getContext('2d', { alpha: false })
  if (!context) throw new Error('2D canvas context is unavailable')
  context.fillStyle = '#050508'
  context.fillRect(0, 0, tile.width, tile.height)
  context.globalAlpha = 0.6
  context.drawImage(icon, 0, 0, tile.width, tile.height)
  const pattern = tile.toDataURL('image/png')
  document.documentElement.style.setProperty('--boot-pattern', `url("${pattern}")`)
}

function warmWebGL(): void {
  const canvas = document.createElement('canvas')
  canvas.width = 16
  canvas.height = 16
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false })
    ?? canvas.getContext('webgl', { alpha: false, antialias: false })
  if (!gl) throw new Error('WebGL is not available on this device')

  const compile = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type)
    if (!shader) throw new Error('Unable to allocate a WebGL shader')
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const reason = gl.getShaderInfoLog(shader) || 'shader compilation failed'
      gl.deleteShader(shader)
      throw new Error(reason)
    }
    return shader
  }

  const webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext
  const vertexSource = webgl2
    ? '#version 300 es\nin vec2 position; void main(){gl_Position=vec4(position,0.0,1.0);}'
    : 'attribute vec2 position; void main(){gl_Position=vec4(position,0.0,1.0);}'
  const fragmentSource = webgl2
    ? '#version 300 es\nprecision mediump float; out vec4 color; void main(){color=vec4(0.0,0.0,0.0,1.0);}'
    : 'precision mediump float; void main(){gl_FragColor=vec4(0.0,0.0,0.0,1.0);}'
  const vertex = compile(gl.VERTEX_SHADER, vertexSource)
  const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource)
  const program = gl.createProgram()
  if (!program) throw new Error('Unable to allocate a WebGL program')
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'shader link failed')
  gl.useProgram(program)
  gl.viewport(0, 0, canvas.width, canvas.height)
  gl.clearColor(0.02, 0.02, 0.03, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.deleteProgram(program)
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  gl.getExtension('WEBGL_lose_context')?.loseContext()
}

export class BootLoader {
  audio?: Audio
  musicAvailable = false

  constructor(private readonly ui: Ui, private readonly audioFactory: () => Audio) {}

  async run(): Promise<void> {
    const ui = this.ui
    mark(ui, 0, 'boot.step.dom')

    // Milestone 1: the DOM is mounted by Ui; browser font readiness is device-driven.
    await Promise.resolve()
    mark(ui, 12.5, 'boot.step.dom')
    await paintMilestone()
    await document.fonts.ready
    mark(ui, 25, 'boot.step.fonts')
    await paintMilestone()

    // Milestone 2: wait for both provided brand assets, then cache the icon as a canvas tile.
    const [logo, icon] = await Promise.all([
      loadImage('/images/room-rise-logo.png').catch(() => loadImage('/images/room-rise-logo-fallback.svg')),
      loadImage('/images/room-rise-icon.png'),
    ])
    const logoElement = document.querySelector<HTMLImageElement>('.boot-logo')
    if (logoElement && !logoElement.naturalWidth) logoElement.src = logo.src
    mark(ui, 40, 'boot.step.artwork')
    await paintMilestone()
    cachePattern(icon)
    mark(ui, 55, 'boot.step.pattern')
    await paintMilestone()

    // Milestone 3: initialize Web Audio and decode the optional local menu track if present.
    let audio: Audio | undefined
    try {
      audio = this.audioFactory()
      this.audio = audio
      if (audio.ctx.state === 'suspended') void audio.ctx.resume().catch(() => undefined)
    } catch {
      audio = undefined
    }
    mark(ui, 67.5, 'boot.step.audio')
    await paintMilestone()
    if (audio) {
      try { await audio.load('/audio/menu-theme.mp3'); this.musicAvailable = true } catch { this.musicAvailable = false /* Optional track not added yet: finish this phase without sound. */ }
    }
    mark(ui, 80, 'boot.step.track')
    await paintMilestone()

    // Milestone 4: create a real device WebGL context and compile/link a tiny base shader program.
    mark(ui, 90, 'boot.step.renderer')
    await paintMilestone()
    warmWebGL()
    mark(ui, 100, 'boot.step.shaders')
    await paintMilestone()
    ui.complete()
  }
}
