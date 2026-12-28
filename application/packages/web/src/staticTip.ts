/**
 * The CSS tooltip of pages without React (site footer, /changelog): draws
 * `data-tip` like the app's HoverLabel. Put `tip` and a place class
 * (`tip-start` or `tip-above-end`) on the element; `.done` keeps the tip shown.
 * Spec: packages/web/src/HoverLabel.tsx (TIP_SKIN and positionClasses)
 */
export const STATIC_TIP_CSS = `.tip{position:relative}
.tip::after{content:attr(data-tip);position:absolute;z-index:2;padding:3px 8px;border:1px solid #262626;border-radius:5px;background:#171717;color:#f5f5f5;font:400 var(--fs-small)/16px Inter,system-ui,sans-serif;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .12s,transform .12s}
:root[data-theme=dark] .tip::after{background:#262626;border-color:#404040}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .tip::after{background:#262626;border-color:#404040}}
.tip-start::after{inset-inline-end:100%;top:50%;margin-inline-end:8px;transform:translate(2px,-50%)}
:dir(rtl) .tip-start::after{transform:translate(-2px,-50%)}
.tip-start:is(:hover,:focus-visible,.done)::after{opacity:1;transform:translate(0,-50%)}
.tip-above-end::after{inset-inline-end:0;bottom:100%;margin-bottom:8px;transform:translateY(2px)}
.tip-above-end:is(:hover,:focus-visible,.done)::after{opacity:1;transform:none}
@media (hover:none){.tip:hover:not(.done)::after{opacity:0}}
@media (prefers-reduced-motion:reduce){.tip::after{transition:none}}`;
