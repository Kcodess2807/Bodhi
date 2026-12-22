/** Plays streamed PCM-16 chunks back to back with no gaps. */
const LEAD_SECONDS = 0.15 // cushion against network jitter before a reply starts

export class PcmPlayer {
  sampleRate = 22050
  private sources = new Set<AudioBufferSourceNode>()
  private nextStart = 0
  private leftover: number | null = null
  private onDrained: (() => void) | null = null
  private analyser: AnalyserNode
  private samples: Float32Array<ArrayBuffer>

  constructor(private ctx: AudioContext) {
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 512
    this.samples = new Float32Array(512)
    this.analyser.connect(ctx.destination)
  }

  get playing() {
    return this.sources.size > 0
  }

  /** Loudness of what is audible right now, 0-1. */
  get level() {
    if (!this.playing) return 0
    this.analyser.getFloatTimeDomainData(this.samples)
    return Math.sqrt(this.samples.reduce((sum, s) => sum + s * s, 0) / this.samples.length)
  }

  push(chunk: ArrayBuffer) {
    let bytes = new Uint8Array(chunk)
    if (this.leftover !== null) {
      // A sample was split across two chunks.
      const joined = new Uint8Array(bytes.length + 1)
      joined[0] = this.leftover
      joined.set(bytes, 1)
      bytes = joined
      this.leftover = null
    }
    if (bytes.length % 2) {
      this.leftover = bytes[bytes.length - 1]
      bytes = bytes.subarray(0, -1)
    }
    if (!bytes.length) return

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
    const buffer = this.ctx.createBuffer(1, bytes.length / 2, this.sampleRate)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < channel.length; i++) channel[i] = view.getInt16(i * 2, true) / 0x8000

    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    source.connect(this.analyser)
    source.onended = () => {
      this.sources.delete(source)
      this.checkDrained()
    }
    const now = this.ctx.currentTime
    const start = this.nextStart > now ? this.nextStart : now + LEAD_SECONDS
    source.start(start)
    this.nextStart = start + buffer.duration
    this.sources.add(source)
  }

  /** Call once the server has sent everything; runs `done` when it has been heard. */
  whenDrained(done: () => void) {
    this.onDrained = done
    this.checkDrained()
  }

  /** Drop everything queued, immediately. */
  stop() {
    this.onDrained = null
    this.leftover = null
    this.nextStart = 0
    for (const source of this.sources) {
      source.onended = null
      source.stop()
    }
    this.sources.clear()
  }

  private checkDrained() {
    if (this.playing || !this.onDrained) return
    const done = this.onDrained
    this.onDrained = null
    done()
  }
}
