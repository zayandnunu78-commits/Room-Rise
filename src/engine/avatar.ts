import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js'
import { validateAvatarModelFile } from './avatar-models'

type ParsedAvatar = { scene: THREE.Object3D; animations: THREE.AnimationClip[] }

async function parseAvatarModel(fileName: string, buffer: ArrayBuffer): Promise<ParsedAvatar> {
  const extension = fileName.toLowerCase().split('.').pop()
  const text = () => new TextDecoder().decode(buffer)
  if (extension === 'glb' || extension === 'gltf') {
    const loader = new GLTFLoader()
    const gltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>((resolve, reject) =>
      loader.parse(extension === 'gltf' ? text() : buffer, '', resolve, reject))
    return { scene: gltf.scene, animations: gltf.animations }
  }
  if (extension === 'obj') return { scene: new OBJLoader().parse(text()), animations: [] }
  if (extension === 'fbx') {
    const model = new FBXLoader().parse(buffer, '')
    return { scene: model, animations: model.animations ?? [] }
  }
  if (extension === 'stl' || extension === 'ply') {
    const geometry = extension === 'stl' ? new STLLoader().parse(buffer) : new PLYLoader().parse(buffer)
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xb8c0cc, roughness: 0.82 }))
    return { scene: mesh, animations: [] }
  }
  if (extension === 'dae') {
    const collada = new ColladaLoader().parse(text(), '')
    return { scene: collada.scene, animations: collada.animations ?? [] }
  }
  throw new Error('format')
}

function applyNamedAvatarMaterials(root: THREE.Object3D): void {
  const rainbowCanvas = document.createElement('canvas')
  rainbowCanvas.width = 8
  rainbowCanvas.height = 256
  const context = rainbowCanvas.getContext('2d')
  if (!context) return
  const gradient = context.createLinearGradient(0, 0, 0, 256)
  ;['#ff0000', '#ff8c00', '#ffff00', '#00b050', '#087bff', '#7138c8'].forEach((color, index) =>
    gradient.addColorStop(index / 5, color))
  context.fillStyle = gradient
  context.fillRect(0, 0, 8, 256)
  const rainbow = new THREE.CanvasTexture(rainbowCanvas)
  rainbow.colorSpace = THREE.SRGBColorSpace
  rainbow.flipY = false
  const materials: Record<string, THREE.Material> = {
    torso: new THREE.MeshStandardMaterial({ map: rainbow, color: 0xffffff, roughness: 0.78 }),
    head: new THREE.MeshStandardMaterial({ color: 0xd98260, roughness: 0.78 }),
    hand_l: new THREE.MeshStandardMaterial({ color: 0x30343b, roughness: 0.82 }),
    hand_r: new THREE.MeshStandardMaterial({ color: 0x30343b, roughness: 0.82 }),
  }
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    const key = object.name.trim().toLowerCase()
    const material = materials[key]
    if (material) object.material = material
  })
}

