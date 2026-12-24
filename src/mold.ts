/**
 * A small simulation of the slime mold the app is named after. Each particle leaves a
 * trail and turns to where the trails ahead are strongest, which is enough for a network
 * to grow by itself. After Jeff Jones, "Characteristics of pattern formation" (2010).
 */
export class Mold {
  private x: Float32Array
  private y: Float32Array
  private a: Float32Array
  private next: Float32Array
  trail: Float32Array

  readonly width: number
  readonly height: number
  private particles: number
  private random: () => number

  constructor(width: number, height: number, particles: number, random: () => number = Math.random) {
    this.width = width
    this.height = height
    this.particles = particles
    this.random = random
    this.x = new Float32Array(particles)
    this.y = new Float32Array(particles)
    this.a = new Float32Array(particles)
    this.trail = new Float32Array(width * height)
    this.next = new Float32Array(width * height)
    for (let i = 0; i < particles; i++) {
      const r = Math.sqrt(random()) * 0.49
      const at = random() * Math.PI * 2
      this.x[i] = (0.5 + Math.cos(at) * r) * (width - 4) + 2
      this.y[i] = (0.5 + Math.sin(at) * r) * (height - 4) + 2
      this.a[i] = random() * Math.PI * 2
    }
  }

  private sense(x: number, y: number, angle: number): number {
    const sx = (x + Math.cos(angle) * 18) | 0
    const sy = (y + Math.sin(angle) * 18) | 0
    return sx < 1 || sy < 1 || sx >= this.width - 1 || sy >= this.height - 1 ? -1 : this.trail[sy * this.width + sx]
  }

  step(): void {
    const { x, y, a, trail, next, width, height, random } = this
    for (let i = 0; i < this.particles; i++) {
      const ahead = this.sense(x[i], y[i], a[i])
      const left = this.sense(x[i], y[i], a[i] - 0.6)
      const right = this.sense(x[i], y[i], a[i] + 0.6)
      if (ahead < left && ahead < right) a[i] += random() < 0.5 ? 0.6 : -0.6
      else if (left > right && left > ahead) a[i] -= 0.6
      else if (right > ahead) a[i] += 0.6
      const nx = x[i] + Math.cos(a[i])
      const ny = y[i] + Math.sin(a[i])
      if (nx < 1 || ny < 1 || nx >= width - 1 || ny >= height - 1) a[i] = random() * Math.PI * 2
      else {
        x[i] = nx
        y[i] = ny
        trail[(ny | 0) * width + (nx | 0)] += 5
      }
    }
    for (let row = 1; row < height - 1; row++) {
      for (let i = row * width + 1, end = i + width - 2; i < end; i++) {
        next[i] =
          ((trail[i - width - 1] + trail[i - width] + trail[i - width + 1] + trail[i - 1] + trail[i] + trail[i + 1] + trail[i + width - 1] + trail[i + width] + trail[i + width + 1]) / 9) * 0.85
      }
    }
    this.trail = next
    this.next = trail
  }

  /** Write how strong each trail is into the alpha channel of RGBA pixels. */
  shade(pixels: Uint8ClampedArray): void {
    for (let i = 0, p = 3; i < this.trail.length; i++, p += 4) pixels[p] = this.trail[i] * 6.2
  }
}
