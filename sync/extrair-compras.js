// Lê do SiSCom (somente leitura) os dados da tela de Compras e envia para o
// Supabase (tabela compras_dados, visível só para quem está em compras_equipe).
//
//   node extrair-compras.js
const fs = require('fs')
const path = require('path')
const Firebird = require('node-firebird')

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf-8'))
const EMPRESA = cfg.empresa ?? 1
const opts = {
  host: cfg.firebird.host,
  port: cfg.firebird.porta || 3050,
  database: cfg.firebird.banco,
  user: cfg.firebird.usuario || 'SYSDBA',
  password: cfg.firebird.senha || 'masterkey',
}

// códigos de operação (TBTIPOMOVIMENTOSAIDA / ENTRADA): abaixo de 200 é saída
const VENDA = 1
const SAIDAS = [1, 6, 53, 55] // venda, remessa de venda futura, saída por alteração, produção
const SAIDA_ALTERACAO = 53 // venda sem nota ou ajuste de estoque
const ENTRADA_ALTERACAO = 208 // estorna a saída por alteração
const DEVOLUCAO_CLIENTE = 212
const COMPRAS = [201, 207, 232, 234] // compra, importação, matéria-prima, embalagem
const ORCAMENTO = 99
const SEMANAS = 17 // quatro meses, como a análise de compra do SiSCom
const DIAS = SEMANAS * 7

const texto = (campo, tam) =>
  `CAST(CAST(${campo} AS VARCHAR(${tam}) CHARACTER SET WIN1252) AS VARCHAR(${tam * 2}) CHARACTER SET UTF8)`
const num = (v) => Number(v) || 0
const txt = (v) => String(v ?? '').trim()
const data = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null)
const arred = (v) => Math.round(v * 100) / 100

function conectar() {
  return new Promise((ok, erro) => {
    Firebird.attach(opts, (e, db) => {
      if (e) return erro(e)
      db.transaction(Firebird.ISOLATION_READ_COMMITTED_READ_ONLY, (e2, tx) => (e2 ? erro(e2) : ok({ db, tx })))
    })
  })
}

