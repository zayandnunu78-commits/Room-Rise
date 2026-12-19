/** Original Web Audio teleport cues; call unlock() directly from a user gesture on iOS. */
export class TeleportAudio {
  private context?: AudioContext
  private master?: GainNode
  private aim?: OscillatorNode
  private aimGain?: GainNode
  private noise?: AudioBuffer
  private enabled = true

  unlock(): void {
    if (!this.context) {
      this.context = new AudioContext()
      this.master = this.context.createGain()
      this.master.gain.value = 0.55
      this.master.connect(this.context.destination)
      const length = Math.max(1, Math.floor(this.context.sampleRate * 0.12))
      this.noise = this.context.createBuffer(1, length, this.context.sampleRate)
      const data = this.noise.getChannelData(0)
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    }
    if (this.context.state === 'suspended') void this.context.resume().catch(() => undefined)
  }

  setEnabled(value: boolean): void {
    this.enabled = value
    if (!value) this.stopAim()
  }

  startAim(): void {
    const ctx = this.context
    if (!ctx || !this.enabled || this.aim) return
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = 92
    gain.gain.setValueAtTime(0.0001, ctx.currentTime)
    gain.gain.linearRampToValueAtTime(0.025, ctx.currentTime + 0.18)
    osc.connect(gain).connect(this.master!)
    osc.start()
    this.aim = osc
    this.aimGain = gain
  }

  stopAim(): void {
    const ctx = this.context
    if (!ctx || !this.aim || !this.aimGain) return
    const osc = this.aim, gain = this.aimGain
    this.aim = undefined
    this.aimGain = undefined
    gain.gain.cancelScheduledValues(ctx.currentTime)
    gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.025)
    osc.stop(ctx.currentTime + 0.12)
  }

  playArrival(): void {
    const ctx = this.context
    if (!ctx || !this.enabled || ctx.state !== 'running') return
    const now = ctx.currentTime
    const pitch = 0.95 + Math.random() * 0.1
    const tone = ctx.createOscillator()
    const toneGain = ctx.createGain()
    tone.type = 'triangle'
    tone.frequency.setValueAtTime(390 * pitch, now)
    tone.frequency.exponentialRampToValueAtTime(790 * pitch, now + 0.11)
    tone.frequency.exponentialRampToValueAtTime(560 * pitch, now + 0.19)
    toneGain.gain.setValueAtTime(0.0001, now)
    toneGain.gain.linearRampToValueAtTime(0.07, now + 0.018)
    toneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21)
    tone.connect(toneGain).connect(this.master!)
    tone.start(now)
    tone.stop(now + 0.23)

    if (this.noise) {
      const source = ctx.createBufferSource()
      const filter = ctx.createBiquadFilter()
      const gain = ctx.createGain()
      source.buffer = this.noise
      filter.type = 'bandpass'
      filter.frequency.value = 1250
      filter.Q.value = 0.8
      gain.gain.setValueAtTime(0.035, now)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.115)
      source.connect(filter).connect(gain).connect(this.master!)
      source.start(now)
      source.stop(now + 0.12)
    }
  }

  dispose(): void {
    this.stopAim()
    if (this.context && this.context.state !== 'closed') void this.context.close()
    this.context = undefined
    this.master = undefined
    this.noise = undefined
  }
}
