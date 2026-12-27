/**
 * Stylesheets for the 9:16 portrait stream overlay and the standalone director/stress console.
 * Injected idempotently so modules stay portable across Vite and headless checks.
 */

export const HUD_STYLE_ID = 'naiwa-hud-styles';
export const CONTROL_STYLE_ID = 'naiwa-control-styles';

export const HUD_CSS = /* css */ `
:root {
  --nw-font-sans: "PingFang SC", "Microsoft YaHei", "Noto Sans SC", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
  --nw-yellow: #ffe047;
  --nw-amber: #fbbf24;
  --nw-urgent: #ff7b54;
  --nw-glass: rgba(8, 13, 24, 0.58);
  --nw-glass-strong: rgba(8, 13, 24, 0.74);
  --nw-border: rgba(255, 255, 255, 0.14);
}

html,
body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #050911;
  color: #f8fafc;
  font-family: var(--nw-font-sans);
  -webkit-font-smoothing: antialiased;
}

.nw-viewport {
  position: relative;
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background:
    radial-gradient(circle at 50% 18%, rgba(28, 52, 82, 0.42) 0%, rgba(10, 16, 28, 0.85) 48%, #04070d 100%);
}

.nw-stage {
  position: relative;
  height: min(100vh, 100dvh);
  aspect-ratio: 9 / 16;
  max-width: 100vw;
  max-height: 100dvh;
  overflow: hidden;
  background: #060b14;
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.08),
    0 24px 80px rgba(0, 0, 0, 0.72);
  container-type: size;
  container-name: nw-stage;
}

.nw-stage > canvas {
  position: absolute;
  inset: 0;
  width: 100% !important;
  height: 100% !important;
  display: block;
  z-index: 1;
}

/* Seamless full-bleed mode for OBS/Douyin Live Companion (?mode=stream) */
.nw-viewport[data-stream-mode="true"] {
  background: #000;
}

.nw-viewport[data-stream-mode="true"] .nw-stage {
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  max-width: none;
  max-height: none;
  aspect-ratio: auto;
  border-radius: 0;
  box-shadow: none;
}

/* Seamless fill on portrait viewports (e.g. 1080x1920 or mobile) */
@media (max-aspect-ratio: 10 / 16) {
  .nw-stage {
    width: 100vw;
    height: 100vh;
    height: 100dvh;
    max-width: none;
    max-height: none;
    aspect-ratio: auto;
    box-shadow: none;
  }
}

.nw-hud-layer {
  position: absolute;
  inset: 0;
  z-index: 10;
  pointer-events: none;
  font-family: var(--nw-font-sans);
  user-select: none;
  transition: opacity 0.2s ease;
}

.nw-hud-layer[data-visible="false"] {
  opacity: 0;
  visibility: hidden;
}

/* Top-left anchor stack: rule card + conditional queue/team banners */
.nw-top-left {
  position: absolute;
  top: max(env(safe-area-inset-top, 0px), 2.8cqw);
  left: max(env(safe-area-inset-left, 0px), 2.6cqw);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: clamp(5px, 1.35cqw, 14px);
  max-width: 72cqw;
}

.nw-rule-card {
  display: flex;
  flex-direction: column;
  gap: clamp(4px, 0.9cqw, 10px);
  width: fit-content;
  min-width: clamp(172px, 42cqw, 440px);
  max-width: min(68cqw, 560px);
  padding: clamp(6px, 1.5cqw, 17px) clamp(8px, 1.9cqw, 22px);
  border-radius: clamp(10px, 2.4cqw, 24px);
  background: var(--nw-glass);
  border: 1px solid var(--nw-border);
  backdrop-filter: blur(10px) saturate(1.25);
  -webkit-backdrop-filter: blur(10px) saturate(1.25);
  box-shadow: 0 8px 26px rgba(0, 0, 0, 0.34);
}

.nw-title-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35em;
  width: fit-content;
  max-width: 100%;
  padding: clamp(2px, 0.65cqw, 7px) clamp(7px, 1.8cqw, 18px);
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(244, 63, 94, 0.94) 0%, rgba(249, 115, 22, 0.92) 100%);
  color: #fff;
  font-size: clamp(9.5px, 2.35cqw, 25px);
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
  box-shadow: 0 2px 10px rgba(244, 63, 94, 0.32);
}

.nw-timer-row {
  display: flex;
  align-items: baseline;
  gap: clamp(6px, 1.6cqw, 18px);
  padding-left: clamp(1px, 0.25cqw, 3px);
}

.nw-timer {
  font-size: clamp(24px, 7.6cqw, 82px);
  font-weight: 900;
  line-height: 0.98;
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
  color: var(--nw-yellow);
  text-shadow:
    0 2px 0 rgba(120, 53, 15, 0.65),
    0 4px 16px rgba(0, 0, 0, 0.7),
    0 0 22px rgba(255, 224, 71, 0.26);
  transition: color 0.18s ease;
}

.nw-timer[data-urgent="true"] {
  color: var(--nw-urgent);
  text-shadow:
    0 2px 0 rgba(124, 45, 18, 0.75),
    0 4px 18px rgba(0, 0, 0, 0.75),
    0 0 24px rgba(255, 123, 84, 0.55);
  animation: nw-urgent-pulse 0.85s ease-in-out infinite;
}

.nw-round-badge {
  display: inline-flex;
  align-items: center;
  padding: clamp(2px, 0.5cqw, 6px) clamp(5px, 1.3cqw, 14px);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.13);
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: rgba(255, 255, 255, 0.94);
  font-size: clamp(9px, 2.15cqw, 22px);
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.nw-round-track {
  width: 100%;
  height: clamp(2px, 0.55cqw, 6px);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
}

.nw-round-fill {
  height: 100%;
  width: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #ffe047 0%, #fb923c 100%);
  transform-origin: left center;
  transition: transform 0.2s linear;
}

.nw-round-fill[data-urgent="true"] {
  background: linear-gradient(90deg, #ff7b54 0%, #f43f5e 100%);
}

.nw-gift-list {
  display: flex;
  flex-direction: column;
  gap: clamp(2px, 0.55cqw, 7px);
  margin: clamp(1px, 0.2cqw, 3px) 0 0;
  padding: 0;
  list-style: none;
}

.nw-gift-row {
  display: grid;
  grid-template-columns: clamp(15px, 3.8cqw, 40px) minmax(clamp(46px, 11.6cqw, 118px), auto) 1fr auto;
  align-items: center;
  gap: clamp(4px, 1cqw, 11px);
  padding: clamp(2px, 0.38cqw, 5px) clamp(3px, 0.65cqw, 8px);
  border-radius: clamp(6px, 1.3cqw, 13px);
  background: rgba(255, 255, 255, 0.055);
}

.nw-gift-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: clamp(15px, 4cqw, 42px);
  height: clamp(15px, 4cqw, 42px);
  filter: drop-shadow(0 1px 4px rgba(0, 0, 0, 0.45));
}

.nw-gift-icon svg {
  width: 100%;
  height: 100%;
  display: block;
}

.nw-gift-name {
  font-size: clamp(9px, 2.2cqw, 23px);
  font-weight: 600;
  color: rgba(226, 232, 240, 0.88);
  white-space: nowrap;
}

.nw-gift-action {
  font-size: clamp(9.5px, 2.4cqw, 25px);
  font-weight: 800;
  color: #ffffff;
  white-space: nowrap;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);
}

.nw-gift-price {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: clamp(1px, 0.3cqw, 4px) clamp(4px, 1cqw, 11px);
  border-radius: 999px;
  background: rgba(251, 191, 36, 0.22);
  border: 1px solid rgba(251, 191, 36, 0.45);
  color: #fde68a;
  font-size: clamp(8.5px, 1.95cqw, 20px);
  font-weight: 700;
  line-height: 1.25;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.nw-cmd-tag {
  background: rgba(56, 189, 248, 0.2);
  border-color: rgba(56, 189, 248, 0.45);
  color: #bae6fd;
}

/* Queue & live action status strip */
.nw-status-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: clamp(4px, 1cqw, 10px);
}

.nw-queue-badge {
  display: none;
  align-items: center;
  gap: clamp(4px, 1cqw, 10px);
  padding: clamp(3px, 0.85cqw, 9px) clamp(7px, 1.8cqw, 18px);
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.88);
  border: 1px solid rgba(254, 240, 138, 0.72);
  color: #1f1300;
  font-size: clamp(9.5px, 2.35cqw, 24px);
  font-weight: 800;
  line-height: 1.2;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 4px 16px rgba(245, 158, 11, 0.35);
}

.nw-queue-badge[data-active="true"] {
  display: inline-flex;
}

.nw-pulse-dot {
  width: clamp(6px, 1.45cqw, 14px);
  height: clamp(6px, 1.45cqw, 14px);
  border-radius: 50%;
  background: #fffbeb;
  box-shadow: 0 0 0 0 rgba(255, 251, 235, 0.85);
  animation: nw-dot-ping 1.2s ease-out infinite;
}

.nw-waiting-badge {
  display: none;
  align-items: center;
  padding: clamp(3px, 0.8cqw, 8px) clamp(6px, 1.5cqw, 15px);
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.76);
  border: 1px solid rgba(251, 191, 36, 0.55);
  color: #fde68a;
  font-size: clamp(9px, 2.15cqw, 22px);
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.nw-waiting-badge[data-active="true"] {
  display: inline-flex;
}

.nw-mini-chip {
  display: none;
  align-items: center;
  padding: clamp(2px, 0.6cqw, 6px) clamp(6px, 1.3cqw, 13px);
  border-radius: 999px;
  background: var(--nw-glass-strong);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #e2e8f0;
  font-size: clamp(8.5px, 2cqw, 21px);
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.nw-mini-chip[data-active="true"] {
  display: inline-flex;
}

.nw-mini-chip[data-kind="sprint"] {
  border-color: rgba(56, 189, 248, 0.55);
  color: #bae6fd;
}

.nw-mini-chip[data-kind="single"] {
  border-color: rgba(251, 146, 60, 0.6);
  color: #fed7aa;
}

/* Team Bengbuzhu banner */
.nw-team-banner {
  display: none;
  align-items: center;
  gap: clamp(5px, 1.2cqw, 13px);
  padding: clamp(4px, 1cqw, 11px) clamp(8px, 2.1cqw, 22px);
  border-radius: clamp(8px, 2cqw, 20px);
  background: linear-gradient(90deg, rgba(225, 29, 72, 0.92) 0%, rgba(234, 88, 12, 0.92) 100%);
  border: 1px solid rgba(254, 215, 170, 0.78);
  color: #fff;
  font-size: clamp(10px, 2.65cqw, 28px);
  font-weight: 900;
  line-height: 1.2;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
  box-shadow: 0 6px 22px rgba(225, 29, 72, 0.48);
  animation: nw-team-glow 0.9s ease-in-out infinite alternate;
}

.nw-team-banner[data-active="true"] {
  display: inline-flex;
}

.nw-team-icon {
  width: clamp(14px, 3.6cqw, 36px);
  height: clamp(14px, 3.6cqw, 36px);
  flex-shrink: 0;
}

.nw-team-icon svg {
  width: 100%;
  height: 100%;
  display: block;
}

/* Top-right micro status pill */
.nw-top-right {
  position: absolute;
  top: max(env(safe-area-inset-top, 0px), 2.8cqw);
  right: max(env(safe-area-inset-right, 0px), 2.6cqw);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: clamp(4px, 0.9cqw, 9px);
}

.nw-micro-pill {
  display: inline-flex;
  align-items: center;
  gap: clamp(4px, 1cqw, 10px);
  padding: clamp(3px, 0.8cqw, 8px) clamp(7px, 1.7cqw, 18px);
  border-radius: 999px;
  background: rgba(8, 13, 24, 0.56);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: rgba(248, 250, 252, 0.92);
  font-size: clamp(9.5px, 2.25cqw, 23px);
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.nw-viewport[data-stream-mode="true"] .nw-micro-pill {
  background: rgba(8, 13, 24, 0.4);
  border-color: rgba(255, 255, 255, 0.08);
  color: rgba(248, 250, 252, 0.8);
}

.nw-conn-dot {
  display: none;
  width: clamp(5px, 1.25cqw, 12px);
  height: clamp(5px, 1.25cqw, 12px);
  border-radius: 50%;
  background: #34d399;
}

.nw-conn-dot[data-show="true"] {
  display: inline-block;
}

.nw-conn-dot[data-state="connected"] {
  background: #34d399;
  box-shadow: 0 0 8px rgba(52, 211, 153, 0.8);
}

.nw-conn-dot[data-state="connecting"],
.nw-conn-dot[data-state="reconnecting"] {
  background: #fbbf24;
}

.nw-conn-dot[data-state="error"],
.nw-conn-dot[data-state="disconnected"] {
  background: #f87171;
}

.nw-fps-chip {
  display: none;
  max-width: 62cqw;
  padding: clamp(2px, 0.6cqw, 7px) clamp(6px, 1.5cqw, 15px);
  border-radius: 999px;
  background: rgba(8, 13, 24, 0.68);
  border: 1px solid rgba(52, 211, 153, 0.35);
  color: #6ee7b7;
  font-size: clamp(9px, 2cqw, 20px);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nw-fps-chip[data-show="true"] {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
}

.nw-fps-chip[data-tier="mid"] {
  border-color: rgba(251, 191, 36, 0.45);
  color: #fde68a;
}

.nw-fps-chip[data-tier="low"] {
  border-color: rgba(248, 113, 113, 0.55);
  color: #fecaca;
}

/* Bottom-left lightweight event toast */
.nw-toast {
  position: absolute;
  left: max(env(safe-area-inset-left, 0px), 2.8cqw);
  bottom: max(env(safe-area-inset-bottom, 0px), 4.8cqw);
  max-width: 72cqw;
  padding: clamp(5px, 1.25cqw, 13px) clamp(9px, 2.2cqw, 22px);
  border-radius: clamp(8px, 1.8cqw, 18px);
  border-left: clamp(3px, 0.7cqw, 7px) solid #38bdf8;
  background: rgba(8, 13, 24, 0.68);
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  border-right: 1px solid rgba(255, 255, 255, 0.12);
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #f8fafc;
  font-size: clamp(10px, 2.55cqw, 26px);
  font-weight: 700;
  line-height: 1.3;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.55);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0;
  transform: translateY(10px);
  transition: opacity 0.24s ease, transform 0.24s ease;
}

.nw-toast[data-visible="true"] {
  opacity: 1;
  transform: translateY(0);
}

.nw-toast[data-level="success"] {
  border-left-color: #34d399;
}

.nw-toast[data-level="warning"] {
  border-left-color: #fbbf24;
  color: #fef3c7;
}

.nw-toast[data-level="error"] {
  border-left-color: #f87171;
  color: #fee2e2;
}

/* Non-stream tiny hoverable corner link to /control.html */
.nw-control-link {
  position: absolute;
  right: max(env(safe-area-inset-right, 0px), 2.6cqw);
  bottom: max(env(safe-area-inset-bottom, 0px), 2.8cqw);
  display: inline-flex;
  align-items: center;
  gap: clamp(3px, 0.8cqw, 8px);
  padding: clamp(3px, 0.8cqw, 8px) clamp(7px, 1.6cqw, 16px);
  border-radius: 999px;
  background: rgba(8, 13, 24, 0.52);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: rgba(248, 250, 252, 0.72);
  font-size: clamp(9.5px, 2.2cqw, 22px);
  font-weight: 600;
  line-height: 1.2;
  text-decoration: none;
  pointer-events: auto;
  opacity: 0.58;
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  transition: opacity 0.18s ease, background 0.18s ease, color 0.18s ease, border-color 0.18s ease;
}

.nw-control-link:hover,
.nw-control-link:focus-visible {
  opacity: 1;
  background: rgba(15, 23, 42, 0.88);
  border-color: rgba(255, 224, 71, 0.55);
  color: #fef08a;
  outline: none;
}

.nw-control-link svg {
  width: clamp(11px, 2.5cqw, 24px);
  height: clamp(11px, 2.5cqw, 24px);
  flex-shrink: 0;
}

.nw-viewport[data-stream-mode="true"] .nw-control-link {
  display: none !important;
}

@keyframes nw-urgent-pulse {
  0%, 100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.03);
    opacity: 0.86;
  }
}

@keyframes nw-dot-ping {
  0% {
    box-shadow: 0 0 0 0 rgba(255, 251, 235, 0.85);
  }
  70% {
    box-shadow: 0 0 0 0.55em rgba(255, 251, 235, 0);
  }
  100% {
    box-shadow: 0 0 0 0 rgba(255, 251, 235, 0);
  }
}

@keyframes nw-team-glow {
  from {
    box-shadow: 0 4px 16px rgba(225, 29, 72, 0.4);
  }
  to {
    box-shadow: 0 6px 26px rgba(251, 146, 60, 0.72);
  }
}
`;

