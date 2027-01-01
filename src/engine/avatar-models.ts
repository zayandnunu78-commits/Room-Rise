export const AVATAR_MODEL_LIMIT = 15 * 1024 * 1024
const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a
const DB_NAME = 'roomrise.avatar-models.v1'
const STORE_NAME = 'models'

type GlbJson = {
  asset?: { version?: string }
  buffers?: { uri?: string }[]
  images?: { uri?: string; bufferView?: number }[]
  meshes?: { primitives?: { attributes?: { POSITION?: number }; indices?: number }[] }[]
  nodes?: unknown[]
  accessors?: { count?: number }[]
}

export type AvatarModelError = 'format' | 'size' | 'invalid' | 'external' | 'complexity'
const SUPPORTED_AVATAR_EXTENSIONS = new Set(['glb', 'gltf', 'obj', 'fbx', 'stl', 'ply', 'dae'])

export function validateAvatarModelFile(name: string, buffer: ArrayBuffer): AvatarModelError | null {
  const extension = name.toLowerCase().split('.').pop() ?? ''
  if (!SUPPORTED_AVATAR_EXTENSIONS.has(extension)) return 'format'
  if (buffer.byteLength > AVATAR_MODEL_LIMIT) return 'size'
  if (buffer.byteLength < 8) return 'invalid'
  if (extension === 'gltf') {
    try {
      const gltf = JSON.parse(new TextDecoder().decode(buffer)) as GlbJson
      if (gltf.asset?.version !== '2.0') return 'invalid'
      const resources = [...(gltf.buffers ?? []), ...(gltf.images ?? [])]
      return resources.some(resource => typeof resource.uri === 'string' && !resource.uri.startsWith('data:')) ? 'external' : null
    } catch { return 'invalid' }
  }
  if (extension === 'dae') {
    const xml = new TextDecoder().decode(buffer)
    if (/<init_from>(?!\s*data:)[\s\S]*?<\/init_from>/i.test(xml)) return 'external'
  }
  if (extension !== 'glb') return null
  if (buffer.byteLength < 20) return 'invalid'

  const view = new DataView(buffer)
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== buffer.byteLength) return 'invalid'
  const jsonLength = view.getUint32(12, true)
  if (view.getUint32(16, true) !== JSON_CHUNK || jsonLength < 2 || 20 + jsonLength > buffer.byteLength) return 'invalid'

  let gltf: GlbJson
  try {
    const text = new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)).replace(/[\u0000\u0020]+$/g, '')
    gltf = JSON.parse(text) as GlbJson
  } catch {
    return 'invalid'
  }
  if (gltf.asset?.version !== '2.0') return 'invalid'

  // GLB may contain embedded data only. Never let a supplied model fetch arbitrary URLs.
  const resources = [...(gltf.buffers ?? []), ...(gltf.images ?? [])]
  if (resources.some(resource => typeof resource.uri === 'string' && !resource.uri.startsWith('data:'))) return 'external'

  if ((gltf.meshes?.length ?? 0) > 80 || (gltf.nodes?.length ?? 0) > 160 || (gltf.accessors?.length ?? 0) > 240 || (gltf.images?.length ?? 0) > 24) return 'complexity'
  const accessorDataCount = (gltf.accessors ?? []).reduce((sum, accessor) => sum + (accessor.count ?? 0), 0)
  if (accessorDataCount > 300_000) return 'complexity'
  const vertexCount = (gltf.meshes ?? []).flatMap(mesh => mesh.primitives ?? []).reduce((sum, primitive) => {
    const position = primitive.attributes?.POSITION
    return sum + (typeof position === 'number' ? gltf.accessors?.[position]?.count ?? 0 : 0)
  }, 0)
  if (vertexCount > 100_000) return 'complexity'
  return null
}

export const validateGlbBuffer = (name: string, buffer: ArrayBuffer): AvatarModelError | null =>
  name.toLowerCase().endsWith('.glb') ? validateAvatarModelFile(name, buffer) : 'format'

export class AvatarModelStore {
  private dbPromise?: Promise<IDBDatabase>

  async save(profileId: string, name: string, buffer: ArrayBuffer): Promise<void> {
    const error = validateAvatarModelFile(name, buffer)
    if (error) throw new Error(error)
    const db = await this.open()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put({ buffer, name }, profileId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Avatar model could not be saved.'))
      tx.onabort = () => reject(tx.error ?? new Error('Avatar model save was cancelled.'))
    })
  }

  async get(profileId: string): Promise<ArrayBuffer | undefined> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(profileId)
      request.onsuccess = () => { const value = request.result as ArrayBuffer | { buffer: ArrayBuffer } | undefined; resolve(value instanceof ArrayBuffer ? value : value?.buffer) }
      request.onerror = () => reject(request.error ?? new Error('Avatar model could not be loaded.'))
    })
  }

  async getFileName(profileId: string): Promise<string> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(profileId)
      request.onsuccess = () => {
        const value = request.result as { name?: string } | undefined
        resolve(value?.name ?? 'avatar.glb')
      }
      request.onerror = () => reject(request.error ?? new Error('Avatar model filename could not be loaded.'))
    })
  }

  async remove(profileId: string): Promise<void> {
    const db = await this.open()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(profileId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Avatar model could not be removed.'))
      tx.onabort = () => reject(tx.error ?? new Error('Avatar model removal was cancelled.'))
    })
  }

  private open(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Local model storage is unavailable in this browser.'))
    this.dbPromise ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Local model storage could not be opened.'))
      request.onblocked = () => reject(new Error('Local model storage is blocked by another open tab.'))
    })
    return this.dbPromise
  }
}
