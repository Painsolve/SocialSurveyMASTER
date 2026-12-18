import React from 'react';

export interface TileTheme {
  name: string;
  bg: string;
  border: string;
  glow: string;
  shape:
    | 'diamond'
    | 'circle'
    | 'triangle'
    | 'square'
    | 'star'
    | 'cross'
    | 'hex'
    | 'ring'
    | 'bolt'
    | 'heart'
    | 'spade'
    | 'club'
    | 'moon'
    | 'sun'
    | 'plus'
    | 'crown'
    | 'shield'
    | 'clover'
    | 'prism'
    | 'target';
}

// 20 high-contrast colors + distinct geometric vector shapes (supports 5..20 colors cleanly up to 32x32 grids)
export const TILE_THEMES: TileTheme[] = [
  { name: 'Cyan', bg: '#06b6d4', border: '#67e8f9', glow: 'rgba(6,182,212,0.45)', shape: 'diamond' },
  { name: 'Magenta', bg: '#ec4899', border: '#f9a8d4', glow: 'rgba(236,72,153,0.45)', shape: 'heart' },
  { name: 'Emerald', bg: '#10b981', border: '#6ee7b7', glow: 'rgba(16,185,129,0.45)', shape: 'clover' },
  { name: 'Amber', bg: '#f59e0b', border: '#fcd34d', glow: 'rgba(245,158,11,0.45)', shape: 'star' },
  { name: 'Violet', bg: '#8b5cf6', border: '#c4b5fd', glow: 'rgba(139,92,246,0.45)', shape: 'hex' },
  { name: 'Ruby', bg: '#ef4444', border: '#fca5a5', glow: 'rgba(239,68,68,0.45)', shape: 'triangle' },
  { name: 'Azure', bg: '#3b82f6', border: '#93c5fd', glow: 'rgba(59,130,246,0.45)', shape: 'circle' },
  { name: 'Lime', bg: '#84cc16', border: '#bef264', glow: 'rgba(132,204,22,0.45)', shape: 'bolt' },
  { name: 'Orange', bg: '#f97316', border: '#fdba74', glow: 'rgba(249,115,22,0.45)', shape: 'sun' },
  { name: 'Teal', bg: '#14b8a6', border: '#5eead4', glow: 'rgba(20,184,166,0.45)', shape: 'ring' },
  { name: 'Fuchsia', bg: '#d946ef', border: '#f0abfc', glow: 'rgba(217,70,239,0.45)', shape: 'crown' },
  { name: 'Indigo', bg: '#6366f1', border: '#a5b4fc', glow: 'rgba(99,102,241,0.45)', shape: 'shield' },
  { name: 'Rose', bg: '#f43f5e', border: '#fda4af', glow: 'rgba(244,63,94,0.45)', shape: 'cross' },
  { name: 'Sky', bg: '#0ea5e9', border: '#7dd3fc', glow: 'rgba(14,165,233,0.45)', shape: 'prism' },
  { name: 'Gold', bg: '#eab308', border: '#fde047', glow: 'rgba(234,179,8,0.45)', shape: 'moon' },
  { name: 'Mint', bg: '#22c55e', border: '#86efac', glow: 'rgba(34,197,94,0.45)', shape: 'square' },
  { name: 'Crimson', bg: '#be123c', border: '#fb7185', glow: 'rgba(190,18,60,0.45)', shape: 'spade' },
  { name: 'Cobalt', bg: '#1d4ed8', border: '#60a5fa', glow: 'rgba(29,78,216,0.45)', shape: 'club' },
  { name: 'Coral', bg: '#fb7185', border: '#fecdd3', glow: 'rgba(251,113,133,0.45)', shape: 'plus' },
  { name: 'Silver', bg: '#94a3b8', border: '#e2e8f0', glow: 'rgba(148,163,184,0.45)', shape: 'target' },
];

export function getTileTheme(colorIdx: number): TileTheme {
  return TILE_THEMES[((colorIdx % TILE_THEMES.length) + TILE_THEMES.length) % TILE_THEMES.length];
}