export class Avatar {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 30)
  private readonly root = new THREE.Group()
  private readonly character = new THREE.Group()
  private readonly torso = new THREE.Group()
  private readonly hands: THREE.Group[] = []
  private readonly eyes: THREE.Mesh[] = []
  private readonly shirt: THREE.MeshStandardMaterial
  private readonly resizeObserver: ResizeObserver
  private customRoot?: THREE.Group
  private customMixer?: THREE.AnimationMixer
  private customBaseY = 0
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

    this.camera.position.set(0, 1.28, 6.1)
    this.camera.lookAt(0, 1.0, 0)
    this.scene.add(new THREE.HemisphereLight(0xeaf2ff, 0x283046, 2.0))
    const key = new THREE.DirectionalLight(0xfff3e9, 2.5)
    key.position.set(-3, 5, 5)
    this.scene.add(key)
    const rim = new THREE.DirectionalLight(0x55bfff, 1.05)
    rim.position.set(3, 2.2, -2)
    this.scene.add(rim)

    this.scene.add(this.root)
    this.root.add(this.character)
    this.character.add(this.torso)
    this.shirt = new THREE.MeshStandardMaterial({ color: 0x168bdf, roughness: 0.76 })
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
    const hoodieColors = [0x168bdf, 0x12a6a2, 0x7552d6, 0xe05c82, 0xe17a32, 0x4d7bd1]
    this.shirt.color.setHex(hoodieColors[Math.abs(hash) % hoodieColors.length])
  }

  async setCustomModel(buffer: ArrayBuffer, fileName = 'avatar.glb'): Promise<void> {
    const validationError = validateAvatarModelFile(fileName, buffer)
    if (validationError) throw new Error(validationError)
    const parsed = await parseAvatarModel(fileName, buffer)
    let meshCount = 0
    let vertexCount = 0
    const textures = new Set<THREE.Texture>()
    let oversizedTexture = false
    parsed.scene.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      meshCount++
      vertexCount += object.geometry.getAttribute('position')?.count ?? 0
      const entries = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of entries) for (const value of Object.values(material)) {
        if (!(value instanceof THREE.Texture)) continue
        textures.add(value)
        const image = value.image as { width?: number; height?: number } | undefined
        if ((image?.width ?? 0) > 4096 || (image?.height ?? 0) > 4096) oversizedTexture = true
      }
    })
    if (meshCount > 80 || vertexCount > 100_000 || textures.size > 24 || oversizedTexture) {
      this.disposeObject(parsed.scene)
      throw new Error('complexity')
    }

    applyNamedAvatarMaterials(parsed.scene)
    const bounds = new THREE.Box3().setFromObject(parsed.scene)
    const dimensions = bounds.getSize(new THREE.Vector3())
    if (![dimensions.x, dimensions.y, dimensions.z].every(Number.isFinite) || dimensions.y < 0.001) {
      this.disposeObject(parsed.scene)
      throw new Error('invalid')
    }
    const wrapper = new THREE.Group()
    wrapper.add(parsed.scene)
    const scale = Math.min(2.45 / dimensions.y, dimensions.x > 0.001 ? 1.9 / dimensions.x : Infinity, dimensions.z > 0.001 ? 1.35 / dimensions.z : Infinity)
    wrapper.scale.setScalar(scale)
    wrapper.updateMatrixWorld(true)
    const fitted = new THREE.Box3().setFromObject(wrapper)
    const center = fitted.getCenter(new THREE.Vector3())
    wrapper.position.set(-center.x, -fitted.min.y - 0.05, -center.z)

    this.clearCustomModel()
    this.customRoot = wrapper
    this.customBaseY = wrapper.position.y
    this.root.add(wrapper)
    this.character.visible = false
    if (parsed.animations.length) {
      this.customMixer = new THREE.AnimationMixer(parsed.scene)
      this.customMixer.clipAction(parsed.animations[0]).play()
    }
  }

  clearCustomModel(): void {
    if (!this.customRoot) return
    this.customMixer?.stopAllAction()
    this.customMixer = undefined
    this.root.remove(this.customRoot)
    this.customRoot.traverse(object => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose()
        const materials = Array.isArray(object.material) ? object.material : [object.material]
        for (const material of materials) {
          if ('map' in material && material.map) material.map.dispose()
          material.dispose()
        }
      }
    })
    this.customRoot = undefined
    this.customBaseY = 0
    this.character.visible = true
  }

  private disposeObject(root: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()
    root.traverse(object => {
      if (object instanceof THREE.Mesh) {
        geometries.add(object.geometry)
        const entries = Array.isArray(object.material) ? object.material : [object.material]
        for (const material of entries) {
          materials.add(material)
          for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value)
        }
      }
    })
    geometries.forEach(geometry => geometry.dispose())
    textures.forEach(texture => texture.dispose())
    materials.forEach(material => material.dispose())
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
    this.clearCustomModel()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  private buildCharacter(): void {
    const sphere = new THREE.SphereGeometry(1, 20, 14)
    const skin = new THREE.MeshStandardMaterial({ color: 0xd98260, roughness: 0.78 })
    const skinLight = new THREE.MeshStandardMaterial({ color: 0xf0a17b, roughness: 0.78 })
    const hair = new THREE.MeshStandardMaterial({ color: 0x42251f, roughness: 0.9 })
    const hairAccent = new THREE.MeshStandardMaterial({ color: 0x236c94, roughness: 0.76 })
    const glasses = new THREE.MeshStandardMaterial({ color: 0x168fe2, roughness: 0.3, metalness: 0.08 })
    const lens = new THREE.MeshBasicMaterial({ color: 0x72d7ff, transparent: true, opacity: 0.28 })
    const white = new THREE.MeshBasicMaterial({ color: 0xfffcf4 })
    const pupil = new THREE.MeshBasicMaterial({ color: 0x252b3a })
    const seam = new THREE.MeshStandardMaterial({ color: 0xd7f3ff, roughness: 0.62 })
    const glove = new THREE.MeshStandardMaterial({ color: 0x283444, roughness: 0.74 })
    const glovePanel = new THREE.MeshStandardMaterial({ color: 0xb8c8d4, roughness: 0.58 })
    const gloveAccent = new THREE.MeshStandardMaterial({ color: 0xff6d43, roughness: 0.62 })
    const smileMaterial = new THREE.MeshBasicMaterial({ color: 0x512b2a })

    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, position: [number, number, number], scale?: [number, number, number]): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(...position)
      if (scale) mesh.scale.set(...scale)
      parent.add(mesh)
      return mesh
    }
    const pill = (parent: THREE.Object3D, material: THREE.Material, position: [number, number, number], scale: [number, number, number]): THREE.Mesh =>
      add(sphere, material, parent, position, scale)

    // Friendly, hand-shaped proportions: broad hoodie, compact head, and no rigid mannequin limbs.
    pill(this.torso, this.shirt, [0, -0.12, 0], [0.7, 0.85, 0.43])
    pill(this.torso, this.shirt, [-0.49, 0.14, 0], [0.28, 0.55, 0.34])
    pill(this.torso, this.shirt, [0.49, 0.14, 0], [0.28, 0.55, 0.34])
    // Hood and collar sit behind the neck and give the sweatshirt a readable silhouette.
    pill(this.torso, this.shirt, [0, 0.58, -0.12], [0.46, 0.43, 0.3])
    const neck = pill(this.torso, skin, [0, 0.75, 0.02], [0.2, 0.26, 0.19])
    neck.renderOrder = 1

    const head = new THREE.Group()
    head.position.set(0, 1.42, 0.03)
    this.character.add(head)
    pill(head, skin, [0, 0, 0], [0.49, 0.52, 0.43])
    // Soft ears and a small nose keep the face expressive at the menu's viewing distance.
    for (const side of [-1, 1]) pill(head, skinLight, [side * 0.46, -0.035, 0], [0.105, 0.15, 0.095])
    pill(head, skinLight, [0, -0.07, 0.42], [0.085, 0.11, 0.075])

    // Sculpted hair cap, swept fringe, and side curls are separate low-poly pieces.
    pill(head, hair, [0, 0.31, -0.015], [0.51, 0.33, 0.45])
    pill(head, hair, [-0.24, 0.2, 0.27], [0.28, 0.19, 0.21])
    pill(head, hair, [0.02, 0.19, 0.36], [0.31, 0.16, 0.14])
    pill(head, hair, [0.34, 0.08, 0.13], [0.17, 0.36, 0.3])
    for (let i = 0; i < 3; i++) {
      const lock = pill(head, hairAccent, [-0.41 + i * 0.08, 0.1 - i * 0.13, 0.25], [0.12, 0.18, 0.13])
      lock.rotation.z = -0.35
    }
    const tuft = pill(head, hair, [-0.28, 0.47, 0.12], [0.22, 0.12, 0.18])
    tuft.rotation.z = -0.42

    // Bright blue round-square glasses: two lens windows, thick rims, bridge and temple hints.
    for (const side of [-1, 1]) {
      const frame = add(new THREE.TorusGeometry(0.145, 0.027, 7, 20), glasses, head, [side * 0.17, 0.045, 0.391])
      frame.scale.set(1.08, 0.83, 0.64)
      add(new THREE.CircleGeometry(0.128, 20), lens, head, [side * 0.17, 0.045, 0.393], [1.08, 0.84, 1])
      const eye = pill(head, white, [side * 0.17, 0.035, 0.413], [0.053, 0.061, 0.025])
      this.eyes.push(eye)
      pill(head, pupil, [side * 0.17 + 0.008, 0.025, 0.437], [0.023, 0.032, 0.012])
      add(new THREE.BoxGeometry(0.12, 0.035, 0.04), glasses, head, [side * 0.38, 0.04, 0.24], [1, 1, 1]).rotation.y = side * -0.32
    }
    add(new THREE.BoxGeometry(0.09, 0.045, 0.035), glasses, head, [0, 0.045, 0.41])
    const smile = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.018, 6, 18, Math.PI), smileMaterial)
    smile.position.set(0, -0.2, 0.391)
    smile.rotation.z = Math.PI
    head.add(smile)

    // Hoodie details: front pocket, drawstrings and a custom Room Rise rainbow badge.
    const pocket = pill(this.torso, this.shirt, [0, -0.43, 0.384], [0.37, 0.2, 0.08])
    pocket.material = this.shirt
    const pocketSeam = new THREE.Mesh(new THREE.BoxGeometry(0.53, 0.018, 0.018), seam)
    pocketSeam.position.set(0, -0.35, 0.452)
    this.torso.add(pocketSeam)
    for (const side of [-1, 1]) {
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6), seam)
      cord.position.set(side * 0.095, 0.26, 0.397)
      cord.rotation.z = side * 0.06
      this.torso.add(cord)
      pill(this.torso, seam, [side * 0.1, 0.12, 0.4], [0.018, 0.025, 0.018])
    }
    const emblem = new THREE.Mesh(new THREE.PlaneGeometry(0.31, 0.31), new THREE.MeshBasicMaterial({ map: this.makeVisorTexture(), transparent: true, side: THREE.DoubleSide }))
    emblem.position.set(0, -0.02, 0.449)
    this.torso.add(emblem)

    // Independent glove hands float at the sides, echoing the game's expressive controller hands.
    for (const side of [-1, 1]) {
      const hand = new THREE.Group()
      hand.position.set(side * 1.12, -0.63, 0.02)
      hand.rotation.z = side * -0.18
      this.character.add(hand)
      this.hands.push(hand)
      const palm = pill(hand, glove, [0, 0, 0], [0.18, 0.25, 0.13])
      palm.rotation.z = side * -0.1
      const cuff = pill(hand, gloveAccent, [0, -0.2, -0.005], [0.14, 0.09, 0.135])
      cuff.rotation.z = side * -0.1
      pill(hand, glovePanel, [0, 0.04, 0.11], [0.105, 0.145, 0.035])
      for (let finger = 0; finger < 3; finger++) {
        const ridge = add(new THREE.BoxGeometry(0.018, 0.16, 0.015), seam, hand, [-0.047 + finger * 0.047, 0.035, 0.143])
        ridge.rotation.z = side * -0.07
      }
      const thumb = pill(hand, glove, [side * -0.15, -0.015, 0.02], [0.09, 0.14, 0.1])
      thumb.rotation.z = side * 0.55
    }

    // A hint of the rounded waist beneath the hoodie keeps the body from ending abruptly.
    const waist = new THREE.MeshStandardMaterial({ color: 0x273447, roughness: 0.84 })
    pill(this.torso, waist, [0, -0.91, 0], [0.48, 0.17, 0.34])
    this.root.position.y = -0.04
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
    ctx.arc(43, 52, 5, 0, Math.PI * 2)
    ctx.arc(85, 52, 5, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(64, 55, 25, 0.18 * Math.PI, 0.82 * Math.PI)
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
      const breath = Math.sin(time * 1.25)
      this.torso.position.y = breath * 0.025
      this.torso.scale.y = 1 + breath * 0.012
      this.root.rotation.y = Math.sin(time * 0.34) * 0.04
      this.hands.forEach((hand, index) => {
        hand.position.y = -0.63 + Math.sin(time * 1.45 + index * Math.PI) * 0.055
        hand.rotation.z = (index === 0 ? 0.18 : -0.18) + Math.sin(time * 1.1 + index) * 0.035
      })
      const blink = Math.sin(time * 0.43) > 0.993
      this.eyes.forEach(eye => { eye.scale.y = blink ? 0.12 : 1 })
      this.customRoot?.position.set(this.customRoot.position.x, this.customBaseY + Math.sin(time * 1.25) * 0.025, this.customRoot.position.z)
    }
    this.customMixer?.update(1 / 60)
    this.renderer.render(this.scene, this.camera)
    this.raf = requestAnimationFrame(this.frame)
  }
}
