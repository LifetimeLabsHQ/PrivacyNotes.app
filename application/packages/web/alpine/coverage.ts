import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { helpPath, LOCALE_TO_SLUG } from '../src/localeRoutes.ts';
import { ORIGIN } from '../src/marketingMeta.ts';
import { DEFENSE_SPOTLIGHTS, readFeatures, THREAT_MODELS } from './inventory.ts';

const require = createRequire(import.meta.url);
let jsdom: { fragment(html: string): DocumentFragment } | undefined;
const parseFragment = (html: string): DocumentFragment =>
  (jsdom ??= require('jsdom').JSDOM).fragment(html);

let cachedInventory: {
  expected: Map<string, ReturnType<typeof readFeatures>[number]>;
  rowIdsSorted: string[];
  homeIdsSorted: string[];
  orderedIds: string[];
} | undefined;

function getInventory() {
  if (!cachedInventory) {
    const rows = readFeatures();
    const groups = [...new Set(rows.map(row => row.group))];
    cachedInventory = {
      expected: new Map(rows.map(row => [row.id, row])),
      rowIdsSorted: rows.map(row => row.id).sort(),
      homeIdsSorted: rows.filter(row => row.home).map(row => row.id).sort(),
      orderedIds: groups.flatMap(group => rows.filter(row => row.group === group).map(row => row.id)),
    };
  }
  return cachedInventory;
}

