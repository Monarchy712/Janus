/**
 * Inline CSS and JavaScript for the static site (ADR-028). No external resources: system fonts only, no CDNs,
 * no fetch. The page is complete without the script; the script adds the theme toggle, copy buttons, tabs,
 * chart tooltips, legend toggles and table-of-contents highlighting.
 */

export const CSS = `
:root{color-scheme:light;
--bg:#f7f7f5;--surface:#ffffff;--surface2:#f1f2f4;--text:#1b1d21;--muted:#545b66;--line:#e1e3e8;--grid:#eceef1;
--accent:#1f4fd1;--accent-bg:#e9efff;--focus:#1f4fd1;
--pos:#16753a;--neg:#b42318;--pos-bg:#e8f5ec;--neg-bg:#fdecea;
--c1:#475569;--c2:#c2410c;--c3:#7c3aed;--c4:#0f766e;--hist:#1b1d21;--wmark:#b42318;
--exact-bg:#e6f4ea;--exact-fg:#14532d;--est-bg:#fef3c7;--est-fg:#78350f;--rea-bg:#e0e7ff;--rea-fg:#1e3a8a;
--warn-bg:#fff7ed;--warn-fg:#7c2d12;--code-bg:#f1f2f4;--shadow:0 1px 2px rgba(16,24,40,.05),0 1px 3px rgba(16,24,40,.06)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){color-scheme:dark;
--bg:#0e1014;--surface:#161a21;--surface2:#1d222b;--text:#e8eaed;--muted:#a7aeb9;--line:#2b313b;--grid:#232832;
--accent:#8fb0ff;--accent-bg:#1b2540;--focus:#8fb0ff;
--pos:#5ad08a;--neg:#ff8a80;--pos-bg:#14281c;--neg-bg:#2e1715;
--c1:#b4c0d3;--c2:#fb923c;--c3:#c4b5fd;--c4:#5eead4;--hist:#e8eaed;--wmark:#ff8a80;
--exact-bg:#143021;--exact-fg:#a7f3c4;--est-bg:#33270b;--est-fg:#fcd98b;--rea-bg:#1c2547;--rea-fg:#c7d2fe;
--warn-bg:#2b1d10;--warn-fg:#fdc89a;--code-bg:#1d222b;--shadow:none}}
:root[data-theme=dark]{color-scheme:dark;
--bg:#0e1014;--surface:#161a21;--surface2:#1d222b;--text:#e8eaed;--muted:#a7aeb9;--line:#2b313b;--grid:#232832;
--accent:#8fb0ff;--accent-bg:#1b2540;--focus:#8fb0ff;
--pos:#5ad08a;--neg:#ff8a80;--pos-bg:#14281c;--neg-bg:#2e1715;
--c1:#b4c0d3;--c2:#fb923c;--c3:#c4b5fd;--c4:#5eead4;--hist:#e8eaed;--wmark:#ff8a80;
--exact-bg:#143021;--exact-fg:#a7f3c4;--est-bg:#33270b;--est-fg:#fcd98b;--rea-bg:#1c2547;--rea-fg:#c7d2fe;
--warn-bg:#2b1d10;--warn-fg:#fdc89a;--code-bg:#1d222b;--shadow:none}
*,*::before,*::after{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:72px;-webkit-text-size-adjust:100%}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;overflow-wrap:break-word}
a{color:var(--accent);text-underline-offset:2px}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:3px solid var(--focus);outline-offset:2px;border-radius:4px}
code,pre,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:.88em}
code{background:var(--code-bg);padding:.1em .35em;border-radius:4px;word-break:break-all}
pre{background:var(--code-bg);padding:12px 14px;border-radius:8px;overflow-x:auto;margin:0;line-height:1.5}
pre code{background:none;padding:0;word-break:normal}
h1,h2,h3,h4{line-height:1.25;margin:0}
h2{font-size:1.6rem;letter-spacing:-.01em}
h3{font-size:1.15rem;margin:28px 0 10px}
h4{font-size:1rem;margin:0 0 6px}
p{margin:0 0 12px}
ul,ol{margin:0 0 12px;padding-left:1.3em}
li{margin:4px 0}
.skip{position:absolute;left:-999px;top:8px;background:var(--surface);padding:8px 12px;z-index:100;border-radius:6px}
.skip:focus{left:8px}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}

/* top bar */
.topbar{position:sticky;top:0;z-index:50;background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:saturate(1.4) blur(8px);-webkit-backdrop-filter:saturate(1.4) blur(8px);border-bottom:1px solid var(--line)}
.topbar-in{max-width:1240px;margin:0 auto;padding:10px 16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.brand{font-weight:700;font-size:1.1rem;color:var(--text);text-decoration:none;display:flex;align-items:center;gap:8px}
.brand svg{width:26px;height:26px}
.topbar .spacer{flex:1}
.toplinks{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--surface);color:var(--text);padding:6px 12px;border-radius:8px;font:inherit;font-size:.9rem;text-decoration:none;cursor:pointer;line-height:1.3;min-height:36px}
.btn:hover{border-color:var(--muted)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--surface)}
:root[data-theme=dark] .btn.primary{color:#0e1014}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .btn.primary{color:#0e1014}}
.btn svg{width:16px;height:16px}
.toc-mobile{display:none}
.pool-label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
@media (max-width:640px){.pool-label,.hide-sm{display:none}.topbar-in{flex-wrap:nowrap;gap:8px}}

/* pool switcher */
.switcher{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0 0}
.switcher a{display:block;padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:var(--surface);text-decoration:none;color:var(--text);min-width:0;flex:1 1 240px}
.switcher a[aria-current=page]{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent) inset;background:var(--accent-bg)}
.switcher .k{display:block;font-size:.78rem;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
.switcher .v{font-weight:600}

/* layout */
.wrap{max-width:1240px;margin:0 auto;padding:0 16px;display:grid;grid-template-columns:230px minmax(0,1fr);gap:40px}
.toc{position:sticky;top:76px;align-self:start;max-height:calc(100vh - 92px);overflow:auto;padding:28px 0 24px;font-size:.92rem}
.toc ol{list-style:none;padding:0;margin:0;counter-reset:t}
.toc li{margin:0}
.toc a{display:block;padding:5px 10px;border-radius:6px;color:var(--muted);text-decoration:none;border-left:2px solid transparent}
.toc a:hover{color:var(--text);background:var(--surface2)}
.toc a.active{color:var(--text);border-left-color:var(--accent);background:var(--surface2);font-weight:600}
.toc .toc-h{font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:0 10px 8px}
main{min-width:0;padding:8px 0 64px;max-width:920px}
section{padding:44px 0 8px;border-top:1px solid var(--line)}
section:first-of-type{border-top:0}
.sec-head{display:flex;align-items:baseline;gap:12px;margin-bottom:14px}
.sec-num{font-size:.85rem;color:var(--muted);font-variant-numeric:tabular-nums;min-width:1.6em}
.lead{font-size:1.08rem;color:var(--text)}
.muted{color:var(--muted)}
.small{font-size:.88rem}
.top-link{display:inline-block;margin:18px 0 0;font-size:.85rem}
@media (max-width:1100px){.wrap{grid-template-columns:minmax(0,1fr);gap:0}.toc{display:none}.toc-mobile{display:block}main{max-width:none}}
.toc-mobile summary{cursor:pointer;list-style:none;min-height:36px;display:inline-flex}
.toc-mobile summary::-webkit-details-marker{display:none}
.toc-mobile[open] .toc-pop{display:block}
.toc-pop{position:absolute;right:16px;left:16px;top:calc(100% + 4px);background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:8px;max-height:70vh;overflow:auto;box-shadow:0 8px 24px rgba(0,0,0,.18)}
.toc-pop ol{list-style:none;margin:0;padding:0}
.toc-pop a{display:block;padding:8px 10px;border-radius:6px;text-decoration:none;color:var(--text)}
.toc-pop a:hover{background:var(--surface2)}

/* hero */
.hero{padding:40px 0 4px}
.hero h1{font-size:clamp(2.2rem,6vw,3.2rem);letter-spacing:-.02em}
.tagline{font-size:clamp(1.1rem,2.6vw,1.35rem);color:var(--muted);margin:8px 0 0;max-width:40em}
.hero-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}

/* cards */
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:18px 20px;box-shadow:var(--shadow)}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
@media (max-width:760px){.grid3,.grid2{grid-template-columns:minmax(0,1fr)}}
.proof .big{font-size:clamp(1.7rem,4vw,2.2rem);font-weight:700;letter-spacing:-.01em;font-variant-numeric:tabular-nums;line-height:1.15}
.proof .what{font-weight:600;margin-top:4px}
.proof .big .of{font-size:.55em;font-weight:600;color:var(--muted);letter-spacing:0;white-space:nowrap}
.proof .big{white-space:nowrap}
.proof .how{font-size:.88rem;color:var(--muted);margin-top:6px}
.check{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:var(--pos-bg);color:var(--pos);font-size:.8rem;font-weight:700;margin-right:6px;vertical-align:.15em}
.callout{border-left:4px solid var(--accent);background:var(--accent-bg);padding:14px 16px;border-radius:0 10px 10px 0;margin:16px 0}
.callout.warn{border-left-color:var(--warn-fg);background:var(--warn-bg);color:var(--text)}
.callout.ok{border-left-color:var(--pos);background:var(--pos-bg)}
.callout h3,.callout h4{margin-top:0}
.read30 ol{margin:0;padding-left:1.2em}
.kv{display:grid;grid-template-columns:minmax(120px,max-content) minmax(0,1fr);gap:8px 18px;margin:0}
.kv dt{color:var(--muted)}
.kv dd{margin:0;min-width:0}
@media (max-width:520px){.kv{grid-template-columns:minmax(0,1fr)}.kv dd{margin-bottom:6px}}

/* flow */
.flow{list-style:none;padding:0;margin:8px 0 0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:22px;counter-reset:f}
.flow li{position:relative;margin:0}
.flow .card{height:100%;padding:16px}
.flow svg.icon{width:40px;height:40px;display:block;margin-bottom:8px}
.flow .step{font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.flow li:not(:last-child)::after{content:"";position:absolute;right:-17px;top:50%;width:12px;height:12px;border-top:2px solid var(--muted);border-right:2px solid var(--muted);transform:translateY(-50%) rotate(45deg)}
@media (max-width:860px){.flow{grid-template-columns:minmax(0,1fr)}.flow li:not(:last-child)::after{right:auto;left:28px;top:auto;bottom:-17px;transform:rotate(135deg)}}
.icon .st{fill:none;stroke:var(--accent);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.icon .fl{fill:var(--accent-bg);stroke:var(--accent);stroke-width:2}

/* numbers */
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.pos{color:var(--pos)}
.neg{color:var(--neg)}
.pct{display:block;font-size:.8em;color:var(--muted);font-variant-numeric:tabular-nums}
.headline{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
.hl-card .who{font-size:.95rem;font-weight:600}
.hl-card .vs{color:var(--muted);font-weight:400}
.hl-big{font-size:clamp(2rem,5vw,2.8rem);font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1.1;margin:8px 0 2px}
.hl-big .u{font-size:.45em;font-weight:600;color:var(--muted);margin-left:6px;letter-spacing:0}
.hl-pct{color:var(--muted);font-size:.92rem}
.verdict{margin:12px 0 0;font-size:1rem}
.decomp{margin:14px 0 6px;display:grid;gap:8px}
.drow{display:grid;grid-template-columns:minmax(118px,180px) minmax(0,1fr) minmax(104px,max-content);gap:10px;align-items:center;font-size:.9rem}
.dbar{position:relative;height:16px;background:var(--surface2);border-radius:4px}
.dbar .axis{position:absolute;left:50%;top:-3px;bottom:-3px;width:1px;background:var(--muted)}
.dbar .fill{position:absolute;top:2px;bottom:2px;border-radius:3px}
.dbar .fill.pos{background:var(--pos)}
.dbar .fill.neg{background:var(--neg);background-image:repeating-linear-gradient(135deg,transparent 0 4px,rgba(255,255,255,.35) 4px 6px)}
.dbar .fill.net{background:var(--accent)}
.dval{text-align:right;font-variant-numeric:tabular-nums}
@media (max-width:520px){.drow{grid-template-columns:minmax(0,1fr) minmax(90px,max-content)}.drow .dbar{grid-column:1 / -1;grid-row:2}}
.facts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.fact{font-size:.82rem;border:1px solid var(--line);border-radius:999px;padding:3px 10px;background:var(--surface2)}

/* tabs */
.tabbar{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 14px;padding:4px;background:var(--surface2);border-radius:10px;width:max-content;max-width:100%}
@media (max-width:520px){.tabbar{width:100%}.tabbar button{padding:6px 8px;font-size:.8rem}th,td{padding:7px 9px}}
.tabbar button{border:0;background:transparent;color:var(--muted);font:inherit;font-size:.9rem;padding:7px 14px;border-radius:7px;cursor:pointer;min-height:36px}
.tabbar button[aria-selected=true]{background:var(--surface);color:var(--text);font-weight:600;box-shadow:var(--shadow)}
.js .tabs>.panel[hidden]{display:none}
.panel>h3.panel-title{margin-top:8px}
.js .tabs>.panel>h3.panel-title{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}

/* labels */
.chip{display:inline-block;font-size:.72rem;font-weight:700;letter-spacing:.04em;border-radius:5px;padding:1px 7px;text-decoration:none;white-space:nowrap;line-height:1.6}
.chip.EXACT{background:var(--exact-bg);color:var(--exact-fg)}
.chip.ESTIMATED{background:var(--est-bg);color:var(--est-fg)}
.chip.REANCHORING{background:var(--rea-bg);color:var(--rea-fg)}
.chip.RATIO{background:var(--surface2);color:var(--muted);border:1px solid var(--line)}
[data-tip]{position:relative}
@media (hover:hover){[data-tip]:hover::after,[data-tip]:focus-visible::after{content:attr(data-tip);position:absolute;left:0;top:calc(100% + 6px);z-index:30;width:max-content;max-width:280px;background:var(--text);color:var(--bg);font-size:.8rem;font-weight:400;letter-spacing:0;line-height:1.45;padding:7px 10px;border-radius:7px;white-space:normal;text-transform:none;pointer-events:none;box-shadow:0 6px 18px rgba(0,0,0,.2)}}
a.term{color:inherit;text-decoration:underline dotted;text-decoration-color:var(--muted);text-underline-offset:3px}
a.term:hover{color:var(--accent)}

/* tables */
.tw{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
table{border-collapse:collapse;width:100%;font-size:.9rem}
th,td{padding:8px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
tbody tr:last-child td{border-bottom:0}
th{font-size:.78rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600;background:var(--surface2);white-space:nowrap}
th.num{text-align:right}
td .sub,th .sub{display:block;color:var(--muted);font-size:.8rem;font-weight:400}
th .sub.mono{font-size:.74rem}
table.metrics{min-width:860px}
table.metrics th[scope=row]{width:230px;position:sticky;left:0;z-index:1;background:var(--surface)!important;box-shadow:1px 0 0 var(--line)}
@media (max-width:640px){table.metrics th[scope=row]{width:170px;min-width:170px}}
caption.cap{caption-side:top;text-align:left;padding:10px 12px 0;font-weight:600;font-size:.9rem}
td.mname{min-width:180px}
.runhead{display:flex;align-items:center;gap:6px;white-space:nowrap}
details{margin:12px 0}
details>summary{cursor:pointer;font-weight:600;padding:6px 0}
details>summary:focus-visible{outline-offset:4px}

/* histogram */
.hist-rows{display:grid;gap:10px}
.hrow{display:grid;grid-template-columns:minmax(96px,120px) minmax(0,1fr) minmax(64px,max-content);gap:12px;align-items:center}
.hrow .bar{height:20px;background:var(--surface2);border-radius:4px;overflow:hidden}
.hrow .bar i{display:block;height:100%;background:var(--accent);min-width:2px}
.hrow.zero .bar i{background:var(--muted);opacity:.5}
.hrow .mode{font-weight:600;font-size:.88rem}
.hrow .expl{grid-column:1 / -1;font-size:.86rem;color:var(--muted);margin-top:-6px}

/* charts */
figure{margin:18px 0;padding:16px 16px 12px}
figure>h3{margin:0 0 4px;font-size:1.05rem}
.chart-scroll{overflow-x:auto;margin:8px -4px 0}
.chart-box{position:relative;min-width:520px}
@media (max-width:640px){.ax{font-size:15px}.ax-title{font-size:14px}.wmark-t{font-size:15px}}
.chart-svg{width:100%;height:auto;display:block;overflow:visible}
.chart-svg:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.grid{stroke:var(--grid);stroke-width:1}
.ax{fill:var(--muted);font-size:12px}
.ax-title{font-size:11px}
.series .ln{fill:none;stroke-width:2;stroke-linejoin:round}
.series .mk{stroke:var(--surface);stroke-width:1}
.hist{fill:none;stroke:var(--hist);stroke-width:7;stroke-opacity:.16;stroke-linecap:round;stroke-linejoin:round}
.c1 .ln,.sw.c1 .ln{stroke:var(--c1)}.c1 .mk{fill:var(--c1)}
.c2 .ln,.sw.c2 .ln{stroke:var(--c2)}.c2 .mk{fill:var(--c2)}
.c3 .ln,.sw.c3 .ln{stroke:var(--c3)}.c3 .mk{fill:var(--c3)}
.c4 .ln,.sw.c4 .ln{stroke:var(--c4)}.c4 .mk{fill:var(--c4)}
.sw.neutral .ln{stroke:var(--muted)}
.sw{width:30px;height:12px;flex:none;vertical-align:middle}
.sw .ln{stroke-width:2;fill:none}
.sw .mk{stroke:none}
.sw .hist{stroke-width:6}
.series.off{display:none}
.wmark{stroke:var(--wmark);stroke-width:1.5;stroke-dasharray:4 4}
.wmark-t{fill:var(--wmark);font-size:12px;font-weight:600;paint-order:stroke;stroke:var(--surface);stroke-width:4px;stroke-linejoin:round}
.legend{list-style:none;display:flex;flex-wrap:wrap;gap:6px 14px;padding:0;margin:10px 0 0;font-size:.86rem}
.legend li{margin:0;display:flex;align-items:center;gap:6px}
.legend button{display:inline-flex;align-items:center;gap:6px;background:none;border:1px solid transparent;border-radius:6px;padding:3px 6px;color:var(--text);font:inherit;cursor:pointer;min-height:32px}
.legend button:hover{border-color:var(--line)}
.legend button[aria-pressed=false]{opacity:.45;text-decoration:line-through}
.howto{font-size:.88rem;color:var(--muted);margin:10px 0 0;padding-top:10px;border-top:1px dashed var(--line)}
.howto b{color:var(--text)}
.chart-summary{font-size:.9rem;margin:8px 0 0}
.tip{position:absolute;z-index:20;pointer-events:none;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:.8rem;box-shadow:0 8px 24px rgba(0,0,0,.18);min-width:180px;max-width:280px}
.tip .tb{font-weight:600;margin-bottom:4px}
.tip .tr{display:flex;align-items:center;gap:6px;justify-content:space-between}
.tip .tr span:last-child{font-variant-numeric:tabular-nums;font-weight:600}
.hover line{stroke:var(--muted);stroke-width:1;stroke-dasharray:2 3}
.hover circle{stroke:var(--surface);stroke-width:2}
.panels{display:grid;grid-template-columns:minmax(0,1fr);gap:0}

/* contenders */
.ccard h4{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:1.05rem}
.badge{font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;padding:2px 8px;border-radius:999px;background:var(--surface2);color:var(--muted);border:1px solid var(--line)}
.badge.base{background:var(--accent-bg);color:var(--accent);border-color:transparent}
.params{font-size:.88rem;margin:10px 0 0}
.flags{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 0;padding:0;list-style:none}
.flags li{margin:0;font-size:.8rem;padding:2px 8px;border-radius:6px;background:var(--surface2);border:1px solid var(--line)}
.hashline{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px;font-size:.86rem}
.copy{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:6px;font:inherit;font-size:.78rem;padding:3px 8px;cursor:pointer;min-height:28px}
.copy:hover{border-color:var(--muted)}
.copy[hidden]{display:none}
.cmd{position:relative;margin:10px 0}
.cmd .copy{position:absolute;top:8px;right:8px}
.cmd pre{padding-right:72px}

/* glossary */
.gloss{display:grid;grid-template-columns:minmax(0,1fr);gap:0;margin:0}
.gloss div{padding:12px 0;border-bottom:1px solid var(--line)}
.gloss dt{font-weight:700}
.gloss dd{margin:2px 0 0;color:var(--text)}
.gloss div:target{background:var(--accent-bg);margin:0 -12px;padding:12px;border-radius:8px}
.limits li{margin:0 0 14px}
.limits .mean{display:block;color:var(--muted);font-size:.92rem;margin-top:2px}
.limits .mean b{color:var(--text)}
footer{border-top:1px solid var(--line);margin-top:24px;padding:28px 16px 48px;color:var(--muted);font-size:.88rem}
footer .in{max-width:1240px;margin:0 auto}
footer dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 16px;margin:10px 0}
footer dd{margin:0;min-width:0}
@media (max-width:520px){footer dl{grid-template-columns:minmax(0,1fr)}footer dd{margin-bottom:6px}}
.js-only{display:none}
.js .js-only{display:inline-flex}
@media print{.topbar,.toc,.copy,.top-link{display:none}.wrap{display:block}}
`;

