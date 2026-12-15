// Clés de traduction typées : t('settings.title') est vérifié par tsc.
import 'i18next';
import type { fr } from './i18n/resources';

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof fr };
    returnNull: false;
  }
}
