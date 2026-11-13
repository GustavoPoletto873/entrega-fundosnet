/**
 * Ferramenta de desenvolvimento: abre o Fundos.NET, faz screenshot e despeja a
 * estrutura de formulários/links da página para mapear seletores.
 * NÃO envia documentos.
 *
 *   npx tsx scripts/dev/explore.ts <outDir> [conta] [url-pós-login]
 */
import fs from "node:fs"
import path from "node:path"
import { chromium, type Page } from "playwright"
import { loadSecrets } from "../../lib/secrets"

const BASE = "https://fnet.bmfbovespa.com.br/fnet"

const DUMP_JS = `(() => {
  function pick(el) {
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || undefined,
      name: el.name || undefined,
      type: el.type || undefined,
      cls: typeof el.className === "string" && el.className ? el.className.slice(0, 60) : undefined,
      text: (el.textContent || el.value || el.placeholder || "").trim().replace(/\\s+/g, " ").slice(0, 80) || undefined,
      href: el.getAttribute && el.getAttribute("href") || undefined,
      visible: !!el.offsetParent,
    }
  }
  return {
    url: location.href,
    title: document.title,
    fields: Array.from(document.querySelectorAll("input,select,textarea,button")).map(pick),
    links: Array.from(document.querySelectorAll("a")).map(pick).filter(function (l) { return l.text || l.href }),
    frames: Array.from(document.querySelectorAll("iframe,frame")).map(function (f) { return f.src }),
  }
})()`

async function dump(page: Page, outDir: string, name: string) {
  await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true })
  fs.writeFileSync(path.join(outDir, `${name}.html`), await page.content())
  // passado como string: o tsx/esbuild injeta helpers (__name) que não existem no navegador
  const info = (await page.evaluate(DUMP_JS)) as { url: string; fields: unknown[]; links: unknown[] }
  fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(info, null, 2))
  console.log(`[${name}] ${info.url} — ${info.fields.length} campos, ${info.links.length} links`)
}

async function main() {
  const [outDir, conta, after] = process.argv.slice(2)
  if (!outDir) throw new Error("uso: explore.ts <outDir> [conta] [url]")
  fs.mkdirSync(outDir, { recursive: true })
  const browser = await chromium.launch({ channel: "msedge", headless: true })
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await page.goto(`${BASE}/acesso/paginaInicial`, { waitUntil: "networkidle" })
    await dump(page, outDir, "01-inicial")
    if (conta) {
      const cred = loadSecrets().fundosnet[conta]
      if (!cred) throw new Error(`conta desconhecida: ${conta}`)
      await page.locator("#usuario").pressSequentially(cred.user, { delay: 30 })
      await page.locator("#senha").fill(cred.pass)
      await page.locator("#logar").click()
      await page.waitForLoadState("networkidle")
      await page.waitForTimeout(2500)
      await dump(page, outDir, "02-pos-login")
      if (after) {
        await page.goto(after.startsWith("http") ? after : `${BASE}/${after}`, { waitUntil: "networkidle" })
        await page.waitForTimeout(1500)
        await dump(page, outDir, "03-destino")
      }
    }
  } finally {
    await browser.close()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
