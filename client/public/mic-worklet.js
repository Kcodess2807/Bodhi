// Turns microphone audio into 16 kHz mono PCM-16 frames, off the main thread.
const OUT_RATE = 16000
const FRAME = 1024 // 64 ms

class MicProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / OUT_RATE
    this.sum = 0
    this.count = 0
    this.position = 0
    this.frame = new Int16Array(FRAME)
    this.filled = 0
    this.energy = 0
  }

  process(inputs) {
    const input = inputs[0][0]
    if (!input) return true
    for (const sample of input) {
      // Averaging each output step's inputs doubles as the low-pass filter.
      this.sum += sample
      this.count++
      this.position++
      if (this.position < this.ratio) continue
      this.position -= this.ratio
      const value = Math.max(-1, Math.min(1, this.sum / this.count))
      this.sum = this.count = 0
      this.energy += value * value
      this.frame[this.filled++] = value * 0x7fff
      if (this.filled === FRAME) {
        this.port.postMessage(
          { pcm: this.frame.buffer, level: Math.sqrt(this.energy / FRAME) },
          [this.frame.buffer]
        )
        this.frame = new Int16Array(FRAME)
        this.filled = this.energy = 0
      }
    }
    return true
  }
}

registerProcessor("mic", MicProcessor)
