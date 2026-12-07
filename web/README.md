# Frontend

Interface do gerador de mapas hexagonais de biomas (React + TypeScript + Vite).
Visão geral do projeto, API e como rodar o backend: [README da raiz](../README.md).

```
npm install
npm run dev       # http://localhost:5173, backend em http://localhost:8080 (VITE_API_BASE)
npm test          # vitest
npm run lint      # oxlint
npm run build     # tsc -b && vite build
```

Para checar tipos sem build: `npx tsc --noEmit -p tsconfig.app.json`
(sem o `-p`, o `tsconfig.json` raiz não inclui nenhum arquivo).
