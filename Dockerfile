FROM node:22-bookworm-slim AS web-build
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM golang:1.25-bookworm AS go-build
WORKDIR /src/server
COPY server/ ./
COPY --from=web-build /src/web/dist ./cmd/server/web
RUN CGO_ENABLED=0 go build -tags embedweb -trimpath -ldflags="-s -w" -o /hexmap ./cmd/server

FROM debian:bookworm-slim
COPY --from=go-build /hexmap /usr/local/bin/hexmap
USER 65532:65532
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/hexmap"]
