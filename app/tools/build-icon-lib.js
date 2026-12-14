#!/usr/bin/env node
/*
 * Genera shared/icons-lib.js (trazos SVG, se carga siempre) y shared/icons-tags.json (palabras clave, solo para el buscador)
 * a partir del paquete lucide-static (licencia ISC).
 * Uso: node tools/build-icon-lib.js /ruta/a/lucide-static
 */
const fs = require('fs');
const path = require('path');
const src = process.argv[2];
if (!src) { console.error('Uso: node tools/build-icon-lib.js /ruta/a/lucide-static'); process.exit(1); }
const nodes = require(path.resolve(src, 'icon-nodes.json'));
const tags = require(path.resolve(src, 'tags.json'));
const version = require(path.resolve(src, 'package.json')).version;
const attr = (a) => Object.entries(a).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${String(v).replace(/"/g, '&quot;')}"`).join(' ');
const lib = {};
for (const [name, list] of Object.entries(nodes)) if (/^[a-z0-9-]+$/.test(name)) lib[name] = list.map(([t, a]) => `<${t} ${attr(a)}/>`).join('');
const out = `/* Biblioteca de iconos: Lucide ${version} — ISC License, Copyright (c) Lucide Icons and Contributors (https://lucide.dev). Generado por tools/build-icon-lib.js */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IconLib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  return ${JSON.stringify(lib)};
});
`;
fs.writeFileSync(path.join(__dirname, '..', 'shared', 'icons-lib.js'), out);
const t = {};
for (const n of Object.keys(lib)) t[n] = (tags[n] || []).join(' ');
fs.writeFileSync(path.join(__dirname, '..', 'shared', 'icons-tags.json'), JSON.stringify(t));
console.log(Object.keys(lib).length + ' iconos');
