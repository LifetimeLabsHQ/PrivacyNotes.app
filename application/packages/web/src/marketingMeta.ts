// Per-locale marketing head data for two consumers that must never disagree:
// seo.ts applies it in the browser, and marketing-shell.ts bakes it into one
// pre-rendered index.html per locale, the copy that scrapers and crawlers
// without JavaScript see. No DOM references: Node imports it. Copy lives here
// only; a title or description edit is a user-facing string change in every
// locale catalog in the same change, never English alone.

// Carries the .ts extension, unlike every other import under src/. This is
// the one src module that vite.config.ts pulls into its own graph (through
// marketing-shell.ts), and Vite's native config loader hands that graph to
// Node, which does not resolve an extensionless relative specifier. The app
// tsconfig sets `allowImportingTsExtensions` for this single import.
import { LOCALE_TO_SLUG } from './localeRoutes.ts';

export const ORIGIN = 'https://privacynotes.app';

export const HREFLANG: Record<string, string> = {
  en: 'en',
  de: 'de',
  fr: 'fr',
  it: 'it',
  es: 'es',
  nl: 'nl',
  pl: 'pl',
  'pt-PT': 'pt-PT',
  'pt-BR': 'pt-BR',
  ja: 'ja',
  ko: 'ko',
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
  ca: 'ca',
  cs: 'cs',
  sk: 'sk',
  tr: 'tr',
  sv: 'sv',
  ar: 'ar',
  uk: 'uk',
  ru: 'ru',
  th: 'th',
};

/**
 * Extra hreflang values a locale answers to. Generic `pt` resolves to European
 * Portuguese: bare-language readers matched neither pt-BR nor pt-PT (Angola,
 * Macau, ...) and follow the European norm. Agrees with preferredLocale() in
 * languages.tsx, which prefix-matches pt-AO and friends onto pt-PT.
 */
const HREFLANG_ALIASES: Record<string, string[]> = {
  'pt-PT': ['pt'],
  // Simplified Chinese answers to the generic script tag, Singapore/Malaysia,
  // and bare `zh`. Traditional Chinese answers to zh-Hant, Hong Kong and
  // Macau. Mirrors the fallbackLng map in i18n.ts.
  'zh-CN': ['zh-Hans', 'zh-SG', 'zh-MY', 'zh'],
  'zh-TW': ['zh-Hant', 'zh-HK', 'zh-MO'],
};

