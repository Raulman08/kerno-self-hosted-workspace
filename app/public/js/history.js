// Historial del editor: Ctrl+Z / Ctrl+Shift+Z deshacen y rehacen cualquier cambio de la página
// (escribir, borrar, mover, convertir, pegar, fuentes, colores…), como en Notion.
// Funciona comparando el estado de los bloques con una «foto» del último punto guardado en el historial.
import { pushUndo, dropUndo, setUndoFlush } from './ui.js';
import * as A from './api.js';

const snap = (b) => JSON.stringify({ parent_id: b.parent_id || null, type: b.type, content: b.content || {}, position: b.position, page_id: b.page_id });
const parse = (s) => (s ? JSON.parse(s) : null);
const LABELS = { createBlock: 'nuevo bloque', deleteBlock: 'eliminar bloque', deleteSelectedBlocks: 'eliminar bloques', deleteCross: 'borrar selección', turnInto: 'convertir bloque', duplicate: 'duplicar', insertTree: 'pegar', moveBlock: 'mover bloque', indent: 'sangría', outdent: 'sangría', applyInlineFont: 'fuente del texto', wrapSelection: 'formato' };

export function historyMixin(E) {
  Object.assign(E.prototype, {
    initHistory() {
      this.shadow = new Map();
      for (const [id, b] of this.all) this.shadow.set(id, snap(b));
      this._histDepth = 0; this._histTimer = null; this._histLabel = null;
      this._flush = () => this.commitHist();
      setUndoFlush(this, this._flush);
      this.unsubs.push(() => { clearTimeout(this._histTimer); this.shadow = null; dropUndo(this); setUndoFlush(this, null); });
    },
    /** El estado actual de un bloque pasa a ser el de referencia (cambios que no son nuestros: tiempo real, recargas) */
    syncShadow(id) { if (!this.shadow) return; const b = this.all.get(id); if (b) this.shadow.set(id, snap(b)); else this.shadow.delete(id); },
    resetShadow() { if (!this.shadow) return; this.shadow = new Map(); for (const [id, b] of this.all) this.shadow.set(id, snap(b)); },
    /** Programa guardar en el historial lo que haya cambiado (al escribir se agrupa por pausas) */
    scheduleHist(ms = 900, label) {
      if (!this.shadow || this._applying) return;
      if (label) this._histLabel = label;
      clearTimeout(this._histTimer);
      this._histTimer = setTimeout(() => this.commitHist(), ms);
    },
    /** Guarda en el historial los cambios desde el último punto (si los hay) */
    commitHist(label) {
      if (!this.shadow || this._applying) return;
      clearTimeout(this._histTimer); this._histTimer = null;
      const before = new Map();
      for (const [id, b] of this.all) { const s = snap(b); const old = this.shadow.get(id); if (old !== s) before.set(id, old || null); }
      for (const id of this.shadow.keys()) if (!this.all.has(id)) before.set(id, this.shadow.get(id));
      if (!before.size) { this._histLabel = null; return; }
      for (const id of before.keys()) this.syncShadow(id);
      const entry = { owner: this, label: label || this._histLabel || 'cambio', before, after: null };
      this._histLabel = null;
      entry.undo = async () => { entry.after = await this.applyHist(entry.before); };
      entry.redo = async () => { entry.before = await this.applyHist(entry.after); };
      pushUndo(entry);
    },
    /** Lleva los bloques indicados al estado guardado. Devuelve el estado que tenían (para rehacer) */
    async applyHist(states) {
      this._applying = true;
      const prev = new Map(); const ops = [];
      const creates = [], updates = [], deletes = [];
      for (const [id, s] of states) {
        const cur = this.all.get(id);
        prev.set(id, cur ? snap(cur) : null);
        const target = parse(s);
        if (!target && cur) deletes.push(id);
        else if (target && !cur) creates.push([id, target]);
        else if (target && cur && snap(cur) !== s) updates.push([id, target, cur]);
      }
      // Crear primero los padres
      const pending = new Map(creates);
      const created = new Set();
      let guard = 0;
      while (pending.size && guard++ < 1000) {
        for (const [id, t] of pending) {
          if (t.parent_id && pending.has(t.parent_id) && !created.has(t.parent_id)) continue;
          this.all.set(id, { id, page_id: t.page_id, parent_id: t.parent_id, type: t.type, content: t.content, position: t.position });
          ops.push({ op: 'create', id, page_id: t.page_id || this.page.id, parent_id: t.parent_id, type: t.type, content: t.content, position: t.position });
          created.add(id); pending.delete(id);
          if ((t.type === 'page' || t.type === 'database') && t.content && t.content.page_id) A.post(`/pages/${t.content.page_id}/restore`).catch(() => {});
        }
      }
      for (const [id, t, cur] of updates) {
        // Deshacer «/pagina»: la subpágina creada vuelve a la papelera
        if (cur.type === 'page' && t.type !== 'page' && cur.content && cur.content.page_id) A.del('/pages/' + cur.content.page_id).catch(() => {});
        if (t.type === 'page' && cur.type !== 'page' && t.content && t.content.page_id) A.post(`/pages/${t.content.page_id}/restore`).catch(() => {});
        Object.assign(cur, { parent_id: t.parent_id, type: t.type, content: t.content, position: t.position });
        ops.push({ op: 'update', id, parent_id: t.parent_id, type: t.type, content: t.content, replace: true, position: t.position });
      }
      // Borrar: solo los que no cuelgan de otro que también se borra (el servidor borra los hijos)
      const delSet = new Set(deletes);
      for (const id of deletes) {
        const b = this.all.get(id); if (!b) continue;
        if ((b.type === 'page' || b.type === 'database') && b.content && b.content.page_id) A.del('/pages/' + b.content.page_id).catch(() => {});
        if (!(b.parent_id && delSet.has(b.parent_id))) ops.push({ op: 'delete', id });
      }
      for (const id of deletes) this.all.delete(id);
      for (const id of states.keys()) this.syncShadow(id);
      this.render();
      // Cursor: al final del primer bloque de texto afectado que siga existiendo
      const touched = [...states.keys()].filter((id) => this.all.has(id));
      const el = touched.map((id) => this.blockEl(id)).filter(Boolean).sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0];
      if (el) { el.scrollIntoView({ block: 'nearest' }); if (el.querySelector(':scope > .bb .rt')) this.focusBlock(el.dataset.id, -1); }
      this._applying = false;
      if (ops.length) { try { await A.post('/blocks/batch', { page_id: this.page.id, ops }); } catch (e) { this.reload(); throw e; } }
      return prev;
    },
  });
  // Cada operación queda como un paso propio del historial (lo escrito antes se guarda aparte)
  for (const name of Object.keys(LABELS)) {
    const orig = E.prototype[name]; if (typeof orig !== 'function') continue;
    E.prototype[name] = function (...args) {
      if (!this.shadow || this._applying) return orig.apply(this, args);
      const outer = !this._histDepth;
      // Lo escrito antes se guarda como paso propio; salvo el texto del comando «/…», que forma parte de la operación
      const slash = this._slashBlock && Date.now() - this._slashBlock.t < 60000 && this._typingId === this._slashBlock.id;
      if (outer && !slash) this.commitHist();
      if (outer) this._slashBlock = null;
      this._histDepth = (this._histDepth || 0) + 1;
      const done = () => { this._histDepth--; if (outer) { this.commitHist(LABELS[name]); this._typingId = null; } };
      let r;
      try { r = orig.apply(this, args); } catch (e) { done(); throw e; }
      if (r && typeof r.then === 'function') return r.finally(done);
      done(); return r;
    };
  }
}
