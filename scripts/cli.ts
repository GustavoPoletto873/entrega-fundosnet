/**
 * Linha de comando da ferramenta de entrega de relatórios CVM.
 *
 *   npm run cli -- config
 *   npm run cli -- arquivos  <ADM> [--pasta DIR]
 *   npm run cli -- conferir  [ADM]                 (CVM × Monday: administrador/gestor na CVM e Cliente no quadro interno)
 *   npm run cli -- cobertura [ADM] [--copiar]      (Monday × pasta: fundos do quadro interno sem relatório; --copiar traz os achados)
 *   (fundosnet/pacote/email: fundo divergente fica de fora; --liberar CNPJ[,CNPJ] publica esses mesmo assim)
 *   npm run cli -- fundosnet <ADM> [--enviar] [--monday] [--limite N] [--filtro TXT] [--pasta DIR] [--visivel] [--organizar]
 *                 (--monday: depois do envio, anexa no board EXT os publicados que faltam)
 *                 (--organizar sem --enviar: não envia; salva protocolo e move p/ Publicados o que já foi entregue)
 *   npm run cli -- protocolo <ADM> <CNPJ> [--destino DIR]
 *   npm run cli -- monday    <ADM> [--enviar] [--zip] [--limite N] [--filtro TXT] [--pasta DIR]
 *   npm run cli -- interno   <ADM> [--enviar] [--limite N] [--filtro TXT]   (protocolos por fundo no quadro interno)
 *   npm run cli -- pacote    <ADM> [--enviar]                             (zips padronizados no board EXT)
 *   npm run cli -- email     <ADM> [--rascunho | --exibir | --enviar] [--para EMAIL] [--pasta DIR]
 *   npm run cli -- email-teste                     (confere login SMTP do remetente, não envia)
 *   npm run cli -- zip       <ADM> [--max-arquivos N] [--max-mb N] [--destino DIR]
 *
 * Sem --enviar tudo roda em SIMULAÇÃO (nada é entregue). Envios reais pedem confirmação
 * digitando ENVIAR (ou --confirmo em execução não interativa).
 */
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline/promises"
import { administradora, carregarConfig, grupoMonday, pastasMonday, resolverPasta } from "../lib/config"
import { iniciarJob, type Job } from "../lib/jobs"
import { listarPdfs } from "../lib/arquivos"
import { arquivosDaAdministradora, executarFundosNet, nomeProtocolo } from "../lib/fundosnet/pipeline"
import { FundosNetClient, formatarCnpj, soDigitos } from "../lib/fundosnet/client"
import { executarMonday } from "../lib/monday"
import { executarPacote, resumoPacote } from "../lib/pacote"
import { clientesInternoAgora, executarInterno } from "../lib/interno"
import { executarEmail, verificarSmtp, type ModoEmail } from "../lib/email"
import { criarZip, dividirEmLotes } from "../lib/zip"
import { loadSecrets } from "../lib/secrets"
import { conferirAdministradora } from "../lib/conferencia"
import { cadastroCvm } from "../lib/cvm"
import { coberturaDe, copiarAchados } from "../lib/cobertura"

type Args = { _: string[]; flags: Record<string, string | boolean> }

function parse(argv: string[]): Args {
  const a: Args = { _: [], flags: {} }
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]
    if (t.startsWith("--")) {
      const k = t.slice(2)
      const prox = argv[i + 1]
      if (prox !== undefined && !prox.startsWith("--") && ["limite", "filtro", "pasta", "destino", "max-arquivos", "max-mb", "para", "liberar"].includes(k)) {
        a.flags[k] = prox
        i++
      } else a.flags[k] = true
    } else a._.push(t)
  }
  return a
}

async function confirmar(oque: string, flags: Args["flags"]) {
  if (flags.confirmo) return
  if (!process.stdin.isTTY) throw new Error(`Envio real (${oque}) exige --confirmo quando não há terminal interativo`)
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const r = await rl.question(`\n⚠  ${oque}\n   Digite ENVIAR para confirmar: `)
  rl.close()
  if (r.trim() !== "ENVIAR") throw new Error("Cancelado pelo usuário")
}

function resumoFinal(job: Job) {
  const r = job.resumo()
  console.log(`\n── ${r.status.toUpperCase()} — ${r.processados}/${r.total} processados`)
  for (const [k, v] of Object.entries(r.contagem)) console.log(`   ${k.padEnd(22)} ${v}`)
  console.log(`   relatório: ${path.join(job.dir, "resultado.csv")}`)
  if (r.erro) console.log(`   erro: ${r.erro}`)
}

