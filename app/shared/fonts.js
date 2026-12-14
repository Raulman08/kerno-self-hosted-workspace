/* Catálogo de fuentes (alojadas en el propio servidor, paquetes @fontsource). Compartido servidor/navegador. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Fonts = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const S = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const SE = 'ui-serif, Georgia, "Times New Roman", serif';
  const M = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
  const H = '"Comic Sans MS", "Chalkboard SE", cursive';
  // [id, nombre, categoría, grosores disponibles (400–700), tiene cursiva]
  const LIST = [
    ['inter', 'Inter', 'sans', [400, 500, 600, 700], true],
    ['roboto', 'Roboto', 'sans', [400, 500, 600, 700], true],
    ['open-sans', 'Open Sans', 'sans', [400, 500, 600, 700], true],
    ['lato', 'Lato', 'sans', [400, 700], true],
    ['montserrat', 'Montserrat', 'sans', [400, 500, 600, 700], true],
    ['poppins', 'Poppins', 'sans', [400, 500, 600, 700], true],
    ['nunito', 'Nunito', 'sans', [400, 500, 600, 700], true],
    ['work-sans', 'Work Sans', 'sans', [400, 500, 600, 700], true],
    ['ibm-plex-sans', 'IBM Plex Sans', 'sans', [400, 500, 600, 700], true],
    ['source-sans-3', 'Source Sans 3', 'sans', [400, 500, 600, 700], true],
    ['dm-sans', 'DM Sans', 'sans', [400, 500, 600, 700], true],
    ['manrope', 'Manrope', 'sans', [400, 500, 600, 700], false],
    ['raleway', 'Raleway', 'sans', [400, 500, 600, 700], true],
    ['rubik', 'Rubik', 'sans', [400, 500, 600, 700], true],
    ['lexend', 'Lexend', 'sans', [400, 500, 600, 700], false],
    ['atkinson-hyperlegible', 'Atkinson Hyperlegible', 'sans', [400, 700], true],
    ['quicksand', 'Quicksand', 'sans', [400, 500, 600, 700], false],
    ['comfortaa', 'Comfortaa', 'sans', [400, 500, 600, 700], false],
    ['merriweather', 'Merriweather', 'serif', [400, 500, 600, 700], true],
    ['lora', 'Lora', 'serif', [400, 500, 600, 700], true],
    ['playfair-display', 'Playfair Display', 'serif', [400, 500, 600, 700], true],
    ['eb-garamond', 'EB Garamond', 'serif', [400, 500, 600, 700], true],
    ['libre-baskerville', 'Libre Baskerville', 'serif', [400, 500, 600, 700], true],
    ['source-serif-4', 'Source Serif 4', 'serif', [400, 500, 600, 700], true],
    ['crimson-pro', 'Crimson Pro', 'serif', [400, 500, 600, 700], true],
    ['noto-serif', 'Noto Serif', 'serif', [400, 500, 600, 700], true],
    ['jetbrains-mono', 'JetBrains Mono', 'mono', [400, 500, 600, 700], true],
    ['fira-code', 'Fira Code', 'mono', [400, 500, 600, 700], false],
    ['ibm-plex-mono', 'IBM Plex Mono', 'mono', [400, 500, 600, 700], true],
    ['source-code-pro', 'Source Code Pro', 'mono', [400, 500, 600, 700], true],
    ['space-mono', 'Space Mono', 'mono', [400, 700], true],
    ['caveat', 'Caveat', 'hand', [400, 500, 600, 700], false],
    ['patrick-hand', 'Patrick Hand', 'hand', [400], false],
    ['comic-neue', 'Comic Neue', 'hand', [400, 700], true],
    ['indie-flower', 'Indie Flower', 'hand', [400], false],
  ];
  const FALLBACK = { sans: S, serif: SE, mono: M, hand: H };
  const FONTS = LIST.map(([id, name, cat, weights, italic]) => ({ id, name, cat, weights, italic, stack: `"${name}", ${FALLBACK[cat]}` }));
  // Opciones sin descarga (fuentes del sistema)
  const SYSTEM = [
    { id: 'system', name: 'Predeterminada del sistema', cat: 'system', weights: [], stack: S, system: true },
    { id: 'system-serif', name: 'Serifa del sistema', cat: 'system', weights: [], stack: SE, system: true },
    { id: 'system-mono', name: 'Monoespaciada del sistema', cat: 'system', weights: [], stack: M, system: true },
  ];
  const ALL = SYSTEM.concat(FONTS);
  const BY_ID = Object.fromEntries(ALL.map((f) => [f.id, f]));
  const CATEGORIES = [['system', 'Del sistema'], ['sans', 'Sin serifa'], ['serif', 'Con serifa'], ['mono', 'Monoespaciadas'], ['hand', 'Manuscritas']];
  const get = (id) => BY_ID[id] || null;
  const valid = (id) => id == null || id === '' || !!BY_ID[id];
  /** Hojas de estilo a cargar para una fuente (vacío si es del sistema) */
  function cssUrls(id, base = '/fonts') {
    const f = BY_ID[id];
    if (!f || f.system) return [];
    const out = f.weights.map((w) => `${base}/${f.id}/latin-${w}.css`);
    if (f.italic) out.push(`${base}/${f.id}/latin-400-italic.css`);
    return out;
  }
  return { FONTS, SYSTEM, ALL, CATEGORIES, get, valid, cssUrls };
});
