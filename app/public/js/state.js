// Estado global de la aplicación (compartido entre módulos)
export const state = {
  me: null,            // usuario actual
  workspaces: [],
  ws: null,            // workspace actual {id, name, role, ...}
  members: [],         // miembros del workspace
  membersById: {},
  tree: [],            // páginas visibles (sin filas)
  titles: new Map(),   // id -> {title, icon}
  favorites: [],
  teamspaces: [],
  ai: { provider: 'local' },
  router: null,        // función navigate(path)
  openPeek: null,      // abrir fila en panel lateral
  current: null,       // editor de página actual
};
export function go(path) { state.router && state.router(path); }
export function pageUrl(id) { return '/p/' + id; }
export function titleOf(id) { const t = state.titles.get(id); return t ? t.title || 'Sin título' : null; }
export function setTitle(id, title, icon) { const t = state.titles.get(id) || {}; state.titles.set(id, { title: title != null ? title : t.title, icon: icon !== undefined ? icon : t.icon }); }