export const JS = `
(function(){
"use strict";
var d=document,root=d.documentElement;root.classList.add("js");
function store(k,v){try{if(v===undefined)return localStorage.getItem(k);if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v);}catch(e){return null;}}
/* theme: system -> light -> dark */
var saved=store("janus-theme");if(saved==="light"||saved==="dark")root.setAttribute("data-theme",saved);
var tb=d.getElementById("theme-toggle");
function themeLabel(){var t=root.getAttribute("data-theme")||"system";if(tb){tb.querySelector(".tl").textContent="Theme: "+(t==="light"?"Light":t==="dark"?"Dark":"Auto");tb.setAttribute("aria-label","Colour theme: "+t+". Activate to change.");}}
if(tb){tb.hidden=false;themeLabel();tb.addEventListener("click",function(){var t=root.getAttribute("data-theme");var n=!t?"light":t==="light"?"dark":null;if(n)root.setAttribute("data-theme",n);else root.removeAttribute("data-theme");store("janus-theme",n);themeLabel();});}
/* copy buttons */
function copyText(t,btn){function done(ok){var o=btn.textContent;btn.textContent=ok?"Copied":"Press Ctrl+C";setTimeout(function(){btn.textContent=o;},1400);}
if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(t).then(function(){done(true);},function(){fallback();});}else fallback();
function fallback(){var ta=d.createElement("textarea");ta.value=t;ta.setAttribute("readonly","");ta.style.position="fixed";ta.style.opacity="0";d.body.appendChild(ta);ta.select();var ok=false;try{ok=d.execCommand("copy");}catch(e){}d.body.removeChild(ta);done(ok);}}
Array.prototype.forEach.call(d.querySelectorAll("button.copy[data-copy]"),function(b){b.hidden=false;b.addEventListener("click",function(){copyText(b.getAttribute("data-copy"),b);});});
/* tabs (segment switchers) */
Array.prototype.forEach.call(d.querySelectorAll(".tabs"),function(box,bi){
var panels=Array.prototype.filter.call(box.children,function(c){return c.classList&&c.classList.contains("panel");});if(panels.length<2)return;
var bar=d.createElement("div");bar.className="tabbar";bar.setAttribute("role","tablist");bar.setAttribute("aria-label",box.getAttribute("data-label")||"Segment");
var btns=panels.map(function(p,i){var b=d.createElement("button");b.type="button";b.setAttribute("role","tab");b.id="tab-"+bi+"-"+i;p.setAttribute("role","tabpanel");p.setAttribute("aria-labelledby",b.id);if(!p.id)p.id="panel-"+bi+"-"+i;b.setAttribute("aria-controls",p.id);b.textContent=p.getAttribute("data-label");bar.appendChild(b);return b;});
function sel(i,focus){btns.forEach(function(b,j){var on=i===j;b.setAttribute("aria-selected",on?"true":"false");b.tabIndex=on?0:-1;panels[j].hidden=!on;});if(focus)btns[i].focus();}
btns.forEach(function(b,i){b.addEventListener("click",function(){sel(i);});b.addEventListener("keydown",function(e){var k=e.key;if(k==="ArrowRight"||k==="ArrowLeft"){e.preventDefault();sel((i+(k==="ArrowRight"?1:btns.length-1))%btns.length,true);}else if(k==="Home"){e.preventDefault();sel(0,true);}else if(k==="End"){e.preventDefault();sel(btns.length-1,true);}});});
box.insertBefore(bar,panels[0]);sel(0);});
/* charts */
var dataEl=d.getElementById("janus-charts");var CH=dataEl?JSON.parse(dataEl.textContent):{};
function grp(n){return String(n).replace(/\\B(?=(\\d{3})+(?!\\d))/g,",");}
function fmt(v,kind){var a=Math.abs(v),s=v<0?"\\u2212":"";if(kind==="int")return s+grp(Math.round(a));if(kind==="sci")return a===0?"0":s+a.toExponential(2).replace("e+","e");
if(a>=1e9)return s+(a/1e9).toFixed(2)+"B";if(a>=1e6)return s+(a/1e6).toFixed(2)+"M";if(a>=1e3)return s+grp(Math.round(a));if(a>=100)return s+a.toFixed(1);if(a>=1)return s+a.toFixed(kind==="price"?3:2);if(a===0)return "0";return s+a.toPrecision(3);}
var NS="http://www.w3.org/2000/svg";
Array.prototype.forEach.call(d.querySelectorAll("figure.chart"),function(fig){
var svg=fig.querySelector("svg.chart-svg");if(!svg)return;var c=CH[svg.getAttribute("data-chart")];if(!c)return;var g=c.g;var hidden={};
var box=fig.querySelector(".chart-box");var tip=d.createElement("div");tip.className="tip";tip.hidden=true;tip.setAttribute("aria-hidden","true");box.appendChild(tip);
var live=fig.querySelector(".live");
/* legend toggles */
Array.prototype.forEach.call(fig.querySelectorAll(".legend li[data-k]"),function(li){var k=li.getAttribute("data-k");var b=d.createElement("button");b.type="button";b.setAttribute("aria-pressed","true");while(li.firstChild)b.appendChild(li.firstChild);li.appendChild(b);
b.addEventListener("click",function(){var on=b.getAttribute("aria-pressed")!=="true";b.setAttribute("aria-pressed",on?"true":"false");hidden[k]=!on;var s=svg.querySelector('.series[data-k="'+k+'"]');if(s)s.classList.toggle("off",!on);if(cur>=0)show(cur);});});
var hov=svg.querySelector(".hover");var cur=-1;
function sx(x){return g.L+(x-g.x0)/((g.x1-g.x0)||1)*(g.W-g.L-g.R);}function sy(y){return g.T+(1-(y-g.y0)/((g.y1-g.y0)||1))*(g.H-g.T-g.B);}
function show(i){cur=i;while(hov.firstChild)hov.removeChild(hov.firstChild);var X=sx(c.x[i]);var ln=d.createElementNS(NS,"line");ln.setAttribute("x1",X);ln.setAttribute("x2",X);ln.setAttribute("y1",g.T);ln.setAttribute("y2",g.H-g.B);hov.appendChild(ln);
var h='<div class="tb">Block '+grp(c.x[i])+'</div>';var txt="Block "+grp(c.x[i])+": ";
c.s.forEach(function(s){if(hidden[s.k])return;var ser=svg.querySelector('.series[data-k="'+s.k+'"]');var col=ser?getComputedStyle(ser.querySelector("path")).stroke:"currentColor";var dot=d.createElementNS(NS,"circle");dot.setAttribute("cx",X);dot.setAttribute("cy",sy(s.y[i]));dot.setAttribute("r",4);dot.setAttribute("fill",col);hov.appendChild(dot);
var v=fmt(s.y[i],c.f);h+='<div class="tr"><span>'+s.n+'</span><span>'+v+'</span></div>';txt+=s.n+" "+v+"; ";});
tip.innerHTML=h;tip.hidden=false;var r=svg.getBoundingClientRect(),br=box.getBoundingClientRect();var px=(X/g.W)*r.width+(r.left-br.left);var w=tip.offsetWidth;var left=px+14;if(left+w>br.width)left=px-w-14;if(left<0)left=4;tip.style.left=left+"px";tip.style.top=Math.max(4,(g.T/g.H)*r.height)+"px";if(live)live.textContent=txt+(c.u?"("+c.u+")":"");}
function hide(){cur=-1;tip.hidden=true;while(hov.firstChild)hov.removeChild(hov.firstChild);}
function nearest(clientX){var r=svg.getBoundingClientRect();var x=(clientX-r.left)/r.width*g.W;var bx=g.x0+(x-g.L)/(g.W-g.L-g.R)*(g.x1-g.x0);var lo=0,hi=c.x.length-1;while(hi-lo>1){var m=(lo+hi)>>1;if(c.x[m]<bx)lo=m;else hi=m;}return Math.abs(c.x[lo]-bx)<=Math.abs(c.x[hi]-bx)?lo:hi;}
svg.addEventListener("pointermove",function(e){show(nearest(e.clientX));});svg.addEventListener("pointerleave",hide);svg.addEventListener("blur",hide);
svg.addEventListener("keydown",function(e){var n=c.x.length,i=cur<0?0:cur;if(e.key==="ArrowRight"){i=Math.min(n-1,i+Math.max(1,Math.round(n/60)));}else if(e.key==="ArrowLeft"){i=Math.max(0,i-Math.max(1,Math.round(n/60)));}else if(e.key==="Home"){i=0;}else if(e.key==="End"){i=n-1;}else if(e.key==="Escape"){hide();return;}else return;e.preventDefault();show(i);});
});
/* toc highlight */
var links={};Array.prototype.forEach.call(d.querySelectorAll(".toc a[href^='#']"),function(a){links[a.getAttribute("href").slice(1)]=a;});
if("IntersectionObserver" in window){var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){var a=links[e.target.id];if(a){Array.prototype.forEach.call(d.querySelectorAll(".toc a.active"),function(x){x.classList.remove("active");x.removeAttribute("aria-current");});a.classList.add("active");a.setAttribute("aria-current","location");}}});},{rootMargin:"-30% 0px -65% 0px"});
Object.keys(links).forEach(function(id){var s=d.getElementById(id);if(s)io.observe(s);});}
/* close mobile toc after navigation */
Array.prototype.forEach.call(d.querySelectorAll(".toc-pop a"),function(a){a.addEventListener("click",function(){var det=a.closest("details");if(det)det.open=false;});});
})();
`;
