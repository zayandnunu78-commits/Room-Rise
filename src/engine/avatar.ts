import {
  ACESFilmicToneMapping,
  CapsuleGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  DirectionalLight,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
  type Texture,
} from 'three'
import type { AgeTier } from './accounts'

const RAINBOW = ['#ff304f', '#ff9c24', '#e9f927', '#21ef8b', '#22d9ff', '#4565ff', '#c637ff']
const TIER_ACCENT: Record<AgeTier, string> = { junior: '#57f2b0', youth: '#4cc9ff', standard: '#b06bff' }

function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.min(radius, width / 2, height / 2)
  context.beginPath()
  context.moveTo(x + r, y)
  context.arcTo(x + width, y, x + width, y + height, r)
  context.arcTo(x + width, y + height, x, y + height, r)
  context.arcTo(x, y + height, x, y, r)
  context.arcTo(x, y, x + width, y, r)
  context.closePath()
}

function gradientTexture(colors: string[], width = 256, height = 64): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  const gradient = context.createLinearGradient(0, 0, width, 0)
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color))
  context.fillStyle = gradient
  context.fillRect(0, 0, width, height)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

function makeEmblemTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const context = canvas.getContext('2d')!
  context.clearRect(0, 0, 256, 128)
  const gradient = context.createLinearGradient(14, 0, 242, 0)
  RAINBOW.forEach((color, index) => gradient.addColorStop(index / (RAINBOW.length - 1), color))
  // A bright rainbow visor patch with a dark lens and a friendly smile.
  context.fillStyle = 'rgba(8, 8, 14, 0.96)'
  roundedRect(context, 6, 18, 244, 94, 40)
  context.fill()
  context.fillStyle = gradient
  roundedRect(context, 15, 27, 226, 76, 32)
  context.fill()
  context.fillStyle = 'rgba(8, 8, 14, 0.94)'
  roundedRect(context, 32, 37, 192, 56, 24)
  context.fill()
  context.strokeStyle = 'rgba(255, 255, 255, 0.96)'
  context.lineWidth = 8
  context.lineCap = 'round'
  context.beginPath()
  context.arc(128, 74, 27, Math.PI * 0.18, Math.PI * 0.82)
  context.stroke()
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

function shadowTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const context = canvas.getContext('2d')!
  const gradient = context.createRadialGradient(128, 64, 4, 128, 64, 120)
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0.55)')
  gradient.addColorStop(0.55, 'rgba(0, 0, 0, 0.28)')
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 256, 128)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

export class AvatarStage {
  readonly ready: boolean
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(36, 1, 0.1, 40)
  private readonly renderer?: WebGLRenderer
  private readonly root = new Group()
  private readonly torso = new Group()
  private readonly head = new Group()
  private readonly eyes = new Group()
  private readonly mouth: Mesh
  private readonly handLeft = new Group()
  private readonly handRight = new Group()
  private readonly accent: PointLight
  private tierPinMaterial?: MeshStandardMaterial
  private readonly disposables: Array<BufferGeometry | Material | Texture> = []
  private readonly observer?: ResizeObserver
  private resizeFrame = 0
  private lastWidth = 0
  private lastHeight = 0
  private frame = 0
  private elapsed = 0
  private lastTime = 0
  private active = false
  private blinkAt = 2.2
  private blinkStart = -10
  private cheerStart = -10
  private lookX = 0
  private lookY = 0
  private readonly reducedMotion: boolean

