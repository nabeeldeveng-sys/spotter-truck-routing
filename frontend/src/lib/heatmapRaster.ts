/**
 * Turns the heatmap payload into one small image per forecast hour.
 *
 * All 49 frames are drawn once, up front, so moving the slider only swaps which
 * image the map shows: no network, no recomputation, no React work beyond
 * changing one layer prop. Each grid cell is one pixel; the image is then
 * upscaled with smoothing and the GPU's linear filtering blends cells into a
 * smooth field. Cells outside the route corridor stay transparent.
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

const UPSCALE = 4 // source pixels per cell in the smoothed image

export interface DecodedHeatmap {
  raw: HeatmapResponse
  nCells: number
  frameTimes: number[] // ms timestamps
  channels: Record<HeatmapChannel, Uint8Array>
  /** cell index in `cells` for each (row, col), or -1 outside the corridor */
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
  return {
    raw,
    nCells: raw.cells.length,
    frameTimes: raw.frames.map((f) => Date.parse(f)),
    channels,
    cellAt,
  }
}

/** Risk index byte (0–255 ↔ 0–4) for one cell in one frame. */
function indexByte(h: DecodedHeatmap, metric: Metric, offset: number): number {
  const { wind_index, rain_index, snow_index } = h.channels
  switch (metric) {
    case 'wind':
      return wind_index[offset]
    case 'rain':
      return rain_index[offset]
    case 'snow':
      return snow_index[offset]
    default:
      // Overall risk is the worst hazard, same as the checkpoint rule.
      return Math.max(wind_index[offset], rain_index[offset], snow_index[offset])
  }
}

const LUT = buildRiskLut()

export function rasterize(h: DecodedHeatmap, metric: Metric): HTMLCanvasElement[] {
  const { rows, cols, cells } = h.raw
  const small = document.createElement('canvas')
  small.width = cols
  small.height = rows
  const smallCtx = small.getContext('2d')!

  return h.frameTimes.map((_, frame) => {
    const image = smallCtx.createImageData(cols, rows)
    const px = image.data
    const base = frame * h.nCells
    cells.forEach((gridIndex, i) => {
      const row = Math.floor(gridIndex / cols)
      const col = gridIndex % cols
      const y = rows - 1 - row // image y=0 is north; grid row 0 is south
      const p = (y * cols + col) * 4
      const lut = indexByte(h, metric, base + i) * 4
      px[p] = LUT[lut]
      px[p + 1] = LUT[lut + 1]
      px[p + 2] = LUT[lut + 2]
      px[p + 3] = LUT[lut + 3]
    })
    smallCtx.putImageData(image, 0, 0)

    const out = document.createElement('canvas')
    out.width = cols * UPSCALE
    out.height = rows * UPSCALE
    const ctx = out.getContext('2d')!
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(small, 0, 0, out.width, out.height)
    return out
  })
}

export interface CellWeather {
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
