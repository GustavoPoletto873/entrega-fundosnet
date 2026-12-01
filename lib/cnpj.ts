/**
 * CNPJ vindo de planilha ou do Monday costuma chegar torto: sem o zero da frente (a coluna virou número),
 * com pontuação, ou com um dígito trocado. Aqui só passa CNPJ de 14 dígitos com os dígitos verificadores certos.
 */

/** Dígitos verificadores conferem? (14 dígitos, sem pontuação) */
export function cnpjValido(d: string) {
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false
  const dv = (base: string) => {
    const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    const soma = [...base].reduce((s, c, i) => s + Number(c) * pesos[i], 0)
    const r = soma % 11
    return r < 2 ? 0 : 11 - r
  }
  return dv(d.slice(0, 12)) === Number(d[12]) && dv(d.slice(0, 13)) === Number(d[13])
}

/**
 * CNPJ de 14 dígitos a partir de um texto: completa zeros à esquerda (12–13 dígitos) só se o resultado
 * for válido. Devolve null se não der para confiar no número.
 */
export function normalizarCnpj(texto: string | null | undefined): string | null {
  const d = (texto ?? "").replace(/\D/g, "")
  if (d.length < 12 || d.length > 14) return null
  const c = d.padStart(14, "0")
  return cnpjValido(c) ? c : null
}

/** O primeiro CNPJ válido entre vários textos (ex.: a coluna de dígitos e a coluna formatada do Monday). */
export function primeiroCnpjValido(...textos: (string | null | undefined)[]): string | null {
  for (const t of textos) {
    const c = normalizarCnpj(t)
    if (c) return c
  }
  return null
}
