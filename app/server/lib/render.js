'use strict';
/* Conversión entre bloques y Markdown / HTML (exportar, importar, publicar) */
const { parse: parseHtml } = require('node-html-parser');
const hljs = require('highlight.js');
const katex = require('katex');
const { esc, cleanRich, stripTags } = require('./util');
const Icons = require('../../shared/icons');
const Fonts = require('../../shared/fonts');
const ff = (c) => { const f = c && c.font && Fonts.get(c.font); return f ? ` style="font-family:${f.stack.replace(/"/g, '&quot;')}"` : ''; };
/** Fuentes usadas en un árbol de bloques (por bloque y en texto seleccionado) */
function fontsUsed(tree, out = new Set()) { (tree || []).forEach((b) => { const c = b.content || {}; if (c.font && Fonts.get(c.font)) out.add(c.font); String(c.text || '').replace(/data-font="([a-z0-9-]+)"/g, (m, id) => { if (Fonts.get(id)) out.add(id); return m; }); if (Array.isArray(c.rows)) c.rows.flat().forEach((cell) => String(cell).replace(/data-font="([a-z0-9-]+)"/g, (m, id) => { if (Fonts.get(id)) out.add(id); return m; })); fontsUsed(b.children, out); }); return out; }
/** CSS para el texto con fuente propia ([data-font]) */
function fontRulesCss(ids) { return [...ids].map((id) => `[data-font="${id}"]{font-family:${Fonts.get(id).stack}}`).join(''); }

// ───────── Inline ─────────
function inlineMdToHtml(s) {
  let t = esc(s);
  const codes = [];
  t = t.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  t = t.replace(/\$([^$\n]+)\$/g, (_, x) => `<span class="math-inline" data-tex="${x}">${x}</span>`);
  t = t.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, a, u) => a);
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, a, u) => `<a href="${u}">${a}</a>`);
  t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/__([^_]+)__/g, '<b>$1</b>');
  t = t.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, '$1<i>$2</i>');
  t = t.replace(/~~([^~]+)~~/g, '<s>$1</s>');
  t = t.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2">$2</a>');
  t = t.replace(/\u0000(\d+)\u0000/g, (_, i) => '<code>' + codes[i] + '</code>');
  return t;
}
function inlineHtmlToMd(html) {
  let s = String(html || '');
  s = s.replace(/<br\s*\/?>/gi, '  \n');
  s = s.replace(/<(b|strong)>([\s\S]*?)<\/\1>/gi, '**$2**').replace(/<(i|em)>([\s\S]*?)<\/\1>/gi, '*$2*');
  s = s.replace(/<(s|strike)>([\s\S]*?)<\/\1>/gi, '~~$2~~').replace(/<code>([\s\S]*?)<\/code>/gi, '`$1`');
  s = s.replace(/<span[^>]*class="[^"]*math-inline[^"]*"[^>]*data-tex="([^"]*)"[^>]*>[\s\S]*?<\/span>/gi, '$$$1$$');
  s = s.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)');
  return stripTags(s);
}

