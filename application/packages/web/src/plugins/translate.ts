import { checkKeptPlugins, readPluginFile } from './pluginManager';
import { pluginState, type PluginKey } from './pluginState';
import { PLUGIN_FILES } from './files';
import { pluginEntry, TRANSLATE_MODEL, TRANSLATE_MODELS, type PluginFile } from './registry';
import { assemble, fromHtml, fromPlain, planTranslation, plainWords, type Plan } from './translateMarkdown';
import { endPluginWorker, loadInWorker, runInWorker, unloadInWorker, workerHas } from './workerHost';

/**
 * Translate notes on the main thread: the text's language (eld, in the worker),
 * a pair's files handed to the worker, a note's Markdown through the engine line
 * by line. The translation stays in memory until saved as a new note (D15, D16).
 */

/** Every language the engine reads and writes, as Firefox model codes: English is the bridge. */
export const TRANSLATE_LANGUAGES: readonly string[] = ['en', ...TRANSLATE_MODELS];

/** The languages switched on on this device, English aside. One whose switch is off is not used. */
export async function languagesOnDevice(isPro: boolean): Promise<string[]> {
  await checkKeptPlugins(
    TRANSLATE_MODELS.map((m) => `translate.${m}` as PluginKey),
    isPro,
  );
  return TRANSLATE_MODELS.filter((m) => pluginState(`translate.${m}`).status === 'on');
}

/** The model code for an app locale ("pt-BR" is "pt"), or null for one with no model. */
export function modelOfLocale(locale: string): string | null {
  if (locale === 'en') return 'en';
  const mapped = TRANSLATE_MODEL[locale as keyof typeof TRANSLATE_MODEL];
  if (mapped) return mapped;
  return TRANSLATE_MODELS.includes(locale) ? locale : null;
}

const ZH_HANS_CHARS = /[这为国发时经会说对们个动体来学与开关实进还从无见长问电书车东门马鸟鱼风龙气华汉样让给结线话语认识记读写买]/g;
const ZH_HANT_CHARS = /[這為國發時經會說對們個動體來學與開關實進還從無見長問電書車東門馬鳥魚風龍氣華漢樣讓給結線話語認識記讀寫買]/g;

function detectChineseScript(sample: string, preferHant: boolean): 'zh-Hans' | 'zh-Hant' {
  const hans = sample.match(ZH_HANS_CHARS)?.length ?? 0;
  const hant = sample.match(ZH_HANT_CHARS)?.length ?? 0;
  return hant > hans || (hant === hans && preferHant) ? 'zh-Hant' : 'zh-Hans';
}

/** The model code for a language eld names: "no" is "nb", and "zh" splits Simplified vs Traditional from the text. */
export function modelOfDetected(code: string, sample = '', preferHant = false): string | null {
  const m = code === 'no' ? 'nb' : code === 'zh' ? detectChineseScript(sample, preferHant) : code;
  return TRANSLATE_LANGUAGES.includes(m) ? m : null;
}

const DIRECTIONS = PLUGIN_FILES.translate.directions as Record<string, readonly PluginFile[] | undefined>;

/** The files a pair needs: the engine, and each direction it runs, through English when neither side is English. */
function pairFiles(from: string, to: string): PluginFile[] {
  const dirs = from === 'en' || to === 'en' ? [`${from}-${to}`] : [`${from}-en`, `en-${to}`];
  const all = new Map<string, PluginFile>();
  for (const f of [...pluginEntry('translate').files, ...dirs.flatMap((d) => DIRECTIONS[d] ?? [])]) all.set(f.path, f);
  return [...all.values()];
}

let loadedPair: string | null = null;

/** Loads one pair into the worker; the pair loaded before leaves first, with its memory. */
async function ensurePair(from: string, to: string, signal: AbortSignal): Promise<string> {
  const id = `translate:${from}>${to}`;
  if (workerHas(id)) return id;
  if (loadedPair && workerHas(loadedPair)) await unloadInWorker(loadedPair);
  const files: Record<string, ArrayBuffer> = {};
  for (const f of pairFiles(from, to)) {
    signal.throwIfAborted();
    files[f.path] = await readPluginFile(f, signal);
  }
  await loadInWorker(id, files);
  loadedPair = id;
  return id;
}

/** The language of a note's Markdown as eld reads it ("de", "zh"), "" when it cannot tell, or null when the note has no words to translate. */
export async function detectLanguage(md: string, signal?: AbortSignal): Promise<string | null> {
  const words = plainWords(planTranslation(md));
  if (!words.trim()) return null;
  signal?.throwIfAborted();
  const stop = () => endPluginWorker('translate');
  signal?.addEventListener('abort', stop, { once: true });
  try {
    if (!workerHas('langid')) await loadInWorker('langid', {});
    signal?.throwIfAborted();
    return String(await runInWorker('langid', words));
  } finally {
    signal?.removeEventListener('abort', stop);
    if (!signal?.aborted) stop();
  }
}

/** Lines per call: a call cannot stop halfway, so a long note goes in steps that Cancel can end between. */
const STEP = 12;

/** A translation, and how many lines of it kept their own words because the engine gave back none. */
export type Translation = { markdown: string; untranslated: number };

/** Whether an answer holds a word outside its tags and parts: an empty one would drop the line's text. */
const hasWords = (answer: string | undefined) => !!answer && /(?:^|>)[^<]*[\p{L}\p{N}]/u.test(answer.replace(/⟦\s*\d+\s*⟧/g, ''));

/**
 * A note's Markdown in another language. `progress` gets the units done and
 * the total. A unit whose HTML answer is refused, empty or broken goes again
 * as plain text, and one with no words in that answer either keeps its own
 * text (translateMarkdown.ts).
 */
export async function translateMarkdown(md: string, from: string, to: string, signal: AbortSignal, progress: (done: number, total: number) => void): Promise<Translation> {
  const plan: Plan = planTranslation(md);
  const total = plan.units.length;
  if (!total) return { markdown: md, untranslated: 0 };
  const id = await ensurePair(from, to, signal);
  const call = async (texts: string[], html: boolean) => (await runInWorker(id, { from, to, texts, html })) as string[];
  const done: string[] = [];
  const kept = new Set<number>();
  progress(0, total);
  for (let at = 0; at < total; at += STEP) {
    signal.throwIfAborted();
    const units = plan.units.slice(at, at + STEP);
    // The engine's HTML reader can refuse a line and fail the whole call: then
    // every line of the step goes as plain text.
    let first: string[] = [];
    try {
      first = await call(units.map((u) => u.html), true);
    } catch (err) {
      if (signal.aborted || !workerHas(id)) throw err;
    }
    const lines = units.map((u, i) => (hasWords(first[i]) ? fromHtml(u, first[i]!) : null));
    const again = lines.flatMap((l, i) => (l === null ? [i] : []));
    if (again.length) {
      const plain = await call(again.map((i) => units[i]!.plain), false);
      again.forEach((i, k) => {
        if (hasWords(plain[k])) lines[i] = fromPlain(units[i]!, plain[k]!);
        else {
          lines[i] = units[i]!.source;
          kept.add(at + i);
        }
      });
    }
    done.push(...(lines as string[]));
    progress(done.length, total);
  }
  const untranslated = plan.lines.filter((pieces) => pieces.some((p) => typeof p === 'number' && kept.has(p))).length;
  return { markdown: assemble(plan, done), untranslated };
}
