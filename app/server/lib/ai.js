'use strict';
/*
 * IA integrada. Proveedores por orden de preferencia:
 *  1) Claude (ANTHROPIC_API_KEY) vía SDK oficial @anthropic-ai/sdk
 *  2) Ollama local (OLLAMA_URL + OLLAMA_MODEL) — API nativa /api/chat
 *  3) Modo local sin LLM: heurísticas (resumen extractivo, corrección básica,
 *     clasificación por palabras clave, generación de BD por reglas, Q&A por búsqueda)
 */
const { HttpError } = require('./util');

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
let anthropic = null;
if (process.env.ANTHROPIC_API_KEY) {
  const SDK = require('@anthropic-ai/sdk');
  const Anthropic = SDK.default || SDK;
  anthropic = new Anthropic();
}
const provider = () => (anthropic ? 'claude' : process.env.OLLAMA_URL ? 'ollama' : 'local');

async function complete(system, prompt, { maxTokens = 4000, effort = 'low' } = {}) {
  if (anthropic) {
    const res = await anthropic.beta.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort },
      system,
      messages: [{ role: 'user', content: prompt }],
    });
    if (res.stop_reason === 'refusal') throw new HttpError(422, 'El modelo ha declinado esta petición');
    return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  }
  if (process.env.OLLAMA_URL) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 180000);
    try {
      const r = await fetch(process.env.OLLAMA_URL.replace(/\/$/, '') + '/api/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({ model: process.env.OLLAMA_MODEL || 'qwen3:8b', stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
      });
      if (!r.ok) throw new HttpError(502, 'Ollama respondió ' + r.status);
      const j = await r.json();
      return String((j.message && j.message.content) || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    } finally { clearTimeout(t); }
  }
  return null; // modo local
}

