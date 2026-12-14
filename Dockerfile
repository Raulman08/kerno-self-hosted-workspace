# Kerno: application image (the database runs in its own postgres container)
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY app/package.json app/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force \
 && find node_modules/@fontsource -type f \( -name '*.woff' -o -name '*.woff2' -o -name '*.css' -o -name '*.scss' \) \
    | grep -vE '/latin-(400|500|600|700)(-italic)?\.css$|/files/[a-z0-9-]+-latin-(400|500|600|700)-(normal|italic)\.woff2$' | xargs rm -f
COPY app/server ./server
COPY app/shared ./shared
COPY app/public ./public
RUN mkdir -p /data/uploads && chown -R node:node /data /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
