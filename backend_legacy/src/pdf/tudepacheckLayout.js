const fs = require('fs');
const path = require('path');
const { wrappedParts } = require('./inspectionEvidenceLayout');

// Measures come from the TuDepaCheck template, an A4 sheet of 794 x 1123 px.
const TAGLINE = 'Revisamos antes de que recibas.';
const asset = (name) => fs.readFileSync(path.join(__dirname, name)).toString('base64');
const TUDEPACHECK_LOGO = `data:image/jpeg;base64,${asset('logo-tudepacheck.jpg')}`;
const NOTE_LINES = 16;

const styles = `
@font-face { font-family:Archivo; font-weight:500 700; src:url(data:font/woff2;base64,${asset('archivo-latin.woff2')}) format("woff2"); }
body { --ink:#1c2430; --mut:#52627a; --line:#c5ccd8; --gold:#c9a24a; --dark:#16345c; font-family:"Source Sans 3", "Liberation Sans", Arial, sans-serif; }
.ttl,h2,h3 { font-family:Archivo, "Liberation Sans", Arial, sans-serif; color:var(--dark); }
h2 { font-size:18px; letter-spacing:0; }
.hd { inset:22px 32px auto; height:77px; grid-template-columns:150px minmax(0,1fr) 150px; align-items:center; gap:0; color:var(--dark); font:15px/1.2 "Source Sans 3", "Liberation Sans", Arial, sans-serif; }
.hd .sl,.hd .pg { margin-top:0; }
.hd .pg { font-size:14px; }
.brand { width:100px; height:77px; max-width:none; }
.bd { inset:117px 32px 128px; }
.gallery .bd { inset:117px 32px 128px; }
.ft { height:128px; }
.ft-contact { position:absolute; right:40px; bottom:16px; display:flex; gap:26px; color:#fff; font-size:14px; font-weight:600; }
.ft-contact.stacked { flex-direction:column; align-items:flex-end; gap:0; bottom:7px; font-size:13px; line-height:18px; }
.ft-contact span { display:flex; align-items:center; gap:7px; }
.ft .ft-contact svg { position:static; width:18px; height:18px; }
.metric-sheet { display:grid; grid-template-columns:240px minmax(0,1fr); gap:14px; margin-top:28px; }
.metric-table { align-self:start; font-size:13px; border:1px solid var(--line); }
.metric-row { display:grid; grid-template-columns:minmax(0,1fr) 62px; border-top:1px solid var(--line); overflow:hidden; }
.metric-row:nth-child(odd) { background:#eef1f6; }
.metric-row > div { display:flex; align-items:center; justify-content:center; text-align:center; line-height:1.15; padding:0 4px; min-width:0; }
.metric-row > div + div { border-left:1px solid var(--line); font-variant-numeric:tabular-nums; }
.metric-row.head { background:var(--dark); color:#fff; font-weight:700; border-top:0; border-bottom:3px solid var(--gold); }
.metric-row.head > div + div { border-left:0; }
.metric-row.total { font-weight:700; }
.metric-plan { position:relative; min-height:360px; border-radius:6px; background:#eef1f6; overflow:hidden; }
.metric-plan .ph,.metric-plan img { position:absolute; inset:0; width:100%; height:100%; }
.metric-plan .missing { height:100%; font-size:15px; }
.hero .principal-v3 .ph { height:auto; }
.hero .principal-v3 .ph img { display:block; width:auto; height:auto; max-width:100%; max-height:725px; margin:0 auto; }
.gallery .grid { height:auto; grid-template-rows:none; grid-auto-rows:auto; align-content:start; row-gap:22px; }
.gallery .ob { height:auto; }
.gallery .ob .ph { height:auto; }
.gallery .ob .ph img { display:block; width:100%; height:auto; max-height:310px; object-fit:contain; }
.metric-text { margin-top:22px; font-size:15px; line-height:1.7; white-space:pre-wrap; }
.signature-single { width:75mm; margin:12mm auto 0; text-align:center; }
.signature-single .ph { height:32mm; }
.signature-single img { width:100%; height:100%; object-fit:contain; }
`;

const waves = `<svg viewBox="0 0 794 128" preserveAspectRatio="none" aria-hidden="true">
<path d="M0 92C110 52 210 60 320 82C450 108 560 62 650 38C710 22 760 24 794 34V128H0Z" fill="#c9a24a" opacity=".45"/>
<path d="M0 108C120 78 220 90 330 100C460 112 540 74 640 52C710 37 760 42 794 52V128H0Z" fill="#c9a24a"/>
<path d="M0 118C130 100 230 116 350 112C470 108 540 78 640 64C710 55 760 60 794 70V128H0Z" fill="#16345c"/></svg>`;
const icon = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" aria-hidden="true">${paths}</svg>`;

function footer(contact, e) {
    const items = [
        contact?.phone && icon('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>') + e(contact.phone),
        contact?.email && icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>') + e(contact.email),
    ].filter(Boolean);
    return waves + (items.length ? `<div class="ft-contact${[contact.phone, contact.email].join('').length > 30 ? ' stacked' : ''}">${items.map(item => `<span>${item}</span>`).join('')}</div>` : '');
}

// Rows get shorter before the table needs another sheet, and the note never leaves its block.
function metricPages(rows, note) {
    const lines = note?.trim() ? wrappedParts(note.trim(), 46) : [];
    const first = lines.slice(0, NOTE_LINES);
    const available = 800 - first.length * 25.5;
    const capacity = Math.max(8, Math.floor(available / 18) - 2);
    const sheets = [];
    for (let start = 0; start < Math.max(rows.length, 1); start += capacity) sheets.push(rows.slice(start, start + capacity));
    const height = Math.min(32, Math.floor(available / (Math.min(capacity, rows.length) + 2)));
    const continued = [];
    for (let start = NOTE_LINES; start < lines.length; start += 32) continued.push(lines.slice(start, start + 32).join(''));
    return { sheets, height, note: first.join(''), continued };
}

function buildMetricSheets(rows, { note, planPhoto, totalArea }, { e, photo, formatMetric }) {
    const layout = metricPages(rows, note);
    const row = (name, value, css = '') => {
        // A name that needs two lines shrinks until both fit in its row.
        const oneLine = Math.min(13, layout.height * 0.5);
        const size = wrappedParts(name, 168 / oneLine).length > 1 ? Math.min(oneLine, (layout.height - 3) / 2.35) : oneLine;
        return `<div class="metric-row ${css}" style="height:${layout.height}px;font-size:${size}px"><div>${e(name)}</div><div>${e(value)}</div></div>`;
    };
    return [
        ...layout.sheets.map((entries, index) => `<h2>Inspección métrica${index ? ' (continuación)' : ''}</h2>
            <div class="metric-sheet"><div class="metric-table">${row('Áreas', 'm²', 'head')}
            ${entries.map(area => row(area.name.toUpperCase(), formatMetric(area.calculatedAreaM2))).join('')}
            ${index === layout.sheets.length - 1 ? row('TOTAL', formatMetric(totalArea), 'total') : ''}</div>
            ${index ? '' : `<div class="metric-plan">${photo(planPhoto, 'Plano del departamento', 1000)}</div>`}</div>
            ${!index && layout.note ? `<p class="metric-text">${e(layout.note)}</p>` : ''}`),
        ...layout.continued.map(part => `<h2>Inspección métrica (continuación)</h2><p class="metric-text">${e(part)}</p>`),
    ];
}

module.exports = { TAGLINE, TUDEPACHECK_LOGO, styles, footer, buildMetricSheets };
