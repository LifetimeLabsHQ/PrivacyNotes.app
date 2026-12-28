// Shared with static-page-theme.ts so heading, body and caption contrast stay in sync.
export const SUMI = {
  bg: '#1D1D1C', card: '#242422', tint: '#262624', line: '#3B3B37', chip: '#41413C',
  ink: '#D6D5D0', sub: '#B6B5AF', muted: '#999993', blue: '#1D2234', footer: '#191918',
};

export const RECEIPT_CSS = `
.pn-receipt-wrap{filter:drop-shadow(0 1px 1px rgba(0,0,0,.08)) drop-shadow(0 6px 14px rgba(0,0,0,.08));transition:transform .35s cubic-bezier(.34,1.56,.64,1)}
.pn-receipt-wrap[data-cancelled]{transform:rotate(0deg) translateY(-3px)}
.pn-receipt-line{position:relative;animation:pn-print .32s cubic-bezier(.22,1,.36,1) both;transition:color .2s ease calc(var(--i)*70ms)}
.pn-receipt-line::after{content:"";position:absolute;inset-inline:-3px;top:52%;height:2px;border-radius:1px;background:var(--wl-cost);transform:scaleX(0);transform-origin:left;transition:transform .16s ease-out calc(var(--i)*70ms)}
[dir=rtl] .pn-receipt-line::after{transform-origin:right}
.pn-receipt-wrap[data-cancelled] .pn-receipt-line{color:var(--wl-muted)}
.pn-receipt-wrap[data-cancelled] .pn-receipt-line::after{transform:scaleX(1)}
.pn-receipt-total,.pn-receipt-total-sum{transition:background-color .3s ease,color .3s ease}
.pn-receipt-wrap[data-cancelled] .pn-receipt-total{background:var(--wl-tint-green);transition-delay:var(--settle)}
.pn-receipt-wrap[data-cancelled] .pn-receipt-total-sum{color:var(--wl-emerald);transition-delay:var(--settle)}
.pn-receipt-stamp{position:absolute;inset-inline:0;top:38%;display:flex;justify-content:center;pointer-events:none}
.pn-receipt-stamp>span{color:var(--wl-emerald);border:3px double currentColor;border-radius:6px;padding:3px 12px;font-weight:900;letter-spacing:.18em;text-transform:uppercase;background:color-mix(in srgb,var(--wl-paper) 70%,transparent);opacity:0;transform:rotate(-14deg) scale(2.4);transition:transform .2s cubic-bezier(.34,1.56,.64,1),opacity .12s}
.pn-receipt-wrap[data-cancelled] .pn-receipt-stamp>span{opacity:.92;transform:rotate(-10deg) scale(1);transition-delay:var(--settle)}
@keyframes pn-print{from{opacity:0;max-height:0;transform:translateY(-6px)}to{opacity:1;max-height:2em}}
.pn-receipt{position:relative;margin-bottom:9px}
.pn-receipt::after{content:"";position:absolute;inset-inline:0;top:100%;height:9px;background:linear-gradient(135deg,var(--wl-paper) 50%,transparent 50%) 0 0/14px 9px repeat-x,linear-gradient(225deg,var(--wl-paper) 50%,transparent 50%) 0 0/14px 9px repeat-x}
.pn-receipt-code{background:repeating-linear-gradient(90deg,var(--wl-ink) 0 2px,transparent 2px 4px,var(--wl-ink) 4px 5px,transparent 5px 8px,var(--wl-ink) 8px 11px,transparent 11px 13px);opacity:.75}
`;

/* Landing-only hover effects (scoped pn-fx- classes) plus the washi palette
   variables (--wl-*) the marketing page is tinted with, both rendered in a
   <style> tag. The palette is scoped to the
   .pn-washi wrapper so the app theme tokens stay untouched; the .dark block
   flips it to the sumi ink set. Every value passes WCAG AA against the
   grounds it is used on - re-check contrast if any value changes. */
