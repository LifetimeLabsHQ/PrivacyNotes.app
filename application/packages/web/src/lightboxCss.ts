// The full-screen screenshot viewer of /changelog, /themes and the homepage's
// Ninja gallery, all driven by /static-pages.js. Static pages inline it; the
// homepage imports it on demand to keep it off the boot path. Plain data, so a
// Node build can read it. The picture's width comes from its shape (--lb-ar,
// --lb-nw from the script): shrunk by the height limit alone, it left the
// figure, and the dock under it, at the picture's full width.
export const LIGHTBOX_CSS = `.cl-lb{--lb-h:max(200px,calc(100dvh - 40px - var(--lb-dock,70px)));--lb-w:min(calc(100vw - 152px),1600px);position:fixed;inset:0;z-index:100;background:rgba(8,10,14,.88);display:flex;align-items:safe center;justify-content:center;padding:20px 76px;overflow-y:auto}
.cl-lb[hidden]{display:none}
.cl-lb .lb-fig{display:flex;flex-direction:column;max-width:100%}
.cl-lb img{display:block;max-width:min(100%,1600px);max-height:var(--lb-h);width:auto;height:auto;border-radius:10px 10px 0 0;background:var(--bg)}
.cl-lb[style*="--lb-ar"]:not(.lb-zoom) .lb-fig>img{width:min(var(--lb-w),var(--lb-nw),calc(var(--lb-h) * var(--lb-ar)));max-width:none}
.cl-lb .lb-dock{width:0;min-width:100%;container-type:inline-size;padding-block:12px;padding-inline:16px 12px;border-radius:0 0 10px 10px;background:#161a20;border-top:1px solid rgba(255,255,255,.08);color:#e7e9ec;text-align:start}
.cl-lb .lb-in{display:flex;align-items:center;gap:10px 20px}
.cl-lb .lb-main{display:flex;align-items:center;gap:12px;flex:1;min-width:0}
.cl-lb .lb-icon{width:40px;height:40px;flex-shrink:0;padding:3px;border-radius:10px;border:1px solid;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,.35)}
.cl-lb .lb-icon[hidden]{display:none}
.cl-lb .lb-icon img{display:block;width:100%;height:100%;max-width:none;max-height:none;border-radius:0;background:none;object-fit:contain;filter:drop-shadow(0 1px 2px rgba(0,0,0,.28))}
@container (max-width:620px){.cl-lb .lb-in{flex-direction:column;align-items:stretch}.cl-lb .lb-acts{width:100%;flex-wrap:wrap}.cl-lb .lb-btn{flex:1 1 auto}}
.cl-lb .lb-info{flex:1;min-width:0}
.cl-lb .lb-head{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 12px}
.cl-lb .lb-t{margin:0;font-size:var(--fs-body);line-height:1.45}
.cl-lb.lb-code .lb-t{color:#fff;font-size:var(--fs-heading);font-weight:650;line-height:1.3}
.cl-lb .lb-m{margin:0;color:#a3a9b2;font-size:var(--fs-compact);font-variant-numeric:tabular-nums}
.cl-lb .lb-m a{color:#d6dae0;text-decoration:none}
.cl-lb .lb-m a:hover{color:#fff;text-decoration:underline}
.cl-lb .lb-d{margin:3px 0 0;max-width:72ch;color:#c3c8cf;font-size:var(--fs-body);line-height:1.5;text-wrap:pretty}
.cl-lb .lb-m[hidden],.cl-lb .lb-d[hidden]{display:none}
.cl-lb .lb-acts{display:flex;gap:8px;flex-shrink:0}
.cl-lb .lb-acts:not(:has(>.lb-btn:not([hidden]))){display:none}
.cl-lb .lb-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 12px;border:1px solid rgba(255,255,255,.18);border-radius:9px;background:rgba(255,255,255,.08);color:#fff;font:inherit;font-size:var(--fs-body);font-weight:600;line-height:1.3;text-decoration:none;white-space:nowrap;cursor:pointer}
.cl-lb .lb-btn:hover{background:rgba(255,255,255,.16);text-decoration:none}
.cl-lb .lb-btn:focus-visible{outline:2px solid #fff;outline-offset:2px}
.cl-lb .lb-btn[hidden]{display:none}
.cl-lb .lb-btn kbd{margin-inline-start:2px;padding:0 5px;border:1px solid rgba(255,255,255,.28);border-radius:5px;background:rgba(255,255,255,.12);box-shadow:none;font:inherit;font-size:var(--fs-small);line-height:17px;color:#f1f5f9;font-variant-numeric:tabular-nums}
.cl-lb>button{position:absolute;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border:0;border-radius:10px;background:rgba(255,255,255,.1);color:#fff;cursor:pointer}
.cl-lb>button:hover{background:rgba(255,255,255,.2)}
.cl-lb .lb-x{top:16px;inset-inline-end:16px}
.cl-lb .lb-p{left:16px;top:50%;margin-top:-22px}
.cl-lb .lb-n{right:16px;top:50%;margin-top:-22px}
.cl-lb>button[hidden]{display:none}
.cl-lb img.lb-zoomable{cursor:zoom-in}
.cl-lb.lb-zoom{display:block;padding:0;overflow:auto;overscroll-behavior:contain;background:#08090c}
.cl-lb.lb-zoom .lb-fig{flex-direction:row;align-items:center;max-width:none;width:max-content;min-height:100%}
.cl-lb .lb-tap{display:none}
@media(hover:none){.cl-lb img.lb-zoomable~.lb-dock .lb-tap{display:inline}}
.cl-lb.lb-zoom img{max-width:none;max-height:none;border-radius:0;cursor:zoom-out}
.cl-lb.lb-zoom .lb-dock,.cl-lb.lb-zoom .lb-p,.cl-lb.lb-zoom .lb-n{display:none}
.cl-lb.lb-zoom .lb-x{position:fixed}
@media(max-height:520px) and (min-width:641px){.cl-lb{--lb-h:calc(100dvh - 40px);--lb-w:calc(100vw - 440px)}.cl-lb .lb-fig{flex-direction:row;align-items:center;gap:8px}.cl-lb img{max-height:calc(100dvh - 40px);max-width:calc(100vw - 440px);border-radius:10px}.cl-lb .lb-dock{width:280px;min-width:0;max-height:calc(100dvh - 40px);overflow-y:auto;border-radius:10px;border-top:0}.cl-lb .lb-in{width:100%}}
@media(max-width:640px){.cl-lb{--lb-h:max(160px,calc(100dvh - 144px - var(--lb-dock,70px)));--lb-w:calc(100vw - 16px);padding:68px 8px 76px}.cl-lb .lb-p,.cl-lb .lb-n{top:auto;bottom:16px;margin:0}}`;