// ───────── Markdown → bloques ─────────
function mdToBlocks(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const root = [];
  const stack = [{ indent: -1, children: root }]; // para listas anidadas
  let para = [];
  const flushPara = () => { if (para.length) { root.push({ type: 'paragraph', content: { text: para.map(inlineMdToHtml).join('<br>') } }); para = []; } };
  const pushList = (indent, node) => {
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
    stack[stack.length - 1].children.push(node);
    node.children = node.children || [];
    stack.push({ indent, children: node.children });
  };
  const resetStack = () => { stack.length = 1; };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.replace(/\t/g, '    ');
    const indent = line.match(/^ */)[0].length;
    const t = line.trim();
    if (/^```/.test(t)) {
      flushPara(); resetStack();
      const lang = t.slice(3).trim() || 'plain'; const buf = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i]);
      root.push({ type: 'code', content: { language: lang.toLowerCase(), code: buf.join('\n') } });
      continue;
    }
    if (t === '$$' || /^\$\$.+\$\$$/.test(t)) {
      flushPara(); resetStack();
      if (t !== '$$') { root.push({ type: 'equation', content: { tex: t.slice(2, -2) } }); continue; }
      const buf = []; while (++i < lines.length && lines[i].trim() !== '$$') buf.push(lines[i]);
      root.push({ type: 'equation', content: { tex: buf.join('\n') } });
      continue;
    }
    if (/^<aside>/.test(t)) {
      flushPara(); resetStack();
      const buf = []; let rest = t.replace(/^<aside>/, '');
      if (rest.includes('</aside>')) buf.push(rest.replace('</aside>', '')); else { if (rest) buf.push(rest); while (++i < lines.length && !/<\/aside>/.test(lines[i])) buf.push(lines[i].trim()); }
      const txt = buf.filter(Boolean);
      let icon = '💡';
      if (txt[0] && /^\p{Extended_Pictographic}/u.test(txt[0])) { icon = Array.from(txt[0])[0]; txt[0] = txt[0].slice(icon.length).trim(); }
      root.push({ type: 'callout', content: { icon, color: 'gray', text: txt.map(inlineMdToHtml).join('<br>') } });
      continue;
    }
    if (!t) { flushPara(); continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(t))) { flushPara(); resetStack(); root.push({ type: 'h' + Math.min(3, m[1].length), content: { text: inlineMdToHtml(m[2]) } }); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flushPara(); resetStack(); root.push({ type: 'divider', content: {} }); continue; }
    if ((m = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(t))) { flushPara(); resetStack(); root.push({ type: 'image', content: { url: m[2], caption: esc(m[1]), _local: m[2] } }); continue; }
    if ((m = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(t))) { flushPara(); pushList(indent, { type: 'todo', content: { checked: m[1] !== ' ', text: inlineMdToHtml(m[2]) } }); continue; }
    if ((m = /^[-*+]\s+(.*)$/.exec(t))) { flushPara(); pushList(indent, { type: 'bulleted', content: { text: inlineMdToHtml(m[1]) } }); continue; }
    if ((m = /^\d+[.)]\s+(.*)$/.exec(t))) { flushPara(); pushList(indent, { type: 'numbered', content: { text: inlineMdToHtml(m[1]) } }); continue; }
    if ((m = /^>\s?(.*)$/.exec(t))) {
      flushPara(); resetStack();
      const buf = [m[1]]; while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1])) buf.push(lines[++i].trim().replace(/^>\s?/, ''));
      root.push({ type: 'quote', content: { text: buf.map(inlineMdToHtml).join('<br>') } });
      continue;
    }
    if (/^\|.*\|$/.test(t)) {
      flushPara(); resetStack();
      const rows = [t]; while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1])) rows.push(lines[++i].trim());
      const cells = rows.filter((x) => !/^\|[\s:|-]+\|$/.test(x)).map((x) => x.slice(1, -1).split('|').map((c) => inlineMdToHtml(c.trim())));
      root.push({ type: 'table_simple', content: { rows: cells, header: true } });
      continue;
    }
    // Línea de continuación de un elemento de lista
    if (indent > 0 && stack.length > 1) {
      const parent = stack[stack.length - 1];
      parent.children.push({ type: 'paragraph', content: { text: inlineMdToHtml(t) } });
      continue;
    }
    resetStack();
    para.push(t);
  }
  flushPara();
  return root;
}

// ───────── HTML → bloques ─────────
function htmlToBlocks(html) {
  const doc = parseHtml(String(html || ''), { blockTextElements: { script: false, style: false, pre: true } });
  const body = doc.querySelector('body') || doc;
  const out = [];
  const inner = (el) => cleanRich(el.innerHTML.replace(/\n\s*/g, ' ')).trim();
  function walk(el, target) {
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { const t = n.text.trim(); if (t) target.push({ type: 'paragraph', content: { text: esc(t) } }); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName.toLowerCase();
      const cls = n.getAttribute('class') || '';
      if (/^h[1-6]$/.test(tag)) target.push({ type: 'h' + Math.min(3, +tag[1]), content: { text: inner(n) } });
      else if (tag === 'p') { const t = inner(n); if (t) target.push({ type: 'paragraph', content: { text: t } }); }
      else if (tag === 'ul' || tag === 'ol') {
        const isTodo = /to-do-list/.test(cls);
        for (const li of n.childNodes.filter((x) => x.nodeType === 1 && x.tagName.toLowerCase() === 'li')) {
          const sub = li.childNodes.filter((x) => x.nodeType === 1 && ['ul', 'ol', 'details'].includes(x.tagName.toLowerCase()));
          sub.forEach((s) => s.remove());
          const checked = isTodo ? /checkbox-on/.test(li.innerHTML) || !!li.querySelector('input[checked]') : null;
          const node = { type: isTodo || li.querySelector('input[type=checkbox]') ? 'todo' : tag === 'ol' ? 'numbered' : 'bulleted', content: { text: cleanRich(li.innerHTML.replace(/<input[^>]*>/g, '').replace(/<div class="checkbox[^"]*"><\/div>/g, '')).trim(), ...(checked != null ? { checked } : {}) }, children: [] };
          sub.forEach((s) => walk(parseHtml('<div>' + s.outerHTML + '</div>').firstChild, node.children));
          target.push(node);
        }
      } else if (tag === 'blockquote') target.push({ type: 'quote', content: { text: inner(n) } });
      else if (tag === 'pre') { const code = n.querySelector('code'); const lang = ((code && code.getAttribute('class')) || '').match(/language-([\w+#-]+)/); target.push({ type: 'code', content: { language: lang ? lang[1].toLowerCase() : 'plain', code: (code || n).text } }); }
      else if (tag === 'hr') target.push({ type: 'divider', content: {} });
      else if (tag === 'img') target.push({ type: 'image', content: { url: n.getAttribute('src') || '', _local: n.getAttribute('src'), caption: esc(n.getAttribute('alt') || '') } });
      else if (tag === 'figure') {
        const img = n.querySelector('img'); const cap = n.querySelector('figcaption');
        if (/callout/.test(cls)) { const icon = n.querySelector('.icon'); if (icon) icon.remove(); target.push({ type: 'callout', content: { icon: icon ? icon.text.trim() : '💡', text: inner(n), color: 'gray' } }); }
        else if (img) target.push({ type: 'image', content: { url: img.getAttribute('src') || '', _local: img.getAttribute('src'), caption: cap ? inner(cap) : '' } });
        else if (/equation/.test(cls)) target.push({ type: 'equation', content: { tex: (n.querySelector('annotation') || n).text.trim() } });
        else if (/bookmark/.test(cls) && n.querySelector('a')) target.push({ type: 'bookmark', content: { url: n.querySelector('a').getAttribute('href') } });
        else walk(n, target);
      } else if (tag === 'aside') target.push({ type: 'callout', content: { icon: '💡', text: inner(n), color: 'gray' } });
      else if (tag === 'details') {
        const sum = n.querySelector('summary'); const node = { type: 'toggle', content: { text: sum ? inner(sum) : '' }, children: [] };
        if (sum) sum.remove(); walk(n, node.children); target.push(node);
      } else if (tag === 'table') {
        const rows = n.querySelectorAll('tr').map((tr) => tr.querySelectorAll('th,td').map((td) => cleanRich(td.innerHTML).trim()));
        if (rows.length) target.push({ type: 'table_simple', content: { rows, header: !!n.querySelector('th') } });
      } else if (tag === 'iframe') target.push({ type: 'embed', content: { url: n.getAttribute('src') || '' } });
      else if (['script', 'style', 'head', 'title', 'meta', 'link', 'nav', 'header'].includes(tag)) continue;
      else if (['div', 'section', 'article', 'main', 'span', 'body', 'html', 'center', 'font'].includes(tag)) {
        const hasBlock = n.querySelector('p,h1,h2,h3,h4,ul,ol,div,table,pre,blockquote,img,figure,hr');
        if (hasBlock) walk(n, target); else { const t = inner(n); if (t) target.push({ type: 'paragraph', content: { text: t } }); }
      } else { const t = inner(n); if (t) target.push({ type: 'paragraph', content: { text: t } }); }
    }
  }
  walk(body, out);
  return out;
}

// ───────── Bloques → Markdown ─────────
function blocksToMd(tree, ctx = {}, depth = 0) {
  const ind = '  '.repeat(depth);
  let num = 0;
  return tree.map((b) => {
    const c = b.content || {};
    const t = inlineHtmlToMd(c.text || '');
    const kids = b.children && b.children.length ? blocksToMd(b.children, ctx, depth + 1) : '';
    if (b.type !== 'numbered') num = 0;
    switch (b.type) {
      case 'h1': case 'h1_toggle': return `${ind}# ${t}\n\n${kids}`;
      case 'h2': case 'h2_toggle': return `${ind}## ${t}\n\n${kids}`;
      case 'h3': case 'h3_toggle': return `${ind}### ${t}\n\n${kids}`;
      case 'bulleted': case 'toggle': return `${ind}- ${t}\n${kids}`;
      case 'numbered': num++; return `${ind}${num}. ${t}\n${kids}`;
      case 'todo': return `${ind}- [${c.checked ? 'x' : ' '}] ${t}\n${kids}`;
      case 'quote': return `${ind}> ${t.replace(/\n/g, '\n> ')}\n\n${kids}`;
      case 'callout': return `${ind}<aside>\n${Icons.plain(c.icon) || '💡'} ${t}\n</aside>\n\n${kids}`;
      case 'divider': return `${ind}---\n\n`;
      case 'code': return `${ind}\`\`\`${c.language || ''}\n${c.code || ''}\n\`\`\`\n\n`;
      case 'equation': return `$$\n${c.tex || ''}\n$$\n\n`;
      case 'image': return `${ind}![${stripTags(c.caption || '')}](${c.url || ''})\n\n`;
      case 'video': case 'audio': case 'file': case 'pdf': case 'bookmark': case 'embed': return `${ind}[${stripTags(c.caption || c.name || c.url || b.type)}](${c.url || ''})\n\n`;
      case 'page': case 'database': { const ref = ctx.refs && ctx.refs[c.page_id]; return `${ind}[${(ref && ref.title) || 'Página'}](${ctx.linkFor ? ctx.linkFor(c.page_id) : c.page_id})\n\n`; }
      case 'table_simple': {
        const rows = c.rows || []; if (!rows.length) return '';
        const w = Math.max(...rows.map((r) => r.length));
        const line = (r) => '| ' + Array.from({ length: w }, (_, i) => inlineHtmlToMd(r[i] || '').replace(/\|/g, '\\|')).join(' | ') + ' |';
        return [line(rows[0]), '|' + ' --- |'.repeat(w), ...rows.slice(1).map(line)].join('\n') + '\n\n';
      }
      case 'column_list': case 'column': case 'synced': return kids;
      case 'toc': case 'button': case 'breadcrumb': case 'linked_view': return '';
      default: return t ? `${ind}${t}\n\n${kids}` : kids;
    }
  }).join('');
}

