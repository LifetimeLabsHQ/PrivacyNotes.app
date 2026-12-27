import { MENU_PATH_CSS } from './help-path-vocab.mjs';

export const ASK_CSS = `
.ask{margin:30px 0 0;padding:18px 20px;border:1px solid var(--ok-line);background:var(--ok-bg);border-radius:12px}
.ask-head{display:flex;gap:13px;align-items:flex-start}
.ask-ico{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:9px;background:var(--ok);color:var(--ok-bg)}
.ask h2{margin:0 0 4px;font-size:var(--fs-title);font-weight:700;color:var(--ok);letter-spacing:-.01em}
.ask-head p{margin:0;color:var(--muted);font-size:var(--fs-body);line-height:1.6}
.ask-steps{margin:15px 0 0;padding:0;list-style:none;counter-reset:askstep}
.ask-steps li{counter-increment:askstep;position:relative;padding-inline-start:31px;margin:0 0 8px;font-size:var(--fs-body);line-height:1.5;color:var(--fg)}
.ask-steps li:last-child{margin-bottom:0}
.ask-steps li::before{content:counter(askstep);position:absolute;inset-inline-start:0;top:0;width:20px;height:20px;border-radius:99px;background:var(--ok);color:var(--ok-bg);font-size:var(--fs-small);font-weight:700;display:flex;align-items:center;justify-content:center}
.ask-q{display:flex;flex-direction:column;gap:6px;margin:15px 0 0}
.ask-q[hidden]{display:none}
.ask-input{width:100%;padding:9px 12px;border:1px solid var(--ok-line);border-radius:8px;background:var(--bg);color:var(--fg);font-family:inherit;font-size:var(--fs-body);line-height:1.4;outline:none;transition:border-color .13s ease}
.ask-input::placeholder{color:var(--faint)}
.ask-input:focus{border-color:var(--ok)}
.ask-launch{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:13px 0 0}
.ask-launch-lbl{flex:0 0 100%;font-size:var(--fs-compact);font-weight:600;color:var(--muted)}
.btn-ok-ghost{display:inline-flex;align-items:center;gap:5px;height:32px;padding:0 12px;border:1px solid var(--ok-line);border-radius:8px;background:var(--bg);color:var(--ok);font-size:var(--fs-compact);font-weight:600;line-height:1;white-space:nowrap;text-decoration:none;transition:border-color .13s ease}
.btn-ok-ghost:hover{border-color:var(--ok);text-decoration:none}
.ask-more{margin:14px 0 0}
.ask-more summary{display:inline-flex;align-items:center;gap:10px;cursor:pointer;list-style:none}
.ask-more summary::-webkit-details-marker{display:none}
.sum-lbl{display:inline-flex;align-items:center;gap:8px;padding:0 14px;height:32px;border:1px solid var(--ok);border-radius:8px;font-size:var(--fs-compact);font-weight:600;color:var(--ok)}
.sum-lbl:hover{background:var(--bg)}
.sum-lbl::after{content:'';width:6px;height:6px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);margin-block-start:-4px}
/* The chevrons here use PHYSICAL borders while every other rule in this block is logical, on purpose: a down-pointing arrow means the same thing in both directions, and border-inline-end turns it sideways under dir=rtl. */
.ask-more[open] .sum-lbl::after{transform:rotate(-135deg);margin-block-start:2px}
.ask-act{margin:13px 0 0}
/* One rule for both copy buttons, the compact one on the summary row and the
   long one under the prompt. Matching the 32px height to .sum-lbl is what
   makes the pair read as one control rather than two stacked things. */
.btn-ok{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 14px;border:0;border-radius:8px;background:var(--ok);color:var(--ok-bg);font-family:inherit;font-size:var(--fs-compact);font-weight:600;line-height:1;white-space:nowrap;cursor:pointer;transition:filter .13s ease,transform .13s ease}
.btn-ok:hover{filter:brightness(1.09)}
.btn-ok:active{transform:scale(.95)}
.btn-ok .ic{display:inline-flex}
.btn-ok .ic-done{display:none}
.btn-ok.on{animation:ask-pop .34s ease}
.btn-ok.on .ic-copy{display:none}
.btn-ok.on .ic-done{display:inline-flex}
@keyframes ask-pop{0%{transform:scale(1)}35%{transform:scale(1.09)}70%{transform:scale(.98)}100%{transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.btn-ok{transition:none}.btn-ok.on{animation:none}.btn-ok:active{transform:none}}
.ask pre{margin:13px 0 0;padding:13px 15px;border:1px solid var(--ok-line);border-radius:9px;background:var(--bg);color:var(--fg);font-size:var(--fs-compact);line-height:1.55;white-space:pre-wrap;overflow-x:auto}
/* display:flex + width:fit-content, NOT inline-flex: an inline-level box has its vertical margins ignored for line-box height, so margin-block-end here did nothing and the gap below the pill was whatever the grid happened to give - which differs between the wide layout and the reordered narrow one. Block-level shrink-wrap keeps the pill hugging its text and makes both margins real. */
.askmini{display:flex;width:fit-content;align-items:center;gap:8px;margin:18px 0 22px;padding:7px 14px;border:1px solid var(--ok-line);background:var(--ok-bg);border-radius:99px;font-size:var(--fs-compact);font-weight:600;color:var(--ok);text-decoration:none}
.askmini:hover{text-decoration:none;border-color:var(--ok)}
.askmini-arr{width:6px;height:6px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);margin-block-start:-4px}
.ask .askwarn{display:flex;gap:9px;align-items:flex-start;margin:17px 0 0;padding-block-start:14px;border-block-start:1px solid var(--ok-line);font-size:var(--fs-compact);font-weight:600;line-height:1.5;color:var(--fg)}
.ask .askwarn svg{flex:0 0 auto;color:var(--ok);margin-block-start:1px}
.prose > :not(.example) + .example{margin-top:26px}
.prose > .example:last-child{margin-bottom:0}
`;

