// Ilustraciones e íconos de Brote (SVG en línea).
export const LOGO = `<svg viewBox="0 0 40 40" aria-hidden="true" style="stroke:none">
  <path d="M19.5 34.5c-.4-9 1.6-15.4 7-20.2 3.6-3.1 7.9-4.3 11-4.4.6 6.4-1.6 11.7-6.3 14.6-3.3 2-6.8 2.4-9.6 2.2l-.9 7.8z" fill="#1A4D3B"/>
  <path d="M18.4 31.8C11 32 5.1 28 3.6 20.6c-.3-1.6-.4-3.2-.3-4.9 6.7-.2 12 2.6 14.3 8.2.9 2.3 1.1 5 .8 7.9z" fill="#1A4D3B"/>
  <path d="M15.6 12.6c-2.1-2.4-2.3-5.8-.2-8.9l.9-1.1 1 1c2.6 2.8 3 6.3.7 9.4l-.6.7-1.8-1.1z" fill="#8CC152"/>
</svg>`;

export const HERO = `<svg class="hero-art" viewBox="0 0 320 200" aria-hidden="true" style="stroke-width:3">
  <circle cx="272" cy="58" r="44" fill="#F3F6D8" stroke="none"/>
  <path d="M0 200V172c40-14 82-18 120-10 46 10 72 2 110-18 30-16 60-20 90-12V200z" fill="#B7D9A8" stroke="none"/>
  <path d="M60 200c30-20 70-26 110-18 40 8 80 6 150-26V200z" fill="#8FC08A" stroke="none"/>
  <path d="M290 200c6-30 14-48 30-60v60z" fill="#5FA36E" stroke="none"/>
  <g stroke="none">
    <circle cx="112" cy="172" r="6" fill="#fff"/><circle cx="112" cy="172" r="2.4" fill="#FFC857"/>
    <circle cx="246" cy="178" r="5" fill="#fff"/><circle cx="246" cy="178" r="2" fill="#FFC857"/>
    <circle cx="282" cy="162" r="8" fill="#fff"/><circle cx="282" cy="162" r="3.2" fill="#FFC857"/>
  </g>
  <path d="M60 106c10-14 26-20 42-18M50 120c6-10 14-14 24-15M64 132c4-7 10-10 18-11" stroke="#5B9FB8" stroke-dasharray="6 7" fill="none"/>
  <g transform="translate(56 132)">
    <path d="M22 50c0-14 1-24 4-32" stroke="#1A4D3B" stroke-width="4" fill="none"/>
    <path d="M26 22c4-12 16-18 30-16-3 13-14 20-30 16z" fill="#2F6B52" stroke="#1A4D3B" stroke-width="2.5"/>
    <path d="M24 28C17 16 5 13-6 16c4 12 15 17 30 12z" fill="#3E8A5F" stroke="#1A4D3B" stroke-width="2.5"/>
  </g>
  <g transform="rotate(-12 200 110)">
    <path d="M150 84 108 66l-6 12 46 22z" fill="#F7B733" stroke="#1A4D3B"/>
    <path d="M150 80h92c8 0 13 5 13 13v40c0 13-10 22-22 22h-62c-12 0-21-9-21-22V80z" fill="#FFC857" stroke="#1A4D3B"/>
    <path d="M144 76h104" stroke="#1A4D3B" stroke-width="5"/>
    <path d="M154 64c0-8 6-13 13-13h50c7 0 13 5 13 13v12h-76z" fill="#FFD36E" stroke="#1A4D3B"/>
    <path d="M255 98c16-2 26 8 24 22-2 12-14 20-26 18" fill="none" stroke="#1A4D3B" stroke-width="9"/>
    <path d="M255 98c16-2 26 8 24 22-2 12-14 20-26 18" fill="none" stroke="#FFC857" stroke-width="4"/>
    <circle cx="186" cy="108" r="4" fill="#1A4D3B" stroke="none"/>
    <circle cx="214" cy="108" r="4" fill="#1A4D3B" stroke="none"/>
    <path d="M192 120c5 5 11 5 16 0" stroke="#1A4D3B" fill="none"/>
    <ellipse cx="176" cy="120" rx="7" ry="4.5" fill="#F59C88" stroke="none" opacity=".75"/>
    <ellipse cx="224" cy="120" rx="7" ry="4.5" fill="#F59C88" stroke="none" opacity=".75"/>
  </g>
</svg>`;

