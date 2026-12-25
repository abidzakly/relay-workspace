import '@fontsource-variable/inter-tight';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
// Before any component import: its CSS must come first so the Tailwind layer order (base < components) holds in dev.
// In a build, Vite can emit a shared chunk's CSS ahead of it; index.html pins the layer order for that case.
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import './lib/floatingMenuScroll';
import { App } from './App';
import { registerServiceWorker } from './lib/push';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

registerServiceWorker();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
