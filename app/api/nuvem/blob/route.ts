import { handleUpload, type HandleUploadBody } from "@vercel/blob/client"
import { erroJson } from "@/lib/api"
import { origemPermitida } from "@/lib/nuvem/pedido"

/**
 * Autoriza o navegador a subir um arquivo grande (acima de 4 MB: zips do pacote, PDFs grandes) direto para o
 * Vercel Blob, privado, apagado pelo servidor logo depois de usado (e, se sobrar, em 1 dia).
 */
export async function POST(req: Request) {
  const bloqueio = origemPermitida(req)
  if (bloqueio) return bloqueio
  if (!process.env.BLOB_READ_WRITE_TOKEN)
    return erroJson(new Error("Arquivo maior que 4 MB: crie um Blob Store na Vercel (Storage → Blob) e conecte ao projeto para habilitar."), 501)
  try {
    const body = (await req.json()) as HandleUploadBody
    const r = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (!/^entrega-cvm\//.test(pathname)) throw new Error("Caminho não permitido")
        return {
          allowedContentTypes: ["application/pdf", "application/zip", "application/x-zip-compressed", "application/octet-stream"],
          maximumSizeInBytes: 500 * 1024 * 1024,
          addRandomSuffix: true,
          ttlDays: 1,
        }
      },
    })
    return Response.json(r)
  } catch (e) {
    return erroJson(e, 400)
  }
}
