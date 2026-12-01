import fs from "node:fs"
import path from "node:path"
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core"
import type { Credencial } from "../secrets"
import { FNET_BASE, SessaoExpirada, acharEntrega, formatarCnpj, lerResposta, paramsBusca, soDigitos, type Entrega } from "./comum"
import { loginRecusado } from "./consulta"

export { FNET_BASE, formatarCnpj, soDigitos, type Entrega }

export type Logger = (msg: string) => void

export type ValidacaoItem = { tipoErro: "ALERTA" | "CAMPO_OBRIGATORIO" | "CONFIRMACAO" | string; mensagem?: string; campo?: string }

export type DocumentoAlvo = {
  /** texto (regex, case-insensitive) da categoria. Ex.: "Informes Peri[oó]dicos" */
  categoria: string
  /** texto (regex) do tipo. Ex.: "^Informe Trimestral$" */
  tipo: string
  /** texto (regex) da espécie, quando o tipo tiver espécies */
  especie?: string
}

export type LaunchOpts = { headless?: boolean; channel?: string; slowMo?: number }

/** PDF a anexar: caminho no disco (app no computador) ou bytes vindos do navegador (app publicado). */
export type Anexo = string | { nome: string; bytes: Buffer }

const MARGEM_PDF = { top: "12mm", bottom: "12mm", left: "10mm", right: "10mm" }

/**
 * No computador usa o Edge/Chrome instalado. No servidor Linux (Vercel) usa o Chromium empacotado
 * (@sparticuz/chromium), carregado só aqui para não pesar nas outras rotas.
 */
async function abrirNavegador(opts: LaunchOpts): Promise<Browser> {
  if (process.platform === "linux") {
    const { default: sparticuz } = await import("@sparticuz/chromium")
    return chromium.launch({ executablePath: await sparticuz.executablePath(), args: sparticuz.args, headless: true })
  }
  return chromium.launch({ channel: opts.channel ?? "msedge", headless: opts.headless ?? true, slowMo: opts.slowMo })
}

/** Erro de negócio: documento já entregue para a mesma data de referência. */
export class JaEnviadoError extends Error {
  constructor(readonly mensagem: string) {
    super(mensagem)
  }
}

export class FundoNaoEncontradoError extends Error {}

/**
 * Automação do Fundos.NET (B3/CVM) — Envio Simples de documento não estruturado.
 *
 * Fluxo da tela /enviodocumentos/abrirEnviarDocumento:
 *   fundo (select2 ajax "buscarFundos") → categoria → tipo → [espécie] → data de referência → anexo → Enviar
 * Os selects dependentes são <select> reais escondidos atrás do select2; escolhemos a opção pelo
 * texto e disparamos "change" via jQuery da própria página, para que o JS do site rode normalmente.
 */
export class FundosNetClient {
  private cred: Credencial | null = null
  readonly headless: boolean

  private constructor(
    readonly browser: Browser,
    readonly context: BrowserContext,
    readonly page: Page,
    private log: Logger,
    headless: boolean
  ) {
    this.headless = headless
  }

  static async launch(opts: LaunchOpts = {}, log: Logger = console.log) {
    const browser = await abrirNavegador(opts)
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    return new FundosNetClient(browser, context, page, log, opts.headless ?? true)
  }

  async close() {
    await this.browser.close().catch(() => {})
  }

