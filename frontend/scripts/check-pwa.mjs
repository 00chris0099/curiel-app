import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const worker = await readFile(path.join(dist, 'sw.js'), 'utf8');
const precache = [...worker.matchAll(/\burl:\s*["']([^"']+)["']\s*,\s*revision:/g)].map(([, url]) => url);
if (!precache.includes('index.html') || !precache.some((url) => url.startsWith('assets/InspectionExecution-'))) {
    throw new Error('La precarga debe incluir la aplicación y la ejecución de inspecciones');
}
if (precache.some((url) => /ReportPreview-|pdf\.worker-|telemetry-/.test(url))) {
    throw new Error('La precarga incluye recursos que deben abrirse bajo demanda');
}
const total = (await Promise.all(precache.map(async (url) => (await stat(path.join(dist, url))).size)))
    .reduce((sum, bytes) => sum + bytes, 0);
if (total > 1536 * 1024) throw new Error(`La precarga supera 1.5 MiB (${total} bytes)`);
console.log(`PWA: ${precache.length} recursos, ${(total / 1024).toFixed(1)} KiB para trabajar sin conexión`);
