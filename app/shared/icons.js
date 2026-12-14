/*
 * Kerno — juego de iconos propio (SVG de línea, 24×24, trazo redondeado).
 * Formato de icono en datos: "i:nombre" o "i:nombre:color" (gray, brown, orange, yellow, green, blue, purple, pink, red).
 * Compartido por el navegador (window.Icons) y el servidor (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Icons = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const I = {
    // Navegación y acciones
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    sparkles: '<path d="M11 3.5l1.9 4.9 4.9 1.9-4.9 1.9L11 17.1l-1.9-4.9L4.2 10.3l4.9-1.9z"/><path d="M18.5 14.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
    home: '<path d="M4 10.5L12 4l8 6.5V20h-5.5v-5.5h-5V20H4z"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    alarm: '<circle cx="12" cy="13" r="7"/><path d="M12 9.5V13l2.5 1.5M4.5 5.5L7 3.5M19.5 5.5L17 3.5"/>',
    calendar: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M8.5 3v4M15.5 3v4"/>',
    mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4.5 7.5l7.5 5.5 7.5-5.5"/>',
    settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    'check-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M8 12.3l2.8 2.8L16.2 9.5"/>',
    'x-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M9 9l6 6M15 9l-6 6"/>',
    'chevron-right': '<path d="M9.5 6l6 6-6 6"/>',
    'chevron-left': '<path d="M14.5 6l-6 6 6 6"/>',
    'chevron-down': '<path d="M6 9.5l6 6 6-6"/>',
    'chevrons-left': '<path d="M12.5 6l-6 6 6 6M18.5 6l-6 6 6 6"/>',
    'arrow-right': '<path d="M5 12h13M13 7l5 5-5 5"/>',
    'arrow-up': '<path d="M12 19V6M7 11l5-5 5 5"/>',
    'arrow-down': '<path d="M12 5v13M7 13l5 5 5-5"/>',
    'arrow-down-left': '<path d="M17 7L7.5 16.5M7 9v8h8"/>',
    'corner-right': '<path d="M5 5v7a3 3 0 0 0 3 3h11M15 11l4 4-4 4"/>',
    external: '<path d="M14 4.5h5.5V10M19.5 4.5L11 13"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    more: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="3"/>',
    grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="2.8"/>',
    star: '<path d="M12 4l2.4 5 5.4.7-4 3.8 1 5.4L12 16.3 7.2 18.9l1-5.4-4-3.8 5.4-.7z"/>',
    'star-fill': '<path d="M12 4l2.4 5 5.4.7-4 3.8 1 5.4L12 16.3 7.2 18.9l1-5.4-4-3.8 5.4-.7z" fill="currentColor"/>',
    comment: '<path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-9L5.5 20v-3.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5z"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    history: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/><path d="M12 8.5V12l2.5 1.5"/>',
    hourglass: '<path d="M7 3.5h10M7 20.5h10M8 3.5c0 5 8 5 8 8.5s-8 3.5-8 8.5M16 3.5c0 5-8 5-8 8.5s8 3.5 8 8.5"/>',
    share: '<circle cx="17.5" cy="6" r="2.5"/><circle cx="6.5" cy="12" r="2.5"/><circle cx="17.5" cy="18" r="2.5"/><path d="M8.7 10.8l6.6-3.6M8.7 13.2l6.6 3.6"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
    sync: '<path d="M19 9a7.5 7.5 0 0 0-13.5-2M5 15a7.5 7.5 0 0 0 13.5 2"/><path d="M5 3.5V7h3.5M19 20.5V17h-3.5"/>',
    swap: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>',
    edit: '<path d="M5 19l3.5-1 9.5-9.5a2.1 2.1 0 0 0-3-3L5.5 15z"/><path d="M13.5 7l3 3"/>',
    pen: '<path d="M4.5 19.5l1-4.5L15 5.5a2.1 2.1 0 0 1 3 3L8.5 18z"/><path d="M13 7.5l3 3M4.5 19.5h7"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    filter: '<path d="M4 5.5h16l-6 7.5v5l-4 2v-7z"/>',
    sort: '<path d="M7 5v14M4 16l3 3 3-3M14 7h6M14 12h4.5M14 17h3"/>',
    group: '<rect x="4" y="4.5" width="7" height="7" rx="1.5"/><rect x="13" y="4.5" width="7" height="7" rx="1.5"/><rect x="4" y="13.5" width="16" height="6" rx="1.5"/>',
    trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5"/>',
    inbox: '<path d="M4 13.5l2.5-8h11l2.5 8v5.5H4z"/><path d="M4 13.5h4.5l1 2h5l1-2H20"/>',
    download: '<path d="M12 4v10.5M8 10.5l4 4 4-4"/><path d="M4.5 15v4h15v-4"/>',
    upload: '<path d="M12 15V4.5M8 8.5l4-4 4 4"/><path d="M4.5 15v4h15v-4"/>',
    save: '<path d="M5 4.5h11l3 3v12H5z"/><path d="M8 4.5v5h7v-5M8 19.5v-5h8v5"/>',
    logout: '<path d="M14 4.5h4.5A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5H14M10 8l-4 4 4 4M6 12h10"/>',
    contrast: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5M16 7l2.5 2.5M18.5 4.5L21 7"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.4 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.4-3.5-8.5s1.1-6.1 3.5-8.5z"/>',
    warning: '<path d="M12 4.5l8.5 15h-17z"/><path d="M12 10.5v4M12 17.2v.3"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.2"/>',
    'badge-check': '<path d="M12 3l2.3 1.7 2.8-.2.9 2.7 2.3 1.6-.9 2.7.9 2.7-2.3 1.6-.9 2.7-2.8-.2L12 21l-2.3-1.7-2.8.2-.9-2.7-2.3-1.6.9-2.7-.9-2.7 2.3-1.6.9-2.7 2.8.2z"/><path d="M8.7 12.2l2.3 2.3 4.3-4.7"/>',
    'circle-dashed': '<path d="M12 3.5a8.5 8.5 0 0 1 3 .6M18.7 7a8.5 8.5 0 0 1 1.4 3.3M20.3 14a8.5 8.5 0 0 1-1.8 3.2M15 19.9a8.5 8.5 0 0 1-3.5.6M8.3 19.7a8.5 8.5 0 0 1-3-2.2M3.8 14.3a8.5 8.5 0 0 1-.2-3.6M5.1 7a8.5 8.5 0 0 1 2.7-2.4"/>',
    dot: '<circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"/>',
    smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14a4 4 0 0 0 7 0M9 9.5v.5M15 9.5v.5"/>',
    shuffle: '<path d="M4 7h3c4.5 0 5.5 10 10 10h3M17.5 14l2.5 3-2.5 3M4 17h3c1.4 0 2.4-1 3.2-2.4M13.8 9.4C14.6 8 15.6 7 17 7h3M17.5 4l2.5 3-2.5 3"/>',
    resize: '<path d="M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5L14 10M4.5 19.5L10 14"/>',
    'arrows-h': '<path d="M4 12h16M7.5 8.5L4 12l3.5 3.5M16.5 8.5L20 12l-3.5 3.5"/>',
    minimize: '<path d="M9.5 4.5v5h-5M14.5 19.5v-5h5"/>',
    expand: '<path d="M4.5 9.5v-5h5M19.5 14.5v5h-5"/>',
    scissors: '<circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M8.6 8.4L19.5 17M8.6 15.6L19.5 7"/>',
    tag: '<path d="M4 4.5h7l9 9-6.5 6.5-9-9z"/><circle cx="8" cy="8.5" r="1.3"/>',
    blocks: '<rect x="4" y="4" width="7" height="7" rx="1.8"/><rect x="13" y="4" width="7" height="7" rx="1.8"/><rect x="4" y="13" width="7" height="7" rx="1.8"/><rect x="13" y="13" width="7" height="7" rx="1.8"/>',
    // Bloques y contenido
    page: '<path d="M7 3.5h6.5L18 8v12.5H7z"/><path d="M13 3.5v5h5M9.5 13h6M9.5 16.5h4"/>',
    database: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M9.5 9.5v10"/>',
    folder: '<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2h8A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
    type: '<path d="M5 7V5h14v2M12 5v14M9.5 19h5"/>',
    text: '<path d="M5 6.5h14M5 11h14M5 15.5h9"/>',
    list: '<path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20M5 6.5h.01M5 12h.01M5 17.5h.01" />',
    'list-ordered': '<path d="M10 6.5h10M10 12h10M10 17.5h10M4.5 5l1.5-1v5M4.3 14.5c.4-.9 2-1 2.2.1.2 1-2.4 2.3-2.4 3.4h2.6"/>',
    'check-square': '<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M8 12.3l3 3 5-6"/>',
    toggle: '<path d="M9 6.5l7 5.5-7 5.5z"/>',
    quote: '<path d="M6 7.5h4v4c0 2.5-1.5 4.5-4 5M14 7.5h4v4c0 2.5-1.5 4.5-4 5"/>',
    callout: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="8" cy="10" r="1.4"/><path d="M11.5 10h5M7 14.5h9.5"/>',
    divider: '<path d="M4 12h16M4 6.5h4M10 6.5h4M16 6.5h4M4 17.5h4M10 17.5h4M16 17.5h4" />',
    code: '<path d="M8.5 8L4.5 12l4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/>',
    equation: '<path d="M15 4.5h-2a2.5 2.5 0 0 0-2.5 2.5v10A2.5 2.5 0 0 1 8 19.5H6M7.5 10.5h7"/>',
    formula: '<path d="M17 5H7l5.5 7L7 19h10"/>',
    toc: '<path d="M4 6h3M10 6h10M6.5 12h3M12.5 12h7.5M9 18h3M15 18h5"/>',
    breadcrumb: '<path d="M4 12h3M10.5 8.5l3.5 3.5-3.5 3.5M17 12h3"/>',
    columns: '<rect x="3.5" y="4.5" width="7.5" height="15" rx="1.8"/><rect x="13" y="4.5" width="7.5" height="15" rx="1.8"/>',
    button: '<rect x="3.5" y="7" width="17" height="10" rx="5"/><path d="M9.5 12h5"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="9.5" r="1.8"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/>',
    video: '<rect x="3.5" y="6" width="12" height="12" rx="2.5"/><path d="M15.5 10.5l5-3v9l-5-3z"/>',
    audio: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
    pdf: '<path d="M7 3.5h6.5L18 8v12.5H7z"/><path d="M13 3.5v5h5M9.5 17.5v-4h1.5a1.2 1.2 0 0 1 0 2.4H9.5M14 13.5v4M14 13.5h2.2M14 15.5h1.8"/>',
    paperclip: '<path d="M19 11.5l-7 7a4.5 4.5 0 0 1-6.4-6.4l7.4-7.4a3 3 0 0 1 4.2 4.2l-7.3 7.3a1.5 1.5 0 0 1-2.1-2.1L14.5 7.5"/>',
    bookmark: '<path d="M7 4h10v16l-5-3.5L7 20z"/>',
    embed: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 8.5h17M10 12.5l-2 2 2 2M14 12.5l2 2-2 2"/>',
    lightbulb: '<path d="M9.5 17h5M10.5 20.5h3M12 3.5a5.5 5.5 0 0 0-3.3 9.9c.5.4.8 1 .8 1.6V17h5v-2c0-.6.3-1.2.8-1.6A5.5 5.5 0 0 0 12 3.5z"/>',
    // Bases de datos y propiedades
    board: '<rect x="3.5" y="4.5" width="5" height="15" rx="1.5"/><rect x="10" y="4.5" width="5" height="10" rx="1.5"/><rect x="16.5" y="4.5" width="4" height="12.5" rx="1.5"/>',
    timeline: '<rect x="4" y="5" width="9" height="3" rx="1.5"/><rect x="8" y="10.5" width="11.5" height="3" rx="1.5"/><rect x="5.5" y="16" width="7.5" height="3" rx="1.5"/>',
    gallery: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    chart: '<path d="M4 20h16"/><rect x="5.5" y="11" width="3" height="7" rx="1"/><rect x="10.5" y="6" width="3" height="12" rx="1"/><rect x="15.5" y="13.5" width="3" height="4.5" rx="1"/>',
    form: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4"/>',
    hash: '<path d="M9.5 4l-2 16M16.5 4l-2 16M5 9h15M4 15h15"/>',
    select: '<circle cx="12" cy="12" r="8.5"/><path d="M8.8 10.8l3.2 3.2 3.2-3.2"/>',
    tags: '<path d="M3.5 5h6.5l8 8-5.5 5.5-8-8z"/><path d="M12.5 5H14l6.5 6.5-5.5 5.5"/><circle cx="7.3" cy="8.8" r="1.2"/>',
    status: '<circle cx="12" cy="12" r="8.5"/><path d="M12 12V3.5a8.5 8.5 0 0 1 8.5 8.5z" fill="currentColor"/>',
    user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    users: '<circle cx="9" cy="9" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M15.5 6.2a3 3 0 0 1 0 5.6M17 14.2a5.5 5.5 0 0 1 3.5 4.8"/>',
    at: '<circle cx="12" cy="12" r="3.5"/><path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.5 6.9"/>',
    phone: '<path d="M6.5 4h3l1.5 4-2 1.5a10 10 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A15 15 0 0 1 4.5 6a2 2 0 0 1 2-2z"/>',
    relation: '<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><path d="M9 15l6-6M10.5 9H15v4.5"/>',
    rollup: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="M20 20l-5.5-5.5M8 10.5h5M10.5 8v5"/>',
    zap: '<path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>',
    flag: '<path d="M5.5 21V4M5.5 4.5h11.5l-2.2 4 2.2 4H5.5"/>',
    layout: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M3.5 9h17M9 9v11"/>',
    building: '<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M9 7.5h2M13 7.5h2M9 11h2M13 11h2M9 14.5h2M13 14.5h2M10.5 20.5v-3h3v3"/>',
    package: '<path d="M12 3.5l8 4v9l-8 4-8-4v-9z"/><path d="M4 7.5l8 4 8-4M12 11.5v9"/>',
    palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1-1.5-1-2.6 0-.9.7-1.7 1.7-1.7H17a3.5 3.5 0 0 0 3.5-3.5C20.5 6.8 16.7 3.5 12 3.5z"/><path d="M8 11h.01M10.5 7.5h.01M15 8h.01" stroke-width="2.6"/>',
    clipboard: '<rect x="5" y="5" width="14" height="15.5" rx="2"/><rect x="9" y="3.5" width="6" height="3" rx="1"/><path d="M8.5 11h7M8.5 15h5"/>',
    // Iconos para páginas
    book: '<path d="M5 5.5A2 2 0 0 1 7 3.5h11v14H7a2 2 0 0 0-2 2z"/><path d="M5 19.5a2 2 0 0 0 2 2h11v-4"/>',
    briefcase: '<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5v-2h6v2M3.5 12.5h17"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
    rocket: '<path d="M14.5 4.5c2.5-.8 5-1 5-1s-.2 2.5-1 5L13 14l-3-3z"/><path d="M10 11l-3.5-.5L9 8h3.5M13 14l.5 3.5L16 15v-3.5M6.5 15.5c-1.5.5-2 2.5-2 4 1.5 0 3.5-.5 4-2"/>',
    heart: '<path d="M12 19.5s-7.5-4.5-7.5-10A4 4 0 0 1 12 7a4 4 0 0 1 7.5 2.5c0 5.5-7.5 10-7.5 10z"/>',
    coffee: '<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5V6M12 3.5V6"/>',
    camera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.5"/>',
    pin: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
    cart: '<path d="M3.5 5H6l2 10h10l2-7.5H7"/><circle cx="9.5" cy="19" r="1.3"/><circle cx="16.5" cy="19" r="1.3"/>',
    wallet: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3"/><rect x="4" y="8" width="16" height="11.5" rx="2"/><path d="M15.5 13.7h2"/>',
    gift: '<rect x="4" y="9" width="16" height="4" rx="1"/><path d="M5.5 13v6.5h13V13M12 9v10.5M12 9c-1-3-5-4-5-1.5S10 9 12 9zM12 9c1-3 5-4 5-1.5S14 9 12 9z"/>',
    compass: '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
    layers: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16L12 20.5l8.5-4.5"/>',
    cloud: '<path d="M7 18.5a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.6-1.5A4.5 4.5 0 0 1 17 18.5z"/>',
    leaf: '<path d="M5 19c0-8 5-13.5 14.5-14.5C19 14 13 19 5 19z"/><path d="M5 19l8-8"/>',
    sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
    moon: '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/>',
    flame: '<path d="M12 21a6 6 0 0 1-6-6c0-3.5 2.5-5 3-8.5 2 1 3 3 3 5 1-1 1.5-2 1.5-3 2.5 2 4.5 4.5 4.5 6.5a6 6 0 0 1-6 6z"/>',
    trophy: '<path d="M8 4.5h8v5a4 4 0 0 1-8 0z"/><path d="M8 6.5H5a3 3 0 0 0 3 4M16 6.5h3a3 3 0 0 1-3 4M12 13.5V17M9 20.5h6M10 17h4v3.5h-4z"/>',
    puzzle: '<path d="M5 8.5h3.5a2 2 0 1 1 4 0H16V12a2 2 0 1 1 0 4v3.5H5V16a2 2 0 1 0 0-4z"/>',
    graduation: '<path d="M3 9l9-4.5L21 9l-9 4.5z"/><path d="M7 11v4.5c1.5 1.5 3 2 5 2s3.5-.5 5-2V11M21 9v5"/>',
    shield: '<path d="M12 3.5l7 2.5v6c0 4.5-3 7.5-7 8.5-4-1-7-4-7-8.5V6z"/>',
    server: '<rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M8 7.5h.01M8 16.5h.01" stroke-width="2.6"/>',
    terminal: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M7.5 9.5l3 2.5-3 2.5M12.5 15h4"/>',
    archive: '<rect x="3.5" y="4.5" width="17" height="4" rx="1"/><path d="M5 8.5v11h14v-11M10 12.5h4"/>',
    film: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M7.5 4.5v15M16.5 4.5v15M3.5 9h4M3.5 15h4M16.5 9h4M16.5 15h4"/>',
    mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
    cpu: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/><path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3"/>',
    wrench: '<path d="M14.5 4.5a4.5 4.5 0 0 0 5 5.9l-9 9a2.1 2.1 0 0 1-3-3l9-9a4.5 4.5 0 0 1-2-2.9z"/>',
  };
  const COLORS = { gray: '#787774', brown: '#9f6b53', orange: '#d9730d', yellow: '#cb912f', green: '#448361', blue: '#337ea9', purple: '#9065b0', pink: '#c14c8a', red: '#d44c47' };
  const PAGE_ICONS = ['page', 'database', 'folder', 'book', 'compass', 'home', 'briefcase', 'target', 'rocket', 'flag', 'lightbulb', 'check-square', 'calendar', 'clock', 'chart', 'layers', 'blocks', 'clipboard', 'pen', 'code', 'terminal', 'server', 'cpu', 'globe', 'users', 'user', 'mail', 'bell', 'comment', 'key', 'lock', 'shield', 'zap', 'star', 'heart', 'trophy', 'gift', 'cart', 'wallet', 'tag', 'package', 'archive', 'camera', 'image', 'film', 'audio', 'mic', 'coffee', 'leaf', 'sun', 'moon', 'cloud', 'flame', 'pin', 'graduation', 'puzzle', 'wrench', 'palette', 'sparkles', 'building'];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Biblioteca ampliada (Lucide, ~2.100 iconos): shared/icons-lib.js. Los iconos propios tienen prioridad.
  let LIB = null;
  const lib = () => {
    if (LIB) return LIB;
    if (typeof module === 'object' && module.exports) { try { LIB = require('./icons-lib.js'); } catch { LIB = {}; } }
    else LIB = (typeof self !== 'undefined' && self.IconLib) || null;
    return LIB || {};
  };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const has = (name) => own(I, name) || own(lib(), name);
  const body = (name) => (own(I, name) ? I[name] : lib()[name]);
  const names = () => [...new Set(Object.keys(I).concat(Object.keys(lib())))];
  function parse(token) {
    const m = /^i:([a-z0-9-]+)(?::([a-z]+))?$/.exec(String(token || ''));
    return m && has(m[1]) ? { name: m[1], color: m[2] || null } : null;
  }
  /** SVG de un icono. opts: {size, color, cls} */
  function svg(name, opts = {}) {
    if (!has(name)) return '';
    const color = opts.color ? (COLORS[opts.color] ? `color:var(--c-${opts.color}, ${COLORS[opts.color]})` : '') : '';
    const size = opts.size || '1em';
    return `<svg class="ic${opts.cls ? ' ' + opts.cls : ''}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="${color}">${body(name)}</svg>`;
  }
  /** HTML para un icono de página/bloque: "i:…", URL de imagen o emoji */
  function html(icon, opts = {}) {
    if (!icon) return '';
    const p = parse(icon);
    if (p) return svg(p.name, Object.assign({}, opts, { color: opts.color || p.color }));
    if (/^(https?:|\/uploads\/)/.test(icon)) return `<img class="ic-img${opts.imgClass ? ' ' + esc(opts.imgClass) : ''}" src="${esc(icon)}" alt="">`;
    return esc(icon);
  }
  /** Texto plano de un icono (para títulos de pestaña, Markdown…): vacío si es SVG */
  const plain = (icon) => (!icon || parse(icon) || /^(https?:|\/)/.test(icon) ? '' : icon);
  return { ICONS: I, COLORS, PAGE_ICONS, svg, html, parse, has, plain, names, lib };
});
