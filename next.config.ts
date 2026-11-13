import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // Ferramenta de operação: todo dado é ao vivo (pastas do Drive, execuções em andamento).
  // Sem cacheComponents, rotas GET são sempre dinâmicas — nada de status "congelado" no build.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // playwright/playwright-core já são externos por padrão
  serverExternalPackages: ["archiver", "nodemailer", "@sparticuz/chromium"],
  // App publicado: a rota do Fundos.NET roda o Chromium no servidor. O rastreamento automático não pega o
  // binário do @sparticuz/chromium nem arquivos que o playwright-core lê em tempo de execução (browsers.json).
  outputFileTracingIncludes: {
    "/api/nuvem/fundosnet": ["./node_modules/@sparticuz/chromium/**/*", "./node_modules/playwright-core/**/*"],
    "/api/diagnostico": ["./node_modules/@sparticuz/chromium/**/*", "./node_modules/playwright-core/**/*"],
  },
}

export default nextConfig
