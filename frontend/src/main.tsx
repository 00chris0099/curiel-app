import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { startMonitoring } from './utils/monitoring';
import './index.css';
import App from './App.tsx';

// Do not wait for every page asset to load before preparing the offline shell.
if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  const base = import.meta.env.BASE_URL;
  void navigator.serviceWorker.register(`${base}sw.js`, { scope: base, updateViaCache: 'none' }).catch(() => undefined);
}

window.addEventListener('load', () => {
  void startMonitoring()?.catch(() => undefined);
}, { once: true });

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error(
    'No se encontro el elemento #root en el DOM. Verifica index.html.'
  );
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
