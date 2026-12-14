/* Conversión de URLs públicas a URLs incrustables (compartido servidor/navegador) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Embeds = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const RULES = [
    ['YouTube', /youtube\.com\/watch\?v=([\w-]+)/, (m) => `https://www.youtube.com/embed/${m[1]}`],
    ['YouTube', /youtu\.be\/([\w-]+)/, (m) => `https://www.youtube.com/embed/${m[1]}`],
    ['YouTube', /youtube\.com\/shorts\/([\w-]+)/, (m) => `https://www.youtube.com/embed/${m[1]}`],
    ['Vimeo', /vimeo\.com\/(\d+)/, (m) => `https://player.vimeo.com/video/${m[1]}`],
    ['Loom', /loom\.com\/share\/(\w+)/, (m) => `https://www.loom.com/embed/${m[1]}`],
    ['Spotify', /open\.spotify\.com\/(track|album|playlist|episode|show|artist)\/(\w+)/, (m) => `https://open.spotify.com/embed/${m[1]}/${m[2]}`],
    ['Figma', /figma\.com\/(file|design|proto|board)\//, (m, u) => `https://www.figma.com/embed?embed_host=bloques&url=${encodeURIComponent(u)}`],
    ['CodePen', /codepen\.io\/([\w-]+)\/pen\/(\w+)/, (m) => `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`],
    ['Miro', /miro\.com\/app\/board\/([\w=-]+)/, (m) => `https://miro.com/app/live-embed/${m[1]}/`],
    ['Google Docs', /docs\.google\.com\/(document|spreadsheets|presentation|forms)\/d\/([\w-]+)/, (m) => `https://docs.google.com/${m[1]}/d/${m[2]}/${m[1] === 'forms' ? 'viewform?embedded=true' : 'preview'}`],
    ['Google Drive', /drive\.google\.com\/file\/d\/([\w-]+)/, (m) => `https://drive.google.com/file/d/${m[1]}/preview`],
    ['Google Drive', /drive\.google\.com\/drive\/folders\/([\w-]+)/, (m) => `https://drive.google.com/embeddedfolderview?id=${m[1]}#grid`],
    ['Google Maps', /google\.[a-z.]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps/, (m, u) => {
      const q = (u.match(/place\/([^/]+)/) || u.match(/search\/([^/]+)/) || u.match(/[?&]q=([^&]+)/) || [0, ''])[1];
      const at = u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
      return `https://maps.google.com/maps?q=${q ? encodeURIComponent(decodeURIComponent(q).replace(/\+/g, ' ')) : at ? at[1] + ',' + at[2] : encodeURIComponent(u)}&output=embed`;
    }],
    ['Typeform', /\w+\.typeform\.com\/to\/(\w+)/, (m, u) => u],
    ['X / Twitter', /(?:twitter|x)\.com\/\w+\/status\/(\d+)/, (m) => `https://platform.twitter.com/embed/Tweet.html?id=${m[1]}`],
    ['SoundCloud', /soundcloud\.com\//, (m, u) => `https://w.soundcloud.com/player/?url=${encodeURIComponent(u)}`],
    ['Airtable', /airtable\.com\/(shr\w+)/, (m) => `https://airtable.com/embed/${m[1]}`],
    ['Calendly', /calendly\.com\//, (m, u) => u],
    ['Canva', /canva\.com\/design\/(\w+)/, (m, u) => u.replace(/\/(view|edit).*$/, '/view?embed')],
    ['GitHub Gist', /gist\.github\.com\/([\w-]+)\/(\w+)/, (m) => `data:gist:${m[1]}/${m[2]}`],
    ['Excalidraw', /excalidraw\.com\/#/, (m, u) => u],
    ['Whimsical', /whimsical\.com\//, (m, u) => u],
    ['Tally', /tally\.so\/r\/(\w+)/, (m) => `https://tally.so/embed/${m[1]}`],
    ['OneDrive', /onedrive\.live\.com\/embed/, (m, u) => u],
    ['PDF', /\.pdf(\?|$)/i, (m, u) => u],
  ];
  function embed(url) {
    const u = String(url || '').trim();
    for (const [name, re, fn] of RULES) { const m = u.match(re); if (m) return { provider: name, src: fn(m, u) }; }
    return { provider: null, src: u };
  }
  const PROVIDERS = Array.from(new Set(RULES.map((r) => r[0])));
  return { embed, PROVIDERS };
});
