/**
 * MapLibre 6 loads its web worker from a URL relative to its own module file.
 * Vite pre-bundles MapLibre into a different folder, so that relative URL breaks
 * and the map stays blank ("Worker failed to load"). Importing the worker with
 * `?url` makes Vite serve/emit the file and hands us its real address.
 *
 * We pass this exact module to <Map mapLib={maplibre}> so the map uses the
 * instance we configured (otherwise react-map-gl may load its own copy).
 */
import * as maplibre from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'

maplibre.setWorkerUrl(workerUrl)

export default maplibre