export const CONTROL_CSS = /* css */ `
:root {
  --nc-font: "PingFang SC", "Microsoft YaHei", "Noto Sans SC", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
  --nc-bg: #070c16;
  --nc-surface: #0f1728;
  --nc-surface-2: #162138;
  --nc-border: rgba(148, 163, 184, 0.16);
  --nc-border-strong: rgba(148, 163, 184, 0.3);
  --nc-text: #f1f5f9;
  --nc-muted: #94a3b8;
  --nc-accent: #ffe047;
  --nc-green: #34d399;
  --nc-amber: #fbbf24;
  --nc-red: #fb7185;
  --nc-sky: #38bdf8;
}

* {
  box-sizing: border-box;
}

html,
body {
  margin: 0;
  padding: 0;
  min-height: 100%;
  background: radial-gradient(circle at 20% 0%, #162440 0%, var(--nc-bg) 52%);
  color: var(--nc-text);
  font-family: var(--nc-font);
  -webkit-font-smoothing: antialiased;
}

.nc-shell {
  max-width: 1180px;
  margin: 0 auto;
  padding: 20px 18px 36px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Header */
.nc-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px;
  border-radius: 16px;
  background: rgba(15, 23, 40, 0.88);
  border: 1px solid var(--nc-border);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
}

.nc-brand {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nc-brand h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 800;
  letter-spacing: 0.02em;
  display: flex;
  align-items: center;
  gap: 8px;
}

.nc-brand-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: linear-gradient(90deg, #f43f5e, #f97316);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
}

.nc-brand p {
  margin: 0;
  font-size: 12px;
  color: var(--nc-muted);
}

.nc-header-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.nc-conn-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--nc-surface-2);
  border: 1px solid var(--nc-border);
  font-size: 12px;
  font-weight: 600;
  color: var(--nc-muted);
}

.nc-conn-chip .nc-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #64748b;
}

.nc-conn-chip[data-state="ok"] {
  color: #d1fae5;
  border-color: rgba(52, 211, 153, 0.4);
}
.nc-conn-chip[data-state="ok"] .nc-dot {
  background: var(--nc-green);
  box-shadow: 0 0 8px rgba(52, 211, 153, 0.7);
}

.nc-conn-chip[data-state="warn"] {
  color: #fef3c7;
  border-color: rgba(251, 191, 36, 0.4);
}
.nc-conn-chip[data-state="warn"] .nc-dot {
  background: var(--nc-amber);
}

.nc-conn-chip[data-state="off"] {
  color: #cbd5e1;
}
.nc-conn-chip[data-state="off"] .nc-dot {
  background: #64748b;
}

.nc-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 13px;
  border-radius: 10px;
  background: linear-gradient(135deg, #fde047, #f59e0b);
  color: #171204;
  font-size: 13px;
  font-weight: 800;
  text-decoration: none;
  border: none;
  cursor: pointer;
  transition: transform 0.12s ease, filter 0.12s ease;
}

.nc-link-btn:hover {
  filter: brightness(1.06);
  transform: translateY(-1px);
}

.nc-link-btn.secondary {
  background: var(--nc-surface-2);
  color: var(--nc-text);
  border: 1px solid var(--nc-border-strong);
  font-weight: 600;
}

.nc-link-btn svg {
  width: 14px;
  height: 14px;
}

/* Grid layout */
.nc-grid {
  display: grid;
  grid-template-columns: 1.25fr 1fr;
  gap: 16px;
  align-items: start;
}

@media (max-width: 900px) {
  .nc-grid {
    grid-template-columns: 1fr;
  }
}

.nc-col {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.nc-card {
  padding: 16px;
  border-radius: 16px;
  background: rgba(15, 23, 40, 0.84);
  border: 1px solid var(--nc-border);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.nc-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.nc-card-title {
  margin: 0;
  font-size: 15px;
  font-weight: 800;
  color: #f8fafc;
}

.nc-card-sub {
  font-size: 12px;
  color: var(--nc-muted);
}

/* Nickname bar */
.nc-input-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.nc-input {
  flex: 1 1 200px;
  min-width: 0;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid var(--nc-border-strong);
  background: #09101f;
  color: var(--nc-text);
  font-family: inherit;
  font-size: 13px;
  outline: none;
}

.nc-input:focus {
  border-color: var(--nc-sky);
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.22);
}

/* Buttons */
.nc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 9px 13px;
  border-radius: 10px;
  border: 1px solid var(--nc-border-strong);
  background: var(--nc-surface-2);
  color: var(--nc-text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease, transform 0.08s ease;
}

.nc-btn:hover {
  background: #1e2d4a;
  border-color: rgba(148, 163, 184, 0.45);
}

.nc-btn:active {
  transform: scale(0.97);
}

.nc-btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.nc-btn.primary {
  background: rgba(56, 189, 248, 0.16);
  border-color: rgba(56, 189, 248, 0.45);
  color: #bae6fd;
}

.nc-btn.accent {
  background: rgba(251, 191, 36, 0.16);
  border-color: rgba(251, 191, 36, 0.45);
  color: #fef08a;
}

.nc-btn.danger {
  background: rgba(244, 63, 94, 0.16);
  border-color: rgba(244, 63, 94, 0.48);
  color: #fecdd3;
}

.nc-btn.active {
  background: rgba(52, 211, 153, 0.22);
  border-color: rgba(52, 211, 153, 0.65);
  color: #d1fae5;
}

.nc-btn.small {
  padding: 5px 10px;
  font-size: 12px;
  border-radius: 8px;
}

/* Segmented combo selector */
.nc-combo-bar {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: #09101f;
  border: 1px solid var(--nc-border);
}

.nc-combo-btn {
  padding: 4px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--nc-muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}

.nc-combo-btn[data-active="true"] {
  background: var(--nc-accent);
  color: #171204;
}

/* Gift grid */
.nc-gift-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 520px) {
  .nc-gift-grid {
    grid-template-columns: 1fr;
  }
}

.nc-gift-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 13px;
  border-radius: 13px;
  border: 1px solid var(--nc-border-strong);
  background: linear-gradient(135deg, rgba(30, 41, 59, 0.85), rgba(15, 23, 42, 0.92));
  color: #fff;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform 0.1s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

.nc-gift-btn:hover {
  transform: translateY(-1px);
  border-color: rgba(255, 224, 71, 0.58);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
}

.nc-gift-btn:active {
  transform: scale(0.98);
}

.nc-gift-btn[data-gift="heart"] {
  border-color: rgba(244, 63, 94, 0.42);
}
.nc-gift-btn[data-gift="ticket"] {
  border-color: rgba(56, 189, 248, 0.42);
}
.nc-gift-btn[data-gift="beer"] {
  border-color: rgba(251, 191, 36, 0.48);
}
.nc-gift-btn[data-gift="lollipop"] {
  border-color: rgba(244, 114, 182, 0.52);
}
.nc-gift-btn[data-gift="flower"] {
  border-color: rgba(251, 113, 133, 0.55);
}
@media (min-width: 521px) {
  .nc-gift-btn[data-gift="flower"] {
    grid-column: 1 / -1;
  }
}

.nc-gift-btn-icon {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
}

.nc-gift-btn-icon svg {
  width: 100%;
  height: 100%;
  display: block;
}

.nc-gift-btn-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.nc-gift-btn-title {
  font-size: 14px;
  font-weight: 800;
  white-space: nowrap;
}

.nc-gift-btn-desc {
  font-size: 12px;
  color: var(--nc-muted);
}

.nc-gift-btn-price {
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(251, 191, 36, 0.18);
  border: 1px solid rgba(251, 191, 36, 0.42);
  color: #fde68a;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

/* Stress test grid */
.nc-stress-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
}

.nc-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.nc-group-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--nc-muted);
}

.nc-seg-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.nc-seg-btn {
  padding: 6px 11px;
  border-radius: 9px;
  border: 1px solid var(--nc-border);
  background: #0a1222;
  color: #cbd5e1;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.12s ease;
}

.nc-seg-btn:hover {
  border-color: var(--nc-border-strong);
  color: #fff;
}

.nc-seg-btn[data-active="true"] {
  background: rgba(56, 189, 248, 0.2);
  border-color: rgba(56, 189, 248, 0.7);
  color: #e0f2fe;
}

/* 7-clip preview grid */
.nc-preview-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
  gap: 8px;
}

.nc-clip-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--nc-border-strong);
  background: #0a1222;
  color: var(--nc-text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform 0.08s ease, border-color 0.12s ease, background 0.12s ease;
}

.nc-clip-btn:hover {
  background: #14223d;
  border-color: rgba(255, 224, 71, 0.55);
}

.nc-clip-btn:active {
  transform: scale(0.97);
}

.nc-clip-btn[data-active="true"] {
  background: rgba(251, 191, 36, 0.16);
  border-color: rgba(251, 191, 36, 0.72);
  color: #fef08a;
}

.nc-clip-name {
  font-size: 13px;
  font-weight: 800;
}

.nc-clip-meta {
  font-size: 11px;
  color: var(--nc-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

/* BGM & Audio controls */
.nc-bgm-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--nc-surface-2);
  border: 1px solid var(--nc-border);
  color: var(--nc-muted);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nc-bgm-status[data-state="on"] {
  border-color: rgba(52, 211, 153, 0.48);
  color: #d1fae5;
}

.nc-bgm-status[data-state="custom"] {
  border-color: rgba(251, 191, 36, 0.55);
  color: #fef08a;
}

.nc-slider-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.nc-slider-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 200px;
  min-width: 0;
  padding: 6px 12px;
  border-radius: 10px;
  background: #09101f;
  border: 1px solid var(--nc-border);
}

.nc-slider-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--nc-muted);
  white-space: nowrap;
}

.nc-range {
  flex: 1 1 auto;
  min-width: 80px;
  height: 6px;
  cursor: pointer;
  accent-color: var(--nc-accent);
}

.nc-slider-value {
  min-width: 38px;
  text-align: right;
  font-size: 12px;
  font-weight: 800;
  color: var(--nc-accent);
  font-variant-numeric: tabular-nums;
}

.nc-bgm-bind {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 11px;
  border: 1px dashed rgba(148, 163, 184, 0.28);
  background: rgba(9, 16, 31, 0.72);
  transition: border-color 0.15s ease, background 0.15s ease;
}

.nc-bgm-bind[data-dragging="true"] {
  border-color: var(--nc-accent);
  background: rgba(251, 191, 36, 0.08);
}

.nc-bgm-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.nc-select {
  padding: 7px 10px;
  border-radius: 9px;
  border: 1px solid var(--nc-border-strong);
  background: #09101f;
  color: var(--nc-text);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  outline: none;
}

.nc-select:focus {
  border-color: var(--nc-sky);
}

.nc-select:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.nc-file-label {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 7px 11px;
  border-radius: 9px;
  border: 1px solid rgba(251, 191, 36, 0.45);
  background: rgba(251, 191, 36, 0.14);
  color: #fef08a;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}

.nc-file-label:hover {
  background: rgba(251, 191, 36, 0.22);
}

.nc-file-input {
  display: none;
}

.nc-hint {
  margin: 0;
  font-size: 11px;
  color: #64748b;
  line-height: 1.45;
}

/* Action log */
.nc-log {
  margin: 0;
  padding: 10px 12px;
  height: 220px;
  overflow-y: auto;
  list-style: none;
  border-radius: 10px;
  background: #060b14;
  border: 1px solid var(--nc-border);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nc-log-empty {
  color: #64748b;
  font-family: var(--nc-font);
  padding: 10px 0;
}

.nc-log-item {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 2px 4px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.02);
}

.nc-log-time {
  color: #64748b;
  flex-shrink: 0;
}

.nc-log-via {
  padding: 0 5px;
  border-radius: 4px;
  background: rgba(52, 211, 153, 0.16);
  color: #6ee7b7;
  font-size: 10px;
  font-weight: 700;
  flex-shrink: 0;
}

.nc-log-text {
  color: #e2e8f0;
  word-break: break-all;
}

.nc-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: #64748b;
  padding: 0 4px;
}
`;

/**
 * Idempotently injects a `<style>` tag into `document.head`.
 */
export function injectStyles(styleId: string, cssText: string): void {
  if (typeof document === 'undefined') return;
  let el = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = styleId;
    el.textContent = cssText;
    document.head.appendChild(el);
  }
}
