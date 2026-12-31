import { useEffect, useState } from 'react'

export default function App() {
  const [status, setStatus] = useState('checking…')

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setStatus(`${d.status} (TomTom key: ${d.tomtom_configured ? 'set' : 'missing'})`))
      .catch(() => setStatus('backend unreachable'))
  }, [])

  return (
    <main className="flex h-full items-center justify-center bg-slate-50 font-sans">
      <div className="rounded-xl bg-white p-8 shadow">
        <h1 className="text-xl font-semibold text-slate-800">Weather-Aware Truck Routing</h1>
        <p className="mt-2 text-slate-600">Backend: {status}</p>
      </div>
    </main>
  )
}
