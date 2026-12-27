import regular from './fonts/amiri-arabic-400-normal.woff2?url';
import bold from './fonts/amiri-arabic-700-normal.woff2?url';

// In WebKitGTK a final vowel mark can lift a whole word in Noto
// and Vazirmatn. Override only the built-in Arabic ranges, leaving named
// fonts, code and other scripts on their own stacks.
const style = document.createElement('style');
const faces = { Sans: 145, Serif: 135, Mono: 145, UI: 120 };
style.textContent = Object.entries(faces).flatMap(([family, scale]) =>
  [regular, bold].map((url, index) => `
    @font-face {
      font-family: 'PN Arabic ${family}';
      font-weight: ${index ? 700 : 400};
      font-display: swap;
      src: url("${url}") format('woff2');
      unicode-range: U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF;
      size-adjust: ${scale}%;
    }`),
).join('\n') + `
  .pn-note-title,
  :is(.pn-row, .pn-card) :is([data-slot="title"], [data-slot="preview"]) {
    font-family: 'PN Arabic UI', var(--font-sans);
  }`;
document.head.append(style);
