/**
 * Demo-only rich seed items (lazy-loaded off the boot path).
 *
 * Populates the pillars that are otherwise empty or thin in `?demo=1` without
 * adding a byte to real-account startup or the boot chunk:
 *   - Canvas (4): Mind map, Spatial Board, Excalidraw Drawing, standalone Doodle
 *   - Files (2): 2-page vector PDF (viewable & editable in Edit PDF) + plain-text note
 *   - Vault (+3): Ed25519 SSH key (with upcoming expiry), Alex Rivera Identity,
 *     and a Fastmail login with a generated P-256 site passkey
 *   - Templates (2): Meeting Notes (with {{ask:...}} prompt) + Weekly Review
 *   - Places (+4): Mount Takao GPS track, Kyoto task list, Zurich PDF, Paris contact
 *   - Space s1 ("Projects" -> "Launch" folder): Launch notes + Product Launch Board
 *
 * Never runs on real accounts: `welcomeNote.ts` dynamic-imports this module
 * only inside the `isDemoMode()` branch.
 */

import {
  bytesToBase64url,
  p256Pkcs8,
  SITE_PASSKEY_PRF_SECRET_BYTES,
  type NoteType,
  type SitePasskey,
} from '@notes/shared';
import { db } from '../db';
import { attachmentLine } from '../fileNames';
import { formatFileSize } from '../attachmentValidation';
import { serializeLoginBody } from '../loginBody';
import { serializeSshKeyBody } from '../sshKeyBody';
import { emptyIdentityData, serializeIdentityBody } from '../identityBody';
import { serializeWifiBody } from '../wifiBody';
import { newLoginField, withWifiExtras } from '../loginExtras';
import { buildContactBody, emptyContact } from '../contactBody';
import { writeTemplateMeta } from '../templates/templateMeta';
import { toLocalIso } from '../intlFormat';
import type { JournalTrackerData } from '../trackerTypes';

const DEMO_GUIDE_PDF_UUID = 'd0000001-0000-4000-8000-000000000001';
const DEMO_NOTES_TXT_UUID = 'd0000002-0000-4000-8000-000000000002';

export type DemoSeedWriter = (
  sentinel: string,
  title: string,
  body: string,
  tags: string[],
  starred: boolean,
  timestamp: string,
  trackers?: JournalTrackerData,
  type?: NoteType,
  folderId?: string | null,
) => Promise<unknown>;

export interface DemoRichFolders {
  main: string | null;
  security: string | null;
  travel: string | null;
  projects: string | null;
}

/* ── Minimal valid 2-page PDF 1.4 generator (zero dependencies) ───────── */

function pdfEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function pdfText(font: 'F1' | 'F2', size: number, x: number, y: number, rgb: string, text: string): string {
  return `BT /${font} ${size} Tf ${rgb} rg 1 0 0 1 ${x} ${y} Tm (${pdfEscape(text)}) Tj ET`;
}

