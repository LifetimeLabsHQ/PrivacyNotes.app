import { createContext } from 'react';
import type { SettingBinding } from './userSettings';

// Standalone readers outside a note do not offer preference changes.
export const ShowLinksContext = createContext<SettingBinding<'showLinks'> | null>(null);
