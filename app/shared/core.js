/*
 * Kerno — núcleo compartido (servidor + navegador)
 * - Motor de fórmulas (estilo "Formulas 2.0"): let/lets, if/ifs, map/filter, métodos encadenados, style()
 * - Cálculo de propiedades derivadas: fórmulas, rollups, auditoría
 * - Filtros, ordenación y agrupación de filas para vistas
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ───────────────────────── Tokenizador ─────────────────────────
  function tokenize(src) {
    const toks = [];
    let i = 0;
    const isIdStart = (c) => /[A-Za-z_\u00C0-\uFFFF]/.test(c);
    const isId = (c) => /[A-Za-z0-9_\u00C0-\uFFFF]/.test(c);
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1]))) {
        let j = i; while (j < src.length && /[0-9.eE]/.test(src[j])) { if ((src[j] === 'e' || src[j] === 'E') && /[+-]/.test(src[j + 1])) j++; j++; }
        toks.push({ t: 'num', v: parseFloat(src.slice(i, j)) }); i = j; continue;
      }
      if (c === '"' || c === "'") {
        let j = i + 1, s = '';
        while (j < src.length && src[j] !== c) {
          if (src[j] === '\\') { const n = src[j + 1]; s += n === 'n' ? '\n' : n === 't' ? '\t' : n; j += 2; } else s += src[j++];
        }
        if (j >= src.length) throw new FormulaError('Cadena sin cerrar');
        toks.push({ t: 'str', v: s }); i = j + 1; continue;
      }
      if (isIdStart(c)) {
        let j = i; while (j < src.length && isId(src[j])) j++;
        const w = src.slice(i, j);
        if (w === 'and') toks.push({ t: 'op', v: '&&' });
        else if (w === 'or') toks.push({ t: 'op', v: '||' });
        else if (w === 'not') toks.push({ t: 'op', v: '!' });
        else if (w === 'true' || w === 'false') toks.push({ t: 'bool', v: w === 'true' });
        else toks.push({ t: 'id', v: w });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (['==', '!=', '>=', '<=', '&&', '||'].includes(two)) { toks.push({ t: 'op', v: two }); i += 2; continue; }
      if ('+-*/%^<>!?:(),.[]'.includes(c)) { toks.push({ t: 'op', v: c }); i++; continue; }
      throw new FormulaError('Carácter inesperado: ' + c);
    }
    toks.push({ t: 'eof' });
    return toks;
  }

  function FormulaError(msg) { this.message = msg; this.name = 'FormulaError'; }
  FormulaError.prototype = Object.create(Error.prototype);

  // ───────────────────────── Parser (Pratt) ─────────────────────────
  const BIN = { '||': 2, '&&': 3, '==': 4, '!=': 4, '<': 5, '>': 5, '<=': 5, '>=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7, '^': 8 };

  function parse(src) {
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const next = () => toks[p++];
    const isOp = (v) => peek().t === 'op' && peek().v === v;
    const expect = (v) => { if (!isOp(v)) throw new FormulaError('Se esperaba "' + v + '"'); p++; };

    function parseArgs() {
      const args = [];
      if (isOp(')')) { p++; return args; }
      while (true) {
        args.push(expr(0));
        if (isOp(',')) { p++; continue; }
        expect(')'); return args;
      }
    }
    function primary() {
      const t = next();
      if (t.t === 'num') return { k: 'lit', v: t.v };
      if (t.t === 'str') return { k: 'lit', v: t.v };
      if (t.t === 'bool') return { k: 'lit', v: t.v };
      if (t.t === 'id') {
        if (isOp('(')) { p++; return { k: 'call', name: t.v, args: parseArgs() }; }
        return { k: 'id', name: t.v };
      }
      if (t.t === 'op') {
        if (t.v === '(') { const e = expr(0); expect(')'); return e; }
        if (t.v === '[') {
          const items = [];
          if (isOp(']')) { p++; return { k: 'list', items }; }
          while (true) { items.push(expr(0)); if (isOp(',')) { p++; continue; } expect(']'); break; }
          return { k: 'list', items };
        }
        if (t.v === '-' || t.v === '!') return { k: 'un', op: t.v, a: expr(9) };
        if (t.v === '+') return expr(9);
      }
      throw new FormulaError('Expresión inválida');
    }
    function postfix(node) {
      while (true) {
        if (isOp('.')) {
          p++;
          const id = next();
          if (id.t !== 'id') throw new FormulaError('Se esperaba un método tras "."');
          let args = [];
          if (isOp('(')) { p++; args = parseArgs(); }
          node = { k: 'call', name: id.v, args: [node].concat(args), method: true };
        } else if (isOp('[')) {
          p++; const idx = expr(0); expect(']');
          node = { k: 'call', name: 'at', args: [node, idx], method: true };
        } else return node;
      }
    }
    function expr(minPrec) {
      let left = postfix(primary());
      while (true) {
        const t = peek();
        if (t.t !== 'op') break;
        if (t.v === '?' && minPrec <= 1) {
          p++; const a = expr(0); expect(':'); const b = expr(1);
          left = { k: 'tern', c: left, a, b }; continue;
        }
        const prec = BIN[t.v];
        if (!prec || prec < minPrec) break;
        p++;
        const right = expr(t.v === '^' ? prec : prec + 1);
        left = { k: 'bin', op: t.v, a: left, b: right };
      }
      return left;
    }
    const ast = expr(0);
    if (peek().t !== 'eof') throw new FormulaError('Sobra contenido tras la expresión');
    return ast;
  }

  // ───────────────────────── Tipos de valor ─────────────────────────
  const isDate = (v) => v instanceof Date;
  const isPage = (v) => v && v.__page;
  const isPerson = (v) => v && v.__person;
  const isStyled = (v) => v && v.__styled;
  const unstyle = (v) => (isStyled(v) ? unstyle(v.value) : v);

  function toNum(v) {
    v = unstyle(v);
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (isDate(v)) return v.getTime();
    if (Array.isArray(v)) return v.length;
    const n = parseFloat(String(v).replace(',', '.'));
    return isNaN(n) ? 0 : n;
  }
  function truthy(v) {
    v = unstyle(v);
    if (Array.isArray(v)) return v.length > 0;
    if (isDate(v)) return true;
    return !!v;
  }
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  function formatDate(d, fmt) {
    if (!isDate(d)) return '';
    fmt = fmt || 'D [de] MMMM [de] YYYY';
    return fmt.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|ss|A|a/g, (m, lit) => {
      if (lit !== undefined) return lit;
      switch (m) {
        case 'YYYY': return d.getFullYear();
        case 'YY': return String(d.getFullYear()).slice(2);
        case 'MMMM': return MONTHS[d.getMonth()];
        case 'MMM': return MONTHS[d.getMonth()].slice(0, 3);
        case 'MM': return pad(d.getMonth() + 1);
        case 'M': return d.getMonth() + 1;
        case 'DD': return pad(d.getDate());
        case 'D': return d.getDate();
        case 'dddd': return DAYS[d.getDay()];
        case 'ddd': return DAYS[d.getDay()].slice(0, 3);
        case 'HH': return pad(d.getHours());
        case 'H': return d.getHours();
        case 'hh': return pad(((d.getHours() + 11) % 12) + 1);
        case 'h': return ((d.getHours() + 11) % 12) + 1;
        case 'mm': return pad(d.getMinutes());
        case 'ss': return pad(d.getSeconds());
        case 'A': return d.getHours() < 12 ? 'AM' : 'PM';
        case 'a': return d.getHours() < 12 ? 'am' : 'pm';
      }
      return m;
    });
  }
  function toStr(v) {
    v = unstyle(v);
    if (v == null) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (isDate(v)) return formatDate(v, v._time ? 'D [de] MMMM [de] YYYY HH:mm' : undefined) + (v._end ? ' → ' + formatDate(v._end) : '');
    if (Array.isArray(v)) return v.map(toStr).join(', ');
    if (isPage(v)) return v.title || 'Sin título';
    if (isPerson(v)) return v.name || '';
    if (v.__link) return v.label;
    return String(v);
  }
  function parseDateValue(s) {
    if (!s) return null;
    if (isDate(s)) return s;
    const hasTime = /T\d|\d:\d/.test(s);
    const d = hasTime ? new Date(s) : new Date(s + 'T00:00:00');
    if (isNaN(d)) return null;
    d._time = hasTime;
    return d;
  }
  function eq(a, b) {
    a = unstyle(a); b = unstyle(b);
    if (isDate(a) && isDate(b)) return a.getTime() === b.getTime();
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
    if (isPage(a) && isPage(b)) return a.id === b.id;
    if (isPerson(a) && isPerson(b)) return a.id === b.id;
    return a === b;
  }
  function cmp(a, b) {
    a = unstyle(a); b = unstyle(b);
    if (typeof a === 'string' || typeof b === 'string') return toStr(a).localeCompare(toStr(b), 'es');
    return toNum(a) - toNum(b);
  }
  const UNIT_MS = { milliseconds: 1, seconds: 1e3, minutes: 6e4, hours: 36e5, days: 864e5, weeks: 6048e5 };
  function normUnit(u) {
    u = String(u || 'days').toLowerCase();
    const map = { día: 'days', dias: 'days', días: 'days', day: 'days', d: 'days', semanas: 'weeks', week: 'weeks', meses: 'months', month: 'months', años: 'years', year: 'years', horas: 'hours', hour: 'hours', minutos: 'minutes', minute: 'minutes', segundos: 'seconds', second: 'seconds', quarters: 'quarters', quarter: 'quarters' };
    return map[u] || u;
  }
  function dateAdd(d, n, unit) {
    if (!isDate(d)) return null;
    unit = normUnit(unit); n = toNum(n);
    const r = new Date(d.getTime()); r._time = d._time;
    if (unit === 'years' || unit === 'quarters' || unit === 'months') {
      const months = unit === 'years' ? 12 * n : unit === 'quarters' ? 3 * n : n;
      const day = r.getDate(); r.setDate(1); r.setMonth(r.getMonth() + months);
      r.setDate(Math.min(day, new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate()));
    }
    else r.setTime(r.getTime() + n * (UNIT_MS[unit] || UNIT_MS.days));
    return r;
  }
  function dateBetween(a, b, unit) {
    if (!isDate(a) || !isDate(b)) return null;
    unit = normUnit(unit);
    if (unit === 'years') return a.getFullYear() - b.getFullYear() - ((a.getMonth() < b.getMonth() || (a.getMonth() === b.getMonth() && a.getDate() < b.getDate())) ? 1 : 0);
    if (unit === 'months') return (a.getFullYear() - b.getFullYear()) * 12 + a.getMonth() - b.getMonth() - (a.getDate() < b.getDate() ? 1 : 0);
    if (unit === 'quarters') return Math.trunc(dateBetween(a, b, 'months') / 3);
    return Math.trunc((a.getTime() - b.getTime()) / (UNIT_MS[unit] || UNIT_MS.days));
  }
  function isoWeek(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
    const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return Math.ceil(((t - y0) / 864e5 + 1) / 7);
  }
  function toRegex(r) { try { return new RegExp(toStr(r), 'g'); } catch (e) { throw new FormulaError('Expresión regular inválida'); } }
  const listOf = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
  const flatArgs = (args) => args.reduce((acc, a) => acc.concat(Array.isArray(a) ? a : [a]), []).filter((x) => x != null && x !== '');

  // ───────────────────────── Funciones ─────────────────────────
  // Funciones "perezosas" reciben nodos AST sin evaluar (necesario para let/if/map...)
  const LAZY = {
    if(ctx, env, a) { return truthy(ev(a[0], env, ctx)) ? ev(a[1], env, ctx) : a.length > 2 ? ev(a[2], env, ctx) : null; },
    ifs(ctx, env, a) {
      for (let i = 0; i + 1 < a.length; i += 2) if (truthy(ev(a[i], env, ctx))) return ev(a[i + 1], env, ctx);
      return a.length % 2 === 1 ? ev(a[a.length - 1], env, ctx) : null;
    },
    let(ctx, env, a) {
      if (a.length !== 3 || a[0].k !== 'id') throw new FormulaError('let(nombre, valor, expresión)');
      const e2 = Object.create(env); e2[a[0].name] = ev(a[1], env, ctx);
      return ev(a[2], e2, ctx);
    },
    lets(ctx, env, a) {
      if (a.length < 3 || a.length % 2 === 0) throw new FormulaError('lets(n1, v1, n2, v2, ..., expresión)');
      let e2 = env;
      for (let i = 0; i + 1 < a.length; i += 2) {
        if (a[i].k !== 'id') throw new FormulaError('Nombre de variable inválido');
        const n = Object.create(e2); n[a[i].name] = ev(a[i + 1], e2, ctx); e2 = n;
      }
      return ev(a[a.length - 1], e2, ctx);
    },
    map(ctx, env, a) { return listOf(ev(a[0], env, ctx)).map((cur, i) => ev(a[1], scope(env, cur, i), ctx)); },
    filter(ctx, env, a) { return listOf(ev(a[0], env, ctx)).filter((cur, i) => truthy(ev(a[1], scope(env, cur, i), ctx))); },
    find(ctx, env, a) { const l = listOf(ev(a[0], env, ctx)); for (let i = 0; i < l.length; i++) if (truthy(ev(a[1], scope(env, l[i], i), ctx))) return l[i]; return null; },
    findIndex(ctx, env, a) { const l = listOf(ev(a[0], env, ctx)); for (let i = 0; i < l.length; i++) if (truthy(ev(a[1], scope(env, l[i], i), ctx))) return i; return -1; },
    some(ctx, env, a) { return listOf(ev(a[0], env, ctx)).some((cur, i) => truthy(ev(a[1], scope(env, cur, i), ctx))); },
    every(ctx, env, a) { return listOf(ev(a[0], env, ctx)).every((cur, i) => truthy(ev(a[1], scope(env, cur, i), ctx))); },
    count(ctx, env, a) {
      const l = listOf(ev(a[0], env, ctx));
      if (a.length < 2) return l.filter((x) => x != null && x !== '' && x !== false).length;
      return l.filter((cur, i) => truthy(ev(a[1], scope(env, cur, i), ctx))).length;
    },
    sort(ctx, env, a) {
      const l = listOf(ev(a[0], env, ctx)).slice();
      if (a.length < 2) return l.sort(cmp);
      const keyed = l.map((cur, i) => ({ cur, key: ev(a[1], scope(env, cur, i), ctx) }));
      return keyed.sort((x, y) => cmp(x.key, y.key)).map((x) => x.cur);
    },
    prop(ctx, env, a) {
      if (a.length === 1) return ctx.getProp(env.__row, toStr(ev(a[0], env, ctx)));
      const target = ev(a[0], env, ctx);
      const name = toStr(ev(a[1], env, ctx));
      if (Array.isArray(target)) return target.map((t) => (isPage(t) ? ctx.getProp(t, name) : null));
      if (!isPage(target)) throw new FormulaError('prop() solo funciona sobre páginas relacionadas');
      return ctx.getProp(target, name);
    },
  };
  function scope(env, cur, i) { const e = Object.create(env); e.current = cur; e.index = i; return e; }

  const FN = {
    // Texto
    concat: (...a) => (a.every(Array.isArray) ? [].concat(...a) : a.map(toStr).join('')),
    join: (l, sep) => listOf(l).map(toStr).join(sep == null ? ', ' : toStr(sep)),
    length: (v) => (Array.isArray(unstyle(v)) ? unstyle(v).length : toStr(v).length),
    lower: (s) => toStr(s).toLowerCase(),
    upper: (s) => toStr(s).toUpperCase(),
    trim: (s) => toStr(s).trim(),
    contains: (s, sub) => (Array.isArray(s) ? s.some((x) => eq(x, sub) || toStr(x) === toStr(sub)) : toStr(s).includes(toStr(sub))),
    includes: (l, v) => listOf(l).some((x) => eq(x, v) || toStr(x) === toStr(v)),
    test: (s, r) => { const re = toRegex(r); re.lastIndex = 0; return re.test(toStr(s)); },
    match: (s, r) => toStr(s).match(toRegex(r)) || [],
    replace: (s, r, rep) => toStr(s).replace(new RegExp(toStr(r)), toStr(rep)),
    replaceAll: (s, r, rep) => toStr(s).replace(toRegex(r), toStr(rep)),
    substring: (s, a, b) => toStr(s).substring(toNum(a), b == null ? undefined : toNum(b)),
    slice: (s, a, b) => (Array.isArray(s) ? s.slice(toNum(a), b == null ? undefined : toNum(b)) : toStr(s).slice(toNum(a), b == null ? undefined : toNum(b))),
    split: (s, sep) => toStr(s).split(sep == null ? '' : toStr(sep)),
    repeat: (s, n) => toStr(s).repeat(Math.max(0, toNum(n))),
    padStart: (s, n, c) => toStr(s).padStart(toNum(n), c == null ? ' ' : toStr(c)),
    padEnd: (s, n, c) => toStr(s).padEnd(toNum(n), c == null ? ' ' : toStr(c)),
    startsWith: (s, p) => toStr(s).startsWith(toStr(p)),
    endsWith: (s, p) => toStr(s).endsWith(toStr(p)),
    format: (v) => toStr(v),
    toNumber: (v) => (isDate(v) ? v.getTime() : typeof v === 'boolean' ? (v ? 1 : 0) : (() => { const n = parseFloat(toStr(v).replace(',', '.')); return isNaN(n) ? null : n; })()),
    link: (label, url) => ({ __link: true, label: toStr(label), url: toStr(url) }),
    style: (v, ...styles) => ({ __styled: true, value: v, styles: styles.map(toStr) }),
    unstyle: (v) => unstyle(v),
    empty: (v) => { v = unstyle(v); return v == null || v === '' || v === 0 || v === false || (Array.isArray(v) && v.length === 0); },
    // Números
    abs: (n) => Math.abs(toNum(n)),
    round: (n, d) => { const f = Math.pow(10, d == null ? 0 : toNum(d)); return Math.round(toNum(n) * f) / f; },
    ceil: (n) => Math.ceil(toNum(n)),
    floor: (n) => Math.floor(toNum(n)),
    sqrt: (n) => Math.sqrt(toNum(n)),
    cbrt: (n) => Math.cbrt(toNum(n)),
    pow: (a, b) => Math.pow(toNum(a), toNum(b)),
    exp: (n) => Math.exp(toNum(n)),
    ln: (n) => Math.log(toNum(n)),
    log10: (n) => Math.log10(toNum(n)),
    log2: (n) => Math.log2(toNum(n)),
    sign: (n) => Math.sign(toNum(n)),
    mod: (a, b) => toNum(a) % toNum(b),
    pi: () => Math.PI,
    e: () => Math.E,
    min: (...a) => { const l = flatArgs(a).map(toNum); return l.length ? Math.min(...l) : null; },
    max: (...a) => { const l = flatArgs(a).map(toNum); return l.length ? Math.max(...l) : null; },
    sum: (...a) => flatArgs(a).reduce((s, x) => s + toNum(x), 0),
    mean: (...a) => { const l = flatArgs(a); return l.length ? l.reduce((s, x) => s + toNum(x), 0) / l.length : null; },
    median: (...a) => { const l = flatArgs(a).map(toNum).sort((x, y) => x - y); if (!l.length) return null; const m = l.length >> 1; return l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2; },
    // Fechas
    now: () => { const d = new Date(); d._time = true; return d; },
    today: () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; },
    minute: (d) => (isDate(d) ? d.getMinutes() : null),
    hour: (d) => (isDate(d) ? d.getHours() : null),
    day: (d) => (isDate(d) ? (d.getDay() === 0 ? 7 : d.getDay()) : null), // 1 = lunes … 7 = domingo
    date: (d) => (isDate(d) ? d.getDate() : null),
    week: (d) => (isDate(d) ? isoWeek(d) : null),
    month: (d) => (isDate(d) ? d.getMonth() + 1 : null),
    year: (d) => (isDate(d) ? d.getFullYear() : null),
    dateAdd, dateSubtract: (d, n, u) => dateAdd(d, -toNum(n), u),
    dateBetween,
    dateRange: (a, b) => { if (!isDate(a)) return null; const r = new Date(a.getTime()); r._end = isDate(b) ? b : null; return r; },
    dateStart: (d) => (isDate(d) ? new Date(d.getTime()) : null),
    dateEnd: (d) => (isDate(d) ? (d._end ? new Date(d._end.getTime()) : new Date(d.getTime())) : null),
    timestamp: (d) => (isDate(d) ? d.getTime() : null),
    fromTimestamp: (n) => { const d = new Date(toNum(n)); d._time = true; return d; },
    formatDate: (d, f) => formatDate(d, f == null ? undefined : toStr(f)),
    parseDate: (s) => parseDateValue(toStr(s)),
    // Listas
    at: (l, i) => { l = listOf(l); i = toNum(i); return l[i < 0 ? l.length + i : i] ?? null; },
    first: (l) => listOf(l)[0] ?? null,
    last: (l) => { l = listOf(l); return l[l.length - 1] ?? null; },
    reverse: (l) => listOf(l).slice().reverse(),
    unique: (l) => { const out = []; listOf(l).forEach((x) => { if (!out.some((y) => eq(x, y))) out.push(x); }); return out; },
    flat: (l) => listOf(l).flat(),
    // Personas / páginas
    name: (p) => (Array.isArray(p) ? p.map((x) => x && x.name) : p && (p.name || p.title)) || '',
    email: (p) => (Array.isArray(p) ? p.map((x) => x && x.email) : p && p.email) || '',
    toString: (v) => toStr(v),
  };

  function ev(n, env, ctx) {
    if (++ctx.steps > 200000) throw new FormulaError('Fórmula demasiado costosa');
    switch (n.k) {
      case 'lit': return n.v;
      case 'list': return n.items.map((x) => ev(x, env, ctx));
      case 'id': {
        if (n.name in env) return env[n.name];
        if (n.name === 'pi') return Math.PI;
        if (n.name === 'e') return Math.E;
        throw new FormulaError('Variable desconocida: ' + n.name);
      }
      case 'un': {
        const v = ev(n.a, env, ctx);
        return n.op === '-' ? -toNum(v) : !truthy(v);
      }
      case 'tern': return truthy(ev(n.c, env, ctx)) ? ev(n.a, env, ctx) : ev(n.b, env, ctx);
      case 'bin': {
        if (n.op === '&&') return truthy(ev(n.a, env, ctx)) && truthy(ev(n.b, env, ctx));
        if (n.op === '||') return truthy(ev(n.a, env, ctx)) || truthy(ev(n.b, env, ctx));
        const a = unstyle(ev(n.a, env, ctx)), b = unstyle(ev(n.b, env, ctx));
        switch (n.op) {
          case '+':
            if (typeof a === 'string' || typeof b === 'string') return toStr(a) + toStr(b);
            if (Array.isArray(a) && Array.isArray(b)) return a.concat(b);
            return toNum(a) + toNum(b);
          case '-': return toNum(a) - toNum(b);
          case '*': return toNum(a) * toNum(b);
          case '/': { const d = toNum(b); if (d === 0) throw new FormulaError('División por cero'); return toNum(a) / d; }
          case '%': return toNum(a) % toNum(b);
          case '^': return Math.pow(toNum(a), toNum(b));
          case '==': return eq(a, b);
          case '!=': return !eq(a, b);
          case '<': return cmp(a, b) < 0;
          case '>': return cmp(a, b) > 0;
          case '<=': return cmp(a, b) <= 0;
          case '>=': return cmp(a, b) >= 0;
        }
        throw new FormulaError('Operador desconocido');
      }
      case 'call': {
        if (LAZY[n.name]) return LAZY[n.name](ctx, env, n.args);
        if (n.name === 'id') return n.args.length ? (isPage(ev(n.args[0], env, ctx)) ? ev(n.args[0], env, ctx).id : null) : env.__row.id;
        const f = FN[n.name];
        if (!f) throw new FormulaError('Función desconocida: ' + n.name + '()');
        return f.apply(null, n.args.map((x) => ev(x, env, ctx)));
      }
    }
    throw new FormulaError('Nodo inválido');
  }

  const astCache = new Map();
  function compile(src) {
    if (astCache.has(src)) return astCache.get(src);
    let res;
    try { res = { ast: parse(src) }; } catch (e) { res = { error: e.message }; }
    if (astCache.size > 2000) astCache.clear();
    astCache.set(src, res);
    return res;
  }

  // ───────────────────────── Serialización de valores ─────────────────────────
  function ser(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? { t: 'n', v } : null;
    if (typeof v === 'string') return { t: 's', v };
    if (typeof v === 'boolean') return { t: 'b', v };
    if (isDate(v)) return { t: 'd', v: v.toISOString(), time: !!v._time, end: v._end ? v._end.toISOString() : null };
    if (Array.isArray(v)) return { t: 'l', v: v.map(ser) };
    if (isStyled(v)) return { t: 'st', v: ser(v.value), styles: v.styles };
    if (isPage(v)) return { t: 'p', id: v.id, title: v.title };
    if (isPerson(v)) return { t: 'u', id: v.id, name: v.name };
    if (v.__link) return { t: 'a', label: v.label, url: v.url };
    return { t: 's', v: String(v) };
  }
  // Valor "plano" de un valor serializado para filtros / orden / agrupación
  function plain(s) {
    if (s == null) return null;
    switch (s.t) {
      case 'n': case 's': case 'b': return s.v;
      case 'd': return s.v;
      case 'l': return s.v.map(plain);
      case 'st': return plain(s.v);
      case 'p': case 'u': return s.id;
      case 'a': return s.label;
      case 'err': return null;
    }
    return null;
  }
  function display(s) {
    if (s == null) return '';
    switch (s.t) {
      case 'n': return toStr(s.v);
      case 's': return s.v;
      case 'b': return s.v ? '✓' : '✗';
      case 'd': { const d = parseDateValue(s.v); if (d) d._time = s.time; return formatDate(d, s.time ? 'D MMM YYYY HH:mm' : 'D MMM YYYY') + (s.end ? ' → ' + formatDate(new Date(s.end), 'D MMM YYYY') : ''); }
      case 'l': return s.v.map(display).join(', ');
      case 'st': return display(s.v);
      case 'p': return s.title || 'Sin título';
      case 'u': return s.name;
      case 'a': return s.label;
      case 'err': return '⚠ ' + s.v;
    }
    return '';
  }

  // ───────────────────────── Propiedades y cálculo de filas ─────────────────────────
  const STATUS_GROUPS = [
    { id: 'todo', name: 'Por hacer' },
    { id: 'in_progress', name: 'En curso' },
    { id: 'done', name: 'Completado' },
  ];
  const COMPUTED_TYPES = ['formula', 'rollup', 'created_by', 'created_time', 'last_edited_by', 'last_edited_time'];

  function findProp(schema, nameOrId) {
    if (!schema || !schema.props) return null;
    if (schema.props[nameOrId]) return schema.props[nameOrId];
    const lower = String(nameOrId).toLowerCase();
    return Object.values(schema.props).find((p) => p.name.toLowerCase() === lower) || null;
  }
  function optName(prop, id) { const o = (prop.options || []).find((x) => x.id === id || x.name === id); return o ? o.name : null; }

  /**
   * Motor de cálculo de una base de datos.
   * env: { getDb(dbId) -> {id, schema, rows:[{id,title,props,created_by,created_at,updated_by,updated_at}]}, users: {id:{id,name,email}} }
   */
  function Engine(env) {
    this.env = env;
    this.memo = new Map();
    this.rowIndex = new Map(); // id -> {dbId,row}
  }
  Engine.prototype.db = function (dbId) {
    const d = this.env.getDb(dbId);
    if (d && !d.__indexed) { d.rows.forEach((r) => this.rowIndex.set(r.id, { dbId, row: r })); d.__indexed = true; }
    return d;
  };
  Engine.prototype.pageObj = function (dbId, row) { return { __page: true, id: row.id, title: row.title || '', dbId, row }; };
  Engine.prototype.person = function (id) { const u = this.env.users[id]; return u ? { __person: true, id, name: u.name, email: u.email } : { __person: true, id, name: 'Desconocido', email: '' }; };
  // Valor crudo (tipado para fórmulas) de una propiedad de una fila
  Engine.prototype.raw = function (dbId, row, prop, depth) {
    depth = depth || 0;
    const key = row.id + ':' + prop.id;
    if (this.memo.has(key)) { const m = this.memo.get(key); if (m === Engine.PENDING) throw new FormulaError('Referencia circular en "' + prop.name + '"'); return m; }
    this.memo.set(key, Engine.PENDING);
    let v;
    try { v = this._raw(dbId, row, prop, depth); } catch (e) { this.memo.delete(key); throw e; }
    this.memo.set(key, v);
    return v;
  };
  Engine.PENDING = { pending: true };
  Engine.prototype._raw = function (dbId, row, prop, depth) {
    const p = row.props || {};
    const val = p[prop.id];
    switch (prop.type) {
      case 'title': return row.title || '';
      case 'text': case 'url': case 'email': case 'phone': case 'ai': return val == null ? '' : String(val);
      case 'number': return val == null || val === '' ? null : Number(val);
      case 'select': case 'status': return val ? optName(prop, val) || '' : '';
      case 'multi_select': return (val || []).map((id) => optName(prop, id)).filter(Boolean);
      case 'checkbox': return !!val;
      case 'date': {
        if (!val || !val.start) return null;
        const d = parseDateValue(val.start); if (!d) return null;
        if (val.end) d._end = parseDateValue(val.end);
        return d;
      }
      case 'person': return (val || []).map((id) => this.person(id));
      case 'files': return (val || []).map((f) => f.name || f.url);
      case 'unique_id': return row.props.__uid != null ? (prop.prefix ? prop.prefix + '-' : '') + row.props.__uid : '';
      case 'created_time': return parseDateValue(row.created_at);
      case 'last_edited_time': return parseDateValue(row.updated_at);
      case 'created_by': return row.created_by ? this.person(row.created_by) : null;
      case 'last_edited_by': return row.updated_by ? this.person(row.updated_by) : null;
      case 'sprint': return val || '';
      case 'relation': {
        const tdb = prop.relation && this.db(prop.relation.database_id);
        if (!tdb) return [];
        const ids = val || [];
        return ids.map((id) => { const hit = this.rowIndex.get(id); return hit ? this.pageObj(hit.dbId, hit.row) : null; }).filter(Boolean);
      }
      case 'rollup': return this.rollup(dbId, row, prop, depth);
      case 'formula': {
        const src = (prop.formula && prop.formula.expression) || '';
        if (!src.trim()) return null;
        const c = compile(src);
        if (c.error) throw new FormulaError(c.error);
        const self = this;
        const ctx = {
          steps: 0,
          getProp(target, name) {
            const tdbId = target.dbId || dbId;
            const tdb = self.db(tdbId);
            const tp = findProp(tdb.schema, name);
            if (!tp) throw new FormulaError('Propiedad desconocida: "' + name + '"');
            if (depth > 4) throw new FormulaError('Demasiados niveles de relación');
            return self.raw(tdbId, target.row || row, tp, depth + 1);
          },
        };
        const envv = { __row: Object.assign(this.pageObj(dbId, row)), current: null };
        return ev(c.ast, envv, ctx);
      }
    }
    return val == null ? null : val;
  };
  Engine.prototype.rollup = function (dbId, row, prop, depth) {
    const cfg = prop.rollup || {};
    const schema = this.db(dbId).schema;
    const rel = schema.props[cfg.relation_prop];
    if (!rel || rel.type !== 'relation') return null;
    const targets = this.raw(dbId, row, rel, depth);
    const tdb = this.db(rel.relation.database_id);
    if (!tdb) return null;
    const tp = cfg.target_prop === 'title' ? { id: 'title', type: 'title', name: 'Título' } : tdb.schema.props[cfg.target_prop];
    if (!tp) return null;
    const values = targets.map((t) => this.raw(t.dbId, t.row, tp, depth + 1));
    return applyRollup(cfg.fn || 'show_original', values, tp);
  };
  function isEmptyVal(v) { return v == null || v === '' || (Array.isArray(v) && v.length === 0); }
  function applyRollup(fn, values, tp) {
    const flat = values.reduce((a, v) => a.concat(Array.isArray(v) ? v : [v]), []);
    const nonEmpty = values.filter((v) => !isEmptyVal(v));
    const nums = flat.filter((v) => v != null && v !== '').map(toNum);
    const dates = flat.filter(isDate);
    const n = values.length;
    const pct = (k) => (n ? Math.round((k / n) * 10000) / 100 : 0);
    switch (fn) {
      case 'show_original': return flat;
      case 'show_unique': return FN.unique(flat);
      case 'count_all': return n;
      case 'count_values': return flat.filter((v) => !isEmptyVal(v)).length;
      case 'count_unique': return FN.unique(flat.filter((v) => !isEmptyVal(v))).length;
      case 'count_empty': return n - nonEmpty.length;
      case 'count_not_empty': return nonEmpty.length;
      case 'percent_empty': return pct(n - nonEmpty.length);
      case 'percent_not_empty': return pct(nonEmpty.length);
      case 'sum': return nums.reduce((a, b) => a + b, 0);
      case 'average': return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
      case 'median': return FN.median(nums);
      case 'min': return nums.length ? Math.min(...nums) : null;
      case 'max': return nums.length ? Math.max(...nums) : null;
      case 'range': return nums.length ? Math.max(...nums) - Math.min(...nums) : null;
      case 'earliest_date': return dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;
      case 'latest_date': return dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : null;
      case 'date_range': return dates.length >= 2 ? dateBetween(dates.reduce((a, b) => (a > b ? a : b)), dates.reduce((a, b) => (a < b ? a : b)), 'days') : 0;
      case 'checked': return values.filter((v) => v === true).length;
      case 'unchecked': return values.filter((v) => v !== true).length;
      case 'percent_checked': return pct(values.filter((v) => v === true).length);
      case 'percent_unchecked': return pct(values.filter((v) => v !== true).length);
      case 'percent_done': {
        if (!tp || tp.type !== 'status') return null;
        const doneNames = (tp.options || []).filter((o) => o.group === 'done').map((o) => o.name);
        return pct(values.filter((v) => doneNames.includes(v)).length);
      }
    }
    return null;
  }

  /** Calcula las propiedades derivadas de todas las filas: devuelve {rowId: {propId: valorSerializado}} */
  Engine.prototype.computeAll = function (dbId) {
    const d = this.db(dbId);
    const out = {};
    const props = Object.values(d.schema.props || {}).filter((p) => COMPUTED_TYPES.includes(p.type) || p.type === 'unique_id');
    d.rows.forEach((row) => {
      const c = {};
      props.forEach((p) => {
        try { c[p.id] = ser(this.raw(dbId, row, p)); } catch (e) { c[p.id] = { t: 'err', v: e.message || String(e) }; }
      });
      out[row.id] = c;
    });
    return out;
  };

  /** Evalúa una fórmula aislada (vista previa del editor de fórmulas) */
  Engine.prototype.preview = function (dbId, row, expression) {
    const fake = { id: '__preview', type: 'formula', name: 'preview', formula: { expression } };
    this.memo.delete(row.id + ':__preview');
    try { return ser(this.raw(dbId, row, fake)); } catch (e) { return { t: 'err', v: e.message }; }
  };

  // ───────────────────────── Filtros, orden y grupos ─────────────────────────
  function cellPlain(row, prop, computed) {
    if (!prop) return null;
    if (prop.type === 'title') return row.title || '';
    if (COMPUTED_TYPES.includes(prop.type) || prop.type === 'unique_id') return plain(computed && computed[row.id] && computed[row.id][prop.id]);
    const v = (row.props || {})[prop.id];
    if (prop.type === 'date') return v && v.start ? v.start : null;
    return v == null ? null : v;
  }
  function dayStr(iso) { if (!iso) return null; const d = parseDateValue(String(iso)); return d ? d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) : null; }
  function resolveDateArg(v) {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    if (v === 'today') return iso(t);
    if (v === 'tomorrow') { t.setDate(t.getDate() + 1); return iso(t); }
    if (v === 'yesterday') { t.setDate(t.getDate() - 1); return iso(t); }
    return dayStr(v);
  }
  function matchRule(row, rule, schema, computed) {
    if (rule.rules) return matchFilter(row, rule, schema, computed);
    const prop = rule.prop === 'title' ? { id: 'title', type: 'title' } : schema.props[rule.prop];
    if (!prop) return true;
    const v = cellPlain(row, prop, computed);
    const arg = rule.value;
    const empty = isEmptyVal(v);
    const s = (x) => (x == null ? '' : String(x)).toLowerCase();
    switch (rule.cond) {
      case 'is_empty': return empty;
      case 'is_not_empty': return !empty;
      case 'equals': case 'is': return Array.isArray(v) ? v.includes(arg) : s(v) === s(arg);
      case 'not_equals': case 'is_not': return Array.isArray(v) ? !v.includes(arg) : s(v) !== s(arg);
      case 'contains': return Array.isArray(v) ? v.some((x) => x === arg || s(x).includes(s(arg))) : s(v).includes(s(arg));
      case 'not_contains': return Array.isArray(v) ? !v.some((x) => x === arg || s(x).includes(s(arg))) : !s(v).includes(s(arg));
      case 'starts_with': return s(v).startsWith(s(arg));
      case 'ends_with': return s(v).endsWith(s(arg));
      case '=': return !empty && toNum(v) === toNum(arg);
      case '!=': return empty || toNum(v) !== toNum(arg);
      case '>': return !empty && toNum(v) > toNum(arg);
      case '<': return !empty && toNum(v) < toNum(arg);
      case '>=': return !empty && toNum(v) >= toNum(arg);
      case '<=': return !empty && toNum(v) <= toNum(arg);
      case 'is_checked': return v === true;
      case 'is_not_checked': return v !== true;
      case 'group_is': {
        const o = (prop.options || []).find((x) => x.id === v);
        return !!o && o.group === arg;
      }
      case 'date_is': return dayStr(v) === resolveDateArg(arg);
      case 'before': return !empty && dayStr(v) < resolveDateArg(arg);
      case 'after': return !empty && dayStr(v) > resolveDateArg(arg);
      case 'on_or_before': return !empty && dayStr(v) <= resolveDateArg(arg);
      case 'on_or_after': return !empty && dayStr(v) >= resolveDateArg(arg);
      case 'past_week': { const d = dayStr(v); const t = resolveDateArg('today'); const w = new Date(); w.setDate(w.getDate() - 7); return !!d && d <= t && d >= dayStr(w.toISOString()); }
      case 'next_week': { const d = dayStr(v); const t = resolveDateArg('today'); const w = new Date(); w.setDate(w.getDate() + 7); return !!d && d >= t && d <= dayStr(w.toISOString()); }
      case 'this_month': { const d = dayStr(v); const t = resolveDateArg('today'); return !!d && d.slice(0, 7) === t.slice(0, 7); }
    }
    return true;
  }
  function matchFilter(row, filter, schema, computed) {
    if (!filter || !filter.rules || !filter.rules.length) return true;
    const res = filter.rules.map((r) => matchRule(row, r, schema, computed));
    return filter.op === 'or' ? res.some(Boolean) : res.every(Boolean);
  }
  function sortKey(row, prop, computed) {
    const v = cellPlain(row, prop, computed);
    if (prop.type === 'select' || prop.type === 'status') { const i = (prop.options || []).findIndex((o) => o.id === v); return i < 0 ? null : i; }
    if (prop.type === 'person' || prop.type === 'relation' || prop.type === 'multi_select') return Array.isArray(v) ? v.length : 0;
    return v;
  }
  function sortRows(rows, sorts, schema, computed) {
    if (!sorts || !sorts.length) return rows.slice().sort((a, b) => (a.position || 0) - (b.position || 0));
    return rows.slice().sort((a, b) => {
      for (const s of sorts) {
        const prop = s.prop === 'title' ? { id: 'title', type: 'title' } : schema.props[s.prop];
        if (!prop) continue;
        const x = sortKey(a, prop, computed), y = sortKey(b, prop, computed);
        if (isEmptyVal(x) && isEmptyVal(y)) continue;
        if (isEmptyVal(x)) return 1;
        if (isEmptyVal(y)) return -1;
        let c = typeof x === 'number' && typeof y === 'number' ? x - y : typeof x === 'boolean' ? (x === y ? 0 : x ? -1 : 1) : String(x).localeCompare(String(y), 'es', { numeric: true });
        if (c !== 0) return s.dir === 'desc' ? -c : c;
      }
      return (a.position || 0) - (b.position || 0);
    });
  }
  /** Devuelve [{key, label, color, rows}] */
  function groupRows(rows, propId, schema, computed, users) {
    const prop = schema.props[propId];
    if (!prop) return [{ key: '__all', label: 'Todos', rows }];
    const groups = new Map();
    const add = (key, label, color, row) => { if (!groups.has(key)) groups.set(key, { key, label, color, rows: [] }); if (row) groups.get(key).rows.push(row); };
    if (prop.type === 'select' || prop.type === 'status' || prop.type === 'multi_select') (prop.options || []).forEach((o) => add(o.id, o.name, o.color));
    if (prop.type === 'checkbox') { add('true', 'Marcado', 'green'); add('false', 'Sin marcar', 'gray'); }
    rows.forEach((r) => {
      const v = cellPlain(r, prop, computed);
      if (prop.type === 'checkbox') return add(v ? 'true' : 'false', null, null, r);
      if (prop.type === 'date' || prop.type === 'created_time' || prop.type === 'last_edited_time') {
        const d = dayStr(v); if (!d) return add('__none', 'Sin fecha', 'gray', r);
        const k = d.slice(0, 7); return add(k, MONTHS[+k.slice(5) - 1] + ' ' + k.slice(0, 4), 'default', r);
      }
      if (Array.isArray(v)) {
        if (!v.length) return add('__none', 'Vacío', 'gray', r);
        v.forEach((x) => add(x, prop.type === 'person' && users && users[x] ? users[x].name : optName(prop, x) || String(x), null, r));
        return;
      }
      if (isEmptyVal(v)) return add('__none', 'Sin ' + (prop.name || 'valor').toLowerCase(), 'gray', r);
      add(String(v), optName(prop, v) || String(v), null, r);
    });
    const list = Array.from(groups.values());
    const none = list.findIndex((g) => g.key === '__none');
    if (none >= 0) list.unshift(list.splice(none, 1)[0]);
    return list;
  }

  /** Cálculos de pie de columna */
  function aggregate(fn, rows, prop, computed) {
    const vals = rows.map((r) => cellPlain(r, prop, computed));
    const n = vals.length;
    const filled = vals.filter((v) => !isEmptyVal(v) && v !== false);
    const nums = vals.filter((v) => v != null && v !== '' && !isNaN(parseFloat(v))).map(Number);
    const pct = (k) => (n ? Math.round((k / n) * 1000) / 10 + '%' : '0%');
    switch (fn) {
      case 'count': return n;
      case 'count_values': return filled.length;
      case 'count_unique': return new Set(filled.map((v) => JSON.stringify(v))).size;
      case 'count_empty': return n - filled.length;
      case 'percent_empty': return pct(n - filled.length);
      case 'percent_not_empty': return pct(filled.length);
      case 'sum': return Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100;
      case 'average': return nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100 : '—';
      case 'median': return nums.length ? FN.median(nums) : '—';
      case 'min': return nums.length ? Math.min(...nums) : '—';
      case 'max': return nums.length ? Math.max(...nums) : '—';
      case 'range': return nums.length ? Math.max(...nums) - Math.min(...nums) : '—';
      case 'checked': return vals.filter((v) => v === true).length;
      case 'percent_checked': return pct(vals.filter((v) => v === true).length);
    }
    return '';
  }

  return {
    parse, compile, tokenize, evaluateAst: ev, FN, FormulaError,
    Engine, ser, plain, display, formatDate, parseDateValue, toStr,
    matchFilter, sortRows, groupRows, aggregate, cellPlain, applyRollup,
    STATUS_GROUPS, COMPUTED_TYPES, findProp, dayStr,
  };
});
