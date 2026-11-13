import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // Ferramenta local de operação: todo dado é ao vivo (pastas do Drive, execuções em andamento).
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
  serverExternalPackages: ["archiver", "nodemailer"],
}

export default nextConfig
