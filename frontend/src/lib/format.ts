export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

const timeFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
})

const timeZoneFormat = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })

/** "Tue 2:30 PM" in the viewer's time zone. */
export function formatTime(value: string | Date): string {
  return timeFormat.format(typeof value === 'string' ? new Date(value) : value)
}

/** e.g. "PST": shown once so local times are unambiguous. */
export const localTimeZone =
  timeZoneFormat.formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? ''

/** "18/29": sustained wind / gusts in mph. */
export function formatWind(windMph: number, gustMph: number | null): string {
  return `${Math.round(windMph)}/${gustMph == null ? '–' : Math.round(gustMph)}`
}

export function formatMiles(miles: number): string {
  return `${Math.round(miles).toLocaleString()} mi`
}

/** Value for <input type="datetime-local"> from a Date, in local time. */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