export const META: Record<string, { title: string; description: string }> = {
  en: {
    title: 'PrivacyNotes: Encrypted Notes, Tasks & Journal',
    description: 'A private workspace for notes, tasks and your journal. Encrypted on your device. Start free, import your notes, and pay once for Pro.',
  },
  de: {
    title: 'PrivacyNotes: Verschlüsselte Notizen, Aufgaben und Tagebuch',
    description: 'Ein privater Arbeitsbereich für Notizen, Aufgaben und dein Tagebuch. Verschlüsselt auf deinem Gerät. Starte kostenlos, importiere deine Notizen und zahle einmal für Pro.',
  },
  fr: {
    title: 'PrivacyNotes : notes, tâches et journal chiffrés',
    description: 'Un espace privé pour tes notes, tes tâches et ton journal. Chiffré sur ton appareil. Commence gratuitement, importe tes notes et paie une seule fois pour Pro.',
  },
  it: {
    title: 'PrivacyNotes: note, attività e diario cifrati',
    description: 'Uno spazio privato per note, attività e il tuo diario. Cifrato sul tuo dispositivo. Inizia gratis, importa le tue note e paga una volta sola per Pro.',
  },
  es: {
    title: 'PrivacyNotes: notas, tareas y diario cifrados',
    description: 'Un espacio privado para notas, tareas y tu diario. Cifrado en tu dispositivo. Empieza gratis, importa tus notas y paga una sola vez por Pro.',
  },
  nl: {
    title: 'PrivacyNotes: versleutelde notities, taken en dagboek',
    description: 'Een privéwerkplek voor notities, taken en je dagboek. Versleuteld op je apparaat. Begin gratis, importeer je notities en betaal één keer voor Pro.',
  },
  pl: {
    title: 'PrivacyNotes: zaszyfrowane notatki, zadania i dziennik',
    description: 'Prywatna przestrzeń na notatki, zadania i twój dziennik. Szyfrowana na twoim urządzeniu. Zacznij za darmo, zaimportuj notatki i zapłać raz za Pro.',
  },
  'pt-PT': {
    title: 'PrivacyNotes: notas, tarefas e diário encriptados',
    description: 'Um espaço privado para notas, tarefas e o teu diário. Encriptado no teu dispositivo. Começa grátis, importa as tuas notas e paga uma vez pelo Pro.',
  },
  'pt-BR': {
    title: 'PrivacyNotes: notas, tarefas e diário criptografados',
    description: 'Um espaço privado para notas, tarefas e seu diário. Criptografado no seu dispositivo. Comece grátis, importe suas notas e pague uma vez pelo Pro.',
  },
  ja: {
    title: 'PrivacyNotes: 暗号化されたノート、タスク、ジャーナル',
    description: 'ノート、タスク、ジャーナルのためのプライベートなワークスペース。デバイス上で暗号化されます。無料で始めて、ノートをインポートし、Proは一度の支払いで手に入ります。',
  },
  ko: {
    title: 'PrivacyNotes: 암호화된 노트, 할 일, 저널',
    description: '노트, 할 일, 저널을 위한 비공개 작업 공간이에요. 기기에서 암호화돼요. 무료로 시작하고, 노트를 가져오고, Pro는 한 번만 결제하세요.',
  },
  'zh-CN': {
    title: 'PrivacyNotes：加密笔记、任务与日记',
    description: '一个只属于你的私密空间，记笔记、管任务、写日记，在你的设备上加密。免费开始，导入你的笔记，Pro 只需付款一次。',
  },
  'zh-TW': {
    title: 'PrivacyNotes: 加密的筆記、任務與日誌',
    description: '專屬於你的筆記、任務與日誌空間，在你的裝置上加密。免費開始，匯入你的筆記，Pro 只需付款一次。',
  },
  ca: {
    title: 'PrivacyNotes: notes, tasques i diari xifrats',
    description: 'Un espai privat per a notes, tasques i el teu diari. Xifrat al teu dispositiu. Comença gratis, importa les teves notes i paga una sola vegada per Pro.',
  },
  cs: {
    title: 'PrivacyNotes: šifrované poznámky, úkoly a deník',
    description: 'Soukromý prostor pro poznámky, úkoly a tvůj deník. Šifrovaný na tvém zařízení. Začni zdarma, importuj své poznámky a za Pro zaplať jen jednou.',
  },
  sk: {
    title: 'PrivacyNotes: šifrované poznámky, úlohy a denník',
    description: 'Súkromný priestor pre poznámky, úlohy a tvoj denník. Šifrovaný na tvojom zariadení. Začni zadarmo, importuj svoje poznámky a za Pro zaplať iba raz.',
  },
  tr: {
    title: 'PrivacyNotes: Şifreli notlar, görevler ve günlük',
    description: 'Notlarınız, görevleriniz ve günlüğünüz için özel bir çalışma alanı. Cihazınızda şifrelenir. Ücretsiz başlayın, notlarınızı içe aktarın ve Pro için bir kez ödeyin.',
  },
  sv: {
    title: 'PrivacyNotes: krypterade anteckningar, uppgifter och dagbok',
    description: 'En privat arbetsyta för anteckningar, uppgifter och din dagbok. Krypterad på din enhet. Börja gratis, importera dina anteckningar och betala en gång för Pro.',
  },
  ar: {
    title: 'PrivacyNotes: ملاحظات ومهام ويوميات مشفّرة',
    description: 'مساحة عمل خاصة لملاحظاتك ومهامك ويومياتك. مشفّرة على جهازك. ابدأ مجانًا، واستورد ملاحظاتك، وادفع مرة واحدة مقابل Pro.',
  },
  uk: {
    title: 'PrivacyNotes: зашифровані нотатки, завдання й щоденник',
    description: 'Приватний робочий простір для нотаток, завдань і вашого щоденника. Зашифровано на вашому пристрої. Почніть безкоштовно, імпортуйте свої нотатки й заплатіть за Pro лише раз.',
  },
  ru: {
    title: 'PrivacyNotes: зашифрованные заметки, задачи и дневник',
    description: 'Личное рабочее пространство для заметок, задач и вашего дневника. Шифруется на вашем устройстве. Начните бесплатно, импортируйте свои заметки и заплатите за Pro один раз.',
  },
  th: {
    title: 'PrivacyNotes: โน้ต งาน และบันทึกประจำวันที่เข้ารหัส',
    description: 'พื้นที่ทำงานส่วนตัวสำหรับโน้ต งาน และบันทึกประจำวันของคุณ เข้ารหัสบนอุปกรณ์ของคุณ เริ่มใช้ฟรี นำเข้าโน้ตของคุณ และจ่ายครั้งเดียวสำหรับ Pro',
  },
};