async function main() {
  const { db, tx } = await conectar()
  const q = (sql, params = []) => new Promise((ok, erro) => tx.query(sql, params, (e, r) => (e ? erro(e) : ok(r))))

  const produtos = await q(
    `SELECT CODPRODUTO, ${texto('DESCRICAO', 120)} AS DESCRICAO, ${texto('EMBALAGEM', 10)} AS EMBALAGEM,
            ${texto('UNIDADE', 10)} AS UNIDADE, QTDEMIN, PEDIDOMIN, NM_GRUPO
       FROM TCADPRODUTO WHERE CODEMPRESA = ? AND COALESCE(INATIVO, 0) = 0`,
    [EMPRESA]
  )
  const fornecedores = await q(
    `SELECT CODIGO, ${texto('ABREVIA', 30)} AS ABREVIA, ${texto('RAZAOSOCIAL', 80)} AS RAZAO
       FROM TCADFORNECEDOR WHERE CODEMPRESA = ?`,
    [EMPRESA]
  )
  const grupos = await q(
    `SELECT NUM_GRUPO, MASTERID, ${texto('DESCRICAO', 60)} AS DESCRICAO FROM TBGRUPOPRODUTO WHERE CODEMPRESA = ?`,
    [EMPRESA]
  )
  // tudo o que mexeu no estoque no período, para refazer o saldo dia a dia
  const movimentos = await q(
    `SELECT CODPRODUTO, CODTM, DATAMOVIMENTO, NUMDOCUMENTO, QUANTIDADE, PRECOUNITARIO, SALDOESTOQUE, CHAVELOCAL, CHAVESAIDA
       FROM TBMOVESTOQUE
      WHERE CODEMPRESA = ? AND DATAMOVIMENTO > CURRENT_DATE - ${DIAS} AND DATAMOVIMENTO <= CURRENT_DATE
        AND CODTM <> ${ORCAMENTO}`,
    [EMPRESA]
  )
  const orcamentos = await q(
    `SELECT CODPRODUTO, DATAMOVIMENTO, QUANTIDADE FROM TBMOVESTOQUE
      WHERE CODEMPRESA = ? AND CODTM = ${ORCAMENTO} AND DATAMOVIMENTO > CURRENT_DATE - 30 AND DATAMOVIMENTO <= CURRENT_DATE`,
    [EMPRESA]
  )
  const compras = await q(
    `SELECT CODPRODUTO, CODFORNECEDOR, DATAMOVIMENTO, QUANTIDADE, PRECOUNITARIO
       FROM TBMOVESTOQUE
      WHERE CODEMPRESA = ? AND CODTM IN (${COMPRAS.join(',')}) AND DATAMOVIMENTO > CURRENT_DATE - 1825
      ORDER BY DATAMOVIMENTO DESC`,
    [EMPRESA]
  )
  // itens dos pedidos de compra de dois anos, para medir o prazo real de entrega
  const pedidos = await q(
    `SELECT p.CODFORNECEDOR, p.DATAEMISSAO, i.CODPRODUTO
       FROM TBPEDCOMPRA p
       JOIN TBPEDCOMPRA2 i ON i.CODEMPRESA = p.CODEMPRESA AND i.CHAVEPEDIDO = p.CHAVEPEDIDO
      WHERE p.CODEMPRESA = ? AND p.DATAEMISSAO > CURRENT_DATE - 730`,
    [EMPRESA]
  )
  // saldo após o último movimento (orçamento não mexe no estoque)
  const saldos = await q(
    `SELECT m.CODPRODUTO, m.SALDOESTOQUE, m.CHAVELOCAL, m.CHAVESAIDA
       FROM TBMOVESTOQUE m
       JOIN (SELECT CODPRODUTO, MAX(DATAMOVIMENTO) AS DT FROM TBMOVESTOQUE
              WHERE CODEMPRESA = ? AND CODTM <> ${ORCAMENTO} AND DATAMOVIMENTO <= CURRENT_DATE
              GROUP BY CODPRODUTO) u
         ON u.CODPRODUTO = m.CODPRODUTO AND u.DT = m.DATAMOVIMENTO
      WHERE m.CODEMPRESA = ? AND m.CODTM <> ${ORCAMENTO}`,
    [EMPRESA, EMPRESA]
  )
  const pendentes = await q(
    `SELECT i.CODPRODUTO, i.QUANTIDADE, i.QTENTREGUE, p.DATAEMISSAO, p.CODFORNECEDOR
       FROM TBPEDCOMPRA p
       JOIN TBPEDCOMPRA2 i ON i.CODEMPRESA = p.CODEMPRESA AND i.CHAVEPEDIDO = p.CHAVEPEDIDO
      WHERE p.CODEMPRESA = ? AND p.PENDENTE = 1`,
    [EMPRESA]
  )
  await new Promise((ok) => tx.commit(() => db.detach(ok)))

  const nomeForn = new Map(fornecedores.map((f) => [f.CODIGO, txt(f.ABREVIA) || txt(f.RAZAO) || `Fornecedor ${f.CODIGO}`]))

  // grupos em árvore, como no SiSCom: MASTERID aponta para o grupo de cima
  const porNum = new Map(grupos.map((g) => [g.NUM_GRUPO, g]))
  const caminho = (num) => {
    const nomes = []
    const vistos = new Set()
    for (let g = porNum.get(num); g && !vistos.has(g.NUM_GRUPO); g = porNum.get(g.MASTERID)) {
      vistos.add(g.NUM_GRUPO)
      nomes.unshift(txt(g.DESCRICAO))
    }
    return nomes.join(' › ')
  }

  const estoque = new Map()
  const chaveDe = new Map()
  for (const r of saldos) {
    const chave = Math.max(num(r.CHAVELOCAL), num(r.CHAVESAIDA))
    if (chave >= (chaveDe.get(r.CODPRODUTO) ?? -1)) {
      chaveDe.set(r.CODPRODUTO, chave)
      estoque.set(r.CODPRODUTO, num(r.SALDOESTOQUE))
    }
  }

  const hoje = Date.now()
  const haDias = (d) => Math.floor((hoje - new Date(d).getTime()) / 86400000)
  const mediana = (l) => { const o = [...l].sort((x, y) => x - y); return o[Math.floor(o.length / 2)] }
  const chave = (r) => Math.max(num(r.CHAVELOCAL), num(r.CHAVESAIDA))

  // por produto e por semana (0 = últimos 7 dias): saída, nº de vendas e dias em que havia o que vender
  const porProduto = new Map()
  for (const r of movimentos) {
    const l = porProduto.get(r.CODPRODUTO) ?? []
    l.push(r)
    porProduto.set(r.CODPRODUTO, l)
  }
  const giro = new Map()
  for (const [cod, lista] of porProduto) {
    lista.sort((x, y) => new Date(x.DATAMOVIMENTO) - new Date(y.DATAMOVIMENTO) || chave(x) - chave(y))
    const dia = Array.from({ length: DIAS }, () => ({ saida: 0, alteracao: 0, docs: new Set(), saldo: null, saiu: false }))
    const p = lista[0]
    let saldo = num(p.SALDOESTOQUE) + (p.CODTM < 200 ? num(p.QUANTIDADE) : -num(p.QUANTIDADE)) // saldo antes do período
    let venda = 0
    let qtVenda = 0
    for (const r of lista) {
      const d = dia[Math.min(DIAS - 1, Math.max(0, haDias(r.DATAMOVIMENTO)))]
      const qt = num(r.QUANTIDADE)
      if (r.CODTM === SAIDA_ALTERACAO) d.alteracao += qt
      else if (r.CODTM === ENTRADA_ALTERACAO) d.alteracao -= qt
      else if (SAIDAS.includes(r.CODTM)) d.saida += qt
      else if (r.CODTM === DEVOLUCAO_CLIENTE) d.saida -= qt
      // cada documento de saída conta uma vez (venda, produção, alteração)
      if (SAIDAS.includes(r.CODTM)) d.docs.add(`${r.CODTM}-${r.NUMDOCUMENTO}`)
      if (r.CODTM === VENDA) {
        venda += qt * num(r.PRECOUNITARIO)
        qtVenda += qt
      }
      if (r.CODTM < 200) d.saiu = true
      d.saldo = num(r.SALDOESTOQUE)
    }
    const sem = Array(SEMANAS).fill(0)
    const alt = Array(SEMANAS).fill(0)
    const docs = Array(SEMANAS).fill(0)
    const disp = Array(SEMANAS).fill(0)
    const zerado = new Set()
    for (let i = DIAS - 1; i >= 0; i--) {
      const d = dia[i]
      if (d.saldo !== null) saldo = d.saldo
      const s = Math.floor(i / 7)
      sem[s] += d.saida
      alt[s] += d.alteracao
      docs[s] += d.docs.size
      // dia conta como "tinha estoque" se sobrou saldo ou se algo saiu nele
      if (saldo > 0 || d.saiu) disp[s]++
      else zerado.add(i)
    }
    giro.set(cod, {
      // alteração = venda sem nota ou ajuste: entra o que sobra depois dos estornos
      sem: sem.map((v, i) => arred(v + Math.max(0, alt[i]))),
      docs,
      disp,
      zerado,
      precoVenda: qtVenda > 0 ? arred(venda / qtVenda) : 0,
    })
  }

  // orçado nos últimos 30 dias em dia sem estoque: sinal de venda perdida
  const perdido = new Map()
  for (const r of orcamentos) {
    const g = giro.get(r.CODPRODUTO)
    const semEstoque = g ? g.zerado.has(haDias(r.DATAMOVIMENTO)) : (estoque.get(r.CODPRODUTO) ?? 0) <= 0
    if (semEstoque) perdido.set(r.CODPRODUTO, (perdido.get(r.CODPRODUTO) ?? 0) + num(r.QUANTIDADE))
  }

  const nome = (cod) => nomeForn.get(cod) || `Fornecedor ${cod}`
  const hist = new Map()
  const entradas = new Map() // fornecedor|produto -> datas de entrada
  const cargas = new Map() // fornecedor|dia -> valor que entrou
  for (const r of compras) {
    if (num(r.PRECOUNITARIO) <= 0) continue
    const l = hist.get(r.CODPRODUTO) ?? []
    l.push({ forn: nome(r.CODFORNECEDOR), preco: num(r.PRECOUNITARIO), qtd: num(r.QUANTIDADE), data: data(r.DATAMOVIMENTO) })
    hist.set(r.CODPRODUTO, l)
    const k = `${r.CODFORNECEDOR}|${r.CODPRODUTO}`
    entradas.set(k, [...(entradas.get(k) ?? []), new Date(r.DATAMOVIMENTO).getTime()])
    if (haDias(r.DATAMOVIMENTO) <= 730) {
      const c = `${nome(r.CODFORNECEDOR)}|${data(r.DATAMOVIMENTO)}`
      cargas.set(c, (cargas.get(c) ?? 0) + num(r.QUANTIDADE) * num(r.PRECOUNITARIO))
    }
  }

  // prazo real: do pedido até a primeira entrada do mesmo produto e fornecedor (até 120 dias)
  const prazos = new Map()
  for (const p of pedidos) {
    const emissao = new Date(p.DATAEMISSAO).getTime()
    const chegou = (entradas.get(`${p.CODFORNECEDOR}|${p.CODPRODUTO}`) ?? []).filter((t) => t >= emissao && t <= emissao + 120 * 86400000)
    if (!chegou.length) continue
    const f = nome(p.CODFORNECEDOR)
    prazos.set(f, [...(prazos.get(f) ?? []), Math.round((Math.min(...chegou) - emissao) / 86400000)])
  }
  const prazoPadrao = mediana([...prazos.values()].flat()) ?? 10
  const infoForn = {}
  for (const [f, l] of prazos) if (l.length >= 3) infoForn[f] = { prazo: mediana(l), entregas: l.length }
  const valores = new Map()
  for (const [c, v] of cargas) {
    const f = c.split('|')[0]
    valores.set(f, [...(valores.get(f) ?? []), v])
  }
  for (const [f, l] of valores) if (l.length >= 3) infoForn[f] = { ...infoForn[f], pedidoTipico: Math.round(mediana(l)) }

  // pedidos "pendentes" antigos costumam ser sobra: só contam os dos últimos 90 dias
  const aCaminho = new Map()
  for (const r of pendentes) {
    const falta = num(r.QUANTIDADE) - num(r.QTENTREGUE)
    if (falta <= 0 || hoje - new Date(r.DATAEMISSAO).getTime() > 90 * 86400000) continue
    aCaminho.set(r.CODPRODUTO, (aCaminho.get(r.CODPRODUTO) ?? 0) + falta)
  }

  const itens = produtos.map((p) => {
    const cod = p.CODPRODUTO
    const g = giro.get(cod)
    const historico = hist.get(cod) ?? []
    // última compra de cada fornecedor (a lista já vem da mais nova para a mais antiga)
    const porForn = []
    for (const h of historico) if (!porForn.some((x) => x.forn === h.forn)) porForn.push(h)
    const descricao = txt(p.DESCRICAO) || String(cod)
    const unidade = txt(p.EMBALAGEM) || txt(p.UNIDADE) || 'UN'
    const barra = unidade.toUpperCase() === 'MT' ? Number(descricao.match(/(\d{4})\s*MM\s*$/i)?.[1] || 0) / 1000 : 0
    return {
      codigo: cod,
      descricao,
      unidade,
      multiplo: barra || num(p.PEDIDOMIN) || 0,
      minimo: num(p.QTDEMIN),
      estoque: arred(estoque.get(cod) ?? 0),
      grupo: caminho(p.NM_GRUPO) || 'Sem grupo',
      aCaminho: arred(aCaminho.get(cod) ?? 0),
      fornecedores: porForn.slice(0, 8),
      // só vai o giro de quem teve movimento
      ...(g && { sem: g.sem, docs: g.docs, disp: g.disp, precoVenda: g.precoVenda }),
      ...(perdido.get(cod) && { orcadoSemEstoque: arred(perdido.get(cod)) }),
    }
  })

  // indicadores do dia, para acompanhar se as compras estão acertando
  const custo = (i) => Math.max(0, i.estoque) * (i.fornecedores[0]?.preco ?? 0)
  const gira = (i) => (i.sem ?? []).some((v) => v > 0)
  const resumo = {
    faltas: itens.filter((i) => gira(i) && i.estoque <= 0).length,
    negativos: itens.filter((i) => i.estoque < 0).length,
    valorEstoque: Math.round(itens.reduce((s, i) => s + custo(i), 0)),
    valorParado: Math.round(itens.filter((i) => !gira(i)).reduce((s, i) => s + custo(i), 0)),
  }

  const geradoEm = new Date().toISOString()
  const sessao = await entrar()
  await enviar(sessao, 'compras_dados', { id: 1, gerado_em: geradoEm, dados: { itens, fornecedores: infoForn, prazoPadrao } })
  const d = new Date()
  const dia = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  await enviar(sessao, 'compras_historico', { dia, resumo })
  console.log(`${geradoEm} | compras: ${itens.length} produtos enviados`)
  console.log(`${itens.filter(gira).length} com saída | ${Object.keys(infoForn).length} fornecedores com prazo ou pedido típico (prazo geral ${prazoPadrao} dias)`)
  console.log(`faltas ${resumo.faltas} | negativos ${resumo.negativos} | estoque R$ ${resumo.valorEstoque} | parado R$ ${resumo.valorParado}`)
}

async function entrar() {
  const { url, anonKey, email, senha } = cfg.supabase
  const login = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: senha }),
  })
  const sessao = await login.json()
  if (!login.ok) throw new Error('login no Supabase: ' + (sessao.error_description || sessao.msg || login.status))
  return sessao
}

async function enviar(sessao, tabela, registro) {
  const { url, anonKey } = cfg.supabase
  const r = await fetch(`${url}/rest/v1/${tabela}`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${sessao.access_token}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(registro),
  })
  if (!r.ok) throw new Error(`envio para ${tabela} (${r.status}): ${await r.text()}`)
}

main().catch((e) => {
  console.error('Falhou:', e.message || e)
  process.exit(1)
})
