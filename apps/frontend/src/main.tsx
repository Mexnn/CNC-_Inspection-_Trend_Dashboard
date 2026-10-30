import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { installClientTelemetry } from './lib/client-telemetry';
import '@fontsource-variable/noto-sans-thai';
import './styles/index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');

installClientTelemetry();
createRoot(root).render(<StrictMode><App /></StrictMode>);
