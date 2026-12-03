// Original line icons on a 24px grid.
const P = {
  back: 'M15 5l-7 7 7 7', undo: 'M8 7L4 11l4 4M4 11h10a6 6 0 010 8h-2', redo: 'M16 7l4 4-4 4M20 11H10a6 6 0 000 8h2',
  play: 'M8 5v14l11-7z', pause: 'M8 5v14M16 5v14', prev: 'M17 6l-8 6 8 6zM6 5v14', next: 'M7 6l8 6-8 6zM18 5v14',
  graph: 'M4 4v16h16M5 18C14 18 10 6 19 6', gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2 2M16.400 16.400l2 2M18.400 5.600l-2 2M7.600 16.400l-2 2',
  more: 'M5 12h.1M12 12h.1M19 12h.1', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', collapse: 'M6 9l6 6 6-6',
  orbit: 'M20 12a8 8 0 11-3-6M17 2v4h-4', pan: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  dolly: 'M10 4a6 6 0 100 12 6 6 0 000-12zM15 15l5 5M7 10h6M10 7v6', focus: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 10a2 2 0 100 4 2 2 0 000-4',
  reset: 'M4 12l8-8 8 8M6 10v10h12V10', camview: 'M3 7h12v10H3zM15 11l6-4v10l-6-4',
  import: 'M12 4v11M7 10l5 5 5-5M4 20h16', object: 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9',
  pose: 'M12 3a2 2 0 100 4 2 2 0 000-4M5 9l7 1 7-1M12 10v5M12 15l-4 6M12 15l4 6', camera: 'M3 7h12v10H3zM15 11l6-4v10l-6-4',
  effects: 'M12 3l2 6 6 2-6 2-2 8-2-8-6-2 6-2z', fx: 'M12 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2z', background: 'M3 5h18v14H3zM3 17l6-6 5 5 3-3 4 4',
  particles: 'M12 4v3M12 17v3M4 12h3M17 12h3M7 7l1 1M16 16l1 1M17 7l-1 1M8 16l-1 1M12 12h.1',
  water: 'M3 8q3-3 6 0t6 0 6 0M3 13q3-3 6 0t6 0 6 0M3 18q3-3 6 0t6 0 6 0',
  liquid: 'M12 3s6 7 6 11a6 6 0 01-12 0c0-4 6-11 6-11z',
  presets: 'M6 3h12v18l-6-4-6 4z',
  sound: 'M9 18V5l11-2v13M6 15a3 3 0 100 6 3 3 0 000-6M17 13a3 3 0 100 6 3 3 0 000-6',
  lighting: 'M9 18h6M10 21h4M12 3a6 6 0 00-3 11v2h6v-2a6 6 0 00-3-11', text: 'M5 6V4h14v2M12 4v16M9 20h6',
  unrender: 'M12 3l9 16H3zM7.500 11h9L12 19z', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4'
};
export const icon = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[n]}"/></svg>`;