// ───────── Bloques → HTML (sitios publicados y exportación) ─────────
const Embeds = require('../../shared/embeds');
function embedUrl(u) { const e = Embeds.embed(u); return e.src.startsWith('data:gist:') ? 'https://gist.github.com/' + e.src.slice(10) + '.pibb' : e.src; }
function highlight(code, lang) {
  try { if (lang && hljs.getLanguage(lang)) return hljs.highlight(code, { language: lang }).value; } catch { /* sin resaltado */ }
  return esc(code);
}
function tex(t, display) { try { return katex.renderToString(String(t || ''), { displayMode: display, throwOnError: false }); } catch { return esc(t); } }
function richToHtml(html, ctx) {
  return String(html || '')
    .replace(/<span([^>]*)class="([^"]*math-inline[^"]*)"([^>]*)data-tex="([^"]*)"([^>]*)>[\s\S]*?<\/span>/g, (_, a, cl, b, t) => tex(t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'), false))
    .replace(/<span([^>]*)data-page="([0-9a-f-]{36})"([^>]*)>([\s\S]*?)<\/span>/g, (_, a, id, b, inner) => (ctx.linkFor && ctx.linkFor(id) ? `<a class="mention" href="${ctx.linkFor(id)}">${inner}</a>` : `<span class="mention">${inner}</span>`));
}
function headings(tree, out = []) { tree.forEach((b) => { if (/^h[123]/.test(b.type)) out.push({ id: b.id, level: +b.type[1], text: stripTags(b.content.text || '') }); if (b.children) headings(b.children, out); }); return out; }

