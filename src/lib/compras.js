// Regra da sugestão de compra.
// alvo = venda por dia × (prazo do fornecedor + dias de cobertura) + segurança; compra = alvo − estoque − pedido a caminho

const arred = (v) => Math.round(v * 100) / 100
const soma = (l) => l.reduce((s, v) => s + v, 0)
const SETE = Array(17).fill(7)
const ZEROS = Array(17).fill(0)

// meses de média -> semanas de histórico
export const SEMANAS = { 2: 9, 3: 13, 4: 17 }

export function sugerir(item, dias, meses = 3, prazo = 0) {
  const n = SEMANAS[meses] || 13
  const sem = (item.sem || ZEROS).slice(0, n)
  const periodo = n * 7
  const consumo = arred(Math.max(0, soma(sem)))
  const vendas = soma((item.docs || ZEROS).slice(0, n))
  const comEstoque = soma((item.disp || SETE).slice(0, n))

  // Dias zerados não contam na média: faltou produto, não procura. Com saldo negativo o
  // histórico de saldo não é confiável; o ajuste vale no máximo o dobro da média simples.
  const bruta = consumo / periodo
  const corrige = item.estoque >= 0 && comEstoque >= 14 && comEstoque < periodo
  const porDia = corrige ? Math.min(consumo / comEstoque, bruta * 2) : bruta
  const diasSemEstoque = corrige ? periodo - comEstoque : 0

  // regular = sai em boa parte das semanas; pontual = uma venda só no período
  const semanasComSaida = sem.filter((v) => v > 0).length
  const perfil = consumo <= 0 ? 'parado' : vendas <= 1 ? 'pontual' : semanasComSaida >= n * 0.4 ? 'regular' : 'irregular'

  // segurança só para giro regular: cobre a oscilação das semanas durante a espera da entrega
  const media = consumo / n
  const desvio = Math.sqrt(soma(sem.map((v) => (v - media) ** 2)) / n)
  const seguranca = perfil === 'regular' ? Math.min(1.3 * desvio * Math.sqrt(Math.max(prazo, 7) / 7), porDia * 30) : 0

  const disponivel = Math.max(0, item.estoque) + item.aCaminho
  // Item parado não se repõe. Venda pontual só volta ao estoque mínimo do cadastro, se
  // houver; sem mínimo, compra-se sob encomenda.
  const repoe = perfil === 'regular' || perfil === 'irregular'
  const alvo = repoe ? Math.max(porDia * (prazo + dias) + seguranca, item.minimo || 0) : perfil === 'pontual' ? item.minimo || 0 : 0
  const falta = alvo - disponivel
  const multiplo = item.multiplo || 1
  const sugestao = falta > 0 ? arred(Math.ceil(falta / multiplo - 1e-9) * multiplo) : 0
  const cobertura = porDia > 0 ? Math.floor(disponivel / porDia) : null
  // dias que ainda dá para esperar antes de pedir sem faltar (negativo = já vai faltar)
  const folga = cobertura === null ? null : Math.floor((disponivel - seguranca) / porDia) - prazo

  return { sugestao, consumo, vendas, porDia, perfil, cobertura, folga, diasSemEstoque, seguranca: arred(seguranca) }
}

export const ultimaCompra = (item) => item.fornecedores[0] || null

export const menorCompra = (item) => item.fornecedores.reduce((a, b) => (a && a.preco <= b.preco ? a : b), null)

// menor preço entre as cotações digitadas e, sem cotação, a última compra
export function escolha(item, cotacoes = []) {
  const validas = cotacoes.filter((c) => c.preco > 0)
  if (validas.length) return validas.reduce((a, b) => (b.preco < a.preco ? b : a))
  return ultimaCompra(item)
}

// Com teto de dinheiro: primeiro o que vai faltar antes de chegar, depois o que devolve
// mais margem por real comprado. Devolve os códigos que não couberam.
export function foraDoTeto(linhas, teto) {
  if (!(teto > 0)) return new Set()
  const retorno = (l) => (Math.max(0, (l.precoVenda || 0) - l.melhor.preco) * l.porDia * 30) / (l.qtd * l.melhor.preco)
  const fila = linhas
    .filter((l) => l.qtd > 0 && l.melhor)
    .sort((a, b) => (b.folga <= 0) - (a.folga <= 0) || retorno(b) - retorno(a))
  const fora = new Set()
  let gasto = 0
  for (const l of fila) {
    const custo = l.qtd * l.melhor.preco
    if (gasto + custo > teto) fora.add(l.codigo)
    else gasto += custo
  }
  return fora
}

export const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function numero(v) {
  const s = String(v ?? '').trim()
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s)
  return Number.isFinite(n) ? n : 0
}
