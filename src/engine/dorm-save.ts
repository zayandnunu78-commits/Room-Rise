export type ChatTier = 'under-9' | '9-12' | '13-plus'
export type DormPropKind = 'poster' | 'lamp' | 'trophy' | 'chair' | 'plant' | 'basketball-hoop'

export type DormProp = {
  id: string
  kind: DormPropKind
  x: number
  y: number
  z: number
  rotation: number
  color: string
}

export type DormLayout = { id: string; name: string; props: DormProp[] }
export type DormSave = {
  version: 1
  privacy: 'solo' | 'friends-only'
  chatTier: ChatTier
  avatar: { visor: string; shirt: string; shirtColor: string; handStyle: 'simple' | 'glove' }
  layouts: DormLayout[]
}

export const DORM_SAVE_KEY = 'roomrise.dorm.v1'
const kinds: DormPropKind[] = ['poster', 'lamp', 'trophy', 'chair', 'plant', 'basketball-hoop']
const color = (v: unknown, fallback: string) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback
const number = (v: unknown, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? Math.max(-8, Math.min(8, v)) : fallback

export function defaultDormSave(): DormSave {
  return {
    version: 1, privacy: 'solo', chatTier: '9-12',
    avatar: { visor: 'clear', shirt: 'classic', shirtColor: '#397bd8', handStyle: 'simple' },
    layouts: [{ id: 'layout-1', name: 'My Dorm', props: [] }],
  }
}

/** Safely parse local data. Server permissions and chat restrictions must be enforced separately. */
export function parseDormSave(raw: string | null): DormSave {
  const base = defaultDormSave()
  if (!raw) return base
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return base
    const data = value as Record<string, unknown>
    if (data.version !== 1) return base
    const avatar = data.avatar && typeof data.avatar === 'object' ? data.avatar as Record<string, unknown> : {}
    const layouts = Array.isArray(data.layouts) ? data.layouts.slice(0, 3) : base.layouts
    return {
      version: 1,
      privacy: data.privacy === 'friends-only' ? 'friends-only' : 'solo',
      chatTier: data.chatTier === 'under-9' || data.chatTier === '13-plus' ? data.chatTier : '9-12',
      avatar: {
        visor: typeof avatar.visor === 'string' ? avatar.visor.slice(0, 24) : base.avatar.visor,
        shirt: typeof avatar.shirt === 'string' ? avatar.shirt.slice(0, 24) : base.avatar.shirt,
        shirtColor: color(avatar.shirtColor, base.avatar.shirtColor),
        handStyle: avatar.handStyle === 'glove' ? 'glove' : 'simple',
      },
      layouts: layouts.map((entry, index) => {
        const item = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
        const props = Array.isArray(item.props) ? item.props.slice(0, 40) : []
        return {
          id: typeof item.id === 'string' ? item.id.slice(0, 40) : `layout-${index + 1}`,
          name: typeof item.name === 'string' ? item.name.slice(0, 32) : 'My Dorm',
          props: props.flatMap((rawProp, propIndex) => {
            if (!rawProp || typeof rawProp !== 'object') return []
            const prop = rawProp as Record<string, unknown>
            if (!kinds.includes(prop.kind as DormPropKind)) return []
            return [{
              id: typeof prop.id === 'string' ? prop.id.slice(0, 40) : `prop-${propIndex}`,
              kind: prop.kind as DormPropKind,
              x: number(prop.x), y: number(prop.y), z: number(prop.z),
              rotation: number(prop.rotation), color: color(prop.color, '#397bd8'),
            }]
          }),
        }
      }),
    }
  } catch { return base }
}

export class DormSaveStore {
  data: DormSave
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage) {
    let raw: string | null = null
    try { raw = storage?.getItem(DORM_SAVE_KEY) ?? null } catch { /* storage may be unavailable */ }
    this.data = parseDormSave(raw)
  }
  save(next: DormSave = this.data): void {
    this.data = next
    try { this.storage?.setItem(DORM_SAVE_KEY, JSON.stringify(next)) } catch { /* keep in-memory state */ }
  }
}
