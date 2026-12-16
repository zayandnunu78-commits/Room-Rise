import { describe, expect, it } from 'vitest'
import { FollowCamera } from '../src/game/camera'
import type { Physics, RAPIER } from '../src/engine/physics'
import * as THREE from 'three'

function camera() {
  return new FollowCamera({} as Physics, {} as RAPIER.Collider)
}

describe('turn modes', () => {
  it('rotates smoothly by the input delta', () => {
    const c = camera()
    c.firstPerson = true
    c.turnMode = 'smooth'
    c.update(new THREE.Vector3(), { x: 0.2, y: 0 }, 1 / 60)
    expect(c.yaw).toBeCloseTo(-0.2)
  })

  it('uses a 45-degree snap and requires the stick to recenter before another snap', () => {
    const c = camera()
    c.firstPerson = true
    c.turnMode = 'snap'
    c.update(new THREE.Vector3(), { x: 0.03, y: 0 }, 1 / 60)
    expect(c.yaw).toBeCloseTo(-Math.PI / 4)
    c.update(new THREE.Vector3(), { x: 0.03, y: 0 }, 1 / 60)
    expect(c.yaw).toBeCloseTo(-Math.PI / 4)
    c.update(new THREE.Vector3(), { x: 0, y: 0 }, 1 / 60)
    c.update(new THREE.Vector3(), { x: -0.03, y: 0 }, 1 / 60)
    expect(c.yaw).toBeCloseTo(0)
  })
})
