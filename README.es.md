# Kerno (español)

Espacio de trabajo autoalojado al estilo de Notion: documentos por bloques, bases de datos relacionales con varias vistas, wikis, comentarios, historial de versiones y colaboración en tiempo real. Todo se guarda en tu propia base de datos PostgreSQL, así que cualquier dispositivo ve el mismo espacio.

La documentación completa está en inglés: [README.md](README.md).

![Editor de bloques de Kerno con columnas, avisos, tablas y tareas](docs/screenshots/editor.png)

| | |
|---|---|
| ![Vista de tablero de una base de datos agrupada por estado](docs/screenshots/database-board.png) | ![Vista de calendario de una base de datos](docs/screenshots/database-calendar.png) |
| ![Vista de tabla de una base de datos](docs/screenshots/database-table.png) | ![Diseño móvil](docs/screenshots/mobile.png) |

## Características

- Editor de bloques: texto, títulos, tareas, desplegables, avisos, código con resaltado, fórmulas (KaTeX), tablas, columnas, imágenes y archivos, incrustaciones (YouTube, Figma, Google Maps/Docs...), menú `/`, arrastrar y soltar, atajos Markdown y más de 30 fuentes propias.
- Bases de datos relacionales: relación, rollup, fórmula, estado, persona, archivos, ID único... Vistas de tabla, tablero, lista, galería, calendario, cronograma, gráfico y formulario. Plantillas, sprints y automatizaciones (propiedad, aviso, webhook).
- Espacios de trabajo y de equipo con roles, permisos por página, favoritos y papelera.
- Tiempo real (WebSockets), comentarios, notificaciones, recordatorios e historial de versiones.
- Importa de Notion (ZIP/HTML y API), Markdown, CSV y HTML; exporta a Markdown, HTML, CSV o PDF.
- Sitios publicados (con dominio propio opcional), calendario ICS por usuario, correo IMAP/SMTP opcional e IA opcional (Claude u Ollama).
- API REST con tokens personales y PWA instalable.

## Instalación rápida (Docker)

```bash
git clone https://github.com/Raulman08/kerno-self-hosted-workspace.git
cd kerno-self-hosted-workspace
cp .env.example .env     # pon al menos PGPASSWORD y SESSION_SECRET (openssl rand -hex 32)
docker compose up -d --build
```

Abre <http://127.0.0.1:8095> y crea la primera cuenta: **el primer usuario que se registra es el propietario**. Después el registro queda cerrado salvo `ALLOW_SIGNUP=true`.

Por defecto solo escucha en `127.0.0.1`. Variables principales: `KERNO_BIND`, `APP_PORT`, `PUBLIC_URL`, `KERNO_TZ` (ver `.env.example`). Para nombres de contenedor, redes o volúmenes propios usa un `docker-compose.override.yml` (lo ignora git).

Sin Docker: Node.js 22+ y PostgreSQL; ver "Running without Docker" en el README.

## Copias de seguridad

`bash deploy/backup.sh` guarda en `./backups` la base de datos (`pg_dump`) y los archivos subidos, y conserva 14 días (`BACKUP_DIR`, `KEEP_DAYS`). Guarda también tu `SESSION_SECRET`: sin él no se pueden descifrar las contraseñas de correo ni los tokens de Google guardados.

## Seguridad

Cuentas con correo y contraseña (scrypt), cookie de sesión firmada, roles y permisos comprobados en el servidor, protección CSRF y secretos cifrados en la base de datos. No hay límite de intentos de inicio de sesión: si lo publicas en internet, ponlo detrás de un proxy inverso con HTTPS (`COOKIE_SECURE=true`) o úsalo solo a través de una VPN.

## Licencia

MIT.
