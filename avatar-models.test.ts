import { describe, expect, it } from 'vitest'
import { AVATAR_MODEL_LIMIT, validateAvatarModelFile, validateGlbBuffer } from '../src/engine/avatar-models'

function makeGlb(json: Record<string, unknown>): ArrayBuffer {
  const text = new TextEncoder().encode(JSON.stringify(json))
  const paddedLength = Math.ceil(text.length / 4) * 4
  const buffer = new ArrayBuffer(20 + paddedLength)
  const view = new DataView(buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, buffer.byteLength, true)
  view.setUint32(12, paddedLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  new Uint8Array(buffer, 20, text.length).set(text)
  new Uint8Array(buffer, 20 + text.length, paddedLength - text.length).fill(0x20)
  return buffer
}

const basic = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }] }

describe('local custom avatar model validation', () => {
  it('accepts a small self-contained GLB 2.0 file', () => {
    expect(validateGlbBuffer('my-avatar.glb', makeGlb(basic))).toBeNull()
  })

  it('requires a single-file GLB and rejects malformed headers', () => {
    expect(validateGlbBuffer('avatar.fbx', makeGlb(basic))).toBe('format')
    const invalid = makeGlb(basic)
    new DataView(invalid).setUint32(0, 0, true)
    expect(validateGlbBuffer('avatar.glb', invalid)).toBe('invalid')
  })

  it('limits file size and refuses external resource URLs', () => {
    expect(validateGlbBuffer('large.glb', new ArrayBuffer(AVATAR_MODEL_LIMIT + 1))).toBe('size')
    expect(validateGlbBuffer('remote.glb', makeGlb({ ...basic, images: [{ uri: 'https://example.invalid/avatar.png' }] }))).toBe('external')
  })

  it('rejects excessive node, mesh, and vertex complexity', () => {
    expect(validateGlbBuffer('many.glb', makeGlb({ ...basic, nodes: Array.from({ length: 161 }, () => ({})) }))).toBe('complexity')
    expect(validateGlbBuffer('vertices.glb', makeGlb({
      ...basic,
      accessors: [{ count: 100_001 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    }))).toBe('complexity')
  })
  it('accepts supported single-file 3D formats', () => {
    const model = (value: string) => new TextEncoder().encode(value).buffer as ArrayBuffer
    for (const extension of ['obj', 'fbx', 'stl', 'ply', 'dae']) {
      expect(validateAvatarModelFile(`avatar.${extension}`, model('valid model payload'))).toBeNull()
    }
    expect(validateAvatarModelFile('avatar.gltf', model(JSON.stringify({ asset: { version: '2.0' }, buffers: [], images: [] })))).toBeNull()
  })

  it('rejects unsupported formats and external glTF resources', () => {
    const model = (value: string) => new TextEncoder().encode(value).buffer as ArrayBuffer
    expect(validateAvatarModelFile('avatar.blend', model('not supported'))).toBe('format')
    expect(validateAvatarModelFile('avatar.gltf', model(JSON.stringify({
      asset: { version: '2.0' }, buffers: [{ uri: 'https://example.invalid/model.bin' }],
    })))).toBe('external')
  })

})
