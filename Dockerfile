FROM node:24-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
WORKDIR /app
ENV NODE_ENV=production ROOST_HOST=0.0.0.0 PORT=8080 ROOST_DATA_DIR=/data
RUN mkdir /data && chown node:node /data
COPY package.json LICENSE NOTICE ./
COPY roost/ ./roost/
COPY scripts/backup.js ./scripts/
USER node
EXPOSE 8080
CMD ["node", "roost/server.js"]
