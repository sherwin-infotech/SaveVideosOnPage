import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/index.css';
import { App } from '@/app/App';
import { createAppServices } from '@/app/services';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root is missing from index.html.');
}

const services = createAppServices();

// Disposal is a page-lifetime concern, not a React effect: StrictMode remounts
// effects in development, and disposing here would permanently break object URLs.
window.addEventListener(
  'pagehide',
  () => {
    void services.dispose();
  },
  { once: true },
);

createRoot(container).render(
  <StrictMode>
    <App services={services} />
  </StrictMode>,
);
