import fs from "node:fs"
import path from "node:path"
import archiver from "archiver"

/** Cria um .zip com os arquivos dentro de uma pasta raiz (igual aos zips "Parte1/..." do Monday). */
export async function criarZip(arquivos: string[], destino: string, pastaRaiz?: string): Promise<{ caminho: string; bytes: number }> {
  fs.mkdirSync(path.dirname(destino), { recursive: true })
  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(destino)
    const zip = archiver("zip", { zlib: { level: 6 } })
    out.on("close", () => resolve())
    out.on("error", reject)
    zip.on("error", reject)
    zip.on("warning", (e) => (e.code === "ENOENT" ? undefined : reject(e)))
    zip.pipe(out)
    for (const a of arquivos) zip.file(a, { name: path.posix.join(pastaRaiz ?? "", path.basename(a)) })
    void zip.finalize()
  })
  return { caminho: destino, bytes: fs.statSync(destino).size }
}

/** Cria um .zip escolhendo o caminho de cada arquivo dentro do zip (ex.: "Protocolos/<nome padrão>.pdf"). */
export async function criarZipComNomes(entradas: { origem: string; nomeNoZip: string }[], destino: string): Promise<{ caminho: string; bytes: number }> {
  fs.mkdirSync(path.dirname(destino), { recursive: true })
  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(destino)
    const zip = archiver("zip", { zlib: { level: 6 } })
    out.on("close", () => resolve())
    out.on("error", reject)
    zip.on("error", reject)
    zip.on("warning", (e) => (e.code === "ENOENT" ? undefined : reject(e)))
    zip.pipe(out)
    for (const e of entradas) zip.file(e.origem, { name: e.nomeNoZip })
    void zip.finalize()
  })
  return { caminho: destino, bytes: fs.statSync(destino).size }
}

/**
 * Divide em lotes respeitando nº máximo de arquivos e/ou tamanho total (bytes).
 * PDFs comprimem pouco, então o tamanho somado é uma boa estimativa do zip.
 */
export function dividirEmLotes<T extends { tamanho: number }>(itens: T[], lim: { maxArquivos?: number; maxBytes?: number }): T[][] {
  const lotes: T[][] = []
  let atual: T[] = []
  let bytes = 0
  for (const it of itens) {
    const estoura = (lim.maxArquivos && atual.length >= lim.maxArquivos) || (lim.maxBytes && bytes + it.tamanho > lim.maxBytes)
    if (atual.length && estoura) {
      lotes.push(atual)
      atual = []
      bytes = 0
    }
    atual.push(it)
    bytes += it.tamanho
  }
  if (atual.length) lotes.push(atual)
  return lotes
}
