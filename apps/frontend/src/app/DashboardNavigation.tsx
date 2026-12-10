import { pageLabels } from '../lib/page-labels';
import { ChevronDown, LayoutDashboard } from 'lucide-react';

type DashboardPage = 'live' | 'dashboard' | 'distribution';

export function DashboardNavigation({ page, open, onToggle, onNavigate }: {
  page: string; open: boolean; onToggle: () => void; onNavigate: (page: DashboardPage) => void;
}) {
  return <div className="dashboard-nav-group">
    <button type="button" className="dashboard-nav-toggle" aria-expanded={open} aria-controls="dashboard-navigation" onClick={onToggle}>
      <LayoutDashboard size={18} aria-hidden="true" />ภาพรวมการตรวจ<ChevronDown className={open ? 'dashboard-nav-chevron open' : 'dashboard-nav-chevron'} size={16} aria-hidden="true" />
    </button>
    <div id="dashboard-navigation" className="dashboard-nav-children" hidden={!open}>
      {open && <>
        <button type="button" className={page==='live'?'nav-current':''} aria-current={page==='live'?'page':undefined} onClick={()=>onNavigate('live')}>{pageLabels.live}</button>
        <button type="button" className={page==='dashboard'?'nav-current':''} aria-current={page==='dashboard'?'page':undefined} onClick={()=>onNavigate('dashboard')}>{pageLabels.dashboard}</button>
        <button type="button" className={page==='distribution'?'nav-current':''} aria-current={page==='distribution'?'page':undefined} onClick={()=>onNavigate('distribution')}>{pageLabels.distribution}</button>
      </>}
    </div>
  </div>;
}