/** Styles shared by hub, leaves, and guides. */
export const HELP_SHARED_CSS = `
.entry{border-top:1px solid var(--line)}
.eyebrow + .entry{border-top:0}
.entry[hidden]{display:none}
summary{display:flex;align-items:center;gap:12px;padding:18px 0;cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
summary .q{flex:1;font-size:var(--fs-title);font-weight:600;letter-spacing:-.01em}
summary:hover .q{color:var(--accent)}
.chev{flex:0 0 auto;width:10px;height:10px;border-right:2px solid var(--faint);border-bottom:2px solid var(--faint);transform:rotate(45deg);transition:transform .15s ease;margin-top:-4px}
details[open] .chev{transform:rotate(-135deg);margin-top:4px}
.a{padding:0 0 22px}
.a p{margin:0 0 12px;font-size:var(--fs-row);color:var(--muted)}\n.cbx{display:flex;flex-wrap:wrap;align-items:center;gap:9px 10px;margin:0 0 12px;padding:9px 10px 9px 13px;border:1px solid var(--line);border-radius:9px;background:var(--rail)}\n.cbx code{flex:1 1 210px;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-compact);line-height:1.5;color:var(--fg);word-break:break-all}\n.cbx .btn-ok{flex:none;margin-inline-start:auto}\n.lst{margin:0 0 14px;padding-inline-start:19px;list-style:disc}\n.lst li{margin:0 0 7px;font-size:var(--fs-row);color:var(--muted);line-height:1.65}\n.lst strong{color:var(--fg)}\n.lst code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-compact);color:var(--fg);overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate}\n.bdg{display:block;width:max-content;max-width:100%;margin:0 0 14px;transition:opacity .15s ease}\n.bdg:hover{opacity:.82}\n.bdg img{display:block;height:48px;width:auto}\n.dlb{display:inline-flex;align-items:center;gap:8px;width:max-content;max-width:100%;margin:0 0 14px;padding:9px 14px;border:1px solid var(--line);border-radius:9px;background:var(--rail);color:var(--fg);font-size:var(--fs-body);font-weight:500;text-decoration:none;transition:border-color .15s ease}\n.dlb:hover{border-color:var(--accent);text-decoration:none}\n.dlb .ic{display:flex;flex:none;color:var(--accent)}
.a p:last-child{margin-bottom:0}
/* Inline code and menu paths inside prose. Code is a literal the reader
   types or pastes, so it reads as a monospace chip; a menu path is a place
   to click, so it reads as the app's own labels in a breadcrumb, never as
   code (help-center.md rule 12). Both clone their box across a line break. */
:is(.a,.leaf-body,.guide-body) :is(p,li) code:not([class]){font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.86em;color:var(--fg);background:var(--chip);border-radius:5px;padding:.12em .4em;overflow-wrap:anywhere;-webkit-box-decoration-break:clone;box-decoration-break:clone;direction:ltr;unicode-bidi:isolate}
${MENU_PATH_CSS}
.a-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
.a-act{display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border:1px solid var(--line);border-radius:999px;background:none;color:var(--muted);font:inherit;font-size:var(--fs-compact);font-weight:500;line-height:1.3;text-decoration:none;cursor:pointer;transition:border-color .15s ease,color .15s ease}
.a-act:hover{border-color:var(--accent);color:var(--accent);text-decoration:none}
.a-act svg{flex:0 0 auto;color:var(--accent)}
/* .langmenu / .langlist moved to CHROME_CSS (static-page-chrome.ts): the
   footer renders one too, and the footer is that module's. Only the
   suggest banner below is Help-specific. */
.lang-banner{display:flex;align-items:center;gap:6px;width:max-content;max-width:100%;margin:0 0 14px;padding:5px 6px 5px 12px;border:1px solid var(--line);border-radius:99px;background:var(--imp-bg)}
.lang-banner a{display:inline-flex;align-items:center;gap:8px;font-size:var(--fs-body);font-weight:600;color:var(--accent);text-decoration:none}
.lang-banner a svg{width:20px;height:14px;border-radius:2px}
.lang-banner button{border:0;background:none;cursor:pointer;color:var(--faint);font-size:var(--fs-body);line-height:1;padding:5px 7px;border-radius:99px}
.lang-banner button:hover{color:var(--fg)}
/* flow-root + a FLOATED tile, not a flex row: as a flex item the tile reserved
   its column for the whole head, so on a phone every line of the lead wrapped
   short against an icon that had ended several lines earlier. Floated, the
   text runs full width the moment it clears the tile. flow-root contains the
   float, so a tile taller than its text still cannot ride over the pill below.
   The tile is emitted BEFORE .head-txt in the markup because a float only
   wraps the content that follows it. */
.head-row{display:flow-root}
.head-txt{min-width:0}
/* float:right plus a dir=rtl mirror, rather than the logical float:inline-end:
   that value is recent enough that a browser which ignores it drops the float
   altogether, and the pair below costs one line. */
.app-tile{float:right;margin-inline-start:24px;margin-block-end:12px;width:96px;height:96px;background:var(--chip);border-radius:22px;display:flex;align-items:center;justify-content:center}
[dir=rtl] .app-tile{float:left}
.app-tile img{width:72px;height:72px;object-fit:contain}
.feedback{margin:22px 0 0}
.feedback p{margin:0 0 10px;color:var(--muted);font-size:var(--fs-body)}
${ASK_CSS}
.fb-links{display:flex;gap:8px;flex-wrap:wrap}
/* The published-document rows. A monospace file name is the whole point of the block, so it takes the weight the topic labels take and drops a step in size to stay on one line inside the 208px rail: THREAT_MODEL.md is the longest name we ship and it fits at 12.5px. It carries dir="auto" like every other file name the app renders, and therefore must NOT stretch the way a topic label does: a stretched box under dir=rtl aligns its LTR name to the far edge and leaves a hole beside the icon. Shrink-wrapping puts the name against its mark in both directions. */
.rlbl-mono{flex:0 1 auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-compact);font-weight:600}
/* A topic label wraps to a second line rather than losing its end: a translation runs longer than the English, and a cut topic name is a topic nobody can read. The icon and the count stay on the first line. */
.ritem.rt{align-items:flex-start}
.ritem.rt svg,.ritem.rt .rct{margin-block-start:2px}
.ritem.rt .rlbl{white-space:normal;overflow:visible;line-height:1.3;overflow-wrap:anywhere}
.rail-note{margin:8px 10px 0;font-size:var(--fs-small);line-height:1.5;color:var(--faint)}
/* The page shell (.wrap width, .pcols grid, .rail-col, .ritem, .search,
   .count, mark) lives in CHROME_CSS - every static page uses it now, not
   just Help. Only the Help-specific pieces are below. */
.crumb{grid-area:crumb;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-meta);font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--faint);margin:4px 0 14px}
.crumb a{color:var(--accent);text-decoration:none}
.crumb a:hover{text-decoration:underline}
.crumb .sep{margin:0 7px;color:var(--faint)}
.sresults{display:flex;flex-direction:column;gap:2px;margin:10px 0 0}
.sresults[hidden]{display:none}
.sr-item{padding:9px 12px;border-radius:9px;font-size:var(--fs-row);line-height:1.4;color:var(--muted);text-decoration:none}
.sr-item:hover,.sr-item.on{background:var(--imp-bg);color:var(--accent);text-decoration:none}
.sr-all{color:var(--accent);font-weight:600}
.leaf-hub{margin-top:38px;padding-top:26px;border-top:1px solid var(--line)}
.lh-title{margin:0 0 6px;font-size:var(--fs-display);font-weight:800;letter-spacing:-.02em;color:var(--fg)}
.leaf-hub .sub{margin:0;font-size:var(--fs-body);color:var(--muted)}
.leaf-hub .search{margin-top:14px}
.rail-group + .rail-group{margin-top:22px}
@media(width > 860px){.rail-group[open] summary{display:none}}
@media(max-width:860px){
#faq-count:empty{display:none}
#faq-rail{margin-top:0}
.rail-group{border:1px solid var(--line);border-radius:12px;background:var(--card)}
.rail-group + .rail-group{margin-top:8px}
.rail-group summary{min-height:44px;padding:8px 14px;gap:9px;font-size:var(--fs-body);font-weight:600}
.rail-group summary:hover,.rail-group[open] summary{color:var(--accent)}
.rail-group .chev{margin-inline-start:auto}
.rail-group .eyebrow{display:none}
.rail-group .rail{flex-flow:column nowrap;gap:0;max-height:min(50dvh,360px);overflow-y:auto;overscroll-behavior:contain;padding:4px;border-top:1px solid var(--line)}
.rail-group .ritem{align-items:center;min-height:44px;border:0;border-radius:8px;font-size:var(--fs-body)}
.rail-group .rlbl{flex:1;white-space:normal;overflow-wrap:anywhere}
.rail-group .rlbl-mono{flex:0 1 auto}
@supports (reading-flow:flex-visual){
.rail-group .rail{reading-flow:flex-visual}
.rail-group .dim{order:1}
}
.rail-note{margin-bottom:8px}
/* Leaf & guide: topics under the breadcrumb, the documents and the guides below the article. The documents go under rather than over it, unlike on the desktop rail: a sticky column is scanned whole, and a phone reads top to bottom, so anything above the answer is something the reader has to get past. */
body[data-static-page="help-leaf"] .pcols,
body[data-static-page="help-guide"] .pcols{grid-template-areas:'crumb' 'topics' 'head' 'body' 'sources' 'guides'}
body[data-static-page="help-leaf"] .rail-col,
body[data-static-page="help-guide"] .rail-col{display:contents}
.rail-topics{grid-area:topics}
.rail-sources{grid-area:sources}
.rail-guides{grid-area:guides}
body[data-static-page="help-leaf"] .col-head,
body[data-static-page="help-guide"] .col-head{margin-top:18px}
.app-tile{width:72px;height:72px;border-radius:18px}
.app-tile img{width:54px;height:54px}
}`;
