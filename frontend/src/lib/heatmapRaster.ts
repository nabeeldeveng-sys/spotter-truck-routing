/**
 * Draws the heatmap for any slider time. Between two forecast hours each cell's
 * risk value is interpolated, then coloured, so playback flows smoothly with
 * no opacity pulse. One pixel per cell (≤ 220 cells), upscaled with smoothing.
 */
import type { HeatmapChannel, HeatmapResponse } from '../types'
import { buildRiskLut } from './risk'

export type Metric = 'risk' | 'wind' | 'rain' | 'snow'

export const METRIC_LABELS: Record<Metric, string> = {
  risk: 'Overall risk',
  wind: 'Wind',
  rain: 'Rain',
  snow: 'Snow',
}

const UPSCALE = 4 // output pixels per cell side
const LUT = buildRiskLut()

export interface DecodedHeatmap {
  raw: HeatmapResponse
  nCells: number
  frameTimes: number[] // ms timestamps
  channels: Record<HeatmapChannel, Uint8Array>
  /** cell index for each (row, col) grid slot, or -1 outside the corridor */
  cellAt: Int32Array
}

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function decodeHeatmap(raw: HeatmapResponse): DecodedHeatmap {
  const channels = Object.fromEntries(
    Object.entries(raw.data).map(([name, b64]) => [name, decodeBase64(b64)]),
  ) as Record<HeatmapChannel, Uint8Array>
  const cellAt = new Int32Array(raw.rows * raw.cols).fill(-1)
  raw.cells.forEach((gridIndex, i) => (cellAt[gridIndex] = i))
  return { raw, nCells: raw.cells.length, frameTimes: raw.frames.map((f) => Date.parse(f)), channels, cellAt }
}

/** Risk index byte (0–255 ↔ 0–4) per cell and frame; overall risk is the worst hazard. */
function indexBytes(h: DecodedHeatmap, metric: Metric): Uint8Array {
  const { wind_index, rain_index, snow_index } = h.channels
  if (metric === 'wind') return wind_index
  if (metric === 'rain') return rain_index
  if (metric === 'snow') return snow_index
  return wind_index.map((w, i) => Math.max(w, rain_index[i], snow_index[i]))
}

export class HeatmapPainter {
  private readonly h: DecodedHeatmap
  private readonly bytes: Uint8Array
  private readonly small: HTMLCanvasElement
  private readonly image: ImageData
  // deck.gl uploads a new texture when the image reference changes, so frames
  // alternate between two canvases.
  private readonly outputs: HTMLCanvasElement[]
  private flip = 0
  private lastHour = NaN

  constructor(h: DecodedHeatmap, metric: Metric) {
    this.h = h
    const { rows, cols } = h.raw
    this.bytes = indexBytes(h, metric)
    this.small = Object.assign(document.createElement('canvas'), { width: cols, height: rows })
    this.image = new ImageData(cols, rows)
    this.outputs = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: cols * UPSCALE, height: rows * UPSCALE }))
  }

  frame(hour: number): HTMLCanvasElement {
    const current = this.outputs[this.flip]
    if (hour === this.lastHour) return current
    this.lastHour = hour

    const { rows, cols, cells } = this.h.raw
    const last = this.h.frameTimes.length - 1
    const base = Math.min(Math.floor(hour), last)
    const next = Math.min(base + 1, last)
    const t = hour - base
    const px = this.image.data
    cells.forEach((gridIndex, i) => {
      const a = this.bytes[base * this.h.nCells + i]
      const b = this.bytes[next * this.h.nCells + i]
      const lut = Math.round(a + (b - a) * t) * 4
      const y = rows - 1 - Math.floor(gridIndex / cols) // image y=0 is north; grid row 0 is south
      const p = (y * cols + (gridIndex % cols)) * 4
      px[p] = LUT[lut]
      px[p + 1] = LUT[lut + 1]
      px[p + 2] = LUT[lut + 2]
      px[p + 3] = LUT[lut + 3]
    })
    this.small.getContext('2d')!.putImageData(this.image, 0, 0)

    this.flip = 1 - this.flip
    const out = this.outputs[this.flip]
    const ctx = out.getContext('2d')!
    ctx.clearRect(0, 0, out.width, out.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(this.small, 0, 0, out.width, out.height)
    return out
  }
}

interface CellWeather {
  gust: number
  rain: number
  snow: number
}

/** Raw weather under a picked heatmap pixel, for the hover tooltip. */
export function weatherAtPixel(h: DecodedHeatmap, frame: number, pixel: [number, number]): CellWeather | null {
  const col = Math.floor(pixel[0] / UPSCALE)
  const row = h.raw.rows - 1 - Math.floor(pixel[1] / UPSCALE)
  if (col < 0 || col >= h.raw.cols || row < 0 || row >= h.raw.rows) return null
  const cell = h.cellAt[row * h.raw.cols + col]
  if (cell < 0) return null
  const offset = frame * h.nCells + cell
  const { scales } = h.raw
  return {
    gust: h.channels.gust[offset] * scales.gust,
    rain: h.channels.rain[offset] * scales.rain,
    snow: h.channels.snow[offset] * scales.snow,
  }
}
