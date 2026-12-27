/** The theme code of each hand-tuned built-in palette, by mode and id: six
 * colors plus overrides where index.css differs. A palette change there fails
 * a test until its code here follows. Import-free:
 * themes-page.ts loads this file on its own.
 */
export const BUILTIN_THEME_CODES: Record<'light' | 'dark', Record<string, string>> = {
  light: {
    'default': 'pn1:Alps Day:FFFFFF,F1F6FE,D4DFEF,101B2D,54637A,2858D9:list=F8FAFE,well=E4EDFC,soft=36445B,hover=1849BE,fillhover=1849BE',
    'warm-cream': 'pn1:Cream:F0EBDE,E1D8C4,CBC1A8,2D2416,645944,1840B1:list=E4DCCA,well=DCD3BF,soft=574B38,hover=1E3A8A,fillhover=1E3A8A,danger=B80007',
    'slate': 'pn1:Slate:F0F2F5,DDE1E8,C0C6D1,121524,595E71,4338CA:list=E9ECF1,well=E2E6ED,soft=3D4356,hover=3730A3,fillhover=3730A3',
    'sage': 'pn1:Sage:F6F8F3,E1E7DE,CCD6C7,17201A,55665A,2B6A4D:list=EBF0E8,well=E4EAE0,soft=38463B,hover=1F533B,fillhover=1F533B',
  },
  dark: {
    'default': 'pn1:Alps Night:23211E,171514,403C37,E4E0D9,ABA69E,96B7FF:well=121110,soft=C9C4BC,hover=B3CCFF,fill=2858D9,fillhover=1849BE',
    'soft-dark': 'pn1:Soft:282D36,1C1F26,363C48,CDD3DE,929AAA,89B7E6:well=181B21,soft=A6AEBD,hover=9EC4EB,fill=3D78B4',
    'navy-depths': 'pn1:Navy:161F35,0D1321,1E2A45,D4DAE7,8892A8,83A4F8:list=121A2E,well=0A0F1B,soft=AEB7C9,hover=99B4F9,fill=446FDD',
    'oled': 'pn1:OLED:000000,000000,262626,E8E8E8,8F8F8F,4A90D9:well=161616,soft=BDBDBD,hover=74AAE2',
  },
};

/** Keep searches from existing users working after the defaults change names. */
export const FORMER_DEFAULT_NAMES = { light: 'Alpine', dark: 'Dusk' } as const;
