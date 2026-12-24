import { Mold } from './mold'

/** After this many steps the network has settled, and going on would only use power. */
const STEPS = 700
const STEP_MS = 34

onmessage = (e: MessageEvent<{ canvas: OffscreenCanvas; color: number[]; still: boolean }>) => {
  const { canvas, color, still } = e.data
  const ctx = canvas.getContext('2d')!
  const mold = new Mold(canvas.width, canvas.height, 30_000)
  const image = ctx.createImageData(canvas.width, canvas.height)
  for (let i = 0; i < image.data.length; i += 4) image.data.set(color, i)
  const draw = () => {
    mold.shade(image.data)
    ctx.putImageData(image, 0, 0)
  }
  let steps = 0
  for (; steps < (still ? 350 : 30); steps++) mold.step()
  draw()
  if (still) return close()
  const timer = setInterval(() => {
    mold.step()
    draw()
    if (++steps < STEPS) return
    clearInterval(timer)
    close()
  }, STEP_MS)
}
