FROM node:24-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
WORKDIR /app

FROM base AS checked
COPY package.json ./
COPY roost/ ./roost/
COPY scripts/ ./scripts/
COPY test/ ./test/
USER node
RUN find roost/public roost/cloud/public -name '*.js' -print0 | xargs -0 -n1 node --check
RUN node scripts/check-migrations.js && node --test test/*.test.js

FROM base AS runtime
ENV NODE_ENV=production ROOST_HOST=0.0.0.0 PORT=8080 ROOST_DATA_DIR=/data
RUN mkdir /data && chown node:node /data
COPY package.json LICENSE NOTICE ./
COPY --from=checked /app/roost ./roost/
COPY --from=checked /app/scripts/backup.js /app/scripts/seed-demo.js /app/scripts/cloud.js ./scripts/
USER node
EXPOSE 8080
CMD ["node", "roost/server.js"]