async function main() {
  const { _: pos, flags } = parse(process.argv.slice(2))
  const [cmd, admId, ...resto] = pos
  const cfg = carregarConfig()
  const num = (k: string) => (flags[k] !== undefined ? Number(flags[k]) : undefined)
  const pastas = typeof flags.pasta === "string" ? [flags.pasta] : undefined
  // --liberar CNPJ[,CNPJ]: publica mesmo com divergência CVM × Monday (só esses fundos)
  const liberar = typeof flags.liberar === "string" ? flags.liberar.split(",") : undefined

  switch (cmd) {
    case "config": {
      const sec = loadSecrets()
      console.log(`Trimestre ${cfg.trimestre.rotulo} — ref ${cfg.trimestre.dataReferencia}\nBase: ${cfg.trimestre.pastaBase}\n`)
      for (const a of cfg.administradoras) {
        const cred = a.contaFundosnet ? (sec.fundosnet[a.contaFundosnet] ? "credencial ok" : "SEM CREDENCIAL") : ""
        console.log(`${a.id.padEnd(9)} ${a.canais.join(" + ").padEnd(20)} ${cred}`)
        const linha = (rotulo: string, o: string) => {
          const p = resolverPasta(cfg, o)
          const ex = fs.existsSync(p)
          console.log(`   ${rotulo.padEnd(11)} ${ex ? String(listarPdfs(p).length).padStart(4) + " PDFs" : "   (não existe)"}  ${o}`)
        }
        for (const o of a.pastas.origem) linha("a enviar", o)
        if (a.pastas.publicados) linha("publicados", a.pastas.publicados)
        if (a.pastas.protocolos) linha("protocolos", a.pastas.protocolos)
        if (a.monday) console.log(`   monday      board ${a.monday.boardId}, grupo "${grupoMonday(cfg, a)}", PDFs de: ${pastasMonday(cfg, a).join(" | ")}`)
      }
      console.log(`\nMonday token ${sec.raw.MONDAY_TOKEN ? "ok" : "AUSENTE"} — e-mail de ${cfg.email.remetente} (${cfg.email.transporte}, senha ${sec.raw.SMTP_PASS ? "ok" : "ausente"})`)
      return
    }

    case "arquivos": {
      const adm = administradora(cfg, admId)
      const arqs = arquivosDaAdministradora(cfg, adm, pastas)
      for (const a of arqs) console.log(`${(a.cnpj ? formatarCnpj(a.cnpj) : "SEM CNPJ").padEnd(19)} ${a.grupo.padEnd(18)} ${a.fundo}`)
      const sem = arqs.filter((a) => !a.cnpj).length
      console.log(`\n${arqs.length} PDF(s), ${sem} sem CNPJ no nome`)
      return
    }

    case "conferir": {
      // só leitura: baixa o cadastro da CVM, lê o quadro interno e lista o que não pode ser publicado
      const alvos = admId ? [administradora(cfg, admId)] : cfg.administradoras.filter((a) => a.cvm || a.clienteInterno)
      let total = 0
      // CVM e quadro interno lidos uma vez só para todas
      const [cadastro, clientes] = await Promise.all([cadastroCvm(), clientesInternoAgora(cfg)])
      for (const adm of alvos) {
        const f = { cadastro, clientes: adm.clienteInterno ? clientes : null }
        const r = conferirAdministradora(cfg, adm, f)
        total += r.divergentes.length
        const regra = adm.cvm ? `${adm.cvm.papel} ${adm.cvm.cnpjs.map(formatarCnpj).join("/")}` : "sem regra na CVM"
        console.log(`\n${adm.id.padEnd(9)} ${r.conferidos} fundo(s) conferido(s) — ${regra}${adm.clienteInterno ? ` · Cliente "${adm.clienteInterno}"` : ""}`)
        for (const d of r.divergentes)
          console.log(
            `   ✗ ${formatarCnpj(d.cnpj)}  ${d.fundo}  [${d.pasta}]\n       ${d.motivos.join("\n       ")}${d.avisos.length ? `\n       ⚠ ${d.avisos.join(" · ")}` : ""}` +
              (d.destino ? `\n       → pasta certa: ${d.destino.caminho}${d.destino.aviso ? `  (⚠ ${d.destino.aviso})` : ""}` : "")
          )
        for (const d of r.avisos) console.log(`   ⚠ ${formatarCnpj(d.cnpj)}  ${d.fundo}  [${d.pasta}] — ${d.avisos.join(" · ")}`)
        if (!r.divergentes.length && !r.avisos.length) console.log("   tudo confere")
      }
      console.log(`\n${total} divergência(s) — esses fundos não são publicados até alguém resolver (ou liberar na execução)`)
      return
    }

    case "cobertura": {
      // Monday × pasta: fundos do quadro interno sem relatório onde o app lê; --copiar copia os achados (nunca sobrescreve)
      const alvos = admId ? [administradora(cfg, admId)] : cfg.administradoras.filter((a) => a.clienteInterno)
      await Promise.all([cadastroCvm(), clientesInternoAgora(cfg)])
      for (const adm of alvos) {
        const c = coberturaDe(cfg, adm)
        if (!c) continue
        console.log(`\n${adm.id.padEnd(9)} ${c.comRelatorio} de ${c.itens} fundo(s) do Monday com relatório`)
        const rotulo = { publicados: "→ Publicados (já entregue)", envio: "→ pasta de envio (não entregue)", relatorios: "→ pasta de relatórios" }
        for (const f of c.faltando)
          console.log(
            f.situacao === "achado"
              ? `   ↪ ${formatarCnpj(f.cnpj)}  ${f.nome}\n       ${f.origem}  ${rotulo[f.para!]}`
              : f.situacao === "outro"
                ? `   · ${formatarCnpj(f.cnpj)}  ${f.nome} — não é do cliente na CVM (${f.motivo})`
                : `   ✗ ${formatarCnpj(f.cnpj)}  ${f.nome} — sem relatório`
          )
        if (flags.copiar && c.faltando.some((f) => f.situacao === "achado")) {
          const r = copiarAchados(cfg, adm)
          console.log(`   copiados: ${r.copiados}${r.jaExistiam.length ? ` · já estavam no destino: ${r.jaExistiam.length}` : ""}`)
        }
      }
      return
    }

    case "fundosnet": {
      const adm = administradora(cfg, admId)
      // --organizar sozinho: não envia; só protocolo + mover para Publicados o que já foi entregue
      const modo = flags.enviar ? "enviar" : flags.organizar ? "organizar" : "simular"
      if (modo === "enviar") {
        const n = arquivosDaAdministradora(cfg, adm, pastas).length
        await confirmar(`Vai ENVIAR à CVM/B3 até ${num("limite") ?? n} documento(s) de ${adm.nome} (ref ${cfg.trimestre.dataReferencia}).`, flags)
      }
      const { pronto } = iniciarJob(
        "fundosnet",
        adm.id,
        modo,
        (job) =>
          executarFundosNet(
            cfg,
            adm,
            { modo, limite: num("limite"), filtro: flags.filtro as string, pastas, visivel: !!flags.visivel, organizarJaEnviados: modo === "enviar" && !!flags.organizar, liberar },
            job
          ),
        { eco: true }
      )
      const job = await pronto
      resumoFinal(job)
      if (modo === "enviar" && flags.monday && adm.canais.includes("monday") && !job.cancelado) {
        console.log(`\n── anexando no Monday os publicados que faltam`)
        const seguinte = iniciarJob("monday", adm.id, "enviar-fundo", (j) => executarMonday(cfg, adm, { modo: "enviar", formato: "fundo" }, j), { eco: true })
        resumoFinal(await seguinte.pronto)
      }
      return
    }

    case "protocolo": {
      const adm = administradora(cfg, admId)
      const cnpj = soDigitos(resto[0] ?? "")
      if (cnpj.length !== 14) throw new Error("informe o CNPJ: protocolo <ADM> <CNPJ>")
      const fn = await FundosNetClient.launch({ channel: cfg.fundosnet.navegador })
      try {
        await fn.login(loadSecrets().fundosnet[adm.contaFundosnet!])
        const e = await fn.buscarEntrega(cnpj, new RegExp(cfg.fundosnet.tipo, "i"), cfg.trimestre.dataReferencia)
        if (!e) throw new Error(`Nenhuma entrega de ${cfg.trimestre.dataReferencia} para ${formatarCnpj(cnpj)}`)
        const dir = typeof flags.destino === "string" ? flags.destino : resolverPasta(cfg, adm.pastas.protocolos!)
        const destino = await fn.salvarProtocolo(e.idDocumento, path.join(dir, nomeProtocolo(cfg, adm, { cnpj })))
        console.log(`${e.denominacaoSocial} — entregue ${e.dataEntrega} v${e.versaoDocumento}\nprotocolo: ${destino}`)
      } finally {
        await fn.close()
      }
      return
    }

    case "monday": {
      const adm = administradora(cfg, admId)
      const modo = flags.enviar ? "enviar" : "simular"
      const formato = flags.zip ? "zip" : "fundo"
      if (modo === "enviar") await confirmar(`Vai ANEXAR no Monday (board ${adm.monday?.boardId}, grupo "${grupoMonday(cfg, adm)}") os PDFs de ${adm.nome}.`, flags)
      const { pronto } = iniciarJob(
        "monday",
        adm.id,
        `${modo}-${formato}`,
        (job) => executarMonday(cfg, adm, { modo, formato, limite: num("limite"), filtro: flags.filtro as string, pastas }, job),
        { eco: true }
      )
      resumoFinal(await pronto)
      return
    }

    case "email": {
      const adm = administradora(cfg, admId)
      const modo: ModoEmail = flags.enviar ? "enviar" : flags.exibir ? "exibir" : flags.rascunho ? "rascunho" : "simular"
      const para = typeof flags.para === "string" ? flags.para.split(/[;,]/).map((s) => s.trim()).filter(Boolean) : undefined
      if (modo === "enviar")
        await confirmar(`Vai ENVIAR e-mail(s) de ${adm.nome}, de ${cfg.email.remetente}, para ${(para ?? adm.email?.para ?? []).join(", ") || "(ninguém)"}.`, flags)
      const { pronto } = iniciarJob(
        "email",
        adm.id,
        modo,
        (job) => executarEmail(cfg, adm, { modo, limite: num("limite"), filtro: flags.filtro as string, pastas, para, liberar }, job),
        { eco: true }
      )
      resumoFinal(await pronto)
      return
    }

    case "pacote": {
      const adm = administradora(cfg, admId)
      const modo = flags.enviar ? "enviar" : "simular"
      if (modo === "enviar") {
        const r = resumoPacote(cfg, adm)
        if (!r.liberado) throw new Error(`Pacote bloqueado: ${r.bloqueios.join("; ")}`)
        await confirmar(`Vai gerar os zips de ${adm.nome} e anexá-los no board EXT (substitui o zip anterior).`, flags)
      }
      const { pronto } = iniciarJob("pacote", adm.id, modo, (job) => executarPacote(cfg, adm, { modo, liberar }, job), { eco: true })
      resumoFinal(await pronto)
      return
    }

    case "interno": {
      const adm = administradora(cfg, admId)
      const modo = flags.enviar ? "enviar" : "simular"
      if (modo === "enviar") await confirmar(`Vai anexar os protocolos de ${adm.nome} no quadro interno (Lastro 2026).`, flags)
      const { pronto } = iniciarJob("interno", adm.id, modo, (job) => executarInterno(cfg, adm, { modo, limite: num("limite"), filtro: flags.filtro as string }, job), {
        eco: true,
      })
      resumoFinal(await pronto)
      return
    }

    case "email-teste": {
      // confere login SMTP do remetente sem enviar nada
      console.log(await verificarSmtp(cfg))
      return
    }

    case "zip": {
      const adm = administradora(cfg, admId)
      const arqs = arquivosDaAdministradora(cfg, adm, pastas)
      const lotes = dividirEmLotes(arqs, { maxArquivos: num("max-arquivos") ?? 50, maxBytes: num("max-mb") ? num("max-mb")! * 1024 * 1024 : undefined })
      const destino = typeof flags.destino === "string" ? flags.destino : path.join(process.cwd(), "data", "zips", adm.id)
      for (let i = 0; i < lotes.length; i++) {
        const nome = `Parte ${i + 1}`
        const z = await criarZip(lotes[i].map((a) => a.arquivo), path.join(destino, `${nome}.zip`), nome)
        console.log(`${z.caminho}  ${lotes[i].length} PDFs  ${(z.bytes / 1024 / 1024).toFixed(1)} MB`)
      }
      return
    }

    default:
      console.log(fs.readFileSync(__filename, "utf8").split("*/")[0].replace(/^\/\*\*?/, "").replace(/^ \* ?/gm, ""))
  }
}

main().catch((e) => {
  console.error(`\nERRO: ${e instanceof Error ? e.message : e}`)
  process.exit(1)
})
