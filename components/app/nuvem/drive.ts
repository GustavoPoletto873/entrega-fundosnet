"use client"

/*
 * Acesso ao Drive pelo navegador (File System Access API — Chrome/Edge), no app publicado.
 * Quem usa escolhe uma vez a pasta do trimestre (ex.: G:\Drives compartilhados\...\3T2026); o navegador guarda
 * a autorização e, a cada sessão, só pede para confirmar. Caminhos são relativos a essa pasta, com "/".
 */
import type { PastaParaVarrer, Retrato } from "@/lib/nuvem/comum"

type Permissao = "granted" | "denied" | "prompt"

type Entrada = { kind: "file" | "directory"; name: string }
interface Pasta extends Entrada {
  kind: "directory"
  values(): AsyncIterable<Entrada & (Pasta | Arquivo)>
  getDirectoryHandle(nome: string, o?: { create?: boolean }): Promise<Pasta>
  getFileHandle(nome: string, o?: { create?: boolean }): Promise<Arquivo>
  removeEntry(nome: string): Promise<void>
  queryPermission(o: { mode: "read" | "readwrite" }): Promise<Permissao>
  requestPermission(o: { mode: "read" | "readwrite" }): Promise<Permissao>
}
interface Arquivo extends Entrada {
  kind: "file"
  getFile(): Promise<File>
  createWritable(): Promise<{ write(d: Blob | BufferSource): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>
}

declare global {
  interface Window {
    showDirectoryPicker?: (o?: { id?: string; mode?: "read" | "readwrite"; startIn?: string }) => Promise<Pasta>
  }
}

export function driveSuportado() {
  return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function"
}

/* ── autorização guardada (IndexedDB) ── */

const BANCO = "entrega-cvm"
const LOJA = "pastas"
const CHAVE = "trimestre"

function banco(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(BANCO, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(LOJA)
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}

async function guardar(p: Pasta | null) {
  const db = await banco()
  await new Promise<void>((res, rej) => {
    const t = db.transaction(LOJA, "readwrite")
    if (p) t.objectStore(LOJA).put(p, CHAVE)
    else t.objectStore(LOJA).delete(CHAVE)
    t.oncomplete = () => res()
    t.onerror = () => rej(t.error)
  })
}

async function lerGuardada(): Promise<Pasta | null> {
  try {
    const db = await banco()
    return await new Promise((res, rej) => {
      const r = db.transaction(LOJA).objectStore(LOJA).get(CHAVE)
      r.onsuccess = () => res((r.result as Pasta) ?? null)
      r.onerror = () => rej(r.error)
    })
  } catch {
    return null
  }
}

const igual = (a: string, b: string) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase()

/* ── estado da conexão (para a interface) ── */

export type EstadoDrive =
  | { tipo: "sem-suporte" }
  | { tipo: "desconectado" }
  | { tipo: "autorizar"; nome: string }
  | { tipo: "conectado"; nome: string }

let atual: Drive | null = null
let guardada: Pasta | null = null
const ouvintes = new Set<() => void>()
let estado: EstadoDrive = { tipo: "desconectado" }

function definir(e: EstadoDrive) {
  estado = e
  ouvintes.forEach((f) => f())
}

export function ouvirDrive(f: () => void) {
  ouvintes.add(f)
  return () => void ouvintes.delete(f)
}
export const estadoDrive = () => estado

/** Na abertura da página: recupera a pasta guardada (sem pedir nada ao usuário). */
export async function iniciarDrive() {
  if (!driveSuportado()) return definir({ tipo: "sem-suporte" })
  guardada = await lerGuardada()
  if (!guardada) return definir({ tipo: "desconectado" })
  const p = await guardada.queryPermission({ mode: "readwrite" }).catch(() => "prompt" as Permissao)
  if (p === "granted") {
    atual = new Drive(guardada)
    definir({ tipo: "conectado", nome: guardada.name })
  } else definir({ tipo: "autorizar", nome: guardada.name })
}

/** Escolher a pasta do trimestre (precisa de um clique). Aceita também a pasta de cima, se ela contiver a do trimestre. */
export async function escolherPasta(raizEsperada: string) {
  const p = await window.showDirectoryPicker!({ id: "entrega-cvm-trimestre", mode: "readwrite" })
  let alvo = p
  if (!igual(p.name, raizEsperada)) {
    let achou: Pasta | null = null
    for await (const e of p.values()) if (e.kind === "directory" && igual(e.name, raizEsperada)) achou = e as Pasta
    if (!achou) throw new Error(`Escolha a pasta "${raizEsperada}" do trimestre (foi escolhida "${p.name}").`)
    alvo = achou
  }
  await guardar(alvo)
  guardada = alvo
  atual = new Drive(alvo)
  definir({ tipo: "conectado", nome: alvo.name })
}

/** Confirmar o acesso à pasta guardada (o navegador pede a cada sessão; precisa de um clique). */
export async function autorizarDrive(): Promise<boolean> {
  if (!guardada) return false
  const p = await guardada.requestPermission({ mode: "readwrite" })
  if (p !== "granted") return false
  atual = new Drive(guardada)
  definir({ tipo: "conectado", nome: guardada.name })
  return true
}

export async function esquecerDrive() {
  await guardar(null)
  guardada = null
  atual = null
  definir({ tipo: "desconectado" })
}

export function driveAtual(): Drive {
  if (!atual) throw new Error("Conecte a pasta do trimestre no painel antes de executar.")
  return atual
}

/* ── operações ── */

const partes = (rel: string) => rel.split("/").filter(Boolean)

export class Drive {
  constructor(readonly raiz: Pasta) {}

  /** Pasta pelo caminho relativo; null se não existir (ou cria, com `criar`). */
  async pasta(rel: string, criar = false): Promise<Pasta | null> {
    let p = this.raiz
    for (const nome of partes(rel)) {
      try {
        p = await p.getDirectoryHandle(nome, { create: criar })
      } catch (e) {
        if (criar) throw e
        // nomes com acento podem vir em outra normalização Unicode: procura comparando
        let achou: Pasta | null = null
        for await (const x of p.values()) if (x.kind === "directory" && igual(x.name, nome)) achou = x as Pasta
        if (!achou) return null
        p = achou
      }
    }
    return p
  }

  private async arquivo(rel: string): Promise<Arquivo> {
    const ps = partes(rel)
    const nome = ps.pop()!
    const dir = await this.pasta(ps.join("/"))
    if (!dir) throw new Error(`Pasta não encontrada: ${ps.join("/")}`)
    try {
      return await dir.getFileHandle(nome)
    } catch {
      for await (const x of dir.values()) if (x.kind === "file" && igual(x.name, nome)) return x as Arquivo
      throw new Error(`Arquivo não encontrado: ${rel}`)
    }
  }

  /** Retrato das pastas pedidas pelo servidor (só nomes). */
  async varrer(pastas: PastaParaVarrer[], raiz: string): Promise<Retrato> {
    const r: Retrato = { raiz, pastas: {}, geradoEm: new Date().toISOString() }
    const ler = async (rel: string, recursivo: boolean): Promise<void> => {
      if (r.pastas[rel]) return
      const p = await this.pasta(rel)
      if (!p) return
      const arquivos: string[] = []
      const subpastas: string[] = []
      for await (const e of p.values()) (e.kind === "directory" ? subpastas : arquivos).push(e.name)
      r.pastas[rel] = { arquivos, subpastas }
      if (recursivo) await Promise.all(subpastas.map((s) => ler(rel ? `${rel}/${s}` : s, true)))
    }
    // em paralelo, mas sem afogar o Drive
    const fila = [...pastas]
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let p = fila.shift(); p; p = fila.shift()) await ler(p.rel, p.recursivo)
      })
    )
    return r
  }

  async ler(rel: string): Promise<File> {
    return (await this.arquivo(rel)).getFile()
  }

  async listarArquivos(relPasta: string): Promise<string[]> {
    const p = await this.pasta(relPasta)
    if (!p) return []
    const nomes: string[] = []
    for await (const e of p.values()) if (e.kind === "file") nomes.push(e.name)
    return nomes
  }

  /** Grava um arquivo. Sem `sobrescrever`, acrescenta " (2)", " (3)"... se o nome existir. Devolve o nome usado. */
  async gravar(relPasta: string, nome: string, dados: Blob | Uint8Array, o: { sobrescrever?: boolean } = {}): Promise<string> {
    const dir = (await this.pasta(relPasta, true))!
    let final = nome
    if (!o.sobrescrever) {
      const existentes = new Set((await this.listarArquivos(relPasta)).map((n) => n.normalize("NFC").toLowerCase()))
      const ext = nome.match(/\.[^.]+$/)?.[0] ?? ""
      const base = nome.slice(0, nome.length - ext.length)
      for (let i = 2; existentes.has(final.normalize("NFC").toLowerCase()); i++) final = `${base} (${i})${ext}`
    }
    const h = await dir.getFileHandle(final, { create: true })
    const w = await h.createWritable()
    try {
      await w.write(dados instanceof Uint8Array ? new Blob([new Uint8Array(dados)]) : dados)
      await w.close()
    } catch (e) {
      await w.abort().catch(() => {})
      throw e
    }
    return final
  }

  async remover(relPasta: string, nome: string) {
    const dir = await this.pasta(relPasta)
    if (dir) await dir.removeEntry(nome)
  }

  /**
   * Move um arquivo para outra pasta (copia e apaga o original). `seExistir`: "renomear" cria " (2)";
   * "manter" não move e devolve null.
   */
  async mover(rel: string, relPastaDestino: string, seExistir: "renomear" | "manter" = "renomear"): Promise<string | null> {
    const ps = partes(rel)
    const nome = ps.pop()!
    if (seExistir === "manter" && (await this.listarArquivos(relPastaDestino)).some((n) => igual(n, nome))) return null
    const arq = await this.ler(rel)
    const final = await this.gravar(relPastaDestino, nome, arq)
    await this.remover(ps.join("/"), arq.name)
    return `${relPastaDestino}/${final}`
  }
}