const POT = `<path d="M38 70h44l-5 34a6 6 0 0 1-6 5H49a6 6 0 0 1-6-5z" fill="#D9895B"/><rect x="34" y="64" width="52" height="10" rx="4" fill="#C2734A"/>`;
const PLANTS = {
  'De piso': `<path d="M60 66V34" stroke="#2F6B52" stroke-width="3"/><path d="M60 40c-2-14 6-24 20-26 2 14-6 24-20 26z" fill="#3E8A5F"/><path d="M60 48c-4-12-16-18-28-14 2 12 14 18 28 14z" fill="#2F6B52"/><path d="M60 58c6-10 18-12 26-6-6 10-16 12-26 6z" fill="#5FA36E"/><path d="M60 60c-6-8-16-10-24-4 6 8 16 10 24 4z" fill="#4C9566"/>`,
  'Vertical': `<path d="M50 66c-4-18-2-34 4-46 4 14 4 30 2 46z" fill="#3E8A5F"/><path d="M60 66c-2-22 0-40 6-52 4 18 2 36-2 52z" fill="#2F6B52"/><path d="M70 66c2-16 6-28 12-36 0 14-4 26-8 36z" fill="#5FA36E"/><path d="M55 40l3 1M62 30l3 1M63 50l3 1" stroke="#CDE9A5" stroke-width="2"/>`,
  'Colgante': `<path d="M44 66c-6 8-8 20-6 34M60 66c0 12 2 24 0 38M76 66c6 8 8 18 8 30" stroke="#2F6B52" stroke-width="2.5"/><g fill="#5FA36E"><ellipse cx="40" cy="80" rx="6" ry="4" transform="rotate(-30 40 80)"/><ellipse cx="38" cy="96" rx="6" ry="4" transform="rotate(30 38 96)"/><ellipse cx="62" cy="84" rx="6" ry="4" transform="rotate(30 62 84)"/><ellipse cx="58" cy="100" rx="6" ry="4" transform="rotate(-30 58 100)"/><ellipse cx="82" cy="80" rx="6" ry="4" transform="rotate(30 82 80)"/><ellipse cx="86" cy="94" rx="6" ry="4" transform="rotate(-20 86 94)"/></g><path d="M40 62c4-12 14-18 20-18s16 6 20 18z" fill="#3E8A5F"/>`,
};

export function plantArt(style = 'De piso', seed = 0) {
  const bgs = ['#EAF3E3', '#F1F6E9', '#E6F0EC', '#F4F1E6', '#ECF2F4'];
  const bg = bgs[Math.abs(seed) % bgs.length];
  const plant = PLANTS[style] || PLANTS['De piso'];
  const potFirst = style === 'Colgante';
  return `<svg class="ph-art" viewBox="0 0 120 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="stroke-linecap:round">
    <rect width="120" height="120" fill="${bg}" stroke="none"/>
    <ellipse cx="60" cy="110" rx="34" ry="5" fill="#000" opacity=".06" stroke="none"/>
    ${potFirst ? `<g stroke="none">${POT}</g><g fill="none">${plant}</g>` : `<g fill="none" stroke="none">${plant}</g><g stroke="none">${POT}</g>`}
  </svg>`;
}

export function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return h;
}

export const I = {
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  scan: '<svg viewBox="0 0 24 24"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/></svg>',
  sprout: '<svg viewBox="0 0 24 24"><path d="M12 21v-8"/><path d="M12 13c0-4 3-6.5 7-6.5 0 4-3 6.5-7 6.5Z"/><path d="M12 15c0-3.3-2.5-5.5-6-5.5 0 3.3 2.5 5.5 6 5.5Z"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>',
  water: '<svg viewBox="0 0 24 24"><path d="M12 3.5s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11Z"/></svg>',
  feed: '<svg viewBox="0 0 24 24"><path d="M6 20h12M8 20l1-9h6l1 9"/><path d="M10 11V8a2 2 0 0 1 4 0v3"/><path d="M12 4V3"/></svg>',
  turn: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v4h-4"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  drop2: '<svg viewBox="0 0 24 24"><path d="M7 15a5 5 0 0 0 10 0c0-3.5-5-9-5-9s-5 5.5-5 9Z"/><path d="M17 7.5s2.5 2.6 2.5 4.3"/></svg>',
  soil: '<svg viewBox="0 0 24 24"><path d="M4 14h16l-2 6H6z"/><path d="M12 14V8M12 8c0-2.5 2-4 4.5-4 0 2.5-2 4-4.5 4Z"/></svg>',
  paw: '<svg viewBox="0 0 24 24"><circle cx="6.5" cy="10" r="2"/><circle cx="10" cy="6" r="2"/><circle cx="14" cy="6" r="2"/><circle cx="17.5" cy="10" r="2"/><path d="M8 17c0-2.5 2-4.5 4-4.5s4 2 4 4.5c0 1.5-1.2 2.5-2.6 2.5-.6 0-1-.3-1.4-.3s-.8.3-1.4.3C9.2 19.5 8 18.5 8 17Z"/></svg>',
  bug: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="8" height="12" rx="4"/><path d="M12 8V6M9 5l1.5 1.5M15 5l-1.5 1.5M4 12h4M16 12h4M5 18l3-2M19 18l-3-2M5 7l3 2M19 7l-3 2"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.6"/><path d="m4 17 5-5 4 4 2-2 5 5"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M5 18.5V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8z"/><path d="M9 9h6M9 12h4"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M6 4h9l4 4v12H6z"/><path d="M14 4v5h5M9 13h7M9 16h5"/></svg>',
  compare: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M12 3v18"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11Z"/><circle cx="12" cy="10" r="2.2"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4M12 17v.5"/></svg>',
  ok: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  upload: '<svg viewBox="0 0 24 24"><path d="M12 20V9M7 14l5-5 5 5M5 4h14"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/></svg>',
  trend: '<svg viewBox="0 0 24 24"><path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>',
  leaf: '<svg viewBox="0 0 24 24"><path d="M5 19c0-8 5-14 15-15-1 10-7 15-15 15Z"/><path d="M5 19c3-4 6-7 10-9"/></svg>',
};

