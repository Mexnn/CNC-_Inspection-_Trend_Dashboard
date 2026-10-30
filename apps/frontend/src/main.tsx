import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installClientTelemetry } from './client-telemetry';
import '@fontsource-variable/noto-sans-thai';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');

installClientTelemetry();
createRoot(root).render(<StrictMode><App /></StrictMode>);
