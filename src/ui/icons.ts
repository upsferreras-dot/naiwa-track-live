/**
 * Self-contained inline SVG icons for the livestream overlay and control panel.
 * Zero external CDN dependencies so OBS/Douyin captures render crisply offline.
 */

export type IconName =
  | 'heart'
  | 'ticket'
  | 'beer'
  | 'lollipop'
  | 'flower'
  | 'rose'
  | 'egg'
  | 'sliders'
  | 'external';

export const ICON_SVGS: Record<IconName, string> = {
  heart: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="nw-g-heart" x1="4" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">
        <stop stop-color="#ff7597"/>
        <stop offset="1" stop-color="#e11d48"/>
      </linearGradient>
    </defs>
    <path d="M12 20.6c-.35 0-.7-.13-.97-.38C6.6 16.2 3.5 13.38 3.5 9.48 3.5 6.67 5.74 4.5 8.5 4.5c1.56 0 3.05.73 3.5 1.98.45-1.25 1.94-1.98 3.5-1.98 2.76 0 5 2.17 5 4.98 0 3.9-3.1 6.72-7.53 10.74-.27.25-.62.38-.97.38z" fill="url(#nw-g-heart)" stroke="#fff" stroke-opacity=".55" stroke-width="1"/>
    <ellipse cx="8.2" cy="8.1" rx="1.6" ry="1" transform="rotate(-32 8.2 8.1)" fill="#fff" fill-opacity=".7"/>
  </svg>`,

  ticket: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="nw-g-ticket" x1="2" y1="5" x2="22" y2="19" gradientUnits="userSpaceOnUse">
        <stop stop-color="#38bdf8"/>
        <stop offset="1" stop-color="#fbbf24"/>
      </linearGradient>
    </defs>
    <path d="M3.5 7.2A1.7 1.7 0 0 1 5.2 5.5h13.6a1.7 1.7 0 0 1 1.7 1.7v2.4a2.4 2.4 0 0 0 0 4.8v2.4a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7v-2.4a2.4 2.4 0 0 0 0-4.8V7.2z" fill="url(#nw-g-ticket)" stroke="#fff" stroke-opacity=".6" stroke-width=".9"/>
    <path d="M12.6 8.3l-2.9 4.3h2.3l-.7 3.2 3-4.4H12l.6-3.1z" fill="#0f172a"/>
  </svg>`,

  beer: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="nw-g-beer" x1="5" y1="8" x2="17" y2="21" gradientUnits="userSpaceOnUse">
        <stop stop-color="#fde047"/>
        <stop offset="1" stop-color="#d97706"/>
      </linearGradient>
    </defs>
    <path d="M16.5 10.5H18.5a2.3 2.3 0 0 1 2.3 2.3v2.7a2.3 2.3 0 0 1-2.3 2.3h-2" stroke="#fef08a" stroke-width="2" stroke-linecap="round"/>
    <rect x="4.8" y="8.2" width="11.8" height="12.3" rx="2.1" fill="url(#nw-g-beer)" stroke="#fff" stroke-opacity=".55" stroke-width=".9"/>
    <path d="M4.6 8.8c0-1.8 1.5-3.2 3.3-3.2.5 0 1 .1 1.4.3A3.2 3.2 0 0 1 15 6.3a2.6 2.6 0 0 1 2.2 2.5c0 1-.6 1.8-1.5 2.1-.6.2-1.3.1-1.9-.2-.8.7-2.2.8-3.1.1-1 .7-2.4.7-3.4-.1-1.1.7-2.7-.1-2.7-1.9z" fill="#fffbeb"/>
    <line x1="8.2" y1="12.2" x2="8.2" y2="18" stroke="#fffbeb" stroke-opacity=".65" stroke-width="1.3" stroke-linecap="round"/>
    <line x1="11.2" y1="12.2" x2="11.2" y2="18" stroke="#fffbeb" stroke-opacity=".45" stroke-width="1.3" stroke-linecap="round"/>
    <line x1="14" y1="12.2" x2="14" y2="18" stroke="#fffbeb" stroke-opacity=".35" stroke-width="1.3" stroke-linecap="round"/>
  </svg>`,

  lollipop: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="nw-g-lollipop" cx="35%" cy="32%" r="72%">
        <stop stop-color="#ffc2d8"/>
        <stop offset=".52" stop-color="#fb7185"/>
        <stop offset="1" stop-color="#e11d48"/>
      </radialGradient>
      <linearGradient id="nw-g-lollipop-stick" x1="5" y1="20" x2="12" y2="13" gradientUnits="userSpaceOnUse">
        <stop stop-color="#e2e8f0"/>
        <stop offset="1" stop-color="#ffffff"/>
      </linearGradient>
    </defs>
    <path d="M5.4 20.6l5.9-6.6" stroke="url(#nw-g-lollipop-stick)" stroke-width="2.3" stroke-linecap="round"/>
    <path d="M9.6 15.8c-.9-.4-1.4-.1-1.5.5-.1.4.4.7 1.1.5l1-.4.4 1.1c.2.7.8.9 1.1.5.5-.5.3-1.2-.2-1.9l-1.9-.3z" fill="#fde047" fill-opacity=".95"/>
    <circle cx="14.2" cy="9.4" r="6.4" fill="url(#nw-g-lollipop)" stroke="#fff" stroke-opacity=".65" stroke-width=".95"/>
    <path d="M14.2 9.4c0-.9.7-1.5 1.5-1.4 1.1.1 1.7 1.2 1.4 2.3-.4 1.6-2 2.4-3.6 2-2-.5-3-2.5-2.3-4.5.8-2.3 3.4-3.4 5.7-2.4" stroke="#fff7fb" stroke-width="1.35" stroke-linecap="round"/>
    <ellipse cx="11.4" cy="6.4" rx="1.4" ry=".9" transform="rotate(-35 11.4 6.4)" fill="#fff" fill-opacity=".75"/>
  </svg>`,

  flower: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="nw-g-flower-petal" cx="50%" cy="42%" r="60%">
        <stop stop-color="#fff1f2"/>
        <stop offset=".55" stop-color="#fda4af"/>
        <stop offset="1" stop-color="#f43f5e"/>
      </radialGradient>
      <radialGradient id="nw-g-flower-core" cx="38%" cy="35%" r="68%">
        <stop stop-color="#fef9c3"/>
        <stop offset=".6" stop-color="#facc15"/>
        <stop offset="1" stop-color="#d97706"/>
      </radialGradient>
    </defs>
    <path d="M12 13.8c.2 2.8-.1 5.2-.7 7.4" stroke="#34d399" stroke-width="2" stroke-linecap="round"/>
    <path d="M11.6 18c-2.3-.1-4-1.2-4.6-2.9 1.9-.3 3.6.5 4.6 2.1z" fill="#10b981"/>
    <path d="M11.9 17c2.2-.2 3.8-1.2 4.3-2.8-1.8-.2-3.4.5-4.3 2z" fill="#34d399"/>
    <g fill="url(#nw-g-flower-petal)" stroke="#fff" stroke-opacity=".55" stroke-width=".6">
      <circle cx="12" cy="5.7" r="3.1"/>
      <circle cx="15.8" cy="8.4" r="3.1"/>
      <circle cx="14.3" cy="12.8" r="3.1"/>
      <circle cx="9.7" cy="12.8" r="3.1"/>
      <circle cx="8.2" cy="8.4" r="3.1"/>
    </g>
    <circle cx="12" cy="9.4" r="2.6" fill="url(#nw-g-flower-core)" stroke="#fffbeb" stroke-opacity=".7" stroke-width=".65"/>
    <circle cx="11.2" cy="8.7" r=".75" fill="#fff" fill-opacity=".8"/>
  </svg>`,

  rose: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="nw-g-rose" x1="6" y1="3" x2="18" y2="15" gradientUnits="userSpaceOnUse">
        <stop stop-color="#ff5c7c"/>
        <stop offset="1" stop-color="#be123c"/>
      </linearGradient>
    </defs>
    <path d="M12 13v8.5" stroke="#34d399" stroke-width="2" stroke-linecap="round"/>
    <path d="M12 17.5c-2.6-.2-4.6-1.5-5.2-3.4 2.1-.3 4.1.6 5.2 2.4z" fill="#10b981"/>
    <path d="M12 16.5c2.5-.2 4.3-1.4 4.9-3.1-2-.2-3.8.5-4.9 2.1z" fill="#34d399"/>
    <path d="M12 13.8c3.6 0 6.2-2.6 6.2-6 0-2.1-1.3-4.3-3.1-4.3-1.1 0-1.9.7-3.1.7S10 3.5 8.9 3.5C7.1 3.5 5.8 5.7 5.8 7.8c0 3.4 2.6 6 6.2 6z" fill="url(#nw-g-rose)" stroke="#fff" stroke-opacity=".45" stroke-width=".9"/>
    <path d="M9.7 8.4c0-1.4 1.1-2.5 2.4-2.5 1.1 0 1.9.7 1.9 1.7 0 1.2-1 2.1-2.2 2.1" stroke="#ffe4e6" stroke-width="1.3" stroke-linecap="round"/>
  </svg>`,

  egg: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="nw-g-egg" cx="38%" cy="32%" r="68%">
        <stop stop-color="#fffef5"/>
        <stop offset=".6" stop-color="#fef3c7"/>
        <stop offset="1" stop-color="#f59e0b"/>
      </radialGradient>
    </defs>
    <path d="M12 3.2c-3.9 0-7 5.2-7 10.1 0 4.2 3.1 7.5 7 7.5s7-3.3 7-7.5c0-4.9-3.1-10.1-7-10.1z" fill="url(#nw-g-egg)" stroke="#fff" stroke-opacity=".65" stroke-width="1"/>
    <ellipse cx="9.6" cy="9.2" rx="1.5" ry="2.6" transform="rotate(18 9.6 9.2)" fill="#fff" fill-opacity=".8"/>
    <circle cx="14.6" cy="14.5" r="1.2" fill="#f59e0b" fill-opacity=".45"/>
  </svg>`,

  sliders: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <line x1="4" y1="7" x2="20" y2="7"/>
    <circle cx="9" cy="7" r="2.2" fill="#0f172a"/>
    <line x1="4" y1="12" x2="20" y2="12"/>
    <circle cx="15" cy="12" r="2.2" fill="#0f172a"/>
    <line x1="4" y1="17" x2="20" y2="17"/>
    <circle cx="10" cy="17" r="2.2" fill="#0f172a"/>
  </svg>`,

  external: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M14 4h6v6"/>
    <path d="M10 14L20 4"/>
    <path d="M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>
  </svg>`,
};
