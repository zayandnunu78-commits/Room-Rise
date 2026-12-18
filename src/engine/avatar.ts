import * as THREE from 'three'

export class Avatar {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30)
  private readonly root = new THREE.Group()
  private readonly body = new THREE.Group()
  private readonly hands: THREE.Group[] = []
  private readonly eyes: THREE.Mesh[] = []
  private readonly shirt: THREE.MeshStandardMaterial
  private readonly resizeObserver: ResizeObserver
  private readonly started = performance.now()
  private raf = 0
  private reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'low-power' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.35))
    this.renderer.setSize(host.clientWidth || 480, host.clientHeight || 540)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.domElement.className = 'avatar-canvas'
    this.renderer.domElement.setAttribute('aria-hidden', 'true')
    host.append(this.renderer.domElement)
    this.camera.position.set(0, 1.25, 5.4)
    this.camera.lookAt(0, 1.25, 0)
    this.scene.add(new THREE.HemisphereLight(0xdce6ff, 0x211226, 2.1))
    const key = new THREE.DirectionalLight(0xffffff, 2.2)
    key.position.set(-3, 5, 5)
    this.scene.add(key)
    this.scene.add(this.root)
    this.root.add(this.body)
    this.shirt = new THREE.MeshStandardMaterial({ color: 0x382d58, roughness: 0.72, metalness: 0.02 })
    this.buildCharacter()
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(host)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.resize()
    this.frame()
  }

  setUsername(username: string): void {
    let hash = 0
    for (const char of username) hash = (hash * 31 + char.charCodeAt(0)) | 0
    const colors = [0x382d58, 0x234858, 0x59354f, 0x3b5133, 0x4a3b29]
    this.shirt.color.setHex(colors[Math.abs(hash) % colors.length])
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.resizeObserver.disconnect()
    this.scene.traverse(object => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose()
        const materials = Array.isArray(object.material) ? object.material : [object.material]
        for (const material of materials) {
          if ('map' in material && material.map) material.map.dispose()
          material.dispose()
        }
      }
    })
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  private buildCharacter(): void {
    const sphere = new THREE.SphereGeometry(1, 20, 14)
    const skin = new THREE.MeshStandardMaterial({ color: 0xf3c6a5, roughness: 0.72 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1726, roughness: 0.42 })
    const limb = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, pos: [number, number, number], scale: [number, number, number]) => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(...pos)
      mesh.scale.set(...scale)
      parent.add(mesh)
      return mesh
    }
    const torso = limb(sphere, this.shirt, this.body, [0, 0.05, 0], [0.57, 0.76, 0.38])
    torso.castShadow = false
    limb(sphere, skin, this.body, [0, 1.1, 0], [0.47, 0.49, 0.43])
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.24, 0.12), new THREE.MeshBasicMaterial({ color: 0x101019, transparent: true, opacity: 0.9 }))
    visor.position.set(0, 1.18, 0.4)
    visor.material = new THREE.MeshBasicMaterial({ map: this.makeVisorTexture(), transparent: true })
    this.body.add(visor)
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff })
    for (const x of [-0.13, 0.13]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), eyeMat)
      eye.position.set(x, 1.05, 0.407)
      this.body.add(eye)
      this.eyes.push(eye)
    }
    const smile = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 6, 18, Math.PI), new THREE.MeshBasicMaterial({ color: 0x291b22 }))
    smile.position.set(0, 0.95, 0.408)
    smile.rotation.z = Math.PI
    this.body.add(smile)
    const emblem = new THREE.Mesh(new THREE.PlaneGeometry(0.29, 0.29), new THREE.MeshBasicMaterial({ map: this.makeVisorTexture(), transparent: true }))
    emblem.position.set(0, 0.08, 0.385)
    this.body.add(emblem)
    const armGeometry = new THREE.CapsuleGeometry(0.115, 0.48, 4, 8)
    const handGeometry = new THREE.SphereGeometry(0.15, 10, 8)
    for (const side of [-1, 1]) {
      const armGroup = new THREE.Group()
      armGroup.position.set(side * 0.54, 0.3, 0)
      armGroup.rotation.z = side * -0.22
      limb(armGeometry, skin, armGroup, [side * 0.13, -0.1, 0], [1, 1, 1])
      limb(handGeometry, skin, armGroup, [side * 0.21, -0.42, 0.05], [1, 0.9, 0.85])
      this.body.add(armGroup)
      this.hands.push(armGroup)
    }
    const legGeometry = new THREE.CapsuleGeometry(0.16, 0.55, 4, 8)
    for (const side of [-1, 1]) limb(legGeometry, dark, this.body, [side * 0.22, -0.78, 0], [1, 1, 1])
    this.root.position.y = -0.12
  }

  private makeVisorTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 128
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, 128, 128)
    ctx.beginPath()
    ctx.roundRect(8, 8, 112, 100, 24)
    const gradient = ctx.createLinearGradient(8, 0, 120, 128)
    ;['#ff455f', '#ffb830', '#eaff48', '#42ed9a', '#34caff', '#7158ff', '#ee54f4'].forEach((color, index) => gradient.addColorStop(index / 6, color))
    ctx.strokeStyle = gradient
    ctx.lineWidth = 9
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(43, 56, 5, 0, Math.PI * 2)
    ctx.arc(85, 56, 5, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(64, 58, 25, 0.18 * Math.PI, 0.82 * Math.PI)
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 5
    ctx.stroke()
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    return texture
  }

  private resize(): void {
    const width = Math.max(1, this.host.clientWidth)
    const height = Math.max(1, this.host.clientHeight)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height, false)
  }

  private onVisibility = (): void => {
    if (document.hidden) cancelAnimationFrame(this.raf)
    else this.frame()
  }

  private frame = (): void => {
    if (document.hidden) return
    const time = (performance.now() - this.started) / 1000
    if (!this.reducedMotion) {
      this.body.position.y = Math.sin(time * 1.25) * 0.035
      this.root.rotation.y = Math.sin(time * 0.38) * 0.045
      this.hands.forEach((hand, index) => { hand.position.y = 0.3 + Math.sin(time * 1.6 + index * Math.PI) * 0.055 })
      const blink = Math.sin(time * 0.47) > 0.994
      this.eyes.forEach(eye => { eye.scale.y = blink ? 0.12 : 1 })
    }
    this.renderer.render(this.scene, this.camera)
    this.raf = requestAnimationFrame(this.frame)
  }
}