// ───────── utilidades locales ─────────
const STOP = new Set('de la que el en y a los del se las por un para con no una su al lo como más pero sus le ya o este sí porque esta entre cuando muy sin sobre también me hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos e esto mí antes algunos qué unos yo otro otras otra él tanto esa estos mucho quienes nada muchos cual poco ella estar estas algunas algo nosotros the of and to in is that for it on with as are was be this by'.split(' '));
function sentences(text) { return String(text).replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡0-9])/).filter((s) => s.trim().length > 3); }
function summarizeLocal(text, n = 3) {
  const ss = sentences(text);
  if (ss.length <= n) return ss.join(' ');
  const freq = {};
  ss.join(' ').toLowerCase().split(/[^a-záéíóúñü0-9]+/).forEach((w) => { if (w.length > 2 && !STOP.has(w)) freq[w] = (freq[w] || 0) + 1; });
  const scored = ss.map((s, i) => {
    const ws = s.toLowerCase().split(/[^a-záéíóúñü0-9]+/).filter((w) => freq[w]);
    return { i, s, score: ws.reduce((a, w) => a + freq[w], 0) / Math.max(4, ws.length) + (i === 0 ? 0.5 : 0) };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, n).sort((a, b) => a.i - b.i).map((x) => x.s).join(' ');
}
function fixLocal(text) {
  return String(text).replace(/[ \t]+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/([,.;:!?])(?=[^\s\d"')\]])/g, '$1 ')
    .replace(/([.!?]\s+|^)([a-záéíóúñ])/g, (m, p, c) => p + c.toUpperCase()).replace(/\bi\b/g, 'I').replace(/([.!?]){2,}/g, '$1').trim();
}

const ACTIONS = {
  continue: 'Continúa el texto de forma natural, manteniendo el estilo y el idioma. Devuelve solo la continuación.',
  summarize: 'Resume el texto en un párrafo breve en el mismo idioma. Devuelve solo el resumen.',
  fix: 'Corrige ortografía y gramática sin cambiar el significado ni el idioma. Devuelve solo el texto corregido.',
  expand: 'Desarrolla y amplía las ideas del texto con más detalle, en el mismo idioma. Devuelve solo el texto ampliado.',
  shorter: 'Reescribe el texto de forma más concisa. Devuelve solo el texto.',
  tone: 'Reescribe el texto con un tono {tone}. Mantén el idioma. Devuelve solo el texto.',
  translate: 'Traduce el texto al idioma: {lang}. Devuelve solo la traducción.',
  actions: 'Extrae una lista de tareas accionables del texto, una por línea empezando por "- ". Devuelve solo la lista.',
  write: 'Escribe el contenido que pide el usuario, en español salvo que pida otro idioma. Usa Markdown sencillo (encabezados #, listas -, negritas **). Devuelve solo el contenido.',
};

async function write({ action, text, prompt, tone, lang }) {
  const sys = (ACTIONS[action] || ACTIONS.write).replace('{tone}', tone || 'profesional').replace('{lang}', lang || 'inglés');
  const input = action === 'write' ? String(prompt || text || '') : String(text || '') + (prompt ? '\n\nInstrucción adicional: ' + prompt : '');
  if (!input.trim()) throw new HttpError(400, 'Texto vacío');
  const out = await complete('Eres el asistente de escritura de un espacio de trabajo tipo wiki. ' + sys, input, { effort: 'low' });
  if (out != null) return { text: out, provider: provider() };
  if (action === 'summarize') return { text: summarizeLocal(text), provider: 'local' };
  if (action === 'fix') return { text: fixLocal(text), provider: 'local' };
  if (action === 'shorter') return { text: summarizeLocal(text, 2), provider: 'local' };
  if (action === 'actions') return { text: sentences(text).filter((s) => /\b(hay que|debe|deber|tengo que|pendiente|revisar|enviar|llamar|preparar|hacer|crear|terminar)\b/i.test(s)).map((s) => '- ' + s).join('\n') || '- (no se detectaron tareas)', provider: 'local' };
  throw new HttpError(501, 'Esta acción requiere un proveedor de IA (configura ANTHROPIC_API_KEY u OLLAMA_URL en .env)');
}

function extractJson(s) {
  const m = String(s).match(/```(?:json)?\s*([\s\S]*?)```/) || [null, s];
  const body = m[1];
  const start = body.indexOf('{'), end = body.lastIndexOf('}');
  return JSON.parse(body.slice(start, end + 1));
}

const TYPE_RULES = [
  [/estado|status|fase/i, 'status'], [/prioridad|priority/i, 'select', ['Alta', 'Media', 'Baja']], [/categor|tipo\b|type/i, 'select', []],
  [/fecha|deadline|vencimiento|plazo|cuando|día/i, 'date'], [/responsable|asignad|persona|autor|owner|encargad/i, 'person'],
  [/precio|coste|costo|presupuesto|importe|total|cantidad|horas|puntos|número|numero|edad|stock/i, 'number'],
  [/e-?mail|correo/i, 'email'], [/tel[eé]fono|móvil|movil|phone/i, 'phone'], [/url|enlace|web|link/i, 'url'],
  [/hecho|completad|terminad|checkbox|activo|pagado/i, 'checkbox'], [/etiquetas?|tags?|temas?/i, 'multi_select', []],
  [/archivo|adjunto|imagen|foto/i, 'files'],
];
async function generateDatabase(prompt) {
  const sys = 'Diseñas bases de datos para un espacio de trabajo. Responde SOLO con JSON: {"title":string,"icon":"uno de: database, folder, book, briefcase, target, rocket, flag, calendar, users, user, cart, wallet, package, chart, clipboard, star, heart, mail, code, globe","color":"gray|brown|orange|yellow|green|blue|purple|pink|red","properties":[{"name":string,"type":"text|number|select|multi_select|status|date|person|checkbox|url|email|phone|files","options":[string]}],"rows":[{"title":string,"values":{"<nombre propiedad>":valor}}]}. Incluye 3-6 filas de ejemplo realistas. Para status usa opciones con nombres de Por hacer / En curso / Completado. Las fechas en formato YYYY-MM-DD.';
  const out = await complete(sys, String(prompt), { maxTokens: 6000, effort: 'medium' });
  if (out != null) { try { return Object.assign(extractJson(out), { provider: provider() }); } catch (e) { throw new HttpError(502, 'La IA no devolvió un JSON válido'); } }
  // Reglas locales: "base de datos de X con a, b y c"
  const m = /(?:de|para)\s+([^,]+?)\s+(?:con|que tenga|incluyendo)\s+(.+)$/i.exec(prompt);
  const title = m ? m[1].trim().replace(/^(una|un|la|el)\s+/i, '') : String(prompt).slice(0, 40);
  const parts = m ? m[2].split(/,|\by\b|\be\b/).map((s) => s.trim()).filter(Boolean) : [];
  const properties = parts.map((name) => {
    const rule = TYPE_RULES.find((r) => r[0].test(name));
    return { name: name.charAt(0).toUpperCase() + name.slice(1), type: rule ? rule[1] : 'text', options: rule && rule[2] ? rule[2] : undefined };
  });
  return { title: title.charAt(0).toUpperCase() + title.slice(1), icon: 'i:database:purple', properties, rows: [], provider: 'local' };
}

async function answer(question, sources) {
  const ctx = sources.map((s, i) => `[${i + 1}] «${s.title}»\n${s.text.slice(0, 3000)}`).join('\n\n');
  const sys = 'Respondes preguntas sobre el espacio de trabajo del usuario usando SOLO las fuentes dadas. Cita las fuentes con [n]. Si no está en las fuentes, dilo. Responde en el idioma de la pregunta.';
  const out = await complete(sys, `Fuentes:\n${ctx || '(ninguna)'}\n\nPregunta: ${question}`, { maxTokens: 3000, effort: 'medium' });
  if (out != null) return { answer: out, provider: provider() };
  if (!sources.length) return { answer: 'No he encontrado páginas relacionadas con la pregunta.', provider: 'local' };
  const words = question.toLowerCase().split(/[^a-záéíóúñü0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
  const parts = sources.slice(0, 4).map((s, i) => {
    const best = sentences(s.text).map((x) => ({ x, sc: words.filter((w) => x.toLowerCase().includes(w)).length })).sort((a, b) => b.sc - a.sc)[0];
    return best && best.sc ? `${best.x} [${i + 1}]` : null;
  }).filter(Boolean);
  return { answer: parts.length ? 'Fragmentos más relevantes (modo sin LLM):\n\n' + parts.join('\n\n') : 'Encontré páginas posiblemente relacionadas, revisa las fuentes.', provider: 'local' };
}

/** Autorrelleno: mode = summary | extract | classify | custom */
async function autofill(mode, instruction, text, options) {
  const sys = {
    summary: 'Resume en una o dos frases el contenido. Devuelve solo el resumen.',
    extract: 'Extrae del contenido lo que se pide. Devuelve solo el valor extraído, sin explicaciones. Si no existe, devuelve una cadena vacía.',
    classify: 'Clasifica el contenido en UNA de estas categorías: ' + (options || []).join(' | ') + '. Devuelve solo el nombre exacto de la categoría.',
    custom: 'Sigue la instrucción sobre el contenido. Devuelve solo el resultado.',
  }[mode] || 'Devuelve solo el resultado.';
  const out = await complete(sys, (instruction ? 'Instrucción: ' + instruction + '\n\n' : '') + 'Contenido:\n' + text.slice(0, 12000), { maxTokens: 800, effort: 'low' });
  if (out != null) return out.trim();
  if (mode === 'summary') return summarizeLocal(text, 1).slice(0, 300);
  if (mode === 'classify') { const l = text.toLowerCase(); return (options || []).find((o) => l.includes(o.toLowerCase())) || ''; }
  if (mode === 'extract' && /correo|email/i.test(instruction || '')) { const m = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/); return m ? m[0] : ''; }
  if (mode === 'extract' && /tel[eé]fono|phone/i.test(instruction || '')) { const m = text.match(/\+?\d[\d\s-]{7,}\d/); return m ? m[0] : ''; }
  return '';
}

module.exports = { provider, complete, write, generateDatabase, answer, autofill, summarizeLocal, MODEL };