// ---------- Mascota: la regadera de Brote con distintas caras ----------
const FACES = {
  happy: '<circle cx="50" cy="62" r="4" fill="#1A4D3B"/><circle cx="72" cy="62" r="4" fill="#1A4D3B"/><path d="M52 73c5 5 13 5 18 0" fill="none" stroke="#1A4D3B" stroke-width="3.5" stroke-linecap="round"/><circle cx="43" cy="70" r="4" fill="#F4A6A0" opacity=".7"/><circle cx="79" cy="70" r="4" fill="#F4A6A0" opacity=".7"/>',
  thirsty: '<path d="M45 60q5-4 10 0M67 60q5-4 10 0" fill="none" stroke="#1A4D3B" stroke-width="3.5" stroke-linecap="round"/><ellipse cx="61" cy="75" rx="5" ry="4" fill="#1A4D3B"/><path d="M84 46c3 4 3 8 0 10-3-2-3-6 0-10z" fill="#7CC4E8"/>',
  worried: '<circle cx="50" cy="63" r="4" fill="#1A4D3B"/><circle cx="72" cy="63" r="4" fill="#1A4D3B"/><path d="M43 54l12 3M79 54l-12 3" stroke="#1A4D3B" stroke-width="3" stroke-linecap="round"/><path d="M52 77c5-4 13-4 18 0" fill="none" stroke="#1A4D3B" stroke-width="3.5" stroke-linecap="round"/>',
  party: '<path d="M44 63q6-7 12 0M66 63q6-7 12 0" fill="none" stroke="#1A4D3B" stroke-width="3.5" stroke-linecap="round"/><path d="M50 70c4 9 18 9 22 0z" fill="#1A4D3B"/><circle cx="20" cy="22" r="3" fill="#F4A6A0"/><circle cx="104" cy="16" r="3" fill="#7CC4E8"/><path d="M96 34l6-4M14 40l-5-3M108 44l5 1" stroke="#FFC857" stroke-width="3" stroke-linecap="round"/>',
};
export function mascot(mood = 'happy', cls = 'mascot') {
  return `<svg class="${cls}" viewBox="0 0 124 110" aria-hidden="true" style="stroke:none">
    <path d="M100 52c11-2 18 6 16 15-2 8-10 12-17 10" fill="none" stroke="#FFC857" stroke-width="7" stroke-linecap="round"/>
    <path d="M26 56 6 40l-4 6 20 18z" fill="#F7B733"/><ellipse cx="4" cy="42" rx="5" ry="7" fill="#F7B733" transform="rotate(-38 4 42)"/>
    <path d="M30 44h62c5 0 8 3 8 8v30c0 11-9 20-20 20H42c-11 0-20-9-20-20V52c0-5 3-8 8-8z" fill="#FFC857"/>
    <path d="M42 30c0-5 4-9 9-9h20c5 0 9 4 9 9v14H42z" fill="#FFD36E"/>
    <path d="M60 21c-2-9 3-15 10-17-1 8-4 13-10 17z" fill="#7BC47F"/><path d="M60 21c1-7-3-12-9-13 0 6 3 10 9 13z" fill="#5FA868"/>
    ${FACES[mood] || FACES.happy}
  </svg>`;
}