function buildDemoGuidePdf(): Uint8Array {
  const p1 = [
    // Brand header band (#1E40AF -> 0.118 0.251 0.686)
    '0.118 0.251 0.686 rg 0 742 612 50 re f',
    pdfText('F2', 17, 48, 761, '1 1 1', 'PrivacyNotes - Quick Reference'),
    pdfText('F1', 10, 446, 763, '0.85 0.90 1', 'Demo PDF (2 pages)'),
    // Intro
    pdfText('F2', 14, 48, 702, '0.10 0.12 0.16', 'Keyboard & Navigation'),
    '0.88 0.90 0.94 RG 0.8 w 48 692 m 564 692 l S',
    pdfText('F2', 11, 48, 668, '0.118 0.251 0.686', 'Cmd / Ctrl + K'),
    pdfText('F1', 11, 175, 668, '0.20 0.22 0.27', 'Open Ninja - jump to any note, setting, or quick-add task/event'),
    pdfText('F2', 11, 48, 644, '0.118 0.251 0.686', '/  (Slash)'),
    pdfText('F1', 11, 175, 644, '0.20 0.22 0.27', 'Insert tables, columns, callouts, Kanban, maps, math, or dates'),
    pdfText('F2', 11, 48, 620, '0.118 0.251 0.686', 'Cmd / Ctrl + Shift + O'),
    pdfText('F1', 11, 175, 620, '0.20 0.22 0.27', 'Toggle the live note Outline and fold sections'),
    pdfText('F2', 11, 48, 596, '0.118 0.251 0.686', 'Alt + Cmd + G'),
    pdfText('F1', 11, 175, 596, '0.20 0.22 0.27', 'Open the interactive Graph and offline Places map'),
    pdfText('F2', 11, 48, 572, '0.118 0.251 0.686', 'Cmd + Shift + Space'),
    pdfText('F1', 11, 175, 572, '0.20 0.22 0.27', 'Switch across up to 6 customizable Spaces'),
    // Callout card
    '0.94 0.96 1 rg 48 468 516 74 re f',
    '0.118 0.251 0.686 rg 48 468 4 74 re f',
    pdfText('F2', 11, 64, 520, '0.118 0.251 0.686', 'Try Edit PDF right on this file'),
    pdfText('F1', 10.5, 64, 500, '0.20 0.22 0.27', 'Click Edit PDF in the viewer or Files menu to reorder pages 1 and 2,'),
    pdfText('F1', 10.5, 64, 484, '0.20 0.22 0.27', 'rotate, extract, compress, merge PDFs, or export pages as images - all locally.'),
    // Footer
    pdfText('F1', 9.5, 48, 42, '0.45 0.48 0.54', 'PrivacyNotes.app - Encrypted on your device'),
    pdfText('F1', 9.5, 518, 42, '0.45 0.48 0.54', 'Page 1 of 2'),
  ].join('\n');

  const p2 = [
    '0.047 0.522 0.600 rg 0 742 612 50 re f',
    pdfText('F2', 17, 48, 761, '1 1 1', 'Recovery & Security Checklist'),
    pdfText('F1', 10, 446, 763, '0.88 0.97 0.98', 'Demo PDF (2 pages)'),
    pdfText('F2', 14, 48, 702, '0.10 0.12 0.16', 'Four Steps for Peace of Mind'),
    '0.88 0.90 0.94 RG 0.8 w 48 692 m 564 692 l S',
    pdfText('F2', 11, 48, 666, '0.047 0.522 0.600', '1. Save your 12- or 24-word recovery phrase'),
    pdfText('F1', 10.5, 62, 648, '0.20 0.22 0.27', 'Write it on paper and store it somewhere safe. Under self-custody, only you hold it.'),
    pdfText('F2', 11, 48, 616, '0.047 0.522 0.600', '2. Enable App Lock (PIN, passcode, or biometrics)'),
    pdfText('F1', 10.5, 62, 598, '0.20 0.22 0.27', 'Optionally set a device-local Duress PIN to wipe local data silently if needed.'),
    pdfText('F2', 11, 48, 566, '0.047 0.522 0.600', '3. Protect sensitive items or whole sections'),
    pdfText('F1', 10.5, 62, 548, '0.20 0.22 0.27', 'PIN-gate individual notes, Vault, or Journals, and turn on Hide from screen capture.'),
    pdfText('F2', 11, 48, 516, '0.047 0.522 0.600', '4. Keep encrypted backups on your own disk'),
    pdfText('F1', 10.5, 62, 498, '0.20 0.22 0.27', 'Export full encrypted .pnbackup archives or open a free local Markdown folder anytime.'),
    pdfText('F1', 9.5, 48, 42, '0.45 0.48 0.54', 'PrivacyNotes.app - Encrypted on your device'),
    pdfText('F1', 9.5, 518, 42, '0.45 0.48 0.54', 'Page 2 of 2'),
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 8 0 R >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `7 0 obj\n<< /Length ${p1.length} >>\nstream\n${p1}\nendstream\nendobj\n`,
    `8 0 obj\n<< /Length ${p2.length} >>\nstream\n${p2}\nendstream\nendobj\n`,
  ];

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const header = enc.encode('%PDF-1.4\n');
  chunks.push(header);
  let offset = header.length;
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(offset);
    const bytes = enc.encode(obj);
    chunks.push(bytes);
    offset += bytes.length;
  }
  const xrefOffset = offset;
  const xrefLines = [
    `xref\n0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
    ...offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  ];
  chunks.push(enc.encode(xrefLines.join('')));

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

const DEMO_ENCRYPTION_TXT = [
  'PrivacyNotes - Local Encryption Summary',
  '=======================================',
  '',
  'Cipher:       XChaCha20-Poly1305 (256-bit symmetric key)',
  'Key source:   12-word (128-bit) or 24-word (256-bit) BIP-39 phrase',
  'Auth signing: Ed25519 keypair derived on device',
  'Inbox seal:   Hybrid X25519 + ML-KEM-768',
  '',
  'Every note, journal, canvas, contact, bookmark, vault item, and file',
  'is encrypted on your device with your own key.',
  '',
  'Tip: Click "Copy text" or "Add text to note" right from this viewer.',
].join('\n');

/* ── Canvas: Mind map, Spatial Board, Excalidraw Drawing, Doodle ─────── */

function buildDemoMindMapDoc() {
  return {
    v: 1 as const,
    kind: 'mindmap' as const,
    bg: 'dots' as const,
    mindTree: {
      id: 'root',
      label: 'Tokyo Weekend',
      children: [
        {
          id: 'r_sights',
          label: 'Sights',
          side: 'right' as const,
          accent: 'blue',
          children: [
            { id: 'r_fuji', label: 'Mount Fuji sunrise', accent: 'blue', link: '[[Saturday: Mount Fuji]]', children: [] },
            { id: 'r_takao', label: 'Mount Takao trail run', accent: 'blue', children: [] },
            { id: 'r_shibuya', label: 'Shibuya at night', accent: 'blue', link: '[[Sunday: nothing booked]]', children: [] },
          ],
        },
        {
          id: 'r_food',
          label: 'Food spots',
          side: 'right' as const,
          accent: 'teal',
          children: [
            { id: 'r_tsukemen', label: 'Alley tsukemen (6 seats)', accent: 'teal', children: [] },
            { id: 'r_egg', label: 'Konbini egg sandwich', accent: 'teal', children: [] },
            { id: 'r_bifana', label: 'Bifana back home', accent: 'teal', link: '[[Bifana]]', children: [] },
          ],
        },
        {
          id: 'l_pack',
          label: 'Logistics',
          side: 'left' as const,
          accent: 'purple',
          children: [
            { id: 'l_list', label: 'Packing checklist', accent: 'purple', link: '[[Packing list]]', children: [] },
            { id: 'l_pass', label: 'JR Rail Pass & cash', accent: 'purple', children: [] },
            { id: 'l_plug', label: 'Two-pin adapter', accent: 'purple', children: [] },
          ],
        },
        {
          id: 'l_notes',
          label: 'Journal & mood',
          side: 'left' as const,
          accent: 'amber',
          children: [
            { id: 'l_fri', label: 'Friday: landed (sleep 41)', accent: 'amber', link: '[[Friday: landed]]', children: [] },
            { id: 'l_sat', label: 'Saturday: 28,400 steps', accent: 'amber', children: [] },
            { id: 'l_sun', label: 'Sunday: sleep score 91', accent: 'amber', children: [] },
          ],
        },
      ],
    },
  };
}

function buildDemoBoardBody(): string {
  return JSON.stringify({
    v: 1,
    kind: 'board',
    bg: 'dots',
    snapGrid: true,
    nodes: [
      {
        id: 'g_sprint',
        type: 'groupBox',
        position: { x: 40, y: 40 },
        width: 470,
        height: 214,
        data: { label: 'Launch Sprint', accent: 'blue' },
      },
      {
        id: 'st_1',
        type: 'sticky',
        parentId: 'g_sprint',
        extent: 'parent',
        position: { x: 20, y: 52 },
        width: 205,
        height: 138,
        data: { text: 'Lead with calm visuals instead of walls of text.', tone: 'yellow' },
      },
      {
        id: 'st_2',
        type: 'sticky',
        parentId: 'g_sprint',
        extent: 'parent',
        position: { x: 245, y: 52 },
        width: 205,
        height: 138,
        data: { text: 'Demo vault opens with zero empty pillars across every view.', tone: 'green' },
      },
      {
        id: 'chk_1',
        type: 'checklist',
        position: { x: 565, y: 40 },
        width: 265,
        height: 214,
        data: {
          title: 'Release Checklist',
          accent: 'teal',
          items: [
            { id: 'i1', text: 'Ship Mind Maps & Boards', done: true },
            { id: 'i2', text: 'Add up to 6 custom Spaces', done: true },
            { id: 'i3', text: 'Verify offline PDF editor', done: false },
          ],
        },
      },
      {
        id: 'emb_1',
        type: 'embed',
        position: { x: 40, y: 294 },
        width: 280,
        height: 138,
        data: { noteTitle: 'Welcome to PrivacyNotes', accent: 'purple' },
      },
      {
        id: 'dec_1',
        type: 'decision',
        position: { x: 375, y: 317 },
        width: 175,
        height: 92,
        data: { label: 'All checks green?', accent: 'amber' },
      },
      {
        id: 'pill_1',
        type: 'pill',
        position: { x: 610, y: 339 },
        width: 148,
        height: 48,
        data: { label: 'Ship release', accent: 'green' },
      },
      {
        id: 'sw_1',
        type: 'swatch',
        position: { x: 40, y: 468 },
        width: 132,
        height: 112,
        data: { label: 'Brand Blue', hex: '#1E40AF' },
      },
      {
        id: 'sw_2',
        type: 'swatch',
        position: { x: 188, y: 468 },
        width: 132,
        height: 112,
        data: { label: 'Deep Teal', hex: '#0C8599' },
      },
    ],
    edges: [
      { id: 'e1', source: 'g_sprint', target: 'chk_1', sourceHandle: 'right', targetHandle: 'left', type: 'smart', data: { curve: 'bezier', arrow: true, label: 'Ready' } },
      { id: 'e2', source: 'emb_1', target: 'dec_1', sourceHandle: 'right', targetHandle: 'left', type: 'smart', data: { curve: 'bezier', arrow: true } },
      { id: 'e3', source: 'dec_1', target: 'pill_1', sourceHandle: 'right', targetHandle: 'left', type: 'smart', data: { curve: 'bezier', arrow: true, animated: true, label: 'Yes', accent: 'green' } },
    ],
  });
}

function excalidrawBox(
  id: string,
  textId: string,
  x: number,
  y: number,
  w: number,
  h: number,
  stroke: string,
  bg: string,
  label: string,
  seed: number,
) {
  const base = {
    angle: 0,
    fillStyle: 'hachure',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [] as string[],
    frameId: null,
    version: 1,
    versionNonce: seed * 17,
    isDeleted: false,
    updated: 1733000000000,
    link: null,
    locked: false,
  };
  return [
    {
      ...base,
      id,
      type: 'rectangle',
      x,
      y,
      width: w,
      height: h,
      strokeColor: stroke,
      backgroundColor: bg,
      roundness: { type: 3 },
      seed,
      boundElements: [{ id: textId, type: 'text' }],
    },
    {
      ...base,
      id: textId,
      type: 'text',
      x: x + 12,
      y: y + h / 2 - 22,
      width: w - 24,
      height: 44,
      strokeColor: '#1e293b',
      backgroundColor: 'transparent',
      roundness: null,
      seed: seed + 1,
      text: label,
      originalText: label,
      fontSize: 18,
      fontFamily: 1,
      textAlign: 'center',
      verticalAlign: 'middle',
      containerId: id,
      lineHeight: 1.25,
      autoResize: true,
      boundElements: null,
    },
  ];
}

function excalidrawArrow(id: string, x: number, y: number, dx: number, stroke: string, seed: number) {
  return {
    id,
    type: 'arrow',
    x,
    y,
    width: dx,
    height: 0,
    angle: 0,
    strokeColor: stroke,
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: { type: 2 },
    seed,
    version: 1,
    versionNonce: seed * 19,
    isDeleted: false,
    updated: 1733000000000,
    link: null,
    locked: false,
    points: [[0, 0], [dx, 0]],
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: 'arrow',
    boundElements: null,
  };
}

function excalidrawLabel(id: string, x: number, y: number, w: number, text: string, color: string, size: number, seed: number) {
  return {
    id,
    type: 'text',
    x,
    y,
    width: w,
    height: size * 1.4,
    angle: 0,
    strokeColor: color,
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed,
    version: 1,
    versionNonce: seed * 23,
    isDeleted: false,
    updated: 1733000000000,
    link: null,
    locked: false,
    text,
    originalText: text,
    fontSize: size,
    fontFamily: 1,
    textAlign: 'center',
    verticalAlign: 'top',
    containerId: null,
    lineHeight: 1.25,
    autoResize: true,
    boundElements: null,
  };
}

function buildDemoDrawingBody(): string {
  return JSON.stringify({
    type: 'excalidraw',
    version: 2,
    source: 'https://privacynotes.app',
    elements: [
      excalidrawLabel('t_hdr', 140, 28, 520, 'How Device Encryption Works', '#1e40af', 24, 10),
      ...excalidrawBox('b_dev', 'bt_dev', 40, 110, 190, 96, '#1971c2', '#d0ebff', 'Your Device\n(Plaintext)', 20),
      excalidrawArrow('a_1', 240, 158, 92, '#1971c2', 30),
      excalidrawLabel('t_a1', 230, 122, 114, 'XChaCha20', '#1971c2', 14, 31),
      ...excalidrawBox('b_sync', 'bt_sync', 342, 110, 190, 96, '#7048e8', '#e5dbff', 'Zurich Sync\n(Ciphertext only)', 40),
      excalidrawArrow('a_2', 542, 158, 92, '#2f9e44', 50),
      excalidrawLabel('t_a2', 532, 122, 114, 'Same phrase', '#2f9e44', 14, 51),
      ...excalidrawBox('b_other', 'bt_other', 644, 110, 190, 96, '#2f9e44', '#d3f9d8', 'Phone & Laptop\n(Decrypted)', 60),
    ],
    appState: { gridModeEnabled: false },
    files: {},
  });
}

function encodeDoodlePts(pts: number[][]): number[] {
  const out: number[] = [];
  let px = 0;
  let py = 0;
  pts.forEach((pt, i) => {
    const x = Math.round(pt[0] ?? 0);
    const y = Math.round(pt[1] ?? 0);
    if (i > 0 && x === px && y === py) return;
    out.push(i === 0 ? x : x - px, i === 0 ? y : y - py);
    px = x;
    py = y;
  });
  return out;
}

function buildDemoDoodleBody(): string {
  const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 24) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const a = a0 + (a1 - a0) * (i / n);
      return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
    });
  const line = (x0: number, y0: number, x1: number, y1: number, n = 8) =>
    Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
  const quad = (x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, n = 16) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n;
      const u = 1 - t;
      return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
    });
  const cubic = (x0: number, y0: number, c1x: number, c1y: number, c2x: number, c2y: number, x1: number, y1: number, n = 20) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n;
      const u = 1 - t;
      return [
        u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x1,
        u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y1,
      ];
    });

  const strokes: Array<{ f: string; s: string; p: 0; d: number[] }> = [];
  const add = (color: string, pts: number[][]) => strokes.push({ f: color, s: color, p: 0, d: encodeDoodlePts(pts) });

  // Sun
  add('#ffc107', arc(115, 62, 22, 22, 0, Math.PI * 2.08, 26));
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    add('#ffc107', line(115 + Math.cos(a) * 30, 62 + Math.sin(a) * 30, 115 + Math.cos(a) * 40, 62 + Math.sin(a) * 40, 4));
  }
  // Peaks & hills
  add('#00bcd4', [...line(55, 228, 175, 138, 12), ...line(175, 138, 275, 218, 10)]);
  add('#000000', [...quad(190, 228, 265, 190, 308, 118, 14), ...line(308, 118, 344, 118, 5), ...quad(344, 118, 388, 190, 470, 228, 14)]);
  add('#00bcd4', [...line(284, 152, 304, 162, 4), ...line(304, 162, 326, 149, 4), ...line(326, 149, 346, 163, 4), ...line(346, 163, 368, 152, 4)]);
  add('#00bcd4', quad(445, 228, 565, 186, 680, 228, 16));
  add('#00bcd4', quad(610, 228, 695, 196, 755, 228, 12));
  // Hot-air balloon
  add('#ff5722', [...cubic(517, 136, 476, 108, 478, 38, 535, 38), ...cubic(535, 38, 592, 38, 594, 108, 553, 136)]);
  add('#e91e63', cubic(524, 136, 502, 102, 504, 44, 535, 38, 16));
  add('#673ab7', cubic(546, 136, 568, 102, 566, 44, 535, 38, 16));
  add('#ffc107', quad(488, 86, 535, 98, 582, 86, 14));
  add('#000000', line(520, 138, 524, 156, 4));
  add('#000000', line(550, 138, 546, 156, 4));
  add('#000000', [...line(521, 157, 549, 157, 5), ...line(549, 157, 546, 174, 4), ...line(546, 174, 524, 174, 5), ...line(524, 174, 521, 157, 4)]);
  // Distant purple balloon
  add('#673ab7', [...cubic(658, 128, 640, 114, 642, 82, 666, 82, 14), ...cubic(666, 82, 690, 82, 692, 114, 674, 128, 14)]);
  add('#000000', [...line(660, 134, 672, 134, 4), ...line(672, 134, 670, 143, 4), ...line(670, 143, 662, 143, 4), ...line(662, 143, 660, 134, 4)]);
  // Cloud & birds
  add('#00bcd4', [...quad(255, 76, 260, 58, 279, 60, 8), ...quad(279, 60, 294, 42, 316, 56, 8), ...quad(316, 56, 336, 54, 338, 76, 8), ...line(338, 76, 255, 76, 10)]);
  add('#000000', [...quad(395, 74, 405, 65, 413, 75, 6), ...quad(413, 75, 421, 65, 431, 74, 6)]);
  add('#000000', [...quad(424, 92, 431, 86, 437, 93, 5), ...quad(437, 93, 443, 86, 450, 92, 5)]);

  return JSON.stringify({
    v: 1,
    id: 'balloon2',
    paper: '#ffffff',
    style: { size: 7, thinning: 0.45, streamline: 0.6, smoothing: 0.6 },
    strokes,
  });
}

/* ── Vault: SSH key & Identity (placeholder data, zero real secrets) ──── */

const DEMO_SSH_PUBLIC_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA0UGyIpMDc+RUxTWmFob3Z9hIuSmaCnrrW8w8rR2N/m demo@privacynotes.app';

function buildDemoSshKeyBody(): string {
  return serializeSshKeyBody({
    label: 'prod-deploy@eu-zurich',
    host: 'deploy@zurich.example.com',
    privateKey: '',
    publicKey: DEMO_SSH_PUBLIC_KEY,
    passphrase: '',
    notes: 'Example Ed25519 SSH key. Generate or paste a real key pair anytime.',
  });
}

function buildDemoIdentityBody(): string {
  return serializeIdentityBody({
    ...emptyIdentityData(),
    firstName: 'Alex',
    lastName: 'Rivera',
    birthDate: '1994-05-18',
    username: 'alexrivera',
    company: 'LifetimeLabs Demo',
    jobTitle: 'Product Designer',
    passportNumber: 'X9048120',
    licenseNumber: 'ZH-482910',
    email: 'alex@example.com',
    phone: '+41 44 555 0194',
    address1: 'Bahnhofstrasse 42',
    city: 'Zurich',
    postalCode: '8001',
    country: 'Switzerland',
    notes: 'Example Vault identity. Edit or delete anytime.',
  });
}

async function buildDemoPasskeyLoginBody(createdIso: string): Promise<string> {
  let keyBytes: Uint8Array;
  try {
    const pair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    );
    keyBytes = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  } catch {
    const scalar = new Uint8Array(32).fill(7);
    const point = new Uint8Array(65);
    point[0] = 0x04;
    point.fill(9, 1);
    keyBytes = p256Pkcs8(scalar, point);
  }
  const credId = new Uint8Array(16).map((_, i) => 0x40 + i);
  const userHandle = new Uint8Array(16).map((_, i) => 0x20 + i);
  const prfSecret = new Uint8Array(SITE_PASSKEY_PRF_SECRET_BYTES).map((_, i) => (i * 11 + 3) & 0xff);
  const passkey: SitePasskey = {
    v: 1,
    credentialId: bytesToBase64url(credId),
    rpId: 'fastmail.com',
    userHandle: bytesToBase64url(userHandle),
    userName: 'alex@example.com',
    displayName: 'Alex Rivera',
    key: bytesToBase64url(keyBytes),
    prfSecret: bytesToBase64url(prfSecret),
    created: createdIso,
  };
  return serializeLoginBody({
    url: 'https://www.fastmail.com',
    username: 'alex@example.com',
    password: '',
    totp: '',
    notes: 'Example passkey login. Use the browser extension or Phone Autofill to sign in without typing a password.',
    passkeys: [passkey],
  });
}

function buildDemoParisContactBody(): string {
  return buildContactBody({
    ...emptyContact(),
    first: 'Elena',
    last: 'Vance',
    org: 'Studio Nord',
    jobTitle: 'Cartographer',
    phones: [{ label: 'mobile', value: '+33 6 12 34 56 78' }],
    emails: [{ label: 'home', value: 'elena@example.com' }],
    addresses: [
      { label: 'home', street: '14 Rue de Rivoli', city: 'Paris', region: 'Ile-de-France', postal: '75004', country: 'France' },
    ],
    urls: [{ label: 'homepage', value: 'https://example.com' }],
    notes: 'Example placed contact pinned on the offline Places map.',
  });
}

const DEMO_TAKAO_TRACK_BODY = [
  'Morning loop up Trail 1 past Kasumidai Overlook and Yakuo-in Temple to the summit, then back down along the ridge. Linked to [[Tokyo Trip Mind Map]] and [[Saturday: Mount Fuji]].',
  '',
  '```map',
  '35.62830, 139.25675',
  'Mount Takao Trail Run',
  'track: {"p":[[35.6328,139.2699,195],[35.63281,139.26914,208.3],[35.63279,139.26839,219.8],[35.63273,139.26767,229.3],[35.6326,139.26699,238.3],[35.63243,139.26634,248.7],[35.63221,139.26571,261.2],[35.63192,139.26481,284.9],[35.63156,139.26361,317.6],[35.63125,139.26239,348.1],[35.63099,139.26113,377.2],[35.63079,139.25985,406.9],[35.63063,139.25853,438.6],[35.6305,139.2572,472],[35.63022,139.2565,477.7],[35.62991,139.25582,481.7],[35.62955,139.25516,483.7],[35.62913,139.25454,485.1],[35.62867,139.25395,488],[35.62816,139.25338,493],[35.6277,139.25293,499],[35.62732,139.25258,504],[35.62697,139.2522,506.9],[35.62668,139.2518,508.3],[35.62645,139.25135,510.3],[35.62626,139.25089,514.3],[35.6261,139.2504,520],[35.62606,139.24928,534.2],[35.626,139.24818,546.6],[35.62589,139.24711,557.1],[35.62581,139.24659,561.9],[35.62561,139.24557,572.4],[35.62537,139.24458,584.8],[35.6251,139.2436,599],[35.62478,139.24449,581.2],[35.62449,139.24535,561.6],[35.62425,139.2462,540.1],[35.62407,139.247,518],[35.62393,139.24778,497.3],[35.62384,139.24853,478.8],[35.62404,139.24944,462.3],[35.62452,139.25053,445.9],[35.62496,139.25164,427.4],[35.62534,139.25279,407.5],[35.62567,139.25397,388],[35.62595,139.25518,370.6],[35.6262,139.2564,355],[35.62661,139.25761,341.2],[35.62704,139.2588,325.6],[35.62752,139.25996,308.1],[35.62806,139.26109,290],[35.62865,139.26219,273.3],[35.62928,139.26327,258.8],[35.6299,139.26423,248.9],[35.63049,139.26509,241.6],[35.63105,139.26597,232.1],[35.63154,139.26688,221.2],[35.63199,139.26783,210.9],[35.63238,139.26881,202.6],[35.63275,139.2698,196]],"w":[[35.6328,139.2699,"Takaosanguchi Trailhead",195],[35.6305,139.2572,"Kasumidai Overlook",472],[35.6261,139.2504,"Yakuo-in Temple",520],[35.6251,139.2436,"Mount Takao Summit",599]],"d":5265,"g":404,"l":403,"mn":195,"mx":599,"t":2676,"mt":2291,"as":2.3,"ms":3.32,"ah":158,"mh":179,"ac":167,"ap":248,"mp":318,"at":14.3,"cal":468,"s":"2026-10-18T07:15:00Z","n":"mount-takao-trail-run.gpx","dt":[0,27,56,85,112,142,172,213,271,335,396,461,534,601,639,679,718,754,793,830,859,884,911,935,960,986,1011,1065,1125,1184,1211,1270,1333,1391,1801,1847,1886,1917,1947,1972,2001,2039,2077,2114,2151,2189,2225,2262,2300,2337,2373,2411,2449,2483,2514,2547,2578,2611,2644,2676],"sp":[2.5,2.5,2.2,2.3,2.3,2,2.1,2.1,1.9,1.8,2,1.7,1.7,1.8,1.9,1.7,1.9,2,1.9,2.1,2.2,2,1.9,2.1,1.8,1.8,1.9,1.9,1.6,1.7,1.8,1.5,1.5,1.6,1.8,1.8,2.2,2.4,2.5,2.9,3,2.9,2.9,3.1,3,3,3.2,3.2,3,3.2,3.2,3.1,3.3,3.3,3.1,3,3.2,3,3,3.1],"hr":[132,138,137,139,147,149,148,156,157,155,161,166,164,166,170,165,164,168,166,161,167,167,164,168,172,169,169,175,172,172,175,179,176,176,177,169,165,166,161,153,156,154,150,152,154,149,148,153,148,147,151,150,145,150,148,144,146,148,143,142],"pw":[210,222,215,241,229,249,253,268,257,273,280,275,299,286,296,278,293,270,278,271,279,265,277,280,272,292,276,294,284,307,303,296,318,303,302,273,277,244,242,224,224,206,213,213,200,216,196,209,194,212,192,204,200,207,189,196,196,183,199,179]}',
  '```',
].join('\n');