function blocksToHtml(tree, ctx = {}) {
  const parts = [];
  let i = 0;
  const all = ctx.allHeadings || (ctx.allHeadings = headings(tree));
  while (i < tree.length) {
    const b = tree[i];
    if (b.type === 'bulleted' || b.type === 'numbered' || b.type === 'todo') {
      const tag = b.type === 'numbered' ? 'ol' : 'ul';
      const items = [];
      while (i < tree.length && tree[i].type === b.type) { items.push(tree[i]); i++; }
      parts.push(`<${tag} class="${b.type === 'todo' ? 'todo-list' : ''}">` + items.map((x) => `<li id="b-${x.id || ''}">${x.type === 'todo' ? `<input type="checkbox" disabled ${x.content.checked ? 'checked' : ''}> ` : ''}<span class="${x.content.checked ? 'done' : ''}"${ff(x.content)}>${richToHtml(x.content.text, ctx)}</span>${x.children && x.children.length ? blocksToHtml(x.children, ctx) : ''}</li>`).join('') + `</${tag}>`);
      continue;
    }
    parts.push(blockHtml(b, ctx, all));
    i++;
  }
  return parts.join('\n');
}
function blockHtml(b, ctx, all) {
  const c = b.content || {};
  const kids = b.children && b.children.length ? blocksToHtml(b.children, ctx) : '';
  const t = richToHtml(c.text || '', ctx);
  const id = b.id ? ` id="b-${b.id}"` : '';
  const color = c.color && c.color !== 'default' ? ` c-${esc(c.color)}` : '';
  switch (b.type) {
    case 'paragraph': return `<p${id}${ff(c)} class="${color}">${t || '&nbsp;'}</p>${kids ? `<div class="indent">${kids}</div>` : ''}`;
    case 'h1': case 'h2': case 'h3': return `<${b.type}${id}${ff(c)} class="${color}">${t}</${b.type}>`;
    case 'h1_toggle': case 'h2_toggle': case 'h3_toggle': return `<details${id} open><summary><${b.type.slice(0, 2)}>${t}</${b.type.slice(0, 2)}></summary>${kids}</details>`;
    case 'toggle': return `<details${id}><summary${ff(c)}>${t}</summary><div class="indent">${kids}</div></details>`;
    case 'quote': return `<blockquote${id}${ff(c)}>${t}${kids}</blockquote>`;
    case 'callout': return `<div${id} class="callout bg-${esc(c.color || 'gray')}"><span class="callout-icon">${Icons.html(c.icon || 'i:lightbulb:yellow')}</span><div>${t}${kids}</div></div>`;
    case 'divider': return '<hr>';
    case 'code': return `<figure${id} class="code"><figcaption>${esc(c.language || '')}</figcaption><pre><code class="hljs language-${esc(c.language || 'plain')}">${highlight(c.code || '', c.language)}</code></pre></figure>`;
    case 'equation': return `<div${id} class="equation">${tex(c.tex, true)}</div>`;
    case 'image': return c.url ? `<figure${id}><img src="${esc(c.url)}" alt="${esc(stripTags(c.caption || ''))}" loading="lazy" style="${c.width ? `width:${+c.width}%` : ''}">${c.caption ? `<figcaption>${c.caption}</figcaption>` : ''}</figure>` : '';
    case 'video': return c.url ? (/\/uploads\/|\.(mp4|webm|ogg)$/i.test(c.url) ? `<video controls src="${esc(c.url)}"></video>` : `<div class="embed"><iframe src="${esc(embedUrl(c.url))}" allowfullscreen loading="lazy"></iframe></div>`) : '';
    case 'audio': return c.url ? `<audio controls src="${esc(c.url)}"></audio>` : '';
    case 'pdf': return c.url ? `<div class="embed tall"><iframe src="${esc(c.url)}"></iframe></div>` : '';
    case 'file': return c.url ? `<p><a class="file" href="${esc(c.url)}">${Icons.svg('paperclip')} ${esc(c.name || 'Archivo')}</a></p>` : '';
    case 'embed': return c.url ? `<div class="embed" style="height:${+c.height || 420}px"><iframe src="${esc(embedUrl(c.url))}" allowfullscreen loading="lazy"></iframe></div>` : '';
    case 'bookmark': { const m = c.meta || {}; return c.url ? `<a class="bookmark" href="${esc(c.url)}"><div><strong>${esc(m.title || c.url)}</strong><p>${esc(m.description || '')}</p><small>${esc(c.url)}</small></div>${m.image ? `<img src="${esc(m.image)}" alt="">` : ''}</a>` : ''; }
    case 'toc': return `<nav class="toc">${all.map((h) => `<a class="toc-${h.level}" href="#b-${h.id}">${esc(h.text)}</a>`).join('')}</nav>`;
    case 'column_list': return `<div class="columns">${(b.children || []).map((col) => `<div class="column" style="flex:${+(col.content && col.content.ratio) || 1}">${blocksToHtml(col.children || [], ctx)}</div>`).join('')}</div>`;
    case 'column': return `<div class="column">${kids}</div>`;
    case 'synced': return `<div class="synced">${c.source && ctx.synced ? blocksToHtml(ctx.synced[c.source] || [], ctx) : kids}</div>`;
    case 'page': case 'database': { const ref = (ctx.refs || {})[c.page_id] || {}; const href = ctx.linkFor ? ctx.linkFor(c.page_id) : null; const label = `${Icons.html(ref.icon || (b.type === 'database' ? 'i:database' : 'i:page'))} ${esc(ref.title || 'Sin título')}`;
      return (b.type === 'database' && ctx.renderDb) ? ctx.renderDb(c.page_id) : href ? `<p class="page-link"><a href="${href}">${label}</a></p>` : `<p class="page-link">${label}</p>`; }
    case 'linked_view': return ctx.renderDb ? ctx.renderDb(c.database_id, c.view_id) : '';
    case 'table_simple': { const rows = c.rows || []; return `<div class="table-wrap"><table class="simple">${rows.map((r, ri) => `<tr>${r.map((cell) => (ri === 0 && c.header ? `<th>${richToHtml(cell, ctx)}</th>` : `<td>${richToHtml(cell, ctx)}</td>`)).join('')}</tr>`).join('')}</table></div>`; }
    case 'button': return `<p><button disabled>${esc(c.label || 'Botón')}</button></p>`;
    case 'breadcrumb': return '';
  }
  return t ? `<p>${t}</p>` : kids;
}

module.exports = { fontsUsed, fontRulesCss, mdToBlocks, htmlToBlocks, blocksToMd, blocksToHtml, inlineMdToHtml, inlineHtmlToMd, embedUrl, highlight, tex, headings };
