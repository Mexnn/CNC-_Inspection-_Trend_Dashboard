// Sec506 standalone test entry, never imported by the application or runtime.
import {createRoot} from 'react-dom/client';
import {DashboardPage} from '../../src/features/dashboard/DashboardPage';
import '@fontsource-variable/noto-sans-thai';
const host=document.getElementById('fixture-root');
if(!host)throw Error('Missing fixture root');
createRoot(host).render(<><p id="fixture-banner">SYNTHETIC LOCAL TEST ONLY — NOT LIVE</p><DashboardPage showDemoFooter={false} onSessionExpired={()=>{document.body.dataset.sessionExpired='yes';}}/></>);
