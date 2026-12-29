FROM node:24.22.2-bookworm-slim

WORKDIR /app
COPY gateway/package.json ./package.json
COPY gateway/server.js ./server.js
RUN mkdir -p /data && chown node:node /data

ENV NODE_ENV=production
ENV BEDROCK_GATEWAY_DATA=/data
ENV BEDROCK_GATEWAY_HOST=0.0.0.0
ENV PORT=3000
EXPOSE 3000
VOLUME ["/data"]
USER node
CMD ["node", "server.js"]
