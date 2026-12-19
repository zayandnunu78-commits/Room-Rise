import * as THREE from 'three'
import type { RemotePlayer, Vec3 } from './net'
import type { DormPropKind, DormSaveStore } from './dorm-save'
import { TeleportAudio } from './teleport-audio'
import { TeleportBeam } from './teleport-beam'

/** Lightweight third-person personal dorm room. One renderer, capped DPR, no realtime shadows. */
export class SocialHub {
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(66, 1, 0.1, 45)
  private readonly renderer: THREE.WebGLRenderer
  private readonly world = new THREE.Group()
  private readonly props = new THREE.Group()
  private readonly player = new THREE.Group()
  private readonly remotes = new Map<string, THREE.Group>()
  private readonly clock = new THREE.Clock()
  private readonly resizeObserver: ResizeObserver
  private readonly move = new THREE.Vector2()
  private readonly teleportAudio = new TeleportAudio()
  private readonly teleportBeam: TeleportBeam
  private teleportLanding?: THREE.Vector3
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

  constructor(private readonly host: HTMLElement, private readonly dormSave: DormSaveStore, private readonly onPose: (position: Vec3, rotation: Vec3) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'low-power' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25))
    this.renderer.setClearColor(0x111a2c)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.domElement.className = 'social-hub-canvas'
    this.renderer.domElement.setAttribute('aria-label', '3D Room Rise dorm room. Drag the left side to move and the right side to look around.')
    this.host.prepend(this.renderer.domElement)
    this.scene.background = new THREE.Color(0x242b3c)
    this.scene.add(new THREE.HemisphereLight(0xeaf5ff, 0x50604f, 2.1))
    const sun = new THREE.DirectionalLight(0xfff0d5, 2.0)
    sun.position.set(-8, 15, 7)
    this.scene.add(sun)
    this.scene.add(this.world)
    this.world.add(this.props)
    this.buildWorld()
    this.teleportBeam = new TeleportBeam(this.scene)
    this.buildSavedProps()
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
    this.teleportAudio.dispose()
    this.teleportBeam.dispose()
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
    const mat = (color: number, roughness = 0.86) => new THREE.MeshStandardMaterial({ color, roughness })
    const box = (w: number, h: number, d: number, color: number, x: number, y: number, z: number, parent = this.world) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color))
      mesh.position.set(x, y, z)
      parent.add(mesh)
      return mesh
    }
    // Compact, welcoming starter dorm: enclosed room, warm floor, accent walls.
    box(16, 0.35, 14, 0x9b8069, 0, -0.2, 0)
    box(16, 5.8, 0.35, 0x59677e, 0, 2.7, -7)
    box(0.35, 5.8, 14, 0x68758b, -8, 2.7, 0)
    box(0.35, 5.8, 14, 0x68758b, 8, 2.7, 0)
    box(16, 0.35, 14, 0x3b4659, 0, 5.65, 0)
    // Skirting and a soft rug make the room read as a bedroom.
    box(15.8, 0.18, 0.12, 0xd8c4a5, 0, 0.02, -6.78)
    box(0.12, 0.18, 13.6, 0xd8c4a5, -7.78, 0.02, 0)
    box(0.12, 0.18, 13.6, 0xd8c4a5, 7.78, 0.02, 0)
    box(6.2, 0.06, 4.2, 0x4a5972, -3.5, 0.02, -1.6)
    // Bed and headboard, placed along the left wall.
    box(3.3, 0.55, 4.6, 0x34445e, -5.2, 0.42, -2.8)
    box(3.15, 0.28, 4.35, 0x6d9fbd, -5.2, 0.82, -2.8)
    box(1.15, 0.22, 0.9, 0xe9e5dc, -5.85, 1.02, -4.25)
    box(3.5, 1.25, 0.22, 0x76513f, -5.2, 1.12, -5.15)
    // Nightstand and lamp.
    box(1.15, 0.8, 1.05, 0x76513f, -3.0, 0.42, -5.15)
    box(0.12, 0.5, 0.12, 0xd8c28b, -3.0, 1.08, -5.15)
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), mat(0xffd98c))
    lamp.position.set(-3, 1.38, -5.15)
    this.world.add(lamp)
    // Desk, monitor, chair and shelf on the right side.
    box(3.4, 0.18, 1.35, 0x76513f, 4.7, 1.55, -4.9)
    for (const x of [3.25, 6.15]) for (const z of [-5.35, -4.45]) box(0.14, 1.5, 0.14, 0x4d382e, x, 0.78, z)
    box(1.65, 1.05, 0.12, 0x202a3c, 4.7, 2.2, -5.45)
    box(1.42, 0.82, 0.04, 0x5db4d5, 4.7, 2.2, -5.36)
    box(1.25, 0.12, 0.7, 0x343b4a, 4.7, 0.9, -3.2)
    box(0.14, 0.9, 0.14, 0x343b4a, 4.7, 0.48, -3.2)
    box(4.2, 0.22, 0.55, 0x76513f, 3.9, 3.8, -6.55)
    for (let i = 0; i < 4; i++) box(0.55, 0.48, 0.42, [0x5f91b4, 0xd6a45f, 0x8a78bd, 0x65a18c][i], 2.35 + i * 0.95, 4.15, -6.2)
    // Window and blue glass on the back wall.
    box(3.6, 2.25, 0.12, 0x27364b, -0.4, 3.1, -6.77)
    box(3.25, 1.9, 0.05, 0x7fc5df, -0.4, 3.1, -6.68)
    box(0.12, 2.1, 0.12, 0xd6dbe0, -0.4, 3.1, -6.58)
    box(3.45, 0.12, 0.12, 0xd6dbe0, -0.4, 3.1, -6.58)
    // Personal wall art and a small pinboard.
    box(1.65, 1.45, 0.12, 0x26354b, 2.2, 3.1, -6.76)
    box(1.42, 1.2, 0.05, 0xe5b86c, 2.2, 3.1, -6.68)
    box(0.9, 0.75, 0.12, 0x76513f, -6.72, 3.0, -6.72)
    box(0.68, 0.52, 0.05, 0x7fc5df, -6.72, 3.0, -6.64)
    // Dorm entry door and a bright trim frame.
    box(1.55, 3.1, 0.18, 0x344b66, 6.9, 1.55, 6.82)
    box(1.8, 3.35, 0.12, 0xe4c58d, 6.9, 1.68, 6.7)
    box(1.5, 3.05, 0.12, 0x344b66, 6.9, 1.55, 6.61)
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), mat(0xe9c77c))
    knob.position.set(6.38, 1.5, 6.5)
    this.world.add(knob)
    // Beanbag and a little floor plant.
    const beanbag = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 8), mat(0x8a6fbd))
    beanbag.scale.set(1.2, 0.72, 1)
    beanbag.position.set(2.8, 0.65, 2.1)
    this.world.add(beanbag)
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 0.65, 8), mat(0xc27d55))
    pot.position.set(-6.8, 0.32, 4.8)
    const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(0.72, 1), mat(0x4f9868))
    leaves.position.set(-6.8, 1.15, 4.8)
    this.world.add(pot, leaves)
    // Soft ceiling light fixture (emissive-looking, inexpensive geometry).
    const ceiling = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.95, 0.18, 12), mat(0xffdf9b))
    ceiling.position.set(0, 5.35, 0)
    this.world.add(ceiling)
  }


  /** Render the current locally saved layout. Props are capped and sanitized by DormSaveStore. */
  private buildSavedProps(): void {
    const layout = this.dormSave.data.layouts[0]
    if (!layout) return
    for (const prop of layout.props) {
      const material = new THREE.MeshStandardMaterial({
        color: /^#[0-9a-f]{6}$/i.test(prop.color) ? prop.color : '#397bd8',
        roughness: 0.82,
      })
      let geometry: THREE.BufferGeometry
      switch (prop.kind) {
        case 'poster': geometry = new THREE.BoxGeometry(0.9, 1.15, 0.06); break
        case 'lamp': geometry = new THREE.CylinderGeometry(0.16, 0.22, 0.7, 8); break
        case 'trophy': geometry = new THREE.ConeGeometry(0.24, 0.55, 8); break
        case 'chair': geometry = new THREE.BoxGeometry(0.65, 0.85, 0.65); break
        case 'plant': geometry = new THREE.IcosahedronGeometry(0.42, 1); break
        case 'basketball-hoop': geometry = new THREE.TorusGeometry(0.34, 0.045, 6, 16); break
      }
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(prop.x, prop.y, prop.z)
      mesh.rotation.y = prop.rotation
      if (prop.kind === 'basketball-hoop') mesh.rotation.x = Math.PI / 2
      this.props.add(mesh)
    }
  }

  addDormProp(kind: DormPropKind): boolean {
    const layout = this.dormSave.data.layouts[0]
    if (!layout || layout.props.length >= 40) return false
    const x = THREE.MathUtils.clamp(this.player.position.x + Math.sin(this.yaw) * 1.5, -6.5, 6.5)
    const z = THREE.MathUtils.clamp(this.player.position.z + Math.cos(this.yaw) * 1.5, -5.5, 5.5)
    const color = kind === 'plant' ? '#4f9868' : kind === 'poster' ? '#e5b86c' : kind === 'trophy' ? '#e8b84b' : '#397bd8'
    const prop = { id: `prop-${Date.now()}-${layout.props.length}`, kind, x, y: kind === 'poster' ? 1.8 : 0.55, z, rotation: 0, color }
    layout.props.push(prop)
    this.renderProp(prop)
    return true
  }

  clearDormProps(): void {
    const layout = this.dormSave.data.layouts[0]
    if (!layout) return
    layout.props = []
    for (const child of [...this.props.children]) {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose()
        const materials = Array.isArray(child.material) ? child.material : [child.material]
        materials.forEach(material => material.dispose())
      }
      this.props.remove(child)
    }
  }

  saveDormLayout(): void { this.dormSave.save() }

  setAvatarShirtColor(color: string): void {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return
    this.dormSave.data.avatar.shirtColor = color
    const body = this.player.children.find(child => child instanceof THREE.Mesh && child.geometry instanceof THREE.CapsuleGeometry)
    if (body instanceof THREE.Mesh && body.material instanceof THREE.MeshStandardMaterial) body.material.color.set(color)
    this.dormSave.save()
  }

  private renderProp(prop: { kind: DormPropKind; color: string; x: number; y: number; z: number; rotation: number }): void {
    const material = new THREE.MeshStandardMaterial({ color: prop.color, roughness: 0.82 })
    let geometry: THREE.BufferGeometry
    switch (prop.kind) {
      case 'poster': geometry = new THREE.BoxGeometry(0.9, 1.15, 0.06); break
      case 'lamp': geometry = new THREE.CylinderGeometry(0.16, 0.22, 0.7, 8); break
      case 'trophy': geometry = new THREE.ConeGeometry(0.24, 0.55, 8); break
      case 'chair': geometry = new THREE.BoxGeometry(0.65, 0.85, 0.65); break
      case 'plant': geometry = new THREE.IcosahedronGeometry(0.42, 1); break
      case 'basketball-hoop': geometry = new THREE.TorusGeometry(0.34, 0.045, 6, 16); break
    }
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(prop.x, prop.y, prop.z)
    mesh.rotation.y = prop.rotation
    if (prop.kind === 'basketball-hoop') mesh.rotation.x = Math.PI / 2
    this.props.add(mesh)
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
    this.player.add(...this.makeAvatar(this.dormSave.data.avatar.shirtColor).children)
    this.world.add(this.player)
  }

  private pointerDown = (event: PointerEvent): void => {
    if (this.pointerId !== null) return
    this.pointerId = event.pointerId
    this.pointerStart.set(event.clientX, event.clientY)
    this.pointerLast.copy(this.pointerStart)
    const rect = this.renderer.domElement.getBoundingClientRect()
    this.pointerMode = event.clientX - rect.left < rect.width * 0.48 ? 'move' : 'look'
    if (this.pointerMode === 'look') this.teleportAudio.unlock()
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
    else if (this.pointerMode === 'look') {
      this.teleportAudio.stopAim()
      if (this.teleportLanding) {
        this.player.position.set(this.teleportLanding.x, 0, this.teleportLanding.z)
        this.teleportAudio.playArrival()
      }
      this.teleportLanding = undefined
      this.teleportBeam.hide()
    }
    this.pointerId = null
    this.pointerMode = null
  }


  /** Preview a floor-safe landing point while the right side of the screen is held. */
  private updateTeleportPreview(): void {
    const direction = new THREE.Vector3()
    this.camera.getWorldDirection(direction)
    const origin = this.camera.position.clone()
    const ray = new THREE.Ray(origin, direction)
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const landing = new THREE.Vector3()
    const hit = ray.intersectPlane(floor, landing)
    if (hit && Math.abs(landing.x) <= 6.3 && Math.abs(landing.z) <= 5.3) {
      this.teleportLanding = landing.clone()
      this.teleportBeam.update(origin, direction, landing)
      this.teleportAudio.startAim()
    } else {
      this.teleportLanding = undefined
      this.teleportBeam.update(origin, direction)
      this.teleportAudio.stopAim()
    }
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
      this.player.position.x = THREE.MathUtils.clamp(this.player.position.x, -6.5, 6.5)
      this.player.position.z = THREE.MathUtils.clamp(this.player.position.z, -5.5, 5.5)
      this.player.rotation.y = Math.atan2(direction.x, direction.z)
    }
    const target = this.player.position.clone().add(new THREE.Vector3(0, 1.25, 0))
    const offset = new THREE.Vector3(Math.sin(this.yaw) * 6.5, 3.1 + this.pitch * 2, Math.cos(this.yaw) * 6.5)
    this.camera.position.lerp(target.clone().add(offset), 1 - Math.exp(-7 * dt))
    this.camera.lookAt(target)
    if (this.pointerMode === 'look') this.updateTeleportPreview()
    this.renderer.render(this.scene, this.camera)
    const now = performance.now()
    if (now - this.lastPoseAt > 120) {
      this.lastPoseAt = now
      this.onPose(this.getPosition(), this.getRotation())
    }
  }
}
