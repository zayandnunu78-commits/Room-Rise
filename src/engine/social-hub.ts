import * as THREE from 'three'
import type { RemotePlayer, Vec3 } from './net'

/** Lightweight third-person social plaza. One renderer, capped DPR, no realtime shadows. */
export class SocialHub {
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(66, 1, 0.1, 90)
  private readonly renderer: THREE.WebGLRenderer
  private readonly world = new THREE.Group()
  private readonly player = new THREE.Group()
  private readonly remotes = new Map<string, THREE.Group>()
  private readonly clock = new THREE.Clock()
  private readonly resizeObserver: ResizeObserver
  private readonly move = new THREE.Vector2()
  private yaw = 0
  private pitch = -0.12
  private raf = 0
  private active = false
  private lastPoseAt = 0
  private pointerId: number | null = null
  private pointerStart = new THREE.Vector2()
  private pointerLast = new THREE.Vector2()
  private pointerMode: 'move' | 'look' | null = null
  private readonly onVisibility = () => { if (document.hidden) cancelAnimationFrame(this.raf); else if (this.active) this.frame() }

  constructor(private readonly host: HTMLElement, private readonly onPose: (position: Vec3, rotation: Vec3) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'low-power' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25))
    this.renderer.setClearColor(0x111a2c)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.domElement.className = 'social-hub-canvas'
    this.renderer.domElement.setAttribute('aria-label', '3D Room Rise social plaza. Drag the left side to move and the right side to look around.')
    this.host.prepend(this.renderer.domElement)
    this.scene.background = new THREE.Color(0x9bc9e8)
    this.scene.fog = new THREE.Fog(0x9bc9e8, 28, 72)
    this.scene.add(new THREE.HemisphereLight(0xeaf5ff, 0x50604f, 2.1))
    const sun = new THREE.DirectionalLight(0xfff0d5, 2.0)
    sun.position.set(-8, 15, 7)
    this.scene.add(sun)
    this.scene.add(this.world)
    this.buildWorld()
    this.buildPlayer()
    this.camera.position.set(0, 4.2, 7)
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(host)
    this.renderer.domElement.addEventListener('pointerdown', this.pointerDown)
    this.renderer.domElement.addEventListener('pointermove', this.pointerMove)
    this.renderer.domElement.addEventListener('pointerup', this.pointerUp)
    this.renderer.domElement.addEventListener('pointercancel', this.pointerUp)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.resize()
  }

  start(): void {
    if (this.active) return
    this.active = true
    this.clock.start()
    this.frame()
  }

  stop(): void {
    this.active = false
    cancelAnimationFrame(this.raf)
    this.move.set(0, 0)
  }

  setMove(x: number, y: number): void {
    this.move.set(x, y)
    if (this.move.length() > 1) this.move.normalize()
  }

  setPlayers(players: RemotePlayer[]): void {
    const keep = new Set(players.map(player => player.id))
    for (const [id, model] of this.remotes) {
      if (!keep.has(id)) {
        this.world.remove(model)
        this.remotes.delete(id)
      }
    }
    for (const remote of players) {
      if (remote.position && remote.id) {
        let model = this.remotes.get(remote.id)
        if (!model) {
          model = this.makeAvatar(remote.outfit?.color || '#7c5cff')
          this.remotes.set(remote.id, model)
          this.world.add(model)
        }
        model.position.set(remote.position.x || 0, 0, remote.position.z || 0)
        model.rotation.y = Number.isFinite(remote.rotation?.y) ? remote.rotation.y : 0
      }
    }
  }

  getPosition(): Vec3 { return { x: this.player.position.x, y: 0, z: this.player.position.z } }
  getRotation(): Vec3 { return { x: 0, y: this.yaw, z: 0 } }

  dispose(): void {
    this.stop()
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.resizeObserver.disconnect()
    const canvas = this.renderer.domElement
    canvas.removeEventListener('pointerdown', this.pointerDown)
    canvas.removeEventListener('pointermove', this.pointerMove)
    canvas.removeEventListener('pointerup', this.pointerUp)
    canvas.removeEventListener('pointercancel', this.pointerUp)
    this.scene.traverse(object => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose()
        const materials = Array.isArray(object.material) ? object.material : [object.material]
        materials.forEach(material => material.dispose())
      }
    })
    this.renderer.dispose()
    canvas.remove()
  }

  private buildWorld(): void {
    const mat = (color: number, roughness = 0.88) => new THREE.MeshStandardMaterial({ color, roughness })
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), mat(0x5d966b))
    ground.rotation.x = -Math.PI / 2
    this.world.add(ground)
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(8, 32), mat(0xb9b7b0))
    plaza.rotation.x = -Math.PI / 2
    plaza.position.y = 0.025
    this.world.add(plaza)
    const path = new THREE.Mesh(new THREE.PlaneGeometry(4, 34), mat(0xd5c9ad))
    path.rotation.x = -Math.PI / 2
    path.position.set(0, 0.035, -17)
    this.world.add(path)
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.8, 0.12, 6, 40), mat(0x4ec9d8))
    ring.rotation.x = Math.PI / 2
    ring.position.y = 0.08
    this.world.add(ring)
    const colors = [0x7b70d8, 0xe58b5d, 0x4c9fba, 0xd0ad58]
    for (let i = 0; i < 4; i++) {
      const angle = i * Math.PI / 2
      const x = Math.sin(angle) * 13
      const z = Math.cos(angle) * 13 - 12
      const building = new THREE.Mesh(new THREE.BoxGeometry(6, 4.4, 5), mat(colors[i]))
      building.position.set(x, 2.2, z)
      this.world.add(building)
      const roof = new THREE.Mesh(new THREE.ConeGeometry(4.4, 2.2, 4), mat(0x343b59))
      roof.position.set(x, 5.4, z)
      roof.rotation.y = Math.PI / 4
      this.world.add(roof)
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2, 0.12), mat(0x26364a))
      door.position.set(x, 1, z + 2.56)
      this.world.add(door)
    }
    for (let i = 0; i < 24; i++) {
      const angle = i * 2.399
      const radius = 19 + (i % 3) * 2.4
      const x = Math.cos(angle) * radius
      const z = Math.sin(angle) * radius - 7
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 1.6, 6), mat(0x76513a))
      trunk.position.set(x, 0.8, z)
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15, 1), mat(i % 2 ? 0x397b58 : 0x4a8c61))
      crown.position.set(x, 2.15, z)
      this.world.add(trunk, crown)
    }
    const sign = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.25, 0.2), mat(0x27334c))
    sign.position.set(0, 3.2, -7.2)
    this.world.add(sign)
    const postA = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.5, 0.18), mat(0x27334c))
    const postB = postA.clone()
    postA.position.set(-2.1, 1.25, -7.2)
    postB.position.set(2.1, 1.25, -7.2)
    this.world.add(postA, postB)
  }

  private makeAvatar(color: string): THREE.Group {
    const group = new THREE.Group()
    const shirt = new THREE.MeshStandardMaterial({ color: /^#[0-9a-f]{6}$/i.test(color) ? color : '#7c5cff', roughness: 0.8 })
    const skin = new THREE.MeshStandardMaterial({ color: 0xd99572, roughness: 0.9 })
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.38, 0.72, 3, 8), shirt)
    body.position.y = 0.92
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.31, 10, 8), skin)
    head.position.y = 1.72
    group.add(body, head)
    return group
  }

  private buildPlayer(): void {
    this.player.add(...this.makeAvatar('#168bdf').children)
    this.world.add(this.player)
  }

  private pointerDown = (event: PointerEvent): void => {
    if (this.pointerId !== null) return
    this.pointerId = event.pointerId
    this.pointerStart.set(event.clientX, event.clientY)
    this.pointerLast.copy(this.pointerStart)
    const rect = this.renderer.domElement.getBoundingClientRect()
    this.pointerMode = event.clientX - rect.left < rect.width * 0.48 ? 'move' : 'look'
    this.renderer.domElement.setPointerCapture(event.pointerId)
  }

  private pointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId || !this.pointerMode) return
    const dx = event.clientX - this.pointerLast.x
    const dy = event.clientY - this.pointerLast.y
    if (this.pointerMode === 'look') {
      this.yaw -= dx * 0.006
      this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.003, -0.42, 0.18)
    } else {
      const totalX = event.clientX - this.pointerStart.x
      const totalY = event.clientY - this.pointerStart.y
      this.move.set(THREE.MathUtils.clamp(totalX / 55, -1, 1), THREE.MathUtils.clamp(-totalY / 55, -1, 1))
    }
    this.pointerLast.set(event.clientX, event.clientY)
  }

  private pointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) return
    if (this.pointerMode === 'move') this.move.set(0, 0)
    this.pointerId = null
    this.pointerMode = null
  }

  private resize(): void {
    const width = Math.max(1, this.host.clientWidth)
    const height = Math.max(1, this.host.clientHeight)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height, false)
  }

  private frame = (): void => {
    if (!this.active || document.hidden) return
    this.raf = requestAnimationFrame(this.frame)
    const dt = Math.min(this.clock.getDelta(), 0.05)
    const forward = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw))
    const right = new THREE.Vector3(forward.z, 0, -forward.x)
    const direction = forward.multiplyScalar(this.move.y).add(right.multiplyScalar(this.move.x))
    if (direction.lengthSq() > 0.001) {
      direction.normalize().multiplyScalar(4.2 * dt)
      this.player.position.add(direction)
      this.player.position.x = THREE.MathUtils.clamp(this.player.position.x, -34, 34)
      this.player.position.z = THREE.MathUtils.clamp(this.player.position.z, -43, 25)
      this.player.rotation.y = Math.atan2(direction.x, direction.z)
    }
    const target = this.player.position.clone().add(new THREE.Vector3(0, 1.25, 0))
    const offset = new THREE.Vector3(Math.sin(this.yaw) * 6.5, 3.1 + this.pitch * 2, Math.cos(this.yaw) * 6.5)
    this.camera.position.lerp(target.clone().add(offset), 1 - Math.exp(-7 * dt))
    this.camera.lookAt(target)
    this.renderer.render(this.scene, this.camera)
    const now = performance.now()
    if (now - this.lastPoseAt > 120) {
      this.lastPoseAt = now
      this.onPose(this.getPosition(), this.getRotation())
    }
  }
}
