// Lê do SiSCom (somente leitura) os dados do Painel e envia para o Supabase
// (tabela painel_dados): 'vendas' = clientes sumidos e orçamentos sem resposta;
// 'financeiro' = caixa dos próximos dias e compras em andamento.
//
//   node extrair-painel.js
const { EMPRESA, conectar, texto, num, txt, data, arred, entrar, enviar } = require('./siscom')

const fs = require('fs')
const path = require('path')

// Ideias de economia vindas da pesquisa semanal de mercado (sync/mercado.json, feito pelo Claude)
function lerMercado() {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, 'mercado.json'), 'utf8'))
    const curto = (v, n) => String(v ?? '').trim().slice(0, n)
    return {
      pesquisadoEm: curto(m.pesquisadoEm, 10),
      ideias: (m.ideias || []).slice(0, 12).map((i) => ({
        tema: curto(i.tema, 30),
        titulo: curto(i.titulo, 140),
        texto: curto(i.texto, 600),
        fonte: curto(i.fonte, 60),
        link: /^https:\/\//.test(String(i.link || '')) ? curto(i.link, 300) : '',
        desde: curto(i.desde, 10),
      })).filter((i) => i.titulo),
    }
  } catch {
    return null
  }
}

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
      WHERE CODEMPRESA = ? AND DATABAIXA IS NULL AND DATAVENCIMENTO BETWEEN CURRENT_DATE - 730 AND CURRENT_DATE + 365`,
    [EMPRESA]
  )
  const pagar = await q(
    `SELECT CODFORNECEDOR, DATAVENCIMENTO, VALORTITULO, VALORPAGO, ${texto('COMPHISTORICO', 100)} AS HISTORICO FROM TBCONTASPAGAR
      WHERE CODEMPRESA = ? AND DATABAIXA IS NULL AND DATAVENCIMENTO BETWEEN CURRENT_DATE - 730 AND CURRENT_DATE + 365`,
    [EMPRESA]
  )
  const pedidos = await q(
    `SELECT p.CHAVEPEDIDO, p.CODFORNECEDOR, p.DATAEMISSAO, p.DATAENTREGA, i.QUANTIDADE, i.QTENTREGUE, i.PRECOUNITARIO
       FROM TBPEDCOMPRA p
       JOIN TBPEDCOMPRA2 i ON i.CODEMPRESA = p.CODEMPRESA AND i.CHAVEPEDIDO = p.CHAVEPEDIDO
      WHERE p.CODEMPRESA = ? AND p.PENDENTE = 1 AND p.DATAEMISSAO > CURRENT_DATE - 90`,
    [EMPRESA]
  )
  // devoluções de venda (entram de volta no estoque): descontam do faturamento
  const devolucoes = await q(
    `SELECT DATAMOVIMENTO, CODVENDEDOR, SUM(PRECOTOTAL - COALESCE(VLRDESCONTO, 0)) AS VALOR FROM TBMOVESTOQUE
      WHERE CODEMPRESA = ? AND CODTM = 212 AND DATAMOVIMENTO > CURRENT_DATE - 400 GROUP BY 1, 2`,
    [EMPRESA]
  )
  // saldo de cada conta = créditos − débitos de todo o movimento (bate com o Gerencial do SiSCom)
  const contas = await q(
    `SELECT c.CODIGO, ${texto('c.NOMECONTA', 40)} AS NOME,
            (SELECT SUM(CASE WHEN m.TIPO = 'C' THEN m.VALOR ELSE -m.VALOR END) FROM TBMOVBANCO m
              WHERE m.CODEMPRESA = c.CODEMPRESA AND m.CODCONTA = c.CODIGO) AS SALDO
       FROM TBCADCONTACORRENTE c WHERE c.CODEMPRESA = ? AND c.TIPOCONTA IN ('B', 'C') AND COALESCE(c.INATIVO, 0) = 0`,
    [EMPRESA]
  )
  // vendas no cartão (portador 5) por plano da maquininha, com a taxa cadastrada em cada plano
  const cartoes = await q(
    `SELECT r.CODCONTABANCO, ${texto('c.NOMECONTA', 40)} AS NOME, c.TAXAADM, COALESCE(c.INATIVO, 0) AS INATIVO,
            COUNT(*) AS QTD, SUM(r.VALORTITULO) AS VALOR
       FROM TBCONTASRECEBER r
       JOIN TBCADCONTACORRENTE c ON c.CODEMPRESA = r.CODEMPRESA AND c.CODIGO = r.CODCONTABANCO
      WHERE r.CODEMPRESA = ? AND r.CODPORTADOR = 5 AND r.DATAEMISSAO > CURRENT_DATE - 365
      GROUP BY 1, 2, 3, 4`,
    [EMPRESA]
  )
  // tarifas debitadas direto na conta do banco
  const tarifasBanco = await q(
    `SELECT ${texto('c.NOMECONTA', 40)} AS BANCO, ${texto('SUBSTRING(m.DESCRICAO FROM 1 FOR 40)', 40)} AS DESCRICAO,
            COUNT(*) AS QTD, SUM(m.VALOR) AS VALOR
       FROM TBMOVBANCO m
       JOIN TBCADCONTACORRENTE c ON c.CODEMPRESA = m.CODEMPRESA AND c.CODIGO = m.CODCONTA
      WHERE m.CODEMPRESA = ? AND m.TIPO = 'D' AND m.DATA > CURRENT_DATE - 365
        AND (UPPER(m.DESCRICAO) LIKE 'TARIF%' OR UPPER(m.DESCRICAO) LIKE 'CESTA%' OR UPPER(m.DESCRICAO) LIKE 'IOF%'
          OR UPPER(m.DESCRICAO) LIKE 'TAXA%' OR UPPER(m.DESCRICAO) LIKE 'PAGAMENTO DE ABERTURA%')
      GROUP BY 1, 2`,
    [EMPRESA]
  )
  // tudo o que foi pago nos últimos 12 meses, por tipo de despesa e fornecedor
  const pagos = await q(
    `SELECT p.TIPODOCTO, ${texto('c.DESCRICAO', 80)} AS TIPO, p.CODFORNECEDOR,
            CASE WHEN COALESCE(p.CHAVEENTRADA, 0) > 0 THEN 1 ELSE 0 END AS COMNOTA,
            EXTRACT(YEAR FROM p.DATABAIXA) AS ANO, EXTRACT(MONTH FROM p.DATABAIXA) AS MES,
            SUM(p.VALORPAGO) AS VALOR, SUM(COALESCE(p.JUROSPAGOS, 0)) AS JUROS, SUM(COALESCE(p.DESCOBTIDOS, 0)) AS DESCONTOS
       FROM TBCONTASPAGAR p
       LEFT JOIN TBCLASSIFCONTABIL c ON c.CODEMPRESA = p.CODEMPRESA AND c.CODIGO = p.TIPODOCTO
      WHERE p.CODEMPRESA = ? AND p.DATABAIXA > CURRENT_DATE - 365 AND p.DATABAIXA <= CURRENT_DATE
      GROUP BY 1, 2, 3, 4, 5, 6`,
    [EMPRESA]
  )
  const caixa = await q(`SELECT FIRST 1 SALDO FROM TBCAIXA WHERE CODEMPRESA = ? ORDER BY DATA DESC, NUMCAIXA DESC`, [EMPRESA])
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
  const emAberto = orcs
    .filter((o) => dias(o.DATAEMISSAO) <= ORCAMENTO_VALE && !faturados.has(o.NUMDOCUMENTO))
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
  const semResposta = emAberto.filter((o) => o.dias >= DIAS_SEM_RESPOSTA)

  // de cada 100 orçamentos, quantos viraram venda, por vendedor
  const dataVenda = new Map()
  for (const v of vendas) {
    if (!v.NUMPEDIDO) continue
    const d = data(v.DATAEMISSAO)
    if (!dataVenda.has(v.NUMPEDIDO) || d < dataVenda.get(v.NUMPEDIDO)) dataVenda.set(v.NUMPEDIDO, d)
  }
  const funil = (periodo) => {
    const linha = () => ({ orcados: 0, valorOrcado: 0, fechados: 0, valorFechado: 0, diasParaFechar: 0 })
    const total = linha()
    const porVend = new Map()
    for (const o of orcs) {
      if (dias(o.DATAEMISSAO) > periodo) continue
      const nome = vendedor.get(o.CODVENDEDOR) || 'Sem vendedor'
      if (!porVend.has(nome)) porVend.set(nome, linha())
      for (const l of [total, porVend.get(nome)]) {
        l.orcados++
        l.valorOrcado += num(o.VLRTOTALNOTA)
        if (dataVenda.has(o.NUMDOCUMENTO)) {
          l.fechados++
          l.valorFechado += num(o.VLRTOTALNOTA)
          l.diasParaFechar += Math.max(0, Math.round((new Date(dataVenda.get(o.NUMDOCUMENTO)) - new Date(data(o.DATAEMISSAO))) / 86400000))
        }
      }
    }
    const fechar = (l) => ({ ...l, valorOrcado: arred(l.valorOrcado), valorFechado: arred(l.valorFechado), diasParaFechar: l.fechados ? arred(l.diasParaFechar / l.fechados) : null })
    return { total: fechar(total), vendedores: [...porVend].map(([nome, l]) => ({ nome, ...fechar(l) })).sort((a, b) => b.valorFechado - a.valorFechado) }
  }

  // ---------- financeiro ----------
  const titulo = (r, nome) => ({ venc: data(r.DATAVENCIMENTO), valor: arred(num(r.VALORTITULO) - num(r.VALORPAGO)), nome })
  const aReceber = receber.map((r) => ({ ...titulo(r, cliente.get(r.CODCLIENTE)?.nome || `Cliente ${r.CODCLIENTE}`), cod: r.CODCLIENTE })).filter((t) => t.valor > 0)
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
      // por idade, como no Gerencial do SiSCom
      idade: {
        vencidoAte5: total(lista.filter((t) => dias(t.venc) >= 1 && dias(t.venc) <= 5)),
        vencido6a30: total(lista.filter((t) => dias(t.venc) >= 6 && dias(t.venc) <= 30)),
        vencidoMais30: total(lista.filter((t) => dias(t.venc) > 30)),
        aVencer30: total(em(0, 30)),
        aVencerMais30: total(lista.filter((t) => dias(t.venc) < -30)),
        total: total(lista),
      },
      // próximas 4 semanas, para o fluxo
      semanas: [0, 1, 2, 3].map((s) => total(em(s * 7 + (s ? 1 : 0), s * 7 + 7))),
    }
  }

  // quem deve: atrasados somados por cliente, o maior primeiro
  const devedores = new Map()
  for (const t of aReceber) {
    if (dias(t.venc) <= 0) continue
    const d = devedores.get(t.cod) ?? { nome: t.nome, fone: cliente.get(t.cod)?.fone || '', valor: 0, titulos: 0, desde: t.venc }
    d.valor = arred(d.valor + t.valor)
    d.titulos++
    if (t.venc < d.desde) d.desde = t.venc
    devedores.set(t.cod, d)
  }

  // faturamento da Grantubos: total da nota (mercadoria − desconto + mão de obra) − devoluções
  const faturado = (de, ate, vend) => {
    const dentro = (d) => d >= de && d <= ate
    const v = vendas.filter((n) => dentro(data(n.DATAEMISSAO)) && (vend == null || n.CODVENDEDOR === vend))
    const dev = devolucoes.filter((n) => dentro(data(n.DATAMOVIMENTO)) && (vend == null || n.CODVENDEDOR === vend))
    return { valor: arred(v.reduce((s, n) => s + num(n.VLRTOTALNOTA), 0) - dev.reduce((s, n) => s + num(n.VALOR), 0)), notas: v.length }
  }
  const mesDe = (recuo) => {
    const d = new Date(Date.UTC(+hoje.slice(0, 4), +hoje.slice(5, 7) - 1 - recuo, 1))
    const fim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))
    return { mes: d.toISOString().slice(0, 7), de: d.toISOString().slice(0, 10), ate: fim.toISOString().slice(0, 10) }
  }
  const esteMes = mesDe(0)
  const mesPassado = mesDe(1)
  const mesmoDia = `${mesPassado.mes}-${hoje.slice(8)}` < mesPassado.ate ? `${mesPassado.mes}-${hoje.slice(8)}` : mesPassado.ate
  const faturamento = {
    hoje: faturado(hoje, hoje),
    mes: faturado(esteMes.de, hoje),
    mesPassadoAteODia: faturado(mesPassado.de, mesmoDia),
    mesPassado: faturado(mesPassado.de, mesPassado.ate),
    ano: faturado(`${hoje.slice(0, 4)}-01-01`, hoje),
    meses: [...Array(12)].map((_, i) => mesDe(11 - i)).map((m) => ({ mes: m.mes, ...faturado(m.de, m.ate < hoje ? m.ate : hoje) })),
    vendedores: [...vendedor].map(([cod, nome]) => ({ nome, ...faturado(esteMes.de, hoje, cod) })).filter((v) => v.notas).sort((a, b) => b.valor - a.valor),
  }
  // ---------- para onde vai o dinheiro (12 meses) ----------
  const GRUPOS = [
    ['Impostos', [241, 240, 103, 166, 171]],
    ['Pessoal', [62, 3, 4, 136, 27, 67, 64, 63, 218, 226, 25, 223, 60]],
    ['Empréstimos e tarifas de banco', [77, 92, 184, 203]],
    ['Veículos e frete', [6, 5, 189, 175, 28]],
    ['Estrutura da loja', [182, 16, 13, 190, 183, 38, 186, 56, 51, 21, 11, 187, 26]],
  ]
  const grupoDe = (r) => (r.COMNOTA || r.TIPODOCTO === 1 ? 'Mercadoria' : GRUPOS.find(([, cods]) => cods.includes(r.TIPODOCTO))?.[0] || 'Outras despesas')
  const mesAtual = hoje.slice(0, 7)
  const grupos = new Map()
  const fornMerc = new Map()
  const fixas = new Map()
  let juros = 0, descontos = 0
  for (const r of pagos) {
    const g = grupoDe(r)
    const mes = `${r.ANO}-${String(r.MES).padStart(2, '0')}`
    const nomeItem = g === 'Mercadoria' ? 'Compras de mercadoria' : txt(r.TIPO) || `Tipo ${r.TIPODOCTO}`
    if (!grupos.has(g)) grupos.set(g, { nome: g, valor: 0, itens: new Map() })
    const grupo = grupos.get(g)
    const item = grupo.itens.get(nomeItem) ?? { nome: nomeItem, valor: 0, mesAtual: 0, favorecidos: new Map() }
    grupo.valor += num(r.VALOR)
    item.valor += num(r.VALOR)
    if (mes === mesAtual) item.mesAtual += num(r.VALOR)
    const fav = fornecedor.get(r.CODFORNECEDOR) || 'Sem nome'
    item.favorecidos.set(fav, (item.favorecidos.get(fav) || 0) + num(r.VALOR))
    grupo.itens.set(nomeItem, item)
    if (g === 'Mercadoria') fornMerc.set(fav, (fornMerc.get(fav) || 0) + num(r.VALOR))
    if (['Estrutura da loja', 'Veículos e frete', 'Outras despesas'].includes(g)) {
      const chave = `${fav}|${nomeItem}`
      const f = fixas.get(chave) ?? { nome: fav, tipo: nomeItem, valor: 0, meses: new Set() }
      f.valor += num(r.VALOR)
      f.meses.add(mes)
      fixas.set(chave, f)
    }
    juros += num(r.JUROS)
    descontos += num(r.DESCONTOS)
  }
  const umAnoAtras = data(new Date(new Date(hoje).getTime() - 364 * 86400000))
  const fat12 = faturado(umAnoAtras, hoje).valor
  const totalPago = [...grupos.values()].reduce((s2, g) => s2 + g.valor, 0)
  const analise = {
    de: umAnoAtras,
    faturamento: fat12,
    totalPago: arred(totalPago),
    juros: arred(juros),
    descontos: arred(descontos),
    grupos: [...grupos.values()].sort((a, b) => b.valor - a.valor).map((g) => ({
      nome: g.nome,
      valor: arred(g.valor),
      itens: [...g.itens.values()].sort((a, b) => b.valor - a.valor).map((i) => ({
        nome: i.nome,
        valor: arred(i.valor),
        mesAtual: arred(i.mesAtual),
        // os maiores favorecidos de cada tipo, para saber a quem se paga
        favorecidos: [...i.favorecidos].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([nome, valor]) => ({ nome, valor: arred(valor) })),
      })),
    })),
    fornecedores: [...fornMerc].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([nome, valor]) => ({ nome, valor: arred(valor) })),
  }

  // ---------- taxas e contas fixas: onde dá para economizar ----------
  const modalidade = (nome) => (/DEBITO|DÉBITO/i.test(nome) ? 'Débito' : /VENC|VISTA/i.test(nome) ? 'Crédito à vista' : 'Crédito parcelado')
  const porModalidade = new Map()
  for (const c of cartoes) {
    const m = modalidade(txt(c.NOME))
    const a = porModalidade.get(m) ?? { nome: m, valor: 0, taxa: 0, vendas: 0 }
    a.valor += num(c.VALOR)
    a.taxa += (num(c.VALOR) * num(c.TAXAADM)) / 100
    a.vendas += num(c.QTD)
    porModalidade.set(m, a)
  }
  const eElo = (c) => /\bELO\b/i.test(txt(c.NOME))
  const somaCartao = (lista, campo) => lista.reduce((t, c) => t + (campo === 'taxa' ? (num(c.VALOR) * num(c.TAXAADM)) / 100 : num(c.VALOR)), 0)
  const classeTarifa = (d) =>
    /PACOTE|CESTA|BANCARIA|BANCÁRIA|ENCERRAMENTO/i.test(d) ? 'Pacote de serviços da conta'
      : /LIQUIDA|LQUIDA|LQIUIDA|BOLETO|COBRAN/i.test(d) ? 'Boletos (liquidação e baixa)'
      : /CONTRATA|ABERTURA|IOF/i.test(d) ? 'Contratação de empréstimo (tarifas e IOF)'
      : /CART/i.test(d) ? 'Cartão do banco'
      : /PIX/i.test(d) ? 'Pix' : 'Outras tarifas'
  const tarifas = new Map()
  for (const t of tarifasBanco) {
    const classe = classeTarifa(txt(t.DESCRICAO))
    const a = tarifas.get(classe) ?? { nome: classe, valor: 0, qtd: 0, bancos: new Map() }
    a.valor += num(t.VALOR)
    a.qtd += num(t.QTD)
    a.bancos.set(txt(t.BANCO), (a.bancos.get(txt(t.BANCO)) || 0) + num(t.VALOR))
    tarifas.set(classe, a)
  }
  const custos = {
    cartoes: {
      modalidades: [...porModalidade.values()].sort((a, b) => b.valor - a.valor).map((m) => ({ nome: m.nome, valor: arred(m.valor), taxa: arred(m.taxa), vendas: m.vendas })),
      elo: { valor: arred(somaCartao(cartoes.filter(eElo))), taxa: arred(somaCartao(cartoes.filter(eElo), 'taxa')) },
      // a tabela em uso hoje: só os planos ativos
      tabela: cartoes.filter((c) => !c.INATIVO).sort((a, b) => num(a.TAXAADM) - num(b.TAXAADM)).map((c) => ({ nome: txt(c.NOME), taxa: num(c.TAXAADM), valor: arred(num(c.VALOR)) })),
    },
    tarifas: [...tarifas.values()].sort((a, b) => b.valor - a.valor).map((t) => ({
      nome: t.nome, valor: arred(t.valor), qtd: t.qtd,
      bancos: [...t.bancos].sort((a, b) => b[1] - a[1]).map(([nome, valor]) => ({ nome, valor: arred(valor) })),
    })),
    // o que se repete em pelo menos 6 dos 12 meses
    fixas: [...fixas.values()].filter((f) => f.meses.size >= 6).sort((a, b) => b.valor - a.valor)
      .map((f) => ({ nome: f.nome, tipo: f.tipo, valor: arred(f.valor), meses: f.meses.size })),
  }

  const saldoCaixa = arred(num(caixa[0]?.SALDO))
  const saldos = {
    contas: [{ nome: 'Caixa (dinheiro)', saldo: saldoCaixa }, ...contas.map((c) => ({ nome: txt(c.NOME), saldo: arred(num(c.SALDO)) })).filter((c) => Math.abs(c.saldo) >= 0.01).sort((a, b) => b.saldo - a.saldo)],
  }
  saldos.total = arred(saldos.contas.reduce((s, c) => s + c.saldo, 0))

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
    saldos,
    faturamento,
    analise,
    custos,
    mercado: lerMercado(),
    devedores: [...devedores.values()].sort((a, b) => b.valor - a.valor).slice(0, 40),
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
  await enviar(sessao, 'painel_dados', { area: 'vendas', gerado_em: geradoEm, dados: {
    sumidos,
    orcamentos: emAberto,
    funil: { 30: funil(30), 90: funil(90) },
    orcadosHoje: { qtd: doDia(orcs).length, valor: soma(doDia(orcs)) },
  } })
  await enviar(sessao, 'painel_dados', { area: 'financeiro', gerado_em: geradoEm, dados: financeiro })
  const t = (l) => `${l.length} (R$ ${Math.round(l.reduce((s, x) => s + x.valor, 0))})`
  console.log(`${geradoEm} | painel enviado`)
  console.log(`sumidos ${sumidos.length} | orçamentos sem resposta ${t(semResposta)} | conversão 30 dias ${funil(30).total.fechados}/${funil(30).total.orcados}`)
  console.log(`saldo R$ ${Math.round(saldos.total)} | faturado no mês R$ ${Math.round(faturamento.mes.valor)} | no ano R$ ${Math.round(faturamento.ano.valor)}`)
  console.log(`7 dias: receber ${t(financeiro.receber.seteDias)} | pagar ${t(financeiro.pagar.seteDias)} | atrasado a receber ${t(financeiro.receber.atrasados)} | compras em andamento ${t(financeiro.compras)}`)
}

main().catch((e) => {
  console.error('Falhou:', e.message || e)
  process.exit(1)
})
