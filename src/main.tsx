import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './ui/App.tsx';
import { createDesktopBridge } from './desktop.ts';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('The application root is missing.');

createRoot(rootElement).render(
  <StrictMode>
    <App bridge={createDesktopBridge()} />
  </StrictMode>,
);
