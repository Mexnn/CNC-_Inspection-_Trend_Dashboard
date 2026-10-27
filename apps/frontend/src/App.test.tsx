import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { App } from './App';

it('renders the application title on the starting page', () => {
  expect(renderToStaticMarkup(<App />)).toContain('CNC Inspection Trend Dashboard');
});
