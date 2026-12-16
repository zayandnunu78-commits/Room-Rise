import * as THREE from 'three'
import { Physics, RAPIER } from '../engine/physics'

/** Controller-driven VR-style hands and toy interactions for a conventional gamepad. */
export class VrInteractions {
  readonly group = new THREE.Group()
  readonly hands: THREE.Group[] = []
  private readonly handBodies: RAPIER.RigidBody[] = []
  private readonly props: Array<{ body: RAPIER.RigidBody; mesh: THREE.Mesh }> = []
  private held: number | null = null
  private blockGrabUntilRelease = false
  private readonly previousHandPositions = [new THREE.Vector3(), new THREE.Vector3()]
  private readonly handVelocity = [new THREE.Vector3(), new THREE.Vector3()]
  private readonly targets = [new THREE.Vector3(), new THREE.Vector3()]
  private readonly temp = new THREE.Vector3()
  private readonly buttons: Array<{ root: THREE.Group; plate: THREE.Mesh; pressed: boolean; cooldown: number }> = []
  private readonly colors = ['#59d8c7', '#ffb548']

  constructor(private readonly physics: Physics, private readonly scene: THREE.Scene) {
    const handMaterial = new THREE.MeshStandardMaterial({ color: '#fff1cf', roughness: 0.48, metalness: 0.04 })
    for (let i = 0; i < 2; i += 1) {
      const hand = new THREE.Group()
      const palm = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), handMaterial)
      palm.scale.set(1.08, 0.72, 1.18)
      palm.castShadow = true
      hand.add(palm)
      const thumb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), handMaterial)
      thumb.position.set(i === 0 ? 0.12 : -0.12, -0.015, -0.035)
      hand.add(thumb)
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.16, 16), new THREE.MeshStandardMaterial({ color: this.colors[i], roughness: 0.4 }))
      cuff.rotation.x = Math.PI / 2
      cuff.position.z = 0.13
      hand.add(cuff)
      this.hands.push(hand)
      this.scene.add(hand)
      const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 1, 0))
      physics.world.createCollider(RAPIER.ColliderDesc.ball(0.15).setSensor(true), body)
      this.handBodies.push(body)
      physics.bind(body, hand)
    }
    this.addProp(new THREE.Vector3(0.9, 1.25, -1.3), '#ff7189', 'ball')
    this.addProp(new THREE.Vector3(-0.9, 1.3, -1.5), '#8e89ff', 'box')
    this.addButton(new THREE.Vector3(-1.25, 0.68, -0.1), 'smooth')
    this.addButton(new THREE.Vector3(-0.75, 0.68, -0.1), 'snap')
  }

  /** Smooth spring following in camera space; body motion trails camera turns naturally. */
  step(dt: number, camera: THREE.Camera, grabHeld: boolean, throwPressed: boolean): { turnMode?: 'smooth' | 'snap' } {
    camera.updateMatrixWorld(true)
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize()
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize()
    const forward = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2).negate().normalize()
    const origin = camera.getWorldPosition(new THREE.Vector3())
    const spring = 1 - Math.exp(-22 * dt)
    for (let i = 0; i < 2; i += 1) {
      const side = i === 0 ? -1 : 1
      this.targets[i].copy(origin).addScaledVector(right, side * 0.34).addScaledVector(up, -0.34).addScaledVector(forward, 0.58)
      this.previousHandPositions[i].copy(this.hands[i].position)
      this.hands[i].position.lerp(this.targets[i], spring)
      this.handVelocity[i].subVectors(this.hands[i].position, this.previousHandPositions[i]).multiplyScalar(1 / Math.max(dt, 1 / 240))
      this.hands[i].quaternion.copy(camera.quaternion)
      const p = this.hands[i].position
      this.handBodies[i].setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z })
      const q = this.hands[i].quaternion
      this.handBodies[i].setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
    }

    if (!grabHeld) this.blockGrabUntilRelease = false
    if (grabHeld && this.held === null && !this.blockGrabUntilRelease) this.held = this.nearestProp(0.48)
    if (this.held !== null) {
      const prop = this.props[this.held]
      if (grabHeld) {
        const p = this.hands[1].position.clone().addScaledVector(forward, 0.15)
        prop.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true)
        prop.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z })
      } else {
        prop.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true)
        prop.body.setLinvel({ x: this.handVelocity[1].x + forward.x * 4.8, y: this.handVelocity[1].y + forward.y * 4.8, z: this.handVelocity[1].z + forward.z * 4.8 }, true)
        this.held = null
      }
    }
    if (throwPressed && this.held !== null) {
      const prop = this.props[this.held]
      prop.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true)
      prop.body.setLinvel({ x: this.handVelocity[1].x + forward.x * 6.5, y: this.handVelocity[1].y + forward.y * 6.5, z: this.handVelocity[1].z + forward.z * 6.5 }, true)
      this.held = null
      this.blockGrabUntilRelease = true
    }

    let turnMode: 'smooth' | 'snap' | undefined
    for (const button of this.buttons) {
      button.cooldown = Math.max(0, button.cooldown - dt)
      button.pressed = false
      const finger = this.hands[1].position
      if (button.cooldown === 0 && finger.distanceTo(button.plate.getWorldPosition(this.temp)) < 0.24) {
        button.pressed = true
        button.cooldown = 0.35
        button.plate.position.y = 0.12
        turnMode = button.plate.userData.turnMode as 'smooth' | 'snap'
      } else if (!button.pressed) button.plate.position.y = THREE.MathUtils.damp(button.plate.position.y, 0.21, 18, dt)
    }
    return { turnMode }
  }

  private nearestProp(maxDistance: number): number | null {
    let nearest: number | null = null
    let best = maxDistance * maxDistance
    const hand = this.hands[1].position
    this.props.forEach((prop, i) => {
      const p = prop.body.translation()
      const d = hand.distanceToSquared(new THREE.Vector3(p.x, p.y, p.z))
      if (d < best) { nearest = i; best = d }
    })
    return nearest
  }

  private addProp(position: THREE.Vector3, color: string, shape: 'ball' | 'box'): void {
    const geo = shape === 'ball' ? new THREE.IcosahedronGeometry(0.24, 1) : new THREE.BoxGeometry(0.38, 0.38, 0.38)
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.36, metalness: 0.08 }))
    mesh.position.copy(position)
    mesh.castShadow = true
    this.scene.add(mesh)
    const collider = shape === 'ball' ? RAPIER.ColliderDesc.ball(0.24) : RAPIER.ColliderDesc.cuboid(0.19, 0.19, 0.19)
    const body = this.physics.addDynamic(mesh, collider.setRestitution(0.55).setFriction(0.7), 0.25)
    this.props.push({ body, mesh })
  }

  private addButton(position: THREE.Vector3, mode: 'smooth' | 'snap'): void {
    const root = new THREE.Group()
    root.position.copy(position)
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.42), new THREE.MeshStandardMaterial({ color: '#514b70', roughness: 0.7 }))
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 0.12, 20), new THREE.MeshStandardMaterial({ color: mode === 'smooth' ? '#66ddc0' : '#ffbd58', emissive: mode === 'smooth' ? '#164c42' : '#5b3b13', emissiveIntensity: 0.55 }))
    plate.position.y = 0.21
    plate.userData.turnMode = mode
    base.position.y = -0.08
    root.add(base, plate)
    this.scene.add(root)
    this.physics.addStaticBox(position.clone().add(new THREE.Vector3(0, -0.08, 0)), new THREE.Vector3(0.42, 0.16, 0.42))
    this.buttons.push({ root, plate, pressed: false, cooldown: 0 })
  }
}
