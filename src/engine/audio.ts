export type Sfx = 'ui' | 'chime'
export type UiSound = 'click' | 'whoosh' | 'back'
export type AudioBus = 'music' | 'sfx'

/** Small browser audio mixer. User-provided menu tracks can be loaded locally via playMusic(). */
export class Audio {
  readonly ctx: AudioContext
  private readonly master: GainNode
  private readonly music: GainNode
  private readonly sfx: GainNode
  private readonly buffers = new Map<string, AudioBuffer>()
  private musicSource?: AudioBufferSourceNode
  private pendingChime = false

  constructor() {
    this.ctx = new AudioContext()
    this.master = this.ctx.createGain()
    this.music = this.ctx.createGain()
    this.sfx = this.ctx.createGain()
    this.music.connect(this.master)
    this.sfx.connect(this.master)
    this.master.connect(this.ctx.destination)
  }

  unlock(): void {
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => this.flushPendingChime()).catch(() => undefined)
    } else this.flushPendingChime()
  }

  setVolumes(music: number, sfx: number, muted = false): void {
    const now = this.ctx.currentTime
    this.music.gain.setTargetAtTime(muted ? 0 : music * 0.55, now, 0.05)
    this.sfx.gain.setTargetAtTime(muted ? 0 : sfx * 0.8, now, 0.05)
  }

  async load(url: string): Promise<AudioBuffer> {
    const cached = this.buffers.get(url)
    if (cached) return cached
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Audio load failed (${response.status})`)
    const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer())
    this.buffers.set(url, buffer)
    return buffer
  }

  playBuffer(buffer: AudioBuffer, bus: AudioBus = 'music', loop = false): AudioBufferSourceNode {
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    source.loop = loop
    source.connect(bus === 'music' ? this.music : this.sfx)
    source.start()
    return source
  }

  async playMusic(url: string): Promise<void> {
    this.stopMusic()
    const buffer = await this.load(url)
    this.musicSource = this.playBuffer(buffer, 'music', true)
  }

  stopMusic(): void {
    try { this.musicSource?.stop() } catch { /* Already stopped or never started. */ }
    this.musicSource = undefined
  }

  /** Short synthesized interface feedback; no UI sound files are shipped. */
  playUi(kind: UiSound): void {
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().then(() => this.playUi(kind)).catch(() => undefined)
      return
    }
    const now = this.ctx.currentTime
    if (kind === 'click') {
      const oscillator = this.ctx.createOscillator()
      const gain = this.ctx.createGain()
      oscillator.type = 'triangle'
      oscillator.frequency.setValueAtTime(880, now)
      oscillator.frequency.exponentialRampToValueAtTime(560, now + 0.05)
      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.exponentialRampToValueAtTime(0.055, now + 0.008)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075)
      oscillator.connect(gain).connect(this.sfx)
      oscillator.start(now)
      oscillator.stop(now + 0.1)
      return
    }

    const duration = kind === 'back' ? 0.22 : 0.3
    const frames = Math.max(1, Math.floor(this.ctx.sampleRate * duration))
    const noise = this.ctx.createBuffer(1, frames, this.ctx.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < frames; i += 1) data[i] = Math.random() * 2 - 1
    const source = this.ctx.createBufferSource()
    source.buffer = noise
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = 0.9
    const from = kind === 'back' ? 1600 : 520
    const to = kind === 'back' ? 420 : 2600
    filter.frequency.setValueAtTime(from, now)
    filter.frequency.exponentialRampToValueAtTime(to, now + duration)
    const gain = this.ctx.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(kind === 'back' ? 0.03 : 0.045, now + 0.035)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    source.connect(filter).connect(gain).connect(this.sfx)
    source.start(now)
    source.stop(now + duration + 0.02)
  }

  play(name: Sfx): void {
    if (this.ctx.state !== 'running') {
      if (name === 'chime') this.pendingChime = true
      return
    }
    const now = this.ctx.currentTime
    const tone = (frequency: number, duration: number, delay = 0) => {
      const oscillator = this.ctx.createOscillator()
      const gain = this.ctx.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(frequency, now + delay)
      gain.gain.setValueAtTime(0.0001, now + delay)
      gain.gain.exponentialRampToValueAtTime(name === 'chime' ? 0.09 : 0.05, now + delay + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + duration)
      oscillator.connect(gain).connect(this.sfx)
      oscillator.start(now + delay)
      oscillator.stop(now + delay + duration + 0.05)
    }
    if (name === 'chime') [523.25, 659.25, 783.99].forEach((frequency, index) => tone(frequency, 0.32, index * 0.09))
    else tone(660, 0.06)
  }

  private flushPendingChime(): void {
    if (!this.pendingChime || this.ctx.state !== 'running') return
    this.pendingChime = false
    this.play('chime')
  }
}
