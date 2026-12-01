import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { startMonitoring } from './utils/monitoring';
import './index.css';
import App from './App.tsx';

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
