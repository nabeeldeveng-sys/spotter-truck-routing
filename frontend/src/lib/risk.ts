import type { RiskLabel } from '../types'

export type RGB = [number, number, number]

export const RISK_LEVELS: RiskLabel[] = ['Low', 'Moderate', 'High', 'Severe', 'No Travel']

export const RISK_RGB: Record<RiskLabel, RGB> = {
  Low: [34, 197, 94],
  Moderate: [234, 179, 8],
  High: [249, 115, 22],
  Severe: [220, 38, 38],
  'No Travel': [126, 34, 206],
}

export const riskCss = (level: RiskLabel) => `rgb(${RISK_RGB[level].join(',')})`

// Heatmap opacity per index (0 = Low … 4 = No Travel): calm areas stay faint so
// the basemap is readable, dangerous areas stand out.
const ALPHA = [0.12, 0.42, 0.55, 0.65, 0.75]

/**
 * 256-entry RGBA lookup for a 0–4 risk index encoded as a byte (index = byte * 4/255).
 * Colors blend smoothly between the level colors.
 */
export function buildRiskLut(): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 4)
  const colors = RISK_LEVELS.map((l) => RISK_RGB[l])
  for (let b = 0; b < 256; b++) {
    const index = (b * 4) / 255
    const i = Math.min(3, Math.floor(index))
    const t = index - i
    for (let c = 0; c < 3; c++) lut[b * 4 + c] = colors[i][c] + (colors[i + 1][c] - colors[i][c]) * t
    lut[b * 4 + 3] = 255 * (ALPHA[i] + (ALPHA[i + 1] - ALPHA[i]) * t)
  }
  return lut
}
