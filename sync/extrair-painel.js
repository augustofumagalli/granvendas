// Lê do SiSCom (somente leitura) os dados do Painel e envia para o Supabase
// (tabela painel_dados): 'vendas' = clientes sumidos e orçamentos sem resposta;
// 'financeiro' = caixa dos próximos dias e compras em andamento.
//
//   node extrair-painel.js
const { EMPRESA, conectar, texto, num, txt, data, arred, entrar, enviar } = require('./siscom')

const VENDA = 1
const ORCAMENTO = 99
const BALCAO = 1 // cliente genérico "consumidor": não entra nos sumidos
const DIAS_SEM_RESPOSTA = 3 // decisão do Augusto
const ORCAMENTO_VALE = 60 // depois disso o orçamento é considerado perdido

async function main() {
  const { db, tx } = await conectar()
  const q = (sql, params = []) => new Promise((ok, erro) => tx.query(sql, params, (e, r) => (e ? erro(e) : ok(r))))

  const notas = await q(
    `SELECT CHAVE, CODTM, DATAEMISSAO, CODCLIENTE, CODVENDEDOR, VLRTOTALNOTA, NUMDOCUMENTO, NUMPEDIDO,
            ${texto('NOMECONSU', 80)} AS NOMECONSU, DDDFONECONSU, FONECONSU
       FROM TBNOTASSAIDA
      WHERE CODEMPRESA = ? AND CODTM IN (${VENDA}, ${ORCAMENTO}) AND COALESCE(CANCELADA, 0) = 0
        AND DATAEMISSAO > CURRENT_DATE - 730 AND DATAEMISSAO <= CURRENT_DATE`,
    [EMPRESA]
  )
  const clientes = await q(
    `SELECT CODIGOCLIENTE, ${texto('RAZAOSOCIAL', 80)} AS RAZAO, ${texto('ABREVIA', 20)} AS ABREVIA,
            ${texto('CIDADEPOSTAL', 30)} AS CIDADE, DDD_FONE, FONE, DDD_CELULAR, CELULAR
       FROM TCADCLIENTE WHERE CODEMPRESA = ?`,
    [EMPRESA]
  )
  const vendedores = await q(
    `SELECT CODVENDEDOR, ${texto('NOMEVENDEDOR', 40)} AS NOME FROM TBCADVENDEDOR WHERE CODEMPRESA = ?`,
    [EMPRESA]
  )
  const fornecedores = await q(
    `SELECT CODIGO, ${texto('ABREVIA', 30)} AS ABREVIA, ${texto('RAZAOSOCIAL', 80)} AS RAZAO FROM TCADFORNECEDOR WHERE CODEMPRESA = ?`,
    [EMPRESA]
  )
  // em aberto = sem data de baixa (o campo BAIXADO do SiSCom não é confiável)
  const receber = await q(
    `SELECT CODCLIENTE, DATAVENCIMENTO, VALORTITULO, VALORPAGO FROM TBCONTASRECEBER
      WHERE CODEMPRESA = ? AND DATABAIXA IS NULL AND DATAVENCIMENTO BETWEEN CURRENT_DATE - 365 AND CURRENT_DATE + 30`,
    [EMPRESA]
  )
  const pagar = await q(
    `SELECT CODFORNECEDOR, DATAVENCIMENTO, VALORTITULO, VALORPAGO, ${texto('COMPHISTORICO', 100)} AS HISTORICO FROM TBCONTASPAGAR
      WHERE CODEMPRESA = ? AND DATABAIXA IS NULL AND DATAVENCIMENTO BETWEEN CURRENT_DATE - 365 AND CURRENT_DATE + 30`,
    [EMPRESA]
  )
  const pedidos = await q(
    `SELECT p.CHAVEPEDIDO, p.CODFORNECEDOR, p.DATAEMISSAO, p.DATAENTREGA, i.QUANTIDADE, i.QTENTREGUE, i.PRECOUNITARIO
       FROM TBPEDCOMPRA p
       JOIN TBPEDCOMPRA2 i ON i.CODEMPRESA = p.CODEMPRESA AND i.CHAVEPEDIDO = p.CHAVEPEDIDO
      WHERE p.CODEMPRESA = ? AND p.PENDENTE = 1 AND p.DATAEMISSAO > CURRENT_DATE - 90`,
    [EMPRESA]
  )
  await new Promise((ok) => tx.commit(() => db.detach(ok)))

  const hoje = data(new Date(Date.now() - new Date().getTimezoneOffset() * 60000))
  const dias = (d) => Math.round((new Date(hoje) - new Date(data(d))) / 86400000)
  const fone = (ddd, n) => (txt(n) ? `${txt(ddd)}${txt(n)}`.replace(/\D/g, '') : '')
  const cliente = new Map(clientes.map((c) => [c.CODIGOCLIENTE, {
    nome: txt(c.ABREVIA) || txt(c.RAZAO) || `Cliente ${c.CODIGOCLIENTE}`,
    cidade: txt(c.CIDADE),
    fone: fone(c.DDD_CELULAR, c.CELULAR) || fone(c.DDD_FONE, c.FONE),
  }]))
  const vendedor = new Map(vendedores.map((v) => [v.CODVENDEDOR, txt(v.NOME).split(' ')[0]]))
  const fornecedor = new Map(fornecedores.map((f) => [f.CODIGO, txt(f.ABREVIA) || txt(f.RAZAO)]))

  const vendas = notas.filter((n) => n.CODTM === VENDA)
  const orcs = notas.filter((n) => n.CODTM === ORCAMENTO)

  // ---------- clientes sumidos ----------
  // comprava com frequência (3+ compras em 2 anos) e está parado há mais que o dobro do
  // intervalo normal dele, com pelo menos 60 dias
  const porCliente = new Map()
  for (const v of vendas) {
    if (v.CODCLIENTE === BALCAO || !cliente.has(v.CODCLIENTE)) continue
    porCliente.set(v.CODCLIENTE, [...(porCliente.get(v.CODCLIENTE) ?? []), v])
  }
  const sumidos = []
  for (const [cod, lista] of porCliente) {
    const datas = [...new Set(lista.map((v) => data(v.DATAEMISSAO)))].sort()
    if (datas.length < 3) continue
    const parado = dias(datas.at(-1))
    const intervalo = Math.round((new Date(datas.at(-1)) - new Date(datas[0])) / 86400000 / (datas.length - 1))
    if (parado < Math.max(60, intervalo * 2)) continue
    const ultimas = lista.filter((v) => dias(v.DATAEMISSAO) <= parado + 365) // o ano antes de parar
    const ultima = lista.reduce((a, b) => (new Date(b.DATAEMISSAO) > new Date(a.DATAEMISSAO) ? b : a))
    sumidos.push({
      codigo: cod,
      ...cliente.get(cod),
      vendedor: vendedor.get(ultima.CODVENDEDOR) || '',
      ultima: datas.at(-1),
      parado,
      intervalo,
      compras: datas.length,
      valorAno: Math.round(ultimas.reduce((s, v) => s + num(v.VLRTOTALNOTA), 0)),
    })
  }
  sumidos.sort((a, b) => b.valorAno - a.valorAno)

  // ---------- orçamentos sem resposta ----------
  // virou venda quando existe nota com NUMPEDIDO = número do orçamento
  const faturados = new Set(vendas.map((v) => v.NUMPEDIDO).filter(Boolean))
  const semResposta = orcs
    .filter((o) => dias(o.DATAEMISSAO) >= DIAS_SEM_RESPOSTA && dias(o.DATAEMISSAO) <= ORCAMENTO_VALE && !faturados.has(o.NUMDOCUMENTO))
    .map((o) => {
      const c = o.CODCLIENTE === BALCAO ? null : cliente.get(o.CODCLIENTE)
      return {
        numero: o.NUMDOCUMENTO,
        data: data(o.DATAEMISSAO),
        dias: dias(o.DATAEMISSAO),
        cliente: c?.nome || txt(o.NOMECONSU) || 'Consumidor sem nome',
        fone: c?.fone || fone(o.DDDFONECONSU, o.FONECONSU),
        vendedor: vendedor.get(o.CODVENDEDOR) || '',
        valor: arred(num(o.VLRTOTALNOTA)),
        // cliente cadastrado que já comprou depois deste orçamento (talvez por outro orçamento)
        comprouDepois: !!c && vendas.some((v) => v.CODCLIENTE === o.CODCLIENTE && new Date(v.DATAEMISSAO) >= new Date(o.DATAEMISSAO)),
      }
    })
    .sort((a, b) => b.valor - a.valor)

  // ---------- financeiro ----------
  const titulo = (r, nome) => ({ venc: data(r.DATAVENCIMENTO), valor: arred(num(r.VALORTITULO) - num(r.VALORPAGO)), nome })
  const aReceber = receber.map((r) => titulo(r, cliente.get(r.CODCLIENTE)?.nome || `Cliente ${r.CODCLIENTE}`)).filter((t) => t.valor > 0)
  const aPagar = pagar.map((r) => titulo(r, fornecedor.get(r.CODFORNECEDOR) || txt(r.HISTORICO) || 'Sem fornecedor')).filter((t) => t.valor > 0)
  const fatia = (lista) => {
    const em = (de, ate) => lista.filter((t) => dias(t.venc) <= -de && dias(t.venc) >= -ate)
    const total = (l) => arred(l.reduce((s, t) => s + t.valor, 0))
    const ordenar = (l) => l.sort((a, b) => a.venc.localeCompare(b.venc) || b.valor - a.valor)
    const atrasados = lista.filter((t) => dias(t.venc) > 0)
    return {
      seteDias: ordenar(em(0, 7)),
      atrasados: ordenar(atrasados),
      totalAtrasado: total(atrasados),
      de8a30: total(em(8, 30)),
    }
  }

  const compras = new Map()
  for (const p of pedidos) {
    const falta = (num(p.QUANTIDADE) - num(p.QTENTREGUE)) * num(p.PRECOUNITARIO)
    if (falta <= 0) continue
    const c = compras.get(p.CHAVEPEDIDO) ?? { forn: fornecedor.get(p.CODFORNECEDOR) || `Fornecedor ${p.CODFORNECEDOR}`, emissao: data(p.DATAEMISSAO), entrega: data(p.DATAENTREGA) > '2000' ? data(p.DATAENTREGA) : null, valor: 0 } // 1899 = data em branco no SiSCom
    c.valor = arred(c.valor + falta)
    compras.set(p.CHAVEPEDIDO, c)
  }

  const doDia = (l) => l.filter((n) => data(n.DATAEMISSAO) === hoje)
  const soma = (l) => arred(l.reduce((s, n) => s + num(n.VLRTOTALNOTA), 0))
  const financeiro = {
    receber: fatia(aReceber),
    pagar: fatia(aPagar),
    compras: [...compras.values()].sort((a, b) => b.valor - a.valor),
    orcamentosHoje: { qtd: doDia(orcs).length, valor: soma(doDia(orcs)) },
    vendasHoje: { qtd: doDia(vendas).length, valor: soma(doDia(vendas)) },
    semResposta: { qtd: semResposta.length, valor: arred(semResposta.reduce((s, o) => s + o.valor, 0)), maiores: semResposta.slice(0, 5) },
    sumidos: { qtd: sumidos.length, valorAno: sumidos.reduce((s, c) => s + c.valorAno, 0) },
  }

  const geradoEm = new Date().toISOString()
  const sessao = await entrar()
  await enviar(sessao, 'painel_dados', { area: 'vendas', gerado_em: geradoEm, dados: { sumidos, orcamentos: semResposta } })
  await enviar(sessao, 'painel_dados', { area: 'financeiro', gerado_em: geradoEm, dados: financeiro })
  const t = (l) => `${l.length} (R$ ${Math.round(l.reduce((s, x) => s + x.valor, 0))})`
  console.log(`${geradoEm} | painel enviado`)
  console.log(`sumidos ${sumidos.length} | orçamentos sem resposta ${t(semResposta)}`)
  console.log(`7 dias: receber ${t(financeiro.receber.seteDias)} | pagar ${t(financeiro.pagar.seteDias)} | atrasado a receber ${t(financeiro.receber.atrasados)} | compras em andamento ${t(financeiro.compras)}`)
}

main().catch((e) => {
  console.error('Falhou:', e.message || e)
  process.exit(1)
})
