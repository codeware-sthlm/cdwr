import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { openStartHash, store } from '../../desk/src/desk/actions';
import { App } from '../../desk/src/desk/app';
import { issue, ticketDesk } from '../../desk/src/desk/view/fixtures';
import { payload, shared, tenant } from '../../desk/src/tenants/fixtures';

import '../../desk/src/fonts.css';
import './harness.css';

// The desk from fixture data, with no Linear or Supabase behind it: the filled desk with COD-3
// held by every part, so its pane is long, and enough tickets and sites for both lists to scroll
const state = ticketDesk();
state.data.buckets.set('unstarted', [
  ...(state.data.buckets.get('unstarted') ?? []),
  ...Array.from({ length: 60 }, (_, i) => issue(`COD-${100 + i}`))
]);
state.data.activity?.rows.push(
  ...Array.from({ length: 60 }, (_, i) => ({
    when: '2026-10-29 09:00',
    ticket: `COD-${100 + i}`,
    actor: 'agent',
    change: `change ${i}`
  }))
);
state.data.tenants = payload([
  tenant('acme'),
  ...Array.from({ length: 30 }, (_, i) => tenant(`site${i}`)),
  shared()
]);
Object.assign(store.state, state);

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from the page');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
);
openStartHash();
