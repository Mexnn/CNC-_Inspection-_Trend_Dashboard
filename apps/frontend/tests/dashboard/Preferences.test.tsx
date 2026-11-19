import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardPage } from '../../src/features/dashboard/DashboardPage';
import { DistributionPage } from '../../src/features/process-capability/DistributionPage';
import { allowedPage } from '../../src/app/App';
import { clearAllPreferences, clearPreferences, readPreference, validDate, writePreference } from '../../src/lib/ui-preferences';
function storage() {
 const values=new Map<string,string>();
 return {get length(){return values.size;},key:(i:number)=>[...values.keys()][i]??null,
  getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)};
}
afterEach(()=>vi.unstubAllGlobals());
const isText=(value:unknown)=>typeof value==='string'?value:null;
describe('session-scoped preferences',()=>{
 it('isolates accounts and clears signed-out user',()=>{
  const sessionStorage=storage();vi.stubGlobal('window',{sessionStorage});
  writePreference('user-1','menu','dashboard');writePreference('user-2','menu','distribution');
  clearPreferences('user-1');
  expect(readPreference('user-1','menu',isText,'live')).toBe('live');
  expect(readPreference('user-2','menu',isText,'live')).toBe('distribution');
  clearAllPreferences();expect(sessionStorage.length).toBe(0);
 });
 it('handles corrupt, invalid and unavailable storage',()=>{
  const sessionStorage=storage();vi.stubGlobal('window',{sessionStorage});
  sessionStorage.setItem('dashboard-ui:v1:a:menu','{');expect(readPreference('a','menu',isText,'live')).toBe('live');
  sessionStorage.setItem('dashboard-ui:v1:a:menu','42');expect(readPreference('a','menu',isText,'live')).toBe('live');
  vi.stubGlobal('window',{get sessionStorage(){throw new Error('blocked');}});
  expect(readPreference('a','menu',isText,'live')).toBe('live');
  expect(()=>{writePreference('a','menu','x');clearPreferences('a');clearAllPreferences();}).not.toThrow();
 });
 it('validates dates and blocks viewer admin routes',()=>{
  expect(validDate('2026-02-30')).toBe(false);expect(validDate('2024-02-29')).toBe(true);
  expect(allowedPage('users','viewer')).toBe('live');expect(allowedPage('import-history','viewer')).toBe('live');
  expect(allowedPage('system-errors','viewer')).toBe('live');expect(allowedPage('import-history','admin')).toBe('import-history');
  expect(allowedPage('import-detail','admin')).toBe('live');
 });
 it('keeps a new user behind the manual selection gate',()=>{
  vi.stubGlobal('window',{sessionStorage:storage()});
  const html=renderToStaticMarkup(<DashboardPage userId="new" onSessionExpired={()=>{}}/>);
  expect(html).toContain('กรุณาเลือกเงื่อนไขก่อนแสดงผล');expect(html).toContain('เลือกวันที่');
 });
 it('restores selected date only for the same user',()=>{
  const sessionStorage=storage();vi.stubGlobal('window',{sessionStorage});
  writePreference('user-1','detailed',{section:'center',period:'day',from:'2026-11-18',to:'2026-11-18',model:'M',point:'p'});
  expect(renderToStaticMarkup(<DashboardPage userId="user-1" onSessionExpired={()=>{}}/>)).toContain('18/11/2569');
  expect(renderToStaticMarkup(<DashboardPage userId="user-2" onSessionExpired={()=>{}}/>)).toContain('เลือกวันที่');
 });
 it('rejects invalid saved dates',()=>{
  const sessionStorage=storage();vi.stubGlobal('window',{sessionStorage});
  writePreference('a','detailed',{section:'center',period:'day',from:'2026-02-30',to:'2026-02-30',model:'M',point:'p'});
  const html=renderToStaticMarkup(<DashboardPage userId="a" onSessionExpired={()=>{}}/>);
  expect(html).toContain('เลือกวันที่');expect(html).toContain('กรุณาเลือกเงื่อนไขก่อนแสดงผล');
 });
 it('restores Process Capability section without caching inspection data',()=>{
  const sessionStorage=storage();vi.stubGlobal('window',{sessionStorage});
  writePreference('a','distribution',{section:'arm',model:'M',point:'p',axis:'x'});
  const html=renderToStaticMarkup(<DistributionPage userId="a" onSessionExpired={()=>{}}/>);
  expect(html).toContain('<option value="arm" selected="">ARM</option>');expect(html).not.toContain('Report ID:');
 });
});
