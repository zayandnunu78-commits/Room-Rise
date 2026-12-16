import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { Physics, initPhysics } from '../src/engine/physics'
import { VrInteractions } from '../src/game/vr-interactions'

describe('VR-style interaction hands', () => {
  it('keeps both hand meshes aligned with the camera after physics synchronization', async () => {
    await initPhysics()
    const physics = new Physics()
    try {
      const scene = new THREE.Scene()
      const interactions = new VrInteractions(physics, scene)
      const camera = new THREE.PerspectiveCamera()
      camera.position.set(0, 2, 5)
      camera.lookAt(1, 2, 0)
      camera.updateMatrixWorld(true)

      interactions.step(1 / 60, camera, false, false)
      physics.step(1 / 60)
      physics.sync(1)

      for (const hand of interactions.hands) {
        expect(Math.abs(hand.quaternion.dot(camera.quaternion))).toBeGreaterThan(0.999)
      }
    } finally {
      physics.dispose()
    }
  })
})
