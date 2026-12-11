// SPDX-License-Identifier: AGPL-3.0-or-later
import './zod-jitless.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './feed/boot.ts'; // start the Data Worker first
import { App } from './App.tsx';
import './index.css';
import { initialLang } from './i18n/lang.ts';

// Before anything paints: our CSS follows the theme, and the page says its language.
// (shell/theme.ts owns the key; it is read here without importing Vela.)
try {
  document.documentElement.dataset.theme = localStorage.getItem('ulgen:theme') === 'light' ? 'light' : 'dark';
} catch {
  document.documentElement.dataset.theme = 'dark';
}
document.documentElement.lang = initialLang();

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
