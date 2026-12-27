import i18n from '../i18n';
import vimEn from '../locales/en/vim.json';

/** Registers the lazy `vim` i18n catalog when the vim chunk loads so
 *  chunk-only vim messages never sit on the eager boot path. */
if (!i18n.hasResourceBundle('en', 'vim')) {
  i18n.addResourceBundle('en', 'vim', vimEn, true, true);
}

export default i18n;