  async login(cred: Credencial) {
    const { page } = this
    this.cred = cred
    // senha já recusada na consulta leve: não insiste (a conta é compartilhada e pode ser bloqueada)
    const recusa = loginRecusado(cred)
    if (recusa) throw new Error(`${recusa.erro} — atualize a senha antes de enviar`)
    await page.goto(`${FNET_BASE}/login`, { waitUntil: "domcontentloaded" })
    await page.locator("#usuario").pressSequentially(soDigitos(cred.user), { delay: 25 })
    await page.locator("#senha").fill(cred.pass)
    await Promise.all([page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 30_000 }).catch(() => {}), page.locator("#logar").click()])
    await page.waitForLoadState("networkidle")
    if (page.url().endsWith("/login")) {
      const erro = (await page.locator(".error, .alert, #errors, .alert-box").allInnerTexts().catch(() => [])).join(" ").trim()
      throw new Error(`Falha no login (${cred.user.slice(0, 3)}***): ${erro || "permaneceu na tela de login"}`)
    }
    this.log(`login ok (${cred.user.slice(0, 3)}***)`)
  }

  /** Navega; se a sessão expirou (caiu no /login), loga de novo e repete. */
  private async irPara(caminho: string) {
    await this.page.goto(`${FNET_BASE}/${caminho}`, { waitUntil: "networkidle" })
    if (/\/login\b/.test(new URL(this.page.url()).pathname)) {
      if (!this.cred) throw new Error("Sessão do Fundos.NET expirou e não há credencial para relogar")
      this.log("sessão expirada — fazendo login novamente")
      await this.login(this.cred)
      await this.page.goto(`${FNET_BASE}/${caminho}`, { waitUntil: "networkidle" })
    }
  }

  async abrirEnvioSimples() {
    await this.irPara("enviodocumentos/abrirEnviarDocumento")
    await this.page.locator("#s2id_idFundo").waitFor()
  }

  /**
   * Entregas ativas do fundo (tela "Documentos Enviados"), mais recentes primeiro.
   * Usa o mesmo endpoint da tabela da página; não altera nada.
   */
  async consultarEntregas(cnpj: string, dataReferencia: string): Promise<Entrega[]> {
    if (!this.page.url().includes("/fnet/") || /\/login\b/.test(this.page.url())) await this.irPara("documentosenviados/abrirDocumentosEnviados")
    // janela a partir do mês de referência + limite alto: fundos com muitos documentos não são truncados
    const params = new URLSearchParams(paramsBusca(cnpj, dataReferencia)).toString()
    const txt = (await this.page.evaluate(`(function(){
      var meta = function(n){ var m = document.querySelector("meta[name='" + n + "']"); return m ? m.getAttribute("content") : "" };
      var x = new XMLHttpRequest();
      x.open("POST", "/fnet/documentosenviados/buscarDados", false);
      x.setRequestHeader("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
      x.setRequestHeader("X-Requested-With", "XMLHttpRequest");
      if (meta("_csrf_header")) x.setRequestHeader(meta("_csrf_header"), meta("_csrf"));
      x.send(${JSON.stringify(params)});
      return x.status + "\\n" + x.responseText;
    })()`)) as string
    const [status, ...resto] = txt.split("\n")
    const corpo = resto.join("\n")
    if (status !== "200") throw new Error(`Documentos Enviados respondeu HTTP ${status}`)
    try {
      return lerResposta(cnpj, corpo)
    } catch (e) {
      if (e instanceof SessaoExpirada) throw new Error(`Documentos Enviados devolveu algo que não é JSON (sessão expirada?): ${corpo.slice(0, 120)}`)
      throw e
    }
  }

  /** Procura a entrega do tipo/data de referência (ex.: "Informe Trimestral", "09/2026"). */
  async buscarEntrega(cnpj: string, tipo: RegExp, dataReferencia: string): Promise<Entrega | null> {
    return acharEntrega(await this.consultarEntregas(cnpj, dataReferencia), tipo, dataReferencia)
  }

  /**
   * Protocolo oficial de um documento já entregue, como o site imprime.
   * PDF em headless; no modo visível (debug) o Chromium não gera PDF e devolvemos um PNG.
   */
  async protocolo(idDocumento: number): Promise<{ bytes: Buffer; ext: ".pdf" | ".png" }> {
    const p = await this.context.newPage()
    try {
      await p.goto(`${FNET_BASE}/acesso/visualizarProtocoloDocumento?idDocumento=${idDocumento}`, { waitUntil: "networkidle" })
      const texto = await p.locator("body").innerText()
      if (!/protocolo/i.test(texto)) throw new Error(`Página de protocolo inesperada para o documento ${idDocumento}`)
      await p.addStyleTag({ content: "input[type=button],button{display:none!important}" })
      if (this.headless) return { bytes: await p.pdf({ format: "A4", printBackground: true, margin: MARGEM_PDF }), ext: ".pdf" }
      return { bytes: await p.screenshot({ fullPage: true }), ext: ".png" }
    } finally {
      await p.close()
    }
  }

  /** Gera o protocolo e grava em `destino` (vira .png no modo visível). */
  async salvarProtocolo(idDocumento: number, destino: string) {
    const { bytes, ext } = await this.protocolo(idDocumento)
    destino = destino.replace(/\.pdf$/i, ext)
    fs.mkdirSync(path.dirname(destino), { recursive: true })
    fs.writeFileSync(destino, bytes)
    return destino
  }

  /** Busca o fundo pelo CNPJ no select2 e seleciona. Retorna o texto exibido pelo Fundos.NET. */
  async selecionarFundo(cnpj: string): Promise<string> {
    const { page } = this
    const digits = soDigitos(cnpj)
    for (const termo of [digits, formatarCnpj(digits)]) {
      await page.locator("#s2id_idFundo .select2-choice").click()
      const busca = page.locator("#select2-drop:visible input.select2-input")
      await busca.fill("")
      await busca.pressSequentially(termo, { delay: 15 })
      const resultados = page.locator("#select2-drop:visible li.select2-result-selectable")
      try {
        await resultados.first().waitFor({ timeout: 12_000 })
      } catch {
        await page.keyboard.press("Escape")
        continue
      }
      const textos = await resultados.allInnerTexts()
      const idx = textos.findIndex((t) => soDigitos(t).includes(digits))
      if (idx < 0) {
        this.log(`busca "${termo}" retornou ${textos.length} itens sem o CNPJ: ${textos.slice(0, 3).join(" | ")}`)
        await page.keyboard.press("Escape")
        continue
      }
      await resultados.nth(idx).click()
      await page.locator("#divCategoria").waitFor({ state: "visible", timeout: 20_000 })
      this.log(`fundo: ${textos[idx].trim()}`)
      return textos[idx].trim()
    }
    throw new FundoNaoEncontradoError(`CNPJ ${formatarCnpj(digits)} não aparece no Fundos.NET para esta conta (sem permissão ou CNPJ errado)`)
  }

  /** Lista as opções carregadas num <select> dependente (categoria/tipo/espécie). */
  async opcoes(selectId: string) {
    return this.page.locator(`#${selectId} option`).evaluateAll((els) =>
      els.map((e) => ({ value: (e as HTMLOptionElement).value, text: (e.textContent || "").trim() }))
    )
  }

  /** Espera a opção aparecer no <select>, escolhe pelo texto e dispara o change do site. */
  async escolher(selectId: string, padrao: string, timeout = 20_000): Promise<string> {
    const re = new RegExp(padrao, "i")
    const inicio = Date.now()
    let ops: { value: string; text: string }[] = []
    while (Date.now() - inicio < timeout) {
      ops = (await this.opcoes(selectId)).filter((o) => o.value && o.value !== "0")
      const alvo = ops.find((o) => re.test(o.text))
      if (alvo) {
        await this.page.evaluate(
          ([id, v]) => {
            const w = window as unknown as { jQuery: (s: string) => { val: (v: string) => { trigger: (e: string) => void } } }
            w.jQuery("#" + id).val(v).trigger("change")
          },
          [selectId, alvo.value] as const
        )
        await this.page.waitForLoadState("networkidle")
        this.log(`${selectId}: ${alvo.text}`)
        return alvo.text
      }
      await this.page.waitForTimeout(300)
    }
    throw new Error(`Opção /${padrao}/ não encontrada em #${selectId}. Disponíveis: ${ops.map((o) => o.text).join(" | ") || "(nenhuma)"}`)
  }

  async selecionarDocumento(doc: DocumentoAlvo) {
    await this.escolher("categoriaDocumento", doc.categoria)
    await this.escolher("tipoDocumento", doc.tipo)
    if (doc.especie) await this.escolher("especieDocumento", doc.especie)
    await this.page.locator("#fieldsNaoEstruturado").waitFor({ state: "visible", timeout: 20_000 })
  }

  /** Data de referência no formato da máscara do documento (ex.: "09/2026" para mensal/trimestral). */
  async preencherDataReferencia(data: string) {
    const campo = this.page.locator("#data")
    await campo.click()
    await campo.fill("")
    await campo.pressSequentially(soDigitos(data), { delay: 30 })
    await campo.blur()
    await this.page.waitForLoadState("networkidle")
    const valor = await campo.inputValue()
    this.log(`data de referência: ${valor}`)
    const dialogo = await this.lerDialogo()
    if (dialogo) {
      const limpo = dialogo.replace(/^Aviso\s*(Close)?\s*/i, "").replace(/\s*Fechar$/i, "").replace(/Para reapresentar, clique aqui\.?/i, "").trim()
      if (/mesma data de refer[eê]ncia/i.test(limpo)) throw new JaEnviadoError(limpo)
      throw new Error(`Data de referência recusada: ${limpo}`)
    }
    return valor
  }

  async anexar(anexo: Anexo) {
    if (typeof anexo === "string" && !fs.existsSync(anexo)) throw new Error(`Arquivo não encontrado: ${anexo}`)
    await this.page
      .locator("#documentoAnexo")
      .setInputFiles(typeof anexo === "string" ? anexo : { name: anexo.nome, mimeType: "application/pdf", buffer: anexo.bytes })
    await this.page.waitForLoadState("networkidle")
    const dialogo = await this.lerDialogo()
    if (dialogo) throw new Error(`Anexo recusado: ${dialogo}`)
    const nome = typeof anexo === "string" ? path.basename(anexo) : anexo.nome
    await this.page.locator("#tblAnexos").getByText(nome, { exact: false }).waitFor({ timeout: 10_000 })
    this.log(`anexo: ${nome}`)
  }

  /**
   * Roda a mesma validação que o botão "Enviar Documento" roda antes de submeter
   * (POST validarDocumentoNaoEstruturado). Não envia nada.
   */
  async validar(): Promise<ValidacaoItem[]> {
    const res = await this.page.evaluate(`(function(){
      var $ = window.jQuery;
      var h = $("meta[name='_csrf_header']").attr("content"), t = $("meta[name='_csrf']").attr("content");
      var r = $.ajax({ type: "POST", url: "validarDocumentoNaoEstruturado", data: $("#formEnvioDocumento").serialize(),
        cache: false, async: false, beforeSend: function(x){ if (h) x.setRequestHeader(h, t) } });
      return r.responseText;
    })()`)
    const txt = String(res ?? "").trim()
    if (!txt) return []
    try {
      const parsed = JSON.parse(txt)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      throw new Error(`Resposta inesperada da validação: ${txt.slice(0, 200)}`)
    }
  }

  /**
   * ENVIA o documento preenchido (clica em "Enviar Documento", aceita o modal de confirmação se aparecer)
   * e espera a resposta do POST /enviodocumentos/enviarDocumento. Salva HTML/print da resposta em `artefatosDir`.
   * A confirmação de que entrou de fato é feita depois por `buscarEntrega`.
   */
  async enviar(
    /** onde guardar HTML/print da resposta (só no computador) */
    artefatos?: { dir: string; prefixo: string }
  ): Promise<{ status: number; texto: string; confirmacoes: string[]; temProtocolo: boolean; textoProtocolo: string }> {
    const { page } = this
    const confirmacoes: string[] = []
    const respP = page.waitForResponse((r) => r.url().includes("/enviodocumentos/enviarDocumento") && r.request().method() === "POST", {
      timeout: 180_000,
    })
    await page.locator("#btEnviar").click()

    // até a resposta chegar: aceitar confirmação, abortar em alerta
    let resp: Awaited<typeof respP> | null = null
    respP.then((r) => (resp = r)).catch(() => {})
    const inicio = Date.now()
    while (!resp && Date.now() - inicio < 180_000) {
      const modal = page.locator("#myModalConfirmar:visible")
      if (await modal.count()) {
        const msg = (await page.locator("#confirmarMensagem").innerText().catch(() => "")).trim()
        confirmacoes.push(msg)
        this.log(`confirmação do site: ${msg || "(sem texto)"} — aceitando`)
        await page.locator("#btnConfirmarOk").click()
      }
      const dlg = await this.lerDialogo()
      if (dlg) throw new Error(`Fundos.NET recusou o envio: ${dlg}`)
      await page.waitForTimeout(400)
    }
    if (!resp) throw new Error("Sem resposta do Fundos.NET após 3 minutos (verifique em Documentos Enviados antes de reenviar)")
    const r = resp as Awaited<typeof respP>
    await page.waitForLoadState("load").catch(() => {})
    await page.waitForTimeout(1000)
    const texto = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").trim()
    if (artefatos) {
      fs.mkdirSync(artefatos.dir, { recursive: true })
      fs.writeFileSync(path.join(artefatos.dir, `${artefatos.prefixo}-resposta.html`), await page.content().catch(() => ""))
      await page.screenshot({ path: path.join(artefatos.dir, `${artefatos.prefixo}-resposta.png`), fullPage: true }).catch(() => {})
    }
    // a página de resposta traz o protocolo num bloco #protocolo (o botão "Imprimir" do site imprime só ele)
    const bloco = page.locator("#protocolo")
    const temProtocolo = (await bloco.count()) > 0
    const textoProtocolo = temProtocolo ? (await bloco.first().innerText().catch(() => "")).replace(/\s+/g, " ").trim() : ""
    return { status: r.status(), texto, confirmacoes, temProtocolo, textoProtocolo }
  }

  /** Só o bloco #protocolo da página atual — equivalente ao "Imprimir" do site (PNG no modo visível). */
  async protocoloDaTela(): Promise<{ bytes: Buffer; ext: ".pdf" | ".png" }> {
    await this.page.addStyleTag({
      content:
        "body *{visibility:hidden!important} #protocolo,#protocolo *{visibility:visible!important} #protocolo{position:absolute;left:0;top:0;width:100%} #imprimir,input[type=button],button{display:none!important}",
    })
    if (this.headless) return { bytes: await this.page.pdf({ format: "A4", printBackground: true, margin: MARGEM_PDF }), ext: ".pdf" }
    return { bytes: await this.page.locator("#protocolo").first().screenshot(), ext: ".png" }
  }

  /** Texto do diálogo jQuery-UI aberto (avisos do site), fechando-o. */
  async lerDialogo(): Promise<string | null> {
    const dlg = this.page.locator(".ui-dialog:visible")
    if (!(await dlg.count())) return null
    const texto = (await dlg.first().innerText()).replace(/\s+/g, " ").trim()
    await dlg.first().getByRole("button", { name: /fechar|close|n[aã]o/i }).first().click().catch(() => {})
    return texto
  }

  async screenshot(arquivo: string) {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true })
    await this.page.screenshot({ path: arquivo, fullPage: true })
  }
}
