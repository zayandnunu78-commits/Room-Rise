export type Sfx = 'ui' | 'chime' | 'whoosh'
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
    this.musicSource?.stop()
    this.musicSource = undefined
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
      oscillator.type = name === 'whoosh' ? 'triangle' : 'sine'
      oscillator.frequency.setValueAtTime(frequency, now + delay)
      if (name === 'whoosh') oscillator.frequency.exponentialRampToValueAtTime(Math.max(120, frequency * 0.58), now + delay + duration)
      gain.gain.setValueAtTime(0.0001, now + delay)
      gain.gain.exponentialRampToValueAtTime(name === 'chime' ? 0.09 : 0.045, now + delay + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + duration)
      oscillator.connect(gain).connect(this.sfx)
      oscillator.start(now + delay)
      oscillator.stop(now + delay + duration + 0.05)
    }
    if (name === 'chime') [523.25, 659.25, 783.99].forEach((frequency, index) => tone(frequency, 0.32, index * 0.09))
    else if (name === 'whoosh') tone(720, 0.13)
    else tone(780, 0.055)
  }

  private flushPendingChime(): void {
    if (!this.pendingChime || this.ctx.state !== 'running') return
    this.pendingChime = false
    this.play('chime')
  }
}