// Check the finished HTML, including the template slots, before it leaves the build.
export function checkFeaturePages(
  home: string,
  directory: string,
  locale = 'en',
  parsed?: { home?: ParentNode; directory?: ParentNode },
) {
  const slug = LOCALE_TO_SLUG[locale]!;
  const path = locale === 'en' ? '/features' : slug + '/features';
  const website = new URL(`../src/locales/${locale}/website.json`, import.meta.url);
  const copy = JSON.parse(readFileSync(website, 'utf8')).alpineFeatures;
  const { expected, rowIdsSorted, homeIdsSorted, orderedIds } = getInventory();
  if (locale === 'en') {
    assert.deepEqual(Object.keys(copy.description).sort(), rowIdsSorted, 'Sync alpineFeatures.description with the inventory');
  }
  const widgets = new Map<string, Element>();
  for (const [page, html, existing] of [
    [path, directory, parsed?.directory],
    [slug, home, parsed?.home],
  ] as const) {
    const doc: ParentNode = existing ?? parseFragment(html);
    const items = Array.from(doc.querySelectorAll<HTMLElement>('[data-feature]'));
    const ids = items.map(item => item.dataset.feature!);
    const idSet = new Set(ids);
    const isHome = page === slug;
    assert.doesNotMatch(html, /data-peer=|Score breakdown|<template id="peer-|data-max=|data-score=/i, page);
    const sectionGroups = new Map<Element, string | undefined>();
    if (isHome) {
      assert.deepEqual([...ids].sort(), homeIdsSorted, 'Homepage selection differs from inventory.ts');
      const defenses = Array.from(doc.querySelectorAll<HTMLAnchorElement>('[data-defense]'));
      assert.deepEqual(defenses.map(el => el.dataset.defense), [...DEFENSE_SPOTLIGHTS], 'Homepage defense cards differ from inventory.ts');
      for (const card of defenses) assert.equal(card.getAttribute('href'), path + '#' + card.dataset.defense);
      assert.ok(doc.querySelector(`.defense-foot a[href="${path}?threat=standout"]`), 'Missing standout defenses link on homepage');
    } else {
      assert.deepEqual(ids, orderedIds, 'Missing, duplicate or out-of-order features');
      const options = Array.from(doc.querySelectorAll('.feature-filters select option')).slice(2);
      const sections = Array.from(doc.querySelectorAll<HTMLElement>('.feature-group'));
      const sectionTitles = sections.map(section => {
        const title = section.querySelector('h2')?.firstChild?.textContent?.trim();
        sectionGroups.set(section, title);
        return title;
      });
      assert.deepEqual(options.map(o => o.getAttribute('value')), sections.map(s => s.dataset.group));
      assert.deepEqual(options.map(o => o.textContent), sectionTitles);
      const spotlights = Array.from(doc.querySelectorAll<HTMLAnchorElement>('[data-spotlight-id]'));
      assert.deepEqual(spotlights.map(el => el.dataset.spotlightId), [...DEFENSE_SPOTLIGHTS], 'Directory spotlight differs from inventory.ts');
      const threatButtons = Array.from(doc.querySelectorAll<HTMLButtonElement>('[data-threat-filter]'));
      assert.deepEqual(threatButtons.map(b => b.dataset.threatFilter), ['', 'standout', ...THREAT_MODELS]);
    }
    for (const item of items) {
      const id = item.dataset.feature!;
      const feature = expected.get(id)!;
      const badges = Array.from(item.querySelectorAll<HTMLElement>('[data-plan]'));
      assert.equal(badges.length, isHome ? 1 : 2, 'Missing plan for ' + id);
      for (const badge of badges) {
        assert.equal(badge.dataset.plan, feature.plan, 'Plan filter differs for ' + id);
        if (locale === 'en') assert.equal(badge.textContent, feature.plan, 'Wrong plan for ' + id);
      }
      if (isHome) {
        if (locale === 'en') assert.equal(item.querySelector('b')?.textContent, feature.name.split(' (')[0]);
        assert.equal(item.closest('.tour')?.getAttribute('aria-labelledby'), 'tour-' + feature.home);
        assert.equal(item.getAttribute('href'), path + '#' + id);
        const intro = item.querySelector('.tour-intro')?.textContent;
        assert.equal(intro, doc.querySelector('#try-' + id + ' .tour-description')?.textContent);
        if (locale === 'en') assert.equal(intro, feature.intro);
      } else {
        assert.equal(item.id, id);
        const section = item.closest('section');
        const group = section
          ? (sectionGroups.has(section) ? sectionGroups.get(section) : section.querySelector('h2')?.firstChild?.textContent?.trim())
          : undefined;
        assert.equal(item.querySelector('.feature-caption > span')?.textContent, group);
        if (locale === 'en') assert.equal(group, feature.group);
        const title = item.querySelector('.feature-info > h3')?.textContent;
        assert.equal(item.querySelector('.feature-name')?.textContent, title);
        if (locale === 'en') assert.equal(title, feature.name);
        else if (copy.name?.[id]) assert.equal(title, copy.name[id]);
        const benefit = locale === 'en' ? feature.description : copy.description?.[id] ?? feature.description;
        assert.equal(item.querySelector('.feature-info > p')?.textContent, benefit, id);
        assert.equal(item.querySelector('.feature-help a')?.getAttribute('href'), `${helpPath(locale)}/${feature.help}`);
        assert.equal(item.querySelector('.copybtn')?.getAttribute('data-copy'), ORIGIN + path + '#' + id);
        assert.equal(item.dataset.threats ?? '', feature.threats.join(' '), 'Threat tags differ for ' + id);
        assert.equal(item.dataset.standout === '1', Boolean(feature.standout), 'Standout flag differs for ' + id);
        const primaryBadge = item.querySelector<HTMLElement>(':scope > summary [data-threat]');
        assert.equal(primaryBadge?.dataset.threat, feature.threats[0], 'Summary threat badge differs for ' + id);
      }
    }
    const previews = Array.from(doc.querySelectorAll<HTMLElement>('[data-example]'));
    if (isHome) assert.deepEqual(previews.map(el => el.dataset.example), ids, 'Missing homepage example');
    for (const el of previews) {
      const id = el.dataset.example!;
      assert.ok(idSet.has(id), 'Orphaned example for ' + id);
      const win = el.querySelector('.ex-window')!;
      assert.ok(win, 'Missing example window for ' + id);
      if (isHome) {
        // Defer innerHTML serialization so unused directory previews are not serialized.
        assert.equal(win.innerHTML, widgets.get(id)?.innerHTML, 'Examples differ for ' + id);
        assert.equal(el.querySelector('figcaption a')?.getAttribute('href'), path + '#' + id);
      } else {
        assert.equal(el.closest('details')?.id, id);
        assert.ok(!widgets.has(id), 'Duplicate example for ' + id);
        widgets.set(id, win);
      }
    }
  }
}