/**
 * The indexable URL for a marketing locale. English has two live URLs, "/" and
 * "/en", with one page: the canonical is "/" (also the x-default), so /en
 * declares "/" and the hreflang cluster names one English entry. Brand marks
 * link /en because the apex would open the app (static-page-chrome.ts).
 */
export function marketingPath(locale: string): string {
  return locale === 'en' ? '/' : (LOCALE_TO_SLUG[locale] ?? '/');
}

/**
 * The full hreflang cluster, x-default first. One list so the runtime tags
 * and the pre-rendered ones can never drift apart.
 */
export function hreflangPairs(): { hreflang: string; path: string }[] {
  const out = [{ hreflang: 'x-default', path: '/' }];
  for (const loc of Object.keys(LOCALE_TO_SLUG)) {
    const hl = HREFLANG[loc];
    if (!hl) continue;
    const path = marketingPath(loc);
    out.push({ hreflang: hl, path });
    for (const alias of HREFLANG_ALIASES[loc] ?? []) out.push({ hreflang: alias, path });
  }
  return out;
}

/**
 * og:locale per locale. Open Graph wants language_TERRITORY and treats a bare
 * language code as malformed, so `de` has to become `de_DE`. The territory is a
 * format requirement, not a claim about where a reader is: hreflang above
 * targets regions, and stays language-only on purpose.
 */
const OG_LOCALE: Record<string, string> = {
  en: 'en_US',
  de: 'de_DE',
  fr: 'fr_FR',
  it: 'it_IT',
  es: 'es_ES',
  nl: 'nl_NL',
  pl: 'pl_PL',
  'pt-PT': 'pt_PT',
  'pt-BR': 'pt_BR',
  ja: 'ja_JP',
  ko: 'ko_KR',
  'zh-CN': 'zh_CN',
  'zh-TW': 'zh_TW',
  ca: 'ca_ES',
  cs: 'cs_CZ',
  sk: 'sk_SK',
  tr: 'tr_TR',
  sv: 'sv_SE',
  // Arabic has no territory to name: we ship a bare `ar` catalog and i18next
  // region-strips ar-SA, ar-AE and ar-EG onto it (i18n.ts fallbackLng). `ar_AR`
  // is the pan-Arab value Open Graph carries for this case and keeps that
  // decision; `ar_SA` would be the first place in the tree
  // to pick a country for Arabic.
  ar: 'ar_AR',
  uk: 'uk_UA',
  ru: 'ru_RU',
  th: 'th_TH',
};

export function ogLocale(locale: string): string {
  return OG_LOCALE[locale] ?? OG_LOCALE.en!;
}
