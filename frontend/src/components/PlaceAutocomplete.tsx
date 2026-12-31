import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { searchPlaces } from '../api'
import type { Place } from '../types'

interface Props {
  label: string
  placeholder: string
  value: Place | null
  onChange: (place: Place | null) => void
  picking: boolean
  onPickOnMap: () => void
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return debounced
}

export default function PlaceAutocomplete({ label, placeholder, value, onChange, picking, onPickOnMap }: Props) {
  const id = useId()
  const [text, setText] = useState(value?.label ?? '')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const query = useDebounced(text.trim(), 250)

  // Show the new label when the parent sets a place (e.g. the swap button).
  // A null value means "user is typing", so the text is left alone.
  useEffect(() => {
    if (value) setText(value.label)
  }, [value])

  const searching = open && query.length >= 3 && query !== value?.label
  const { data: results = [], isFetching, error } = useQuery({
    queryKey: ['geocode', query],
    queryFn: ({ signal }) => searchPlaces(query, signal),
    enabled: searching,
    staleTime: 60 * 60 * 1000,
  })

  const choose = (place: Place) => {
    onChange(place)
    setText(place.label)
    setOpen(false)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || results.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => (a + 1) % results.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => (a - 1 + results.length) % results.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(results[active])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-600">
        {label}
      </label>
      <div className="relative">
      <input
        id={id}
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={`${id}-list`}
        autoComplete="off"
        className="w-full rounded-md border border-slate-300 py-2 pr-10 pl-3 text-sm shadow-sm focus:border-sky-500 focus:ring-2 focus:ring-sky-200 focus:outline-none"
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
          setActive(0)
          if (value) onChange(null) // typing invalidates the previous pick
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
      />
      <button
        type="button"
        onClick={onPickOnMap}
        aria-pressed={picking}
        title={picking ? 'Cancel picking on the map' : `Pick ${label.toLowerCase()} on the map`}
        className={`absolute inset-y-1 right-1 rounded px-2 text-sm ${picking ? 'bg-sky-600 text-white' : 'text-slate-500 hover:bg-slate-100'}`}
      >
        📍
      </button>
      </div>
      {searching && (
        <ul
          id={`${id}-list`}
          role="listbox"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-slate-200 bg-white text-sm shadow-lg"
        >
          {error && <li className="px-3 py-2 text-red-600">{(error as Error).message}</li>}
          {!error && results.length === 0 && (
            <li className="px-3 py-2 text-slate-500">{isFetching ? 'Searching…' : 'No matches'}</li>
          )}
          {results.map((place, i) => (
            <li
              key={`${place.lat},${place.lon},${i}`}
              role="option"
              aria-selected={i === active}
              className={`cursor-pointer px-3 py-2 ${i === active ? 'bg-sky-50 text-sky-900' : 'text-slate-700'}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(place)}
            >
              {place.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