const DEMO_MEETING_TEMPLATE_BODY = [
  '**Date:** {{date}} {{time}}',
  '**Attendees:** {{cursor}}',
  '',
  '## Agenda',
  '- ',
  '',
  '## Notes',
  '- ',
  '',
  '## Action items',
  '- [ ] Share recap by {{date+1d:MMM D}}',
].join('\n');

const DEMO_WEEKLY_TEMPLATE_BODY = [
  '**Week:** {{bow}} - {{eow}}',
  '',
  '## Wins',
  '1. {{cursor}}',
  '2. ',
  '3. ',
  '',
  '## Top 3 priorities next week',
  '- [ ] ',
  '- [ ] ',
  '- [ ] ',
].join('\n');

/* ── Main lazy seeder called from welcomeNote.ts in Demo mode only ────── */

export async function seedDemoRichItems(
  writeNote: DemoSeedWriter,
  folders: DemoRichFolders,
  baseTs: number,
  workTag: string,
  now = new Date(),
): Promise<void> {
  const daysFromNow = (n: number) =>
    toLocalIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12));

  // 1. Seed demo Files directly into local attachmentCache (zero network calls).
  const pdfBytes = buildDemoGuidePdf();
  const txtBytes = new TextEncoder().encode(DEMO_ENCRYPTION_TXT);
  const cachedAt = new Date(baseTs).toISOString();
  const pdfMeta = { name: 'PrivacyNotes Quick Guide.pdf', mime: 'application/pdf', size: pdfBytes.length };
  const txtMeta = { name: 'encryption-notes.txt', mime: 'text/plain', size: txtBytes.length };

  await Promise.all([
    db.attachmentCache.put({ id: DEMO_GUIDE_PDF_UUID, meta: pdfMeta, data: pdfBytes, cachedAt }),
    db.attachmentCache.put({ id: DEMO_NOTES_TXT_UUID, meta: txtMeta, data: txtBytes, cachedAt }),
  ]);

  const pdfBody = attachmentLine(pdfMeta.name, formatFileSize(pdfMeta.size), pdfMeta.mime, DEMO_GUIDE_PDF_UUID);
  const txtBody = attachmentLine(txtMeta.name, formatFileSize(txtMeta.size), txtMeta.mime, DEMO_NOTES_TXT_UUID);

  const launchBody = [
    'Welcome to a custom **Projects** Space - one of up to 6 customizable Spaces you can rename, give custom icons, and pair with separate Light or Dark themes.',
    '',
    '- [x] Create the Projects space with its own icon :done[' + daysFromNow(0) + ' 09:00]',
    '- [ ] Open [[Product Launch Board]] in Canvas :p[1]',
    '- [ ] Switch back to **All spaces** or **Personal** from the top-left Space menu',
  ].join('\n');

  const passkeyLoginBody = await buildDemoPasskeyLoginBody(new Date(baseTs - 850).toISOString());
  const kyotoTaskBody = [
    'Day trip checklist linked to [[Tokyo trip]] and [[Tokyo Trip Mind Map]].',
    '',
    `- [ ] Book Shinkansen window seats (Mount Fuji side) :p[1] :remind[${daysFromNow(2)} 08:30]`,
    `- [ ] Walk Fushimi Inari before 07:00 :p[2] :remind[${daysFromNow(3)} 06:30]`,
    '- [ ] Stop by Nishiki Market for matcha',
  ].join('\n');

  await Promise.all([
    // Canvas (4 items: Mind map, Spatial Board, Excalidraw Drawing, standalone Doodle)
    writeNote(
      '30c1',
      'Tokyo Trip Mind Map',
      JSON.stringify(buildDemoMindMapDoc()),
      ['tokyo'],
      false,
      new Date(baseTs - 100).toISOString(),
      undefined,
      'canvas',
      folders.travel,
    ),
    writeNote(
      '30c2',
      'Product Launch Board',
      buildDemoBoardBody(),
      [workTag],
      false,
      new Date(baseTs - 200).toISOString(),
      undefined,
      'canvas',
      folders.projects,
    ),
    writeNote(
      '30c3',
      'How Encryption Works',
      buildDemoDrawingBody(),
      ['encryption', 'privacy'],
      false,
      new Date(baseTs - 300).toISOString(),
      undefined,
      'drawing',
      folders.security,
    ),
    writeNote(
      '30c4',
      'Morning Balloon Sketch',
      buildDemoDoodleBody(),
      [],
      false,
      new Date(baseTs - 400).toISOString(),
      undefined,
      'doodle',
      folders.main,
    ),
    // Files (2 items: 2-page PDF pinned in Zurich + plain text)
    writeNote(
      '30f1',
      pdfMeta.name,
      pdfBody,
      ['privacy'],
      false,
      new Date(baseTs - 500).toISOString(),
      { location: { lat: 47.3769, lng: 8.5417, label: 'Zurich, Switzerland' } } as unknown as JournalTrackerData,
      'file',
      folders.main,
    ),
    writeNote(
      '30f2',
      txtMeta.name,
      txtBody,
      ['encryption'],
      false,
      new Date(baseTs - 600).toISOString(),
      undefined,
      'file',
      folders.security,
    ),
    // Vault (+3 items: SSH key with expiry, Alex Rivera Identity, Fastmail Passkey login)
    writeNote(
      '30v1',
      'prod-deploy@eu-zurich',
      buildDemoSshKeyBody(),
      [workTag],
      false,
      new Date(baseTs - 700).toISOString(),
      { vaultExpiry: daysFromNow(21) } as unknown as JournalTrackerData,
      'ssh-key',
      null,
    ),
    writeNote(
      '30v2',
      'Alex Rivera',
      buildDemoIdentityBody(),
      [],
      false,
      new Date(baseTs - 800).toISOString(),
      undefined,
      'identity',
      null,
    ),
    writeNote(
      '30v3',
      'Fastmail',
      passkeyLoginBody,
      ['privacy'],
      false,
      new Date(baseTs - 850).toISOString(),
      undefined,
      'login',
      null,
    ),
    writeNote(
      '30v4',
      'Studio Wi-Fi',
      serializeWifiBody({
        ssid: 'Studio-5G',
        password: 'demo-studio-wifi',
        security: 'WPA3',
        hidden: false,
        notes: 'Router admin at 192.168.1.1 (guest VLAN uses Studio-Guest).',
      }),
      [workTag],
      false,
      new Date(baseTs - 875).toISOString(),
      withWifiExtras(undefined, {
        fields: [
          newLoginField('date', 'Last rotated', '2026-10-15'),
          newLoginField('text', 'Router IP', '192.168.1.1'),
        ],
      }) as unknown as JournalTrackerData,
      'wifi',
      null,
    ),
    // Projects Space starter note
    writeNote(
      '30n1',
      'Launch Overview',
      launchBody,
      [workTag],
      false,
      new Date(baseTs - 900).toISOString(),
      undefined,
      'note',
      folders.projects,
    ),
    // Places richness: GPS Track note (Tokyo), placed Task list (Kyoto), placed Contact (Paris)
    writeNote(
      '30g1',
      'Mount Takao Trail Run',
      DEMO_TAKAO_TRACK_BODY,
      ['tokyo'],
      false,
      new Date(baseTs - 950).toISOString(),
      { location: { lat: 35.6283, lng: 139.25675, label: 'Mount Takao, Tokyo' } } as unknown as JournalTrackerData,
      'note',
      folders.travel,
    ),
    writeNote(
      '30g2',
      'Kyoto day trip',
      kyotoTaskBody,
      ['tokyo'],
      false,
      new Date(baseTs - 1000).toISOString(),
      { location: { lat: 35.0116, lng: 135.7681, label: 'Kyoto, Japan' } } as unknown as JournalTrackerData,
      'task',
      folders.travel,
    ),
    writeNote(
      '30c5',
      'Elena Vance',
      buildDemoParisContactBody(),
      [workTag],
      false,
      new Date(baseTs - 1050).toISOString(),
      { location: { lat: 48.8566, lng: 2.3522, label: 'Paris, France' } } as unknown as JournalTrackerData,
      'contact',
      null,
    ),
    // Native Templates (2 ready-to-use templates for Notes & Journals)
    writeNote(
      '30t1',
      'Meeting notes',
      DEMO_MEETING_TEMPLATE_BODY,
      ['meeting'],
      false,
      new Date(baseTs - 1100).toISOString(),
      writeTemplateMeta(undefined, { targetType: 'note', defaultTitle: '{{ask:Meeting topic}} - {{date:YYYY-MM-DD}}' }) as unknown as JournalTrackerData,
      'template',
      null,
    ),
    writeNote(
      '30t2',
      'Weekly review',
      DEMO_WEEKLY_TEMPLATE_BODY,
      ['review'],
      false,
      new Date(baseTs - 1150).toISOString(),
      writeTemplateMeta(undefined, { targetType: 'journal', defaultTitle: 'Weekly review {{week}}' }) as unknown as JournalTrackerData,
      'template',
      null,
    ),
  ]);
}
