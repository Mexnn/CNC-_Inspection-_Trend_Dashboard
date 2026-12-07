import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { installClientTelemetry } from './lib/client-telemetry';
import { installScrollbarActivity } from './lib/scrollbar-activity';
import '@fontsource-variable/noto-sans-thai';
import './styles/index.css';
import './styles/scrollbars.css';

installClientTelemetry();
installScrollbarActivity();

const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');
createRoot(root).render(<StrictMode><App /></StrictMode>);
