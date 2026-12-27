import { createRoot } from 'react-dom/client';
import { initReactI18next } from 'react-i18next';
import { IconDefaults } from '@web/icons';
import { startI18n } from '../../src/i18n';
import { conditionalSlotCount } from '../../src/passkeyConditional';
import { installPasskeyDiag } from '../../src/passkeyDiag';
import { activePasskeyRequestCount } from '../../src/passkeyDoor';
import { App } from './App';
import './style.css';

installPasskeyDiag(async () => ({
  activeRequests: await activePasskeyRequestCount(),
  conditionalSlots: await conditionalSlotCount(),
}));

// Standalone popup windows (?window=1) fill their sized browser window instead
// of pinning to the toolbar popup's fixed 480px width.
if (new URLSearchParams(window.location.search).get('window') === '1') {
  document.documentElement.classList.add('pn-window');
}

// The popup follows the system's light or dark choice.
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const applyScheme = () => document.documentElement.classList.toggle('dark', dark.matches);
applyScheme();
dark.addEventListener('change', applyScheme);

void startI18n([initReactI18next]).then(() => {
  createRoot(document.getElementById('root')!).render(
    <IconDefaults>
      <App />
    </IconDefaults>,
  );
});