export const FX_CSS = `
.pn-washi{
--wl-bg:#F7F1E1;--wl-card:#FCF8EC;--wl-tint:#ECE3C9;
--wl-ink:#1C1917;--wl-sub:#6A6152;--wl-muted:#6F654C;--wl-line:#E0D7BD;
--brand-ink:var(--wl-ink);
--wl-slab:#1C1917;--wl-on-slab:#F7F1E1;--wl-slab-line:#1C1917;--wl-slab-sub:#A9A195;
--wl-edge:#1C1917;
--wl-ink-card:#201B15;--wl-ink-line:#37301F;--wl-ink-text:#D8D2C3;--wl-ink-sub:#A69E8F;
--wl-pro:#1E40AF;
--wl-tint-blue:#E8EAF2;--wl-tint-blue-deep:#E8EAF2;--wl-tint-green:#E4EBD5;--wl-tint-amber:#F7EAB8;
--wl-amber-text:#92400E;--wl-amber-border:#B45309;
--wl-emerald:#065F46;
--wl-cost:#B91C1C;
--wl-paper:#FFFFFF;
--wl-teal:#0B604A;--wl-tint-teal:#DDEFE6;
--wl-chip-border:#1C1917;--wl-chip-text:#1C1917;
--wl-footer:#161210;
--wl-tile-files:#EDE6D3;
--wl-grid-line:rgba(30,64,175,.12);
}
.dark .pn-washi{
--wl-bg:${SUMI.bg};--wl-card:${SUMI.card};--wl-tint:${SUMI.tint};
--wl-ink:${SUMI.ink};--wl-sub:${SUMI.sub};--wl-muted:${SUMI.muted};--wl-line:${SUMI.line};
--wl-slab:#2B2B29;--wl-on-slab:var(--wl-ink);--wl-slab-line:${SUMI.chip};--wl-slab-sub:var(--wl-sub);
--wl-edge:${SUMI.chip};
--wl-ink-card:var(--wl-tint);--wl-ink-line:${SUMI.chip};--wl-ink-text:var(--wl-ink);--wl-ink-sub:var(--wl-sub);
--wl-pro:#1F3170;
--wl-tint-blue:${SUMI.blue};--wl-tint-blue-deep:var(--wl-tint-blue);--wl-tint-green:#1E2A1F;--wl-tint-amber:#2C230F;
--wl-amber-text:#FBBF24;--wl-amber-border:rgba(251,191,36,.55);
--wl-emerald:#34D399;
--wl-cost:#F87171;
--wl-paper:var(--wl-slab);
--wl-teal:#5DCAA5;--wl-tint-teal:#182A25;
--wl-chip-border:${SUMI.chip};--wl-chip-text:#C5C4BE;
--wl-footer:${SUMI.footer};
--wl-tile-files:var(--wl-slab);
--wl-grid-line:rgba(122,155,232,.16);
}
@property --pn-spin{syntax:"<angle>";initial-value:0deg;inherits:false}
.pn-fx-conic-btn{border:2px solid transparent;background:linear-gradient(var(--wl-ink),var(--wl-ink)) padding-box,linear-gradient(var(--wl-ink),var(--wl-ink)) border-box}
.pn-fx-conic-btn:hover,.group:hover .pn-fx-conic-btn{background:linear-gradient(var(--wl-ink),var(--wl-ink)) padding-box,conic-gradient(from var(--pn-spin,0deg),var(--wl-ink) 0 70%,rgb(var(--pn-accent)) 80%,#f59e0b 90%,var(--wl-ink) 100%) border-box;animation:pn-spin 1.2s linear infinite}
@keyframes pn-spin{to{--pn-spin:360deg}}
.pn-fx-conic-tile{border:2px solid transparent;background:linear-gradient(var(--tile-bg),var(--tile-bg)) padding-box,linear-gradient(var(--wl-line),var(--wl-line)) border-box}
.pn-fx-conic-tile:hover{background:linear-gradient(var(--tile-bg),var(--tile-bg)) padding-box,conic-gradient(from var(--pn-spin,0deg),var(--wl-line) 0 68%,rgb(var(--pn-accent)) 80%,#f59e0b 90%,var(--wl-line) 100%) border-box;animation:pn-spin 1.2s linear infinite}
.pn-fx-conic-tile{--tile-bg:var(--tile-bg-l,var(--wl-card))}
.pn-fx-popmix>span{transform:translate(-2px,-2px);box-shadow:3px 3px 0 var(--wl-chip-border);transition:transform .12s ease,box-shadow .12s ease}
.pn-fx-popmix>span:hover{transform:translate(0,0);box-shadow:none}
.pn-fx-amber{background:#f59e0b;border-color:#f59e0b;color:#1c1917;transition:background-color .15s ease,color .15s ease}
.pn-fx-amber:hover{background:transparent;color:var(--wl-amber-text)}
.pn-fx-straighten{transition:transform .25s cubic-bezier(.34,1.56,.64,1),box-shadow .25s ease}
.pn-fx-straighten:hover{transform:rotate(0deg) scale(1.04);z-index:10;box-shadow:0 16px 32px rgba(0,0,0,.14)}
.pn-fx-lift{transition:transform .2s ease,box-shadow .2s ease}
.pn-fx-lift:hover{transform:translateY(-6px);box-shadow:0 14px 28px rgba(0,0,0,.12)}
.pn-fx-track{transition:letter-spacing .2s ease,padding .2s ease}
.pn-fx-track:hover{letter-spacing:.14em;padding-left:1.1rem;padding-right:1.1rem}
.pn-fx-navlink{position:relative}
.pn-fx-navlink::after{content:"";position:absolute;inset-inline-start:0;bottom:-2px;height:2px;width:0;background:var(--pn-fx-underline,rgb(var(--pn-accent)));transition:width .2s ease}
.pn-fx-navlink:hover::after{width:100%}
.pn-fx-shake:hover{animation:pn-headshake .4s ease;background:#fef2f2;border-color:#dc2626;color:#dc2626}
@keyframes pn-headshake{0%,100%{transform:translateX(0)}25%{transform:translateX(-5px)}50%{transform:translateX(5px)}75%{transform:translateX(-3px)}}
.pn-fx-slab{transition:transform .15s ease,box-shadow .15s ease}
.pn-fx-slab:hover{transform:translate(-4px,-4px);box-shadow:6px 6px 0 var(--wl-edge)}
.pn-fx-peek{position:relative;transition:background-color .15s ease,color .15s ease}
.pn-fx-peek::after{content:attr(data-peek);position:absolute;bottom:calc(100% + 5px);inset-inline-start:0;transform-origin:bottom left;transform:translateY(6px) scale(.92);opacity:0;background:var(--wl-ink);color:var(--wl-bg);font-size:var(--fs-meta);font-weight:600;line-height:1;padding:5px 9px;border-radius:7px;white-space:nowrap;pointer-events:none;z-index:2;transition:opacity .15s ease,transform .2s cubic-bezier(.34,1.56,.64,1)}
.pn-fx-peek-end::after{inset-inline-start:auto;inset-inline-end:0;transform-origin:bottom right}
:dir(rtl) .pn-fx-peek::after{transform-origin:bottom right}
:dir(rtl) .pn-fx-peek-end::after{transform-origin:bottom left}
@media (hover:hover){
.pn-fx-peek:hover::after{opacity:1;transform:translateY(0) scale(1)}
.pn-fx-peek:hover{background:var(--wl-ink);color:var(--wl-bg)}
.pn-fx-peek:hover svg{color:var(--wl-bg)}
.pn-fx-peek-pro:hover{background:#f59e0b;border-color:#f59e0b;color:#1c1917}
.pn-fx-peek-pro:hover svg{color:#1c1917}
}
.pn-fx-rank-bar{width:28%;transition:width .55s cubic-bezier(.22,1,.36,1)}
.pn-fx-rank:hover .pn-fx-rank-bar{width:var(--w)}
.pn-fx-rank:hover .pn-fx-rank-row:nth-child(2) .pn-fx-rank-bar{transition-delay:.08s}
.pn-fx-rank:hover .pn-fx-rank-row:nth-child(3) .pn-fx-rank-bar{transition-delay:.16s}
.pn-fx-next-arrow{transform:rotate(90deg);transition:margin-inline-start .4s cubic-bezier(.22,1,.36,1)}
.pn-fx-next:hover .pn-fx-next-arrow{margin-inline-start:14px}
.pn-fx-dose-dot{transform:scale(.55);opacity:.45;transition:transform .28s cubic-bezier(.34,1.56,.64,1),opacity .2s ease}
.pn-fx-dose:hover .pn-fx-dose-dot{transform:scale(1);opacity:1}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(2){transition-delay:0.04s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(3){transition-delay:0.08s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(4){transition-delay:0.12s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(5){transition-delay:0.16s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(6){transition-delay:0.20s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(7){transition-delay:0.24s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(8){transition-delay:0.28s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(9){transition-delay:0.32s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(10){transition-delay:0.36s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(11){transition-delay:0.40s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(12){transition-delay:0.44s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(13){transition-delay:0.48s}
.pn-fx-dose:hover .pn-fx-dose-dot:nth-child(14){transition-delay:0.52s}
.pn-fx-hand-chip{transition:transform .28s cubic-bezier(.34,1.56,.64,1),border-color .2s ease,box-shadow .2s ease}
.pn-fx-hand:hover .pn-fx-hand-chip{transform:translateY(-4px) rotate(-2deg);border-color:var(--wl-emerald);box-shadow:0 8px 16px rgba(0,0,0,.12)}
.pn-fx-hand:hover .pn-fx-hand-chip:nth-child(2){transform:translateY(-4px) rotate(2deg);transition-delay:.08s}
.pn-fx-stamp{position:relative}
.pn-fx-stamp::after{content:attr(data-stamp);position:absolute;top:14px;inset-inline-end:14px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-meta);font-weight:800;letter-spacing:.1em;white-space:nowrap;color:#dc2626;border:2px solid currentColor;padding:2px 8px;border-radius:4px;transform:rotate(8deg) scale(3);opacity:0;pointer-events:none;transition:transform .18s cubic-bezier(.34,1.56,.64,1),opacity .12s}
.pn-fx-stamp:hover::after{transform:rotate(-6deg) scale(1);opacity:1}
.pn-fx-stamp-bright::after{color:#ef4444}
.pn-fx-invert{transition:background-color .2s ease,box-shadow .2s ease}
.pn-fx-invert>div,.pn-fx-invert>p,.pn-fx-invert>svg{transition:color .2s ease}
.pn-fx-invert:hover{background:var(--wl-card);box-shadow:inset 0 0 0 2px var(--wl-ink)}
.pn-fx-invert:hover>div{color:var(--wl-ink)}
.pn-fx-invert:hover>p{color:var(--wl-sub)}
.pn-fx-invert:hover>svg{color:rgb(var(--pn-accent))}
.pn-fx-grid{position:relative;transition:background-color .25s ease}
.pn-fx-grid>*{position:relative}
.pn-fx-grid::before{content:"";position:absolute;inset:0;border-radius:14px;pointer-events:none;background-image:linear-gradient(var(--wl-grid-line) 1px,transparent 1px),linear-gradient(90deg,var(--wl-grid-line) 1px,transparent 1px);background-size:20px 20px;transition:opacity .25s ease}
.pn-fx-grid:hover{background-color:var(--wl-card)}
.pn-fx-grid:hover::before{opacity:0}
.pn-fx-seal-chip{transition:background-color .18s ease,color .18s ease,border-color .18s ease}
.pn-fx-seal:hover .pn-fx-seal-chip{background:var(--wl-ink);color:var(--wl-bg);border-color:var(--wl-ink)}
.pn-fx-seal:hover .pn-fx-seal-chip:nth-child(2){transition-delay:.08s}
.pn-fx-seal:hover .pn-fx-seal-chip:nth-child(3){transition-delay:.16s}
.pn-fx-seal:hover .pn-fx-seal-chip:nth-child(4){transition-delay:.24s}
.pn-fx-draw{position:relative}
.pn-fx-draw-rect{position:absolute;inset:-2px;width:calc(100% + 4px);height:calc(100% + 4px);pointer-events:none}
.pn-fx-draw-rect rect{x:1.5px;y:1.5px;width:calc(100% - 3px);height:calc(100% - 3px);rx:16px;fill:none;stroke:rgb(var(--pn-accent));stroke-width:3;stroke-dasharray:1200;stroke-dashoffset:1200;transition:stroke-dashoffset .6s ease}
.pn-fx-draw:hover .pn-fx-draw-rect rect{stroke-dashoffset:0}
.pn-fx-ants{border:2px solid transparent;background:linear-gradient(var(--tile-bg,var(--wl-tint-amber)),var(--tile-bg,var(--wl-tint-amber))) padding-box,repeating-linear-gradient(45deg,#f59e0b 0 8px,transparent 8px 16px) border-box}
.pn-fx-ants:hover{animation:pn-ants .5s linear infinite}
.pn-fx-fill{background-image:linear-gradient(110deg,rgb(var(--pn-accent)/.10) 50%,transparent 50%);background-size:230% 100%;background-position:100% 0;transition:background-position .3s ease}
.pn-fx-fill:hover{background-position:0 0}
.pn-fx-cal{position:relative}
.pn-fx-cal-week{display:flex;gap:3px;position:relative}
.pn-fx-cal-week>span{flex:1;height:20px;border-radius:5px;background:color-mix(in srgb,var(--wl-teal) 14%,transparent);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-meta);line-height:20px;text-align:center;color:var(--wl-teal)}
.pn-fx-cal-week>.pn-fx-cal-today{background:var(--wl-teal);color:var(--wl-tint-teal);font-weight:700}
.pn-fx-cal-week>.pn-fx-cal-pill{position:absolute;top:-8px;inset-inline-start:calc((100% - 18px) / 7 + 3px);width:calc((100% - 18px) / 7);height:5px;border-radius:3px;background:var(--wl-teal);flex:none;transition:width .45s cubic-bezier(.22,1,.36,1)}
.pn-fx-cal:hover .pn-fx-cal-pill{width:calc((100% - 18px) / 7 * 3 + 6px)}
.pn-fx-cal-bell{transform-origin:50% 0}
.pn-fx-cal:hover .pn-fx-cal-bell{animation:pn-ring .6s ease}
@keyframes pn-ring{0%,100%{transform:rotate(0)}20%{transform:rotate(16deg)}45%{transform:rotate(-13deg)}70%{transform:rotate(7deg)}}
.pn-fx-meds-cap{transform:rotate(-4deg);transition:transform .45s cubic-bezier(.34,1.56,.64,1)}
.pn-fx-meds:hover .pn-fx-meds-cap{transform:rotate(0)}
.pn-fx-meds-fill{width:50%;transition:width .7s cubic-bezier(.22,1,.36,1)}
.pn-fx-meds:hover .pn-fx-meds-fill{width:100%}
.pn-fx-meds-due{transition:opacity .15s ease .25s,transform .2s ease .25s}
.pn-fx-meds-done{opacity:0;transform:translateY(10px);transition:opacity .2s ease .35s,transform .25s cubic-bezier(.34,1.56,.64,1) .35s}
.pn-fx-meds:hover .pn-fx-meds-due{opacity:0;transform:translateY(-10px)}
.pn-fx-meds:hover .pn-fx-meds-done{opacity:1;transform:none}
.pn-fx-meds-next{transition:opacity .2s ease .15s}
.pn-fx-meds:hover .pn-fx-meds-next{opacity:0}
.pn-fx-meds-row{transition:border-color .18s ease}
.pn-fx-meds-ring{transition:background-color .18s ease,border-color .18s ease}
.pn-fx-meds-ring svg{opacity:0;transition:opacity .18s ease}
.pn-fx-meds:hover .pn-fx-meds-row{border-color:var(--wl-emerald)}
.pn-fx-meds:hover .pn-fx-meds-ring{background:var(--wl-emerald);border-color:var(--wl-emerald)}
.pn-fx-meds:hover .pn-fx-meds-ring svg{opacity:1}
.pn-fx-meds:hover .pn-fx-meds-row:nth-child(2),.pn-fx-meds:hover .pn-fx-meds-row:nth-child(2) .pn-fx-meds-ring,.pn-fx-meds:hover .pn-fx-meds-row:nth-child(2) .pn-fx-meds-ring svg{transition-delay:.2s}
.pn-fx-meds:hover .pn-fx-meds-row:nth-child(3),.pn-fx-meds:hover .pn-fx-meds-row:nth-child(3) .pn-fx-meds-ring,.pn-fx-meds:hover .pn-fx-meds-row:nth-child(3) .pn-fx-meds-ring svg{transition-delay:.4s}
.pn-fx-meds-seg{transition:background-color .15s ease,color .15s ease}
.pn-fx-ninja-caret{animation:pn-ninja-blink 1s steps(1) infinite}
.pn-seen{display:block;transition:transform .35s cubic-bezier(.34,1.56,.64,1)}
.pn-seen:hover,.pn-seen:focus-visible{transform:translateY(-4px) scale(1.06)}
.pn-hero-in{animation:pn-hero-in .35s cubic-bezier(.22,1,.36,1) both}
@keyframes pn-hero-in{from{opacity:0;transform:translateY(6px)}}
.pn-hero-totp{animation:pn-hero-totp 30s linear infinite}
@keyframes pn-hero-totp{from{stroke-dashoffset:0}to{stroke-dashoffset:1}}
.pn-hero-mood-line{stroke-dasharray:1;animation:pn-hero-draw 1.2s cubic-bezier(.65,0,.35,1) .1s both}
@keyframes pn-hero-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
.pn-hero-mood-area{animation:pn-hero-fade .8s ease .7s both}
@keyframes pn-hero-fade{from{opacity:0}}
.pn-hero-mood-dot{transform-box:fill-box;transform-origin:center;animation:pn-hero-pop .35s cubic-bezier(.34,1.56,.64,1) both;transition:r .15s ease}
@keyframes pn-hero-pop{from{transform:scale(0)}}
.pn-hero-mood-pulse{transform-box:fill-box;transform-origin:center;animation:pn-hero-pulse 2s ease-out 1.4s infinite;opacity:0}
@keyframes pn-hero-pulse{from{transform:scale(.6);opacity:.5}to{transform:scale(2.2);opacity:0}}
@keyframes pn-ninja-blink{50%{opacity:0}}
.pn-hero-ch{display:inline-block;white-space:pre;transition:color 120ms ease,opacity 120ms ease,transform 140ms cubic-bezier(.22,1,.36,1)}
.pn-hero-ch-scram{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:500;font-size:.86em;color:color-mix(in srgb,rgb(var(--pn-accent)) 72%,var(--wl-muted))}
.pn-hero-ch-edge{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600;font-size:.88em;color:rgb(var(--pn-accent));text-shadow:0 0 12px color-mix(in srgb,rgb(var(--pn-accent)) 50%,transparent)}
.pn-hero-ch-settled{animation:pn-hero-settle 180ms cubic-bezier(.22,1,.36,1) both}
@keyframes pn-hero-settle{from{opacity:.45;transform:translateY(2px)}to{opacity:1;transform:translateY(0)}}
.pn-seam .fl-pill{--tw-accent:rgb(var(--pn-accent));--tw-ink:var(--wl-ink);--tw-muted:var(--wl-sub);--tw-danger:var(--wl-cost);background:var(--wl-card);border-color:var(--wl-line);color:var(--wl-sub)}
.pn-seam .fl-btn{border-color:var(--wl-line);color:var(--wl-sub)}
.pn-seam .fl-btn:hover{color:var(--wl-ink);border-color:var(--wl-edge)}
.pn-fx-ribbon{position:relative;overflow:hidden}
.pn-fx-ribbon::before{content:"";position:absolute;top:-2px;inset-inline-end:26px;width:22px;height:40px;background:rgb(var(--pn-accent));clip-path:polygon(0 0,100% 0,100% 100%,50% 74%,0 100%);transition:top .3s cubic-bezier(.34,1.56,.64,1)}
.pn-fx-ribbon:hover::before{top:-44px}
.pn-fx-ribbon-ink::before{background:#60A5FA}
.dark .pn-fx-ribbon-ink::before{background:#2563EB}
@keyframes pn-ants{to{background-position:0 0,22.6px 0}}
.pn-fx-type:hover .pn-fx-icons svg{animation:pn-icon-type .12s ease both}
.pn-fx-type:hover .pn-fx-icons svg:nth-child(1){animation-delay:.08s}
.pn-fx-type:hover .pn-fx-icons svg:nth-child(2){animation-delay:.32s}
.pn-fx-type:hover .pn-fx-icons svg:nth-child(3){animation-delay:.56s}
.pn-fx-type:hover .pn-fx-icons svg:nth-child(4){animation-delay:.8s}
@keyframes pn-icon-type{from{opacity:0}to{opacity:1}}
.pn-fx-arrow::after{content:"\\2192";width:0;overflow:hidden;display:inline-block;transition:width .2s ease}
:dir(rtl) .pn-fx-arrow::after{content:"\\2190"}
.pn-fx-arrow:hover::after{width:1.1em}
.pn-sticky{animation:pn-sticky-in .22s ease}
@keyframes pn-sticky-in{from{transform:translateY(-100%)}to{transform:translateY(0)}}
/* Touch devices: iOS synthesizes :hover on tap and then HOLDS it until you
   tap elsewhere, so every infinite hover animation here keeps running after a
   tap - the conic border spins forever behind the App button people actually
   press. Park the looping ones where there is no real pointer. The static
   halves of those rules (the gradient, the scanlines) stay; they cost one
   paint, not a frame budget. */
@media (hover:none){.pn-fx-conic-btn:hover,.group:hover .pn-fx-conic-btn,.pn-fx-conic-tile:hover,.pn-fx-ants:hover,.pn-fx-cal:hover .pn-fx-cal-bell{animation:none!important}}
@media (prefers-reduced-motion:reduce){.pn-sticky,.pn-fx-conic-btn,.pn-fx-conic-tile,.pn-fx-popmix>span,.pn-fx-shake:hover,.pn-fx-slab,.pn-fx-stamp::after,.pn-fx-peek,.pn-fx-peek::after,.pn-fx-rank-bar,.pn-fx-next-arrow,.pn-fx-dose-dot,.pn-fx-hand-chip,.pn-fx-type:hover .pn-fx-icons svg,.pn-fx-ants:hover,.pn-fx-seal-chip,.pn-fx-fill,.pn-fx-cal-pill,.pn-fx-cal-bell,.pn-fx-meds-cap,.pn-fx-meds-fill,.pn-fx-meds-due,.pn-fx-meds-done,.pn-fx-meds-next,.pn-fx-meds-row,.pn-fx-meds-ring,.pn-fx-meds-ring svg,.pn-fx-meds-seg,.pn-fx-ninja-caret,.pn-seen,.pn-receipt-wrap,.pn-receipt-line,.pn-receipt-line::after,.pn-receipt-total,.pn-receipt-total-sum,.pn-receipt-stamp>span,.pn-hero-in,.pn-hero-ch,.pn-hero-ch-settled,.pn-hero-totp,.pn-hero-mood-line,.pn-hero-mood-area,.pn-hero-mood-dot,.pn-hero-mood-pulse{animation:none!important;transition:none!important}}
`;
