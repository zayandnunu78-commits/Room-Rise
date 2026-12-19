import * as THREE from 'three'

/** Reusable teleport arc and landing marker. Caller supplies the real floor/collision result. */
export class TeleportBeam {
  readonly line: THREE.Line
  readonly marker: THREE.Mesh
  private readonly points: THREE.Vector3[]
  private readonly geometry: THREE.BufferGeometry

  constructor(scene: THREE.Scene) {
    this.points = Array.from({ length: 13 }, () => new THREE.Vector3())
    this.geometry = new THREE.BufferGeometry().setFromPoints(this.points)
    const material = new THREE.LineBasicMaterial({ color: 0x75d9ff, transparent: true, opacity: 0.9 })
    this.line = new THREE.Line(this.geometry, material)
    const markerGeometry = new THREE.RingGeometry(0.22, 0.29, 24)
    const markerMaterial = new THREE.MeshBasicMaterial({ color: 0x75d9ff, side: THREE.DoubleSide })
    this.marker = new THREE.Mesh(markerGeometry, markerMaterial)
    this.marker.rotation.x = -Math.PI / 2
    this.hide()
    scene.add(this.line, this.marker)
  }

  update(origin: THREE.Vector3, direction: THREE.Vector3, landing?: THREE.Vector3): void {
    const dir = direction.clone().normalize()
    const end = landing ?? origin.clone().addScaledVector(dir, 5)
    const control = origin.clone().addScaledVector(dir, 2.5)
    control.y -= 0.8
    for (let i = 0; i < this.points.length; i++) {
      const t = i / (this.points.length - 1), inv = 1 - t
      this.points[i].copy(origin).multiplyScalar(inv * inv)
        .addScaledVector(control, 2 * inv * t).addScaledVector(end, t * t)
    }
    this.geometry.attributes.position.needsUpdate = true
    this.geometry.computeBoundingSphere()
    this.line.visible = true
    this.marker.position.copy(end)
    this.marker.visible = Boolean(landing)
  }

  hide(): void { this.line.visible = false; this.marker.visible = false }

  dispose(): void {
    this.line.removeFromParent()
    this.marker.removeFromParent()
    this.geometry.dispose()
    ;(this.line.material as THREE.Material).dispose()
    this.marker.geometry.dispose()
    ;(this.marker.material as THREE.Material).dispose()
  }
}