export function renderTileShape(shape: TileTheme['shape']) {
  const common = { fill: 'rgba(255,255,255,0.92)', stroke: 'rgba(0,0,0,0.28)', strokeWidth: 1 };
  switch (shape) {
    case 'diamond':
      return <polygon points="12,3 21,12 12,21 3,12" {...common} />;
    case 'circle':
      return <circle cx="12" cy="12" r="7" {...common} />;
    case 'triangle':
      return <polygon points="12,4 21,19 3,19" {...common} />;
    case 'square':
      return <rect x="5" y="5" width="14" height="14" rx="2.5" {...common} />;
    case 'star':
      return (
        <polygon
          points="12,3 14.7,8.7 21,9.5 16.3,13.9 17.5,20.2 12,17.1 6.5,20.2 7.7,13.9 3,9.5 9.3,8.7"
          {...common}
        />
      );
    case 'cross':
      return <path d="M9,4 h6 v5 h5 v6 h-5 v5 h-6 v-5 h-5 v-6 h5 z" {...common} />;
    case 'hex':
      return <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" {...common} />;
    case 'ring':
      return (
        <path
          d="M12,4 a8,8 0 1,0 0,16 a8,8 0 1,0 0,-16 M12,8.5 a3.5,3.5 0 1,1 0,7 a3.5,3.5 0 1,1 0,-7"
          fillRule="evenodd"
          {...common}
        />
      );
    case 'bolt':
      return <polygon points="13,2 5,13 11,13 10,22 19,10 13,10" {...common} />;
    case 'heart':
      return (
        <path
          d="M12,20.5 C12,20.5 4,14.8 4,9.2 C4,6.4 6.2,4.5 8.7,4.5 C10.3,4.5 11.4,5.4 12,6.4 C12.6,5.4 13.7,4.5 15.3,4.5 C17.8,4.5 20,6.4 20,9.2 C20,14.8 12,20.5 12,20.5 Z"
          {...common}
        />
      );
    case 'spade':
      return (
        <path
          d="M12,3.5 C8.5,7.5 4.5,10.5 4.5,14 C4.5,16.4 6.4,18 8.6,18 C10,18 11,17.3 11.5,16.5 L10.3,20.5 L13.7,20.5 L12.5,16.5 C13,17.3 14,18 15.4,18 C17.6,18 19.5,16.4 19.5,14 C19.5,10.5 15.5,7.5 12,3.5 Z"
          {...common}
        />
      );
    case 'club':
      return (
        <path
          d="M12,4 a3.4,3.4 0 1,1 -2.8,5.3 a3.4,3.4 0 1,0 1.8,6.2 l-1,4.5 h4 l-1,-4.5 a3.4,3.4 0 1,0 1.8,-6.2 A3.4,3.4 0 1,1 12,4 Z"
          {...common}
        />
      );
    case 'moon':
      return <path d="M15.5,4.2 A7.8,7.8 0 1,0 19.8,16.5 A6.2,6.2 0 1,1 15.5,4.2 Z" {...common} />;
    case 'sun':
      return (
        <circle
          cx="12"
          cy="12"
          r="5"
          stroke="rgba(255,255,255,0.92)"
          strokeWidth="3"
          strokeDasharray="2.5 2.5"
          fill="rgba(255,255,255,0.92)"
        />
      );
    case 'plus':
      return <polygon points="7,4 17,4 12,12 17,20 7,20 12,12" {...common} />;
    case 'crown':
      return <polygon points="3,18 5,7 9.5,12 12,5 14.5,12 19,7 21,18" {...common} />;
    case 'shield':
      return <path d="M5,4 h14 v7 c0,5 -7,9 -7,9 s-7,-4 -7,-9 z" {...common} />;
    case 'clover':
      return (
        <g {...common}>
          <circle cx="12" cy="7.2" r="3.2" />
          <circle cx="7.2" cy="12" r="3.2" />
          <circle cx="16.8" cy="12" r="3.2" />
          <circle cx="12" cy="16.8" r="3.2" />
        </g>
      );
    case 'prism':
      return <polygon points="12,3 21,17 12,21 3,17" {...common} />;
    case 'target':
    default:
      return (
        <g {...common}>
          <circle cx="12" cy="12" r="7.5" fill="none" stroke="rgba(255,255,255,0.92)" strokeWidth="2.5" />
          <circle cx="12" cy="12" r="3" />
        </g>
      );
  }
}