  constructor(private readonly container: HTMLElement, options: { tier?: AgeTier; reducedMotion?: boolean } = {}) {
    this.reducedMotion = options.reducedMotion ?? false
    let renderer: WebGLRenderer | undefined
    try {
      const canvas = document.createElement('canvas')
      canvas.className = 'avatar-canvas'
      canvas.setAttribute('aria-hidden', 'true')
      container.prepend(canvas)
      renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
      renderer.setClearColor(0x000000, 0)
      renderer.toneMapping = ACESFilmicToneMapping
      renderer.toneMappingExposure = 1.06
      renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2))
    } catch (error) {
      console.warn('Room Rise avatar renderer unavailable:', error)
      renderer = undefined
    }
    this.renderer = renderer
    this.ready = Boolean(renderer)
    if (!renderer) {
      const fallback = document.createElement('div')
      fallback.className = 'avatar-fallback'
      fallback.setAttribute('aria-hidden', 'true')
      container.prepend(fallback)
      this.mouth = new Mesh()
      this.accent = new PointLight()
      return
    }

    this.camera.position.set(0, 0.45, 5.7)
    this.camera.lookAt(0, 0.1, 0)
    this.scene.add(this.root)

    this.scene.add(new HemisphereLight(0xdfe6ff, 0x08080e, 1.15))
    const key = new DirectionalLight(0xffffff, 2.3)
    key.position.set(2.4, 3.6, 4.4)
    this.scene.add(key)
    const rim = new DirectionalLight(0x7e8cff, 1.2)
    rim.position.set(-3, 1.6, -2.4)
    this.scene.add(rim)
    this.accent = new PointLight(0xb06bff, 16, 9)
    this.accent.position.set(-1.6, 1.1, 1.8)
    this.scene.add(this.accent)
    const cyan = new PointLight(0x22d9ff, 9, 8)
    cyan.position.set(2.2, -0.4, 1.2)
    this.scene.add(cyan)

    const skin = new MeshStandardMaterial({ color: 0xf3e9ff, roughness: 0.62, metalness: 0.02 })
    const shirt = new MeshStandardMaterial({ color: 0x23233a, roughness: 0.72, metalness: 0.06 })
    const dark = new MeshStandardMaterial({ color: 0x12121d, roughness: 0.55, metalness: 0.12 })
    const shoe = new MeshStandardMaterial({ color: 0xe8e6f5, roughness: 0.5, metalness: 0.1 })
    this.track(skin, shirt, dark, shoe)

    const shadow = new Mesh(
      new PlaneGeometry(2.5, 1.2),
      new MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.9 }),
    )
    shadow.rotation.x = -Math.PI / 2
    shadow.position.set(0, -1.42, 0.12)
    this.root.add(shadow)
    this.track(shadow.geometry, shadow.material)

    const legGeometry = new CapsuleGeometry(0.145, 0.32, 4, 12)
    this.track(legGeometry)
    for (const side of [-1, 1]) {
      const leg = new Mesh(legGeometry, dark)
      leg.position.set(side * 0.17, -1.03, 0)
      this.root.add(leg)
      const foot = new Mesh(new SphereGeometry(0.19, 18, 14), shoe)
      this.track(foot.geometry)
      foot.position.set(side * 0.18, -1.29, 0.07)
      foot.scale.set(1.05, 0.62, 1.35)
      this.root.add(foot)
    }

    const bodyGeometry = new CapsuleGeometry(0.42, 0.46, 6, 20)
    this.track(bodyGeometry)
    const body = new Mesh(bodyGeometry, shirt)
    body.position.y = -0.26
    this.torso.add(body)
    this.root.add(this.torso)

    const collar = new Mesh(new TorusGeometry(0.3, 0.045, 6, 28), skin)
    this.track(collar.geometry)
    collar.rotation.x = Math.PI / 2
    collar.position.y = 0.38
    this.torso.add(collar)

    const patchTexture = makeEmblemTexture()
    const emblem = new Mesh(
      new PlaneGeometry(0.6, 0.3),
      new MeshBasicMaterial({ map: patchTexture, transparent: true }),
    )
    emblem.position.set(0, -0.16, 0.43)
    emblem.rotation.x = -0.06
    this.torso.add(emblem)
    this.track(emblem.geometry, emblem.material, patchTexture)

    const pinColor = TIER_ACCENT[options.tier ?? 'standard']
    const pinMaterial = new MeshStandardMaterial({ color: pinColor, emissive: pinColor, emissiveIntensity: 0.9, roughness: 0.3 })
    const tierPin = new Mesh(new SphereGeometry(0.055, 14, 10), pinMaterial)
    tierPin.position.set(0.27, 0.02, 0.43)
    tierPin.scale.set(1, 1, 0.55)
    this.torso.add(tierPin)
    this.tierPinMaterial = pinMaterial
    this.track(tierPin.geometry, pinMaterial)

    const neck = new Mesh(new CapsuleGeometry(0.13, 0.1, 4, 12), skin)
    this.track(neck.geometry)
    neck.position.y = 0.45
    this.root.add(neck)

    this.head.position.y = 0.92
    this.root.add(this.head)
    const skull = new Mesh(new SphereGeometry(0.52, 32, 24), skin)
    this.track(skull.geometry)
    skull.scale.set(1, 0.96, 0.94)
    this.head.add(skull)
    for (const side of [-1, 1]) {
      const ear = new Mesh(new SphereGeometry(0.11, 16, 12), skin)
      this.track(ear.geometry)
      ear.position.set(side * 0.5, -0.01, 0)
      ear.scale.set(0.55, 1, 0.8)
      this.head.add(ear)
    }

    const hair = new Mesh(
      new SphereGeometry(0.535, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.44),
      new MeshStandardMaterial({ color: 0x2b2140, roughness: 0.5, metalness: 0.08 }),
    )
    this.track(hair.geometry, hair.material)
    hair.position.y = 0.015
    hair.scale.set(1, 1.02, 0.98)
    this.head.add(hair)
    const tuft = new Mesh(new SphereGeometry(0.12, 14, 10), hair.material)
    this.track(tuft.geometry)
    tuft.position.set(0.14, 0.5, 0.08)
    tuft.scale.set(1, 1.5, 1)
    this.head.add(tuft)

    const strap = new Mesh(new TorusGeometry(0.5, 0.035, 6, 36), dark)
    this.track(strap.geometry)
    strap.rotation.x = Math.PI / 2
    strap.position.y = 0.12
    this.head.add(strap)

    const visorFrame = new Mesh(
      new CylinderGeometry(0.545, 0.545, 0.26, 32, 1, true, -0.68, 1.36),
      new MeshStandardMaterial({ color: 0x11111a, roughness: 0.4, metalness: 0.3, side: DoubleSide }),
    )
    this.track(visorFrame.geometry, visorFrame.material)
    visorFrame.position.y = 0.15
    this.head.add(visorFrame)
    const visorTexture = gradientTexture(RAINBOW)
    const visor = new Mesh(
      new CylinderGeometry(0.55, 0.55, 0.2, 32, 1, true, -0.62, 1.24),
      new MeshStandardMaterial({
        map: visorTexture,
        emissive: 0xffffff,
        emissiveMap: visorTexture,
        emissiveIntensity: 0.55,
        roughness: 0.25,
        metalness: 0.2,
        side: DoubleSide,
      }),
    )
    this.track(visor.geometry, visor.material, visorTexture)
    visor.position.y = 0.15
    this.head.add(visor)

    this.eyes.position.set(0, -0.03, 0)
    this.head.add(this.eyes)
    for (const side of [-1, 1]) {
      const eye = new Mesh(new SphereGeometry(0.078, 18, 14), dark)
      this.track(eye.geometry)
      eye.position.set(side * 0.185, 0, 0.475)
      eye.scale.set(1, 1.18, 0.62)
      this.eyes.add(eye)
      const glint = new Mesh(new SphereGeometry(0.021, 10, 8), new MeshBasicMaterial({ color: 0xffffff }))
      this.track(glint.geometry, glint.material)
      glint.position.set(side * 0.185 - 0.022, 0.035, 0.525)
      this.eyes.add(glint)
    }

    const blushMaterial = new MeshBasicMaterial({ color: 0xff8fb4, transparent: true, opacity: 0.5 })
    this.track(blushMaterial)
    for (const side of [-1, 1]) {
      const blush = new Mesh(new SphereGeometry(0.07, 12, 10), blushMaterial)
      this.track(blush.geometry)
      blush.position.set(side * 0.33, -0.19, 0.39)
      blush.scale.set(1, 0.55, 0.3)
      this.head.add(blush)
    }

    const mouthGeometry = new TorusGeometry(0.115, 0.026, 8, 24, Math.PI)
    this.track(mouthGeometry)
    this.mouth = new Mesh(mouthGeometry, dark)
    this.mouth.rotation.z = Math.PI
    this.mouth.position.set(0, -0.21, 0.44)
    this.head.add(this.mouth)

    this.buildHand(this.handLeft, -1)
    this.buildHand(this.handRight, 1)

    this.setTier(options.tier)

    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => {
        cancelAnimationFrame(this.resizeFrame)
        this.resizeFrame = requestAnimationFrame(() => this.resize())
      })
      this.observer.observe(container)
    }
    globalThis.addEventListener?.('resize', this.onResize)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.resize()
  }

  private buildHand(hand: Group, side: -1 | 1): void {
    const material = new MeshStandardMaterial({ color: 0xf7f2ff, roughness: 0.45, metalness: 0.04 })
    this.track(material)
    const palm = new Mesh(new SphereGeometry(0.16, 18, 14), material)
    this.track(palm.geometry)
    palm.scale.set(0.92, 1.08, 0.72)
    hand.add(palm)
    for (let finger = 0; finger < 3; finger += 1) {
      const digit = new Mesh(new CapsuleGeometry(0.038, 0.11, 3, 8), material)
      this.track(digit.geometry)
      digit.position.set((finger - 1) * 0.072, 0.15, 0.02)
      digit.rotation.z = (finger - 1) * 0.16
      hand.add(digit)
    }
    const thumb = new Mesh(new CapsuleGeometry(0.042, 0.08, 3, 8), material)
    this.track(thumb.geometry)
    thumb.position.set(side * 0.14, 0.02, 0.04)
    thumb.rotation.z = side * 0.9
    hand.add(thumb)
    hand.position.set(side * 0.72, -0.16, 0.16)
    hand.rotation.z = side * -0.12
    this.root.add(hand)
  }

  private track(...items: Array<BufferGeometry | Material | Texture>): void {
    this.disposables.push(...items)
  }

  setTier(tier: AgeTier | undefined): void {
    if (!this.renderer) return
    const color = TIER_ACCENT[tier ?? 'standard']
    this.accent.color.set(color)
    this.tierPinMaterial?.color.set(color)
    this.tierPinMaterial?.emissive.set(color)
  }

  setLook(x: number, y: number): void {
    this.lookX = MathUtils.clamp(x, -1, 1)
    this.lookY = MathUtils.clamp(y, -1, 1)
  }

  cheer(): void {
    if (!this.renderer) return
    this.cheerStart = this.elapsed
  }

  setActive(active: boolean): void {
    if (!this.renderer || this.active === active) return
    this.active = active
    if (active) {
      this.lastTime = performance.now()
      this.frame = requestAnimationFrame(this.tick)
    } else {
      cancelAnimationFrame(this.frame)
    }
  }

  dispose(): void {
    this.setActive(false)
    this.observer?.disconnect()
    cancelAnimationFrame(this.resizeFrame)
    globalThis.removeEventListener?.('resize', this.onResize)
    document.removeEventListener('visibilitychange', this.onVisibility)
    for (const item of this.disposables) item.dispose()
    this.disposables.length = 0
    this.renderer?.dispose()
    this.container.querySelector('.avatar-canvas')?.remove()
    this.container.querySelector('.avatar-fallback')?.remove()
  }

  private onResize = (): void => this.resize()

  private onVisibility = (): void => {
    if (document.hidden) {
      cancelAnimationFrame(this.frame)
    } else if (this.active) {
      this.lastTime = performance.now()
      cancelAnimationFrame(this.frame)
      this.frame = requestAnimationFrame(this.tick)
    }
  }

  private resize(): void {
    if (!this.renderer) return
    const width = Math.max(1, this.container.clientWidth)
    const height = Math.max(1, this.container.clientHeight)
    if (width === this.lastWidth && height === this.lastHeight) return
    this.lastWidth = width
    this.lastHeight = height
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private tick = (time: number): void => {
    if (!this.active || !this.renderer) return
    const dt = Math.min(0.05, Math.max(0, (time - this.lastTime) / 1000))
    this.lastTime = time
    this.elapsed += dt
    const t = this.elapsed
    const motion = this.reducedMotion ? 0.35 : 1

    const breathe = Math.sin(t * 1.5)
    this.root.position.y = breathe * 0.022 * motion
    this.torso.scale.y = 1 + breathe * 0.012 * motion
    this.torso.scale.x = 1 - breathe * 0.005 * motion
    this.head.rotation.y = this.lookX * 0.16 + Math.sin(t * 0.52) * 0.035 * motion
    this.head.rotation.x = -this.lookY * 0.08
    this.head.rotation.z = Math.sin(t * 0.73) * 0.025 * motion

    this.handLeft.position.y = -0.16 + Math.sin(t * 1.35 + 0.6) * 0.055 * motion
    this.handLeft.position.z = 0.16 + Math.cos(t * 1.1) * 0.02 * motion
    this.handLeft.rotation.z = -0.12 + Math.sin(t * 1.2) * 0.06 * motion
    this.handRight.position.y = -0.16 + Math.sin(t * 1.35 + 2.1) * 0.055 * motion
    this.handRight.position.z = 0.16 + Math.cos(t * 1.1 + 1.4) * 0.02 * motion
    this.handRight.rotation.z = 0.12 - Math.sin(t * 1.2 + 0.4) * 0.06 * motion

    if (t >= this.blinkAt) {
      this.blinkStart = t
      this.blinkAt = t + 2.4 + Math.random() * 3.2
    }
    const blinkProgress = (t - this.blinkStart) / 0.16
    const blink = blinkProgress >= 0 && blinkProgress < 1 ? Math.sin(blinkProgress * Math.PI) : 0
    this.eyes.scale.y = 1 - blink * 0.93

    const cheerProgress = (t - this.cheerStart) / 1.25
    const cheering = cheerProgress >= 0 && cheerProgress < 1
    if (cheering) {
      const lift = Math.sin(cheerProgress * Math.PI)
      this.root.position.y += lift * 0.2 * motion
      this.handLeft.position.y += lift * 0.42
      this.handRight.position.y += lift * 0.42
      this.handLeft.rotation.z -= lift * 0.55
      this.handRight.rotation.z += lift * 0.55
      this.head.rotation.z += Math.sin(cheerProgress * Math.PI * 3) * 0.07 * motion
      this.eyes.scale.y *= 1 - lift * 0.55
      this.mouth.scale.set(1 + lift * 0.22, 1 + lift * 0.55, 1)
      this.root.rotation.y = Math.sin(cheerProgress * Math.PI * 2) * 0.12 * motion
    } else {
      const happy = 1 + Math.max(0, Math.sin(t * 0.8)) * 0.06
      this.mouth.scale.set(happy, happy, 1)
      this.root.rotation.y = 0
    }

    this.renderer.render(this.scene, this.camera)
    this.frame = requestAnimationFrame(this.tick)
  }
}
