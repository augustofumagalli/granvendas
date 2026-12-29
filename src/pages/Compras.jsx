import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { brl } from '../lib/format'
import { sugerir, escolha, ultimaCompra, menorCompra, foraDoTeto, semAcento, numero } from '../lib/compras'
import { useToast } from '../context/ToastContext'
import { supabase } from '../lib/supabase'

// Quantidades, itens incluídos e cotações ficam no banco: toda a equipe vê o mesmo pedido.
const montarRascunho = (pedido, cotacoes) => {
  const r = { qtd: {}, cotacoes: {}, incluidos: [], retirados: [] }
  for (const p of pedido) {
    if (p.qtd !== null) r.qtd[p.codigo] = Number(p.qtd)
    if (p.incluido) r.incluidos.push(p.codigo)
    if (p.retirado) r.retirados.push(p.codigo)
  }
  for (const c of cotacoes) (r.cotacoes[c.codigo] ||= []).push({ forn: c.fornecedor, preco: Number(c.preco) })
  return r
}

const n = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 })
// saída por mês é uma média: mostra inteiro para peça e uma casa para metro, quilo e litro
const FRACIONADAS = ['MT', 'M', 'KG', 'LT', 'L', 'M2', 'M3']
const saidaMes = (l) => {
  const v = l.porDia * 30
  if (v > 0 && v < 1) return 'menos de 1'
  return v.toLocaleString('pt-BR', { maximumFractionDigits: FRACIONADAS.includes(String(l.unidade).toUpperCase()) ? 1 : 0 })
}
const dataBr = (d) => d.split('-').reverse().join('/')
const contem = (texto, busca) => {
  const alvo = semAcento(texto)
  return semAcento(busca).split(/\s+/).filter(Boolean).every((t) => alvo.includes(t))
}
const noGrupo = (l, grupo) => l.grupo === grupo || l.grupo.startsWith(`${grupo} › `)
const temFornecedor = (l, forn, cotacoes = []) => [...l.fornecedores, ...cotacoes].some((f) => f.forn === forn)

const mil = (v) => `R$ ${Math.round(v / 1000).toLocaleString('pt-BR')} mil`
const haDoisAnos = () => new Date(Date.now() - 730 * 86400000).toISOString().slice(0, 10)
const lembrado = (chave, padrao) => Number(localStorage.getItem(chave)) || padrao

export default function Compras() {
  const toast = useToast()
  const [dados, setDados] = useState(null)
  const [erro, setErro] = useState('')
  const [rascunho, setRascunho] = useState(() => montarRascunho([], []))
  const [dias, setDias] = useState(() => lembrado('compras.dias', 30))
  const [meses, setMeses] = useState(() => lembrado('compras.meses', 3))
  const [grupo, setGrupo] = useState('')
  const [fornecedor, setFornecedor] = useState('')
  const [busca, setBusca] = useState('')
  const [todos, setTodos] = useState(false)
  const [antigos, setAntigos] = useState(false)
  const [negativos, setNegativos] = useState(false)
  const [agrupar, setAgrupar] = useState(false)
  const [teto, setTeto] = useState(() => localStorage.getItem('compras.teto') || '')
  const [historico, setHistorico] = useState([])
  const [aberto, setAberto] = useState(null)
  const [verAnalise, setVerAnalise] = useState(false)
  const [verOportunidades, setVerOportunidades] = useState(false)
  // coluna e sentido da ordenação; 'urgencia' é a ordem do que precisa ser pedido antes
  const [ordem, setOrdemBruta] = useState(() => localStorage.getItem('compras.ordem') || 'ultima:desc')
  const setOrdem = (o) => { localStorage.setItem('compras.ordem', o); setOrdemBruta(o) }

  const carregar = useCallback(async () => {
    const [d, p, c, h] = await Promise.all([
      supabase.from('compras_dados').select('gerado_em,dados').maybeSingle(),
      supabase.from('compras_pedido').select('*'),
      supabase.from('compras_cotacoes').select('*'),
      supabase.from('compras_historico').select('*').gte('dia', new Date(Date.now() - 31 * 86400000).toISOString().slice(0, 10)),
    ])
    if (d.error || p.error || c.error) return setErro('Não consegui carregar as compras. Verifique a internet e abra de novo.')
    if (!d.data) return setErro('Seu usuário ainda não tem acesso às compras. Peça a liberação ao Augusto.')
    setErro('')
    setRascunho(montarRascunho(p.data, c.data))
    setHistorico((h.data || []).sort((a, b) => a.dia.localeCompare(b.dia)))
    setDados({ geradoEm: d.data.gerado_em, ...d.data.dados })
  }, [])

  // recarrega ao voltar para a tela, para ver o que os outros compradores mudaram
  useEffect(() => {
    carregar()
    const voltar = () => document.visibilityState === 'visible' && carregar()
    document.addEventListener('visibilitychange', voltar)
    return () => document.removeEventListener('visibilitychange', voltar)
  }, [carregar])

  useEffect(() => {
    localStorage.setItem('compras.dias', dias)
    localStorage.setItem('compras.meses', meses)
    localStorage.setItem('compras.teto', teto)
  }, [dias, meses, teto])

  const linhas = useMemo(() => {
    if (!dados) return []
    const corte = haDoisAnos()
    return dados.itens.map((i) => {
      const cotacoes = rascunho.cotacoes[i.codigo]
      // com um fornecedor escolhido, o preço do pedido é o dele
      const melhor = fornecedor
        ? cotacoes?.find((c) => c.forn === fornecedor) || i.fornecedores.find((f) => f.forn === fornecedor) || null
        : escolha(i, cotacoes)
      // prazo medido do fornecedor do item; sem medida, o prazo geral
      const prazo = dados.fornecedores?.[melhor?.forn]?.prazo ?? dados.prazoPadrao ?? 10
      const s = sugerir(i, dias, meses, prazo)
      // ativo no cadastro, mas sem compra há mais de dois anos
      const antigo = !(i.fornecedores[0]?.data >= corte)
      return { ...i, ...s, prazo, antigo, qtd: rascunho.qtd[i.codigo] ?? s.sugestao, melhor }
    })
  }, [dados, dias, meses, rascunho, fornecedor])

  const precisa = useCallback(
    (l) => ((l.sugestao > 0 && (antigos || !l.antigo)) || rascunho.incluidos.includes(l.codigo)) && !rascunho.retirados.includes(l.codigo),
    [rascunho, antigos]
  )

  const nAntigos = linhas.filter((l) => l.antigo && l.sugestao > 0 && !rascunho.incluidos.includes(l.codigo) && !rascunho.retirados.includes(l.codigo)).length
  const nNegativos = linhas.filter((l) => l.estoque < 0).length

  // incluídos à mão primeiro, depois o que precisa ser pedido antes
  const ordenadas = useMemo(
    () => [...linhas].sort((a, b) =>
      rascunho.incluidos.includes(b.codigo) - rascunho.incluidos.includes(a.codigo) ||
      precisa(b) - precisa(a) ||
      (a.folga ?? 1e9) - (b.folga ?? 1e9) || b.vendas - a.vendas),
    [linhas, rascunho, precisa]
  )

  // cada grupo e subgrupo do SiSCom, com quantos itens dele estão para comprar
  const grupos = useMemo(() => {
    const m = new Map()
    for (const l of linhas) {
      const partes = l.grupo.split(' › ')
      partes.forEach((_, i) => {
        const g = partes.slice(0, i + 1).join(' › ')
        m.set(g, (m.get(g) || 0) + (precisa(l) ? 1 : 0))
      })
    }
    return [...m].sort(([a], [b]) => a.localeCompare(b, 'pt-BR')).map(([valor, qtd]) => {
      const partes = valor.split(' › ')
      return { valor, rotulo: partes.at(-1), acima: partes.slice(0, -1).join(' › '), nivel: partes.length - 1, qtd }
    })
  }, [linhas, precisa])

  const fornecedores = useMemo(() => {
    const m = new Map()
    // só os fornecedores do grupo escolhido, para o filtro nunca dar lista vazia
    for (const l of linhas.filter((x) => !grupo || noGrupo(x, grupo))) {
      const nomes = new Set([...l.fornecedores, ...(rascunho.cotacoes[l.codigo] || [])].map((f) => f.forn))
      for (const f of nomes) m.set(f, (m.get(f) || 0) + (precisa(l) ? 1 : 0))
    }
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))
      .map(([valor, qtd]) => ({ valor, rotulo: valor, qtd }))
  }, [linhas, precisa, rascunho, grupo])

  const visiveis = ordenadas.filter((l) =>
    // a busca por nome olha todos os produtos; sem busca, só o que precisa comprar
    (negativos ? l.estoque < 0 : busca || precisa(l) || (todos && (antigos || !l.antigo))) &&
    (!grupo || noGrupo(l, grupo)) &&
    (!fornecedor || temFornecedor(l, fornecedor, rascunho.cotacoes[l.codigo])) &&
    contem(`${l.codigo} ${l.descricao}`, busca)
  )

  const fora = foraDoTeto(visiveis.filter(precisa), numero(teto))
  const pedido = () => visiveis.filter((l) => precisa(l) && l.qtd > 0 && !fora.has(l.codigo))
  const total = pedido().reduce((s, l) => s + l.qtd * (l.melhor?.preco || 0), 0)
  const semPreco = pedido().filter((l) => !l.melhor).length

  // agrupado: fornecedores com a maior compra primeiro, cada um com o seu subtotal
  const grupoForn = (l) => l.melhor?.forn || 'Sem fornecedor'
  const subtotais = new Map()
  for (const l of pedido()) {
    const t = subtotais.get(grupoForn(l)) || { itens: 0, valor: 0 }
    subtotais.set(grupoForn(l), { itens: t.itens + 1, valor: t.valor + l.qtd * (l.melhor?.preco || 0) })
  }
  const ultimaDe = (l) => (fornecedor ? l.fornecedores.find((f) => f.forn === fornecedor) || null : ultimaCompra(l))
  const valorDe = {
    produto: (l) => l.descricao,
    estoque: (l) => l.estoque,
    saida: (l) => l.porDia,
    ultima: (l) => ultimaDe(l)?.data,
    pago: (l) => ultimaDe(l)?.preco,
    menor: (l) => menorCompra(l)?.preco,
    comprar: (l) => l.qtd,
    total: (l) => (precisa(l) && l.melhor && l.qtd > 0 ? l.qtd * l.melhor.preco : null),
  }
  const [coluna, sentido] = ordem.split(':')
  const vazio = (v) => v == null || v === ''
  // quem não tem o dado (sem compra registrada, por exemplo) fica sempre no fim
  const naOrdem = !valorDe[coluna] ? visiveis : [...visiveis].sort((a, b) => {
    const va = valorDe[coluna](a), vb = valorDe[coluna](b)
    if (vazio(va) || vazio(vb)) return vazio(va) - vazio(vb)
    const c = typeof va === 'string' ? va.localeCompare(vb, 'pt-BR') : va - vb
    return sentido === 'asc' ? c : -c
  })
  const Th = ({ col, num, children }) => (
    <th className={num ? 'num' : ''}>
      <button
        className={'ordenar' + (coluna === col ? ' on' : '')}
        title="Clique para ordenar; clique de novo para inverter"
        onClick={() => setOrdem(coluna === col ? `${col}:${sentido === 'desc' ? 'asc' : 'desc'}` : `${col}:${col === 'produto' ? 'asc' : 'desc'}`)}
      >
        {children}{coluna === col ? (sentido === 'asc' ? ' ▲' : ' ▼') : ''}
      </button>
    </th>
  )
  const emOrdem = agrupar
    ? [...naOrdem].sort((a, b) => (subtotais.get(grupoForn(b))?.valor || 0) - (subtotais.get(grupoForn(a))?.valor || 0) || grupoForn(a).localeCompare(grupoForn(b)))
    : naOrdem
  const mostradas = emOrdem.slice(0, 300)

  const hoje = historico.at(-1)?.resumo
  const antes = historico.length > 1 ? historico[0] : null

  // grava no banco e, se falhar, avisa e volta ao que está salvo
  const gravar = async (consulta) => {
    const { error } = await consulta
    if (error) {
      toast('Não consegui salvar. Verifique a internet.')
      carregar()
    }
  }

  const salvarPedido = (codigo, novo) => {
    setRascunho(novo)
    gravar(supabase.from('compras_pedido').upsert({
      codigo,
      // guarda o que o sistema sugeria, para medir depois onde o comprador mudou
      sugerido: linhas.find((l) => l.codigo === codigo)?.sugestao ?? null,
      qtd: novo.qtd[codigo] ?? null,
      incluido: novo.incluidos.includes(codigo),
      retirado: novo.retirados.includes(codigo),
      atualizado_em: new Date().toISOString(),
    }))
  }

  const incluir = (l, qtd) => ({
    ...rascunho,
    qtd: qtd === undefined ? rascunho.qtd : { ...rascunho.qtd, [l.codigo]: qtd },
    incluidos: l.sugestao > 0 ? rascunho.incluidos : [...new Set([...rascunho.incluidos, l.codigo])],
    retirados: rascunho.retirados.filter((c) => c !== l.codigo),
  })

  const retirar = (codigo) =>
    salvarPedido(codigo, { ...rascunho, incluidos: rascunho.incluidos.filter((c) => c !== codigo), retirados: [...rascunho.retirados, codigo] })

  const salvarCotacao = (codigo, c) => {
    const outras = (rascunho.cotacoes[codigo] || []).filter((x) => x.forn !== c.forn)
    setRascunho({ ...rascunho, cotacoes: { ...rascunho.cotacoes, [codigo]: [...outras, c] } })
    gravar(supabase.from('compras_cotacoes').upsert({ codigo, fornecedor: c.forn, preco: c.preco, criado_em: new Date().toISOString() }))
  }

  const apagarCotacao = (codigo, forn) => {
    setRascunho({ ...rascunho, cotacoes: { ...rascunho.cotacoes, [codigo]: (rascunho.cotacoes[codigo] || []).filter((x) => x.forn !== forn) } })
    gravar(supabase.from('compras_cotacoes').delete().match({ codigo, fornecedor: forn }))
  }

  // aceita a sugestão inteira: volta todas as quantidades ao sugerido e mostra o pedido por fornecedor
  const comprarSugerido = () => {
    const mexido = Object.keys(rascunho.qtd).length || rascunho.incluidos.length || rascunho.retirados.length
    if (mexido && !window.confirm('Usar a quantidade sugerida em todos os itens? As quantidades digitadas e os itens incluídos ou retirados pela equipe são apagados. As cotações ficam.')) return
    if (mexido) {
      setRascunho({ ...rascunho, qtd: {}, incluidos: [], retirados: [] })
      gravar(supabase.from('compras_pedido').delete().gt('codigo', -1))
    }
    setAgrupar(true)
    toast('Pedido montado com as quantidades sugeridas, separado por fornecedor.')
  }

  const copiar = async () => {
    const texto = pedido().map((l) => `${n(l.qtd)} ${l.unidade} - ${l.descricao}`).join('\n')
    try {
      await navigator.clipboard.writeText(`Pedido de cotação - Grantubos\n\n${texto}`)
      toast('Lista copiada (sem preços), pronta para mandar ao fornecedor.')
    } catch {
      toast('Não consegui copiar neste navegador. Use o Excel.')
    }
  }

  const excel = () => {
    const planilha = XLSX.utils.json_to_sheet(pedido().map((l) => ({
      Código: l.codigo,
      Produto: l.descricao,
      Unidade: l.unidade,
      Quantidade: l.qtd,
      Fornecedor: l.melhor?.forn || '',
      'Preço unitário': l.melhor?.preco || '',
      Total: l.melhor ? Math.round(l.qtd * l.melhor.preco * 100) / 100 : '',
    })))
    const livro = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(livro, planilha, 'Pedido')
    XLSX.writeFile(livro, `pedido-compra-${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  // Enter pula para a quantidade do próximo item
  const proximo = (e) => {
    if (e.key !== 'Enter') return
    const campos = [...document.querySelectorAll('.compras .qtd')]
    const prox = campos[campos.indexOf(e.target) + 1]
    if (prox) { prox.focus(); prox.select() } else e.target.blur()
  }

  if (erro) return <div className="empty">{erro}</div>
  if (!dados) return <div className="spin" />

  return (
    <div className="compras">
      <div className="compras-topo">
        <div className="compras-resumo">
          <strong>Sugestão de compras</strong>
          <span>{pedido().length} itens</span>
          <span className="valor">{brl(total)}</span>
          {semPreco > 0 && <span className="muted">{semPreco} sem preço</span>}
          {fora.size > 0 && <span className="muted">{fora.size} fora do teto</span>}
          {nNegativos > 0 && (
            <button className={`chip-negativo ${negativos ? 'on' : ''}`} onClick={() => setNegativos(!negativos)} aria-pressed={negativos}>
              ⚠ {nNegativos} com estoque negativo
            </button>
          )}
          <span className="muted">SiSCom {new Date(dados.geradoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
        </div>
        <div className="compras-filtros">
          <label className="larga">
            Produto
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou código (procura em todos)" />
          </label>
          <Escolher rotulo="Grupo" valor={grupo} opcoes={grupos} mudar={(g) => { setGrupo(g); setFornecedor('') }} />
          <Escolher rotulo="Fornecedor" valor={fornecedor} opcoes={fornecedores} mudar={setFornecedor} />
          <label>
            Média de
            <select value={meses} onChange={(e) => setMeses(Number(e.target.value))}>
              {[2, 3, 4].map((m) => <option key={m} value={m}>{m} meses</option>)}
            </select>
          </label>
          <label>
            Comprar para
            <select value={dias} onChange={(e) => setDias(Number(e.target.value))}>
              {[15, 30, 45, 60, 90, 120].map((d) => <option key={d} value={d}>{d} dias</option>)}
            </select>
          </label>
          <label>
            Teto (R$)
            <input value={teto} onChange={(e) => setTeto(e.target.value)} inputMode="decimal" placeholder="Sem teto" />
          </label>
        </div>
        <div className="compras-acoes">
          <label className="ordenar-por">Ordenar por{' '}
            <select value={ordem} onChange={(e) => setOrdem(e.target.value)}>
              <option value="ultima:desc">Última compra: mais recente</option>
              <option value="ultima:asc">Última compra: mais antiga</option>
              <option value="pago:desc">Preço pago: maior</option>
              <option value="pago:asc">Preço pago: menor</option>
              <option value="total:desc">Total: maior</option>
              <option value="total:asc">Total: menor</option>
              <option value="urgencia:asc">Mais urgente primeiro</option>
              {!['ultima', 'pago', 'total', 'urgencia'].includes(coluna) && <option value={ordem}>Coluna clicada</option>}
            </select>
          </label>
          <label><input type="checkbox" checked={agrupar} onChange={(e) => setAgrupar(e.target.checked)} /> Agrupar por fornecedor</label>
          <label><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> Mostrar o que não precisa comprar</label>
          <label><input type="checkbox" checked={antigos} onChange={(e) => setAntigos(e.target.checked)} /> Sem compra há mais de 2 anos{nAntigos > 0 && !antigos && ` (${nAntigos} escondidos)`}</label>
          <span className="spacer" />
          {dados.oportunidades?.produtos?.length > 0 && (
            <button className="btn btn-sm btn-outline" onClick={() => setVerOportunidades(!verOportunidades)}>{verOportunidades ? 'Esconder oportunidades' : 'Oportunidades de mercado'}</button>
          )}
          <button className="btn btn-sm btn-outline" onClick={() => setVerAnalise(!verAnalise)}>{verAnalise ? 'Esconder análise' : 'Ver análise'}</button>
          <button className="btn btn-sm" onClick={comprarSugerido}>Comprar sugerido</button>
          <button className="btn btn-sm btn-outline" onClick={copiar}>Copiar para cotar</button>
          <button className="btn btn-sm btn-outline" onClick={excel}>Baixar Excel</button>
        </div>
      </div>

      {hoje && (
        <div className="muted compras-indicadores">
          Hoje: {hoje.faltas} itens que giram estão zerados · {mil(hoje.valorEstoque)} em estoque · {mil(hoje.valorParado)} em itens sem saída há 4 meses
          {antes && ` · em ${dataBr(antes.dia)}: ${antes.resumo.faltas} zerados, ${mil(antes.resumo.valorParado)} parados`}
        </div>
      )}

      {verOportunidades && <Oportunidades o={dados.oportunidades} itens={dados.itens} />}
      {verAnalise && <Analise linhas={linhas} precisa={precisa} hoje={hoje} />}

      <div className="compras-rolagem">
        <table>
          <thead>
            <tr>
              <Th col="produto">Produto</Th>
              <Th col="estoque" num>Estoque</Th>
              <Th col="saida" num>Saída/mês</Th>
              <Th col="ultima">Última compra</Th>
              <Th col="pago" num>Preço pago</Th>
              <Th col="menor">Menor preço já pago</Th>
              <th>Cotação</th>
              <Th col="comprar" num>Comprar</Th>
              <Th col="total" num>Total</Th>
            </tr>
          </thead>
          <tbody>
            {mostradas.map((l, idx) => {
              const cabeca = agrupar && (idx === 0 || grupoForn(mostradas[idx - 1]) !== grupoForn(l)) ? grupoForn(l) : null
              const info = dados.fornecedores?.[cabeca]
              // com um fornecedor escolhido, mostra a última compra feita dele
              const ultima = ultimaDe(l)
              const menor = menorCompra(l)
              const cotacoes = rascunho.cotacoes[l.codigo] || []
              const cot = cotacoes.length ? cotacoes.reduce((a, b) => (b.preco < a.preco ? b : a)) : null
              const marcado = precisa(l)
              const abrir = aberto === l.codigo
              return (
                <Fragment key={l.codigo}>
                  {cabeca && (
                    <tr className="cabeca-forn">
                      <td colSpan="9">
                        <strong>{cabeca}</strong>
                        {subtotais.get(cabeca) && <> · {subtotais.get(cabeca).itens} itens · <b>{brl(subtotais.get(cabeca).valor)}</b></>}
                        {info?.prazo != null && <> · entrega em cerca de {info.prazo} dias</>}
                        {info?.pedidoTipico > 0 && <> · as compras costumam ser de {brl(info.pedidoTipico)}</>}
                        {cabeca !== 'Sem fornecedor' && fornecedor !== cabeca && <button className="link" onClick={() => setFornecedor(cabeca)}>ver só este</button>}
                      </td>
                    </tr>
                  )}
                  <tr className={`${marcado && !fora.has(l.codigo) ? '' : 'fora'} ${abrir ? 'aberta' : ''} ${l.estoque < 0 ? 'negativo' : ''}`}>
                    <td className="produto">
                      <button onClick={() => setAberto(abrir ? null : l.codigo)} aria-expanded={abrir}>
                        {abrir ? '▾' : '▸'} {l.descricao}
                      </button>
                      <div className="muted">
                        {l.codigo}
                        {marcado && l.folga !== null && l.folga <= 7 && (
                          <span className="badge badge-laranja">{l.cobertura === 0 ? 'sem estoque' : l.folga <= 0 ? 'pedir já' : `pedir em até ${l.folga} d`}</span>
                        )}
                        {l.perfil === 'pontual' && <span className="badge badge-azul" title="Só uma saída no período: não é item de giro">venda esporádica</span>}
                        {l.perfil === 'irregular' && <span className="badge" title="Sai em menos de 4 de cada 10 semanas">sai de vez em quando</span>}
                        {fora.has(l.codigo) && <span className="badge">fora do teto</span>}
                        {l.aCaminho > 0 && <span className="badge badge-verde">a caminho {n(l.aCaminho)}</span>}
                      </div>
                    </td>
                    <td className="num estoque" data-rotulo="Estoque" title={l.estoque < 0 ? 'Saldo negativo no SiSCom: conferir o estoque' : undefined}>
                      {l.estoque < 0 && '⚠ '}{n(l.estoque)} <span className="muted">{l.unidade}</span>
                    </td>
                    <td className="num" data-rotulo="Saída/mês">{saidaMes(l)}</td>
                    <td data-rotulo="Última compra">
                      {ultima ? <>{dataBr(ultima.data)}<div className="muted">{ultima.forn}</div></> : <span className="muted">sem registro</span>}
                    </td>
                    <td className="num forte" data-rotulo="Preço pago">{ultima ? brl(ultima.preco) : '—'}</td>
                    <td data-rotulo="Menor preço">
                      {menor && menor !== ultima ? (
                        <><span className="baixou">{brl(menor.preco)}</span><div className="muted">{menor.forn} · {dataBr(menor.data)}</div></>
                      ) : <span className="muted">{ultima ? 'é a última' : '—'}</span>}
                    </td>
                    <td data-rotulo="Cotação">
                      {cot ? (
                        <><span className={ultima && cot.preco > ultima.preco ? 'subiu' : 'baixou'}>{brl(cot.preco)}</span><div className="muted">{cot.forn}</div></>
                      ) : <button className="link" onClick={() => setAberto(l.codigo)}>+ preço</button>}
                    </td>
                    <td className="num" data-rotulo={`Comprar (${l.unidade})`}>
                      <Quantidade l={l} marcado={marcado} aoTeclar={proximo} salvar={(v) => salvarPedido(l.codigo, incluir(l, v))} />
                      {marcado && <Dica l={l} dias={dias} />}
                    </td>
                    <td className="num" data-rotulo="Total">{marcado && l.melhor && l.qtd > 0 ? brl(l.qtd * l.melhor.preco) : '—'}</td>
                  </tr>
                  {abrir && (
                    <tr className="detalhe">
                      <td colSpan="9">
                        <Detalhe
                          l={l}
                          cotacoes={cotacoes}
                          fornecedores={fornecedores}
                          marcado={marcado}
                          salvar={(c) => salvarCotacao(l.codigo, c)}
                          apagar={(f) => apagarCotacao(l.codigo, f)}
                          retirar={() => retirar(l.codigo)}
                          adicionar={() => salvarPedido(l.codigo, incluir(l))}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
        {!visiveis.length && <div className="empty">Nada a comprar com este filtro.</div>}
        {visiveis.length > mostradas.length && (
          <div className="empty">Mostrando {mostradas.length} de {visiveis.length}. Escolha um grupo ou digite o nome para ver o resto.</div>
        )}
      </div>
    </div>
  )
}

// lista com campo para digitar (grupos e fornecedores são muitos)
function Escolher({ rotulo, valor, opcoes, mudar }) {
  const [texto, setTexto] = useState(null)
  const achadas = texto === null ? [] : opcoes.filter((o) => contem(o.valor, texto))
  const escolher = (v) => { mudar(v); setTexto(null) }

  return (
    <div className="escolher" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setTexto(null)}>
      <label>
        {rotulo}
        <input
          value={texto ?? valor.split(' › ').at(-1)}
          placeholder="Todos (digite para procurar)"
          onFocus={() => setTexto('')}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && achadas[0]) { escolher(achadas[0].valor); e.target.blur() }
            if (e.key === 'Escape') e.target.blur()
          }}
        />
      </label>
      {valor && texto === null && <button className="limpar" aria-label={`Limpar ${rotulo}`} onClick={() => mudar('')}>✕</button>}
      {texto !== null && (
        <div className="opcoes">
          <button onMouseDown={(e) => e.preventDefault()} onClick={(e) => { escolher(''); e.target.blur() }}>Todos</button>
          {achadas.map((o) => (
            <button key={o.valor} style={{ paddingLeft: 10 + (texto ? 0 : (o.nivel || 0) * 14) }}
              onMouseDown={(e) => e.preventDefault()} onClick={() => { escolher(o.valor); document.activeElement.blur() }}>
              <span>{o.rotulo}{texto && o.acima && <small> em {o.acima}</small>}</span>
              {o.qtd > 0 && <b>{o.qtd}</b>}
            </button>
          ))}
          {!achadas.length && <div className="muted">Nada encontrado</div>}
        </div>
      )}
    </div>
  )
}

function Quantidade({ l, marcado, aoTeclar, salvar }) {
  const [digitado, setDigitado] = useState(null)
  return (
    <input
      className="qtd" type="number" min="0" step={l.multiplo || 1} aria-label={`Comprar ${l.descricao}`}
      value={digitado ?? (marcado ? l.qtd : '')}
      placeholder="0"
      onFocus={(e) => e.target.select()}
      onKeyDown={aoTeclar}
      onChange={(e) => setDigitado(e.target.value)}
      onBlur={() => {
        if (digitado === null) return
        const v = Math.max(0, Number(digitado) || 0)
        if (v !== (marcado ? l.qtd : 0)) salvar(v)
        setDigitado(null)
      }}
    />
  )
}

// Diz, em palavras, se a quantidade é pouca, muita ou na medida
function Dica({ l, dias }) {
  if (!(l.qtd > 0)) return null
  if (l.perfil === 'pontual') return <div className="dica aviso-dica">esporádico: compre só sob encomenda</div>
  if (!(l.porDia > 0)) return null
  const dura = Math.round((Math.max(l.estoque, 0) + (l.aCaminho || 0) + l.qtd) / l.porDia)
  const precisa = l.prazo + dias
  if (l.qtd < l.sugestao * 0.6 && dura < precisa * 0.8) return <div className="dica pouco">pouco: dura {dura} dias, e a próxima compra só chega em {precisa}</div>
  if (l.qtd > l.sugestao * 1.6 && dura > precisa * 1.6) return <div className="dica muito">muito: estoque para {dura} dias</div>
  return <div className="dica">dura cerca de {dura} dias</div>
}

// O que o mercado procura, quanto custa lá fora e de quem dá para comprar (pesquisa semanal)
const MARGEM = 0.3
function Oportunidades({ o, itens }) {
  const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '')
  return (
    <div className="compras-analise oportunidades">
      <b>Oportunidades de mercado</b>{' '}
      <span className="muted">pesquisa automática do Claude, toda segunda-feira · última em {dataBr(o.pesquisadoEm)} · buscas no Google por mês na {o.regiao || 'região'} · só fabricantes que eu confirmei que existem; preço de revenda é sempre a cotar</span>
      <div className="oportunidades-lista">
        {o.produtos.map((p) => {
          const meus = p.palavras.length ? itens.filter((i) => p.palavras.some((w) => i.descricao.toUpperCase().includes(w))) : []
          const zerados = meus.filter((i) => i.estoque <= 0).length
          return (
            <div key={p.nome}>
              <div className="oportunidade-topo">
                <b>{p.nome}</b>
                <span className="badge badge-azul">{n(p.buscasMes)} buscas/mês</span>
                {meus.length ? <span className="badge badge-verde">já vendemos: {meus.length} itens</span> : <span className="badge badge-laranja">ainda não vendemos</span>}
                {zerados > 0 && <span className="badge">{zerados} sem estoque hoje</span>}
                {p.desde === o.pesquisadoEm && <span className="badge">novo</span>}
              </div>
              <div className="muted">{p.termos.map((t) => `"${t.termo}" ${n(t.buscas)}`).join(' · ')}</div>
              {p.preco?.de > 0 ? (
                <p><b>Preço no mercado:</b> de {brl(p.preco.de)} a {brl(p.preco.ate)} ({p.preco.unidade}). {p.preco.obs}{' '}
                  <b>Conta da margem:</b> para vender pelo menor preço ({brl(p.preco.de)}) com {MARGEM * 100}% de margem, o custo precisa ficar em até {brl(p.preco.de * (1 - MARGEM))}; vendendo a {brl((p.preco.de + p.preco.ate) / 2)}, até {brl(((p.preco.de + p.preco.ate) / 2) * (1 - MARGEM))}. Conta simples, sem imposto e frete.</p>
              ) : <p><b>Preço no mercado:</b> ainda sem referência confiável.</p>}
              <p><b>Minha sugestão:</b> {p.sugestao.replace(/^Minha sugestão:\s*/i, '')}</p>
              <p><b>De quem comprar:</b></p>
              <ul>
                {p.fornecedores.map((f) => (
                  <li key={f.nome}><a href={f.link} target="_blank" rel="noopener noreferrer"><b>{f.nome}</b></a>: {f.oque}</li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// Resumo didático da lista: o que comprar já, o que é esporádico e onde há estoque demais
function Analise({ linhas, precisa, hoje }) {
  const valor = (l) => Math.max(l.estoque, 0) * (ultimaCompra(l)?.preco || 0)
  const naLista = linhas.filter(precisa)
  const urgentes = naLista.filter((l) => l.perfil !== 'pontual' && (l.folga ?? 1) <= 0)
  const esporadicos = linhas.filter((l) => l.perfil === 'pontual' && l.estoque > 0)
  const sobrando = linhas.filter((l) => l.porDia > 0 && l.estoque / l.porDia > 180).sort((a, b) => valor(b) - valor(a))
  const total = (l) => brl(l.reduce((s, x) => s + valor(x), 0))
  return (
    <div className="compras-analise">
      <b>Minha sugestão para a compra de hoje</b> <span className="muted">(feita pelo Claude com as saídas do SiSCom; a decisão é de quem compra)</span>
      <ul>
        <li><b>Comprar primeiro:</b> {urgentes.length} itens já passaram do ponto de pedido. São os marcados com "pedir já" ou "sem estoque". Se o dinheiro for curto, use o campo Teto e o sistema escolhe o que não pode faltar.</li>
        <li><b>Como ler a quantidade:</b> embaixo de cada quantidade aparece quantos dias ela dura. "Pouco" quer dizer que acaba antes de a próxima compra chegar; "muito" quer dizer dinheiro parado na prateleira.</li>
        <li><b>Venda esporádica:</b> {esporadicos.length} itens em estoque tiveram só uma saída no período ({total(esporadicos)} parados neles). Não são itens de giro: minha sugestão é comprar só com o pedido do cliente na mão.</li>
        <li><b>Onde não comprar:</b> {sobrando.length} itens têm estoque para mais de 6 meses ({total(sobrando)}).{sobrando.length > 0 && <> Os maiores: {sobrando.slice(0, 4).map((l) => `${l.descricao} (${Math.round(l.estoque / l.porDia / 30)} meses)`).join('; ')}.</>}</li>
        {hoje && <li><b>Dinheiro parado:</b> {brl(hoje.valorParado)} em itens sem nenhuma saída há 4 meses. Vale uma promoção ou oferecer esses itens nos orçamentos antes de comprar parecido.</li>}
      </ul>
    </div>
  )
}

function Detalhe({ l, cotacoes, fornecedores, marcado, salvar, apagar, retirar, adicionar }) {
  const [forn, setForn] = useState('')
  const [preco, setPreco] = useState('')
  const ultima = ultimaCompra(l)
  // abre da compra mais recente para a mais antiga; a cotação atual (sem data) conta como a mais nova
  const [ordem, setOrdem] = useState('data:desc')
  const [coluna, sentido] = ordem.split(':')
  const valor = (c) => (coluna === 'preco' ? c.preco : new Date(c.data || '9999-12-31').getTime())
  const comparar = [...cotacoes, ...l.fornecedores].sort((a, b) => (sentido === 'asc' ? valor(a) - valor(b) : valor(b) - valor(a)))
  const titulo = (col, texto) => (
    <button className={'ordenar' + (coluna === col ? ' on' : '')} title="Clique para ordenar; clique de novo para inverter" onClick={() => setOrdem(coluna === col ? `${col}:${sentido === 'desc' ? 'asc' : 'desc'}` : `${col}:${col === 'preco' ? 'asc' : 'desc'}`)}>
      {texto}{coluna === col ? (sentido === 'asc' ? ' ▲' : ' ▼') : ''}
    </button>
  )

  const gravar = (e) => {
    e.preventDefault()
    const p = numero(preco)
    if (!forn.trim() || p <= 0) return
    salvar({ forn: forn.trim(), preco: p })
    setForn('')
    setPreco('')
  }

  return (
    <div className="detalhe-caixa">
      <div className="muted">
        Grupo {l.grupo} · {l.vendas} saídas e {n(l.consumo)} {l.unidade} no período · entrega em cerca de {l.prazo} dias
        {l.seguranca > 0 && ` · segurança de ${n(l.seguranca)} ${l.unidade}`}
      </div>
      {l.diasSemEstoque > 0 && <div className="aviso">Ficou {l.diasSemEstoque} dias sem estoque no período: a média foi corrigida para não contar esses dias.</div>}
      {l.orcadoSemEstoque > 0 && <div className="aviso">Orçado nos últimos 30 dias sem ter estoque: {n(l.orcadoSemEstoque)} {l.unidade}.</div>}
      {l.perfil === 'pontual' && <div className="aviso">Só uma saída no período: o sistema não sugere repor. Compre sob encomenda.</div>}
      {l.estoque < 0 && <div className="aviso">Saldo negativo no SiSCom: confira o estoque antes de comprar.</div>}
      <table>
        <thead><tr><th>Fornecedor</th><th>{titulo('data', 'Quando')}</th><th className="num">Quantidade</th><th className="num">{titulo('preco', 'Preço')}</th><th className="num">Contra a última</th><th /></tr></thead>
        <tbody>
          {comparar.map((c) => (
            <tr key={`${c.forn}-${c.data || 'cot'}`}>
              <td>{c.forn}</td>
              <td>{c.data ? dataBr(c.data) : 'cotação atual'}</td>
              <td className="num">{c.data ? `${n(c.qtd)} ${l.unidade}` : ''}</td>
              <td className="num forte">{brl(c.preco)}</td>
              <td className="num">
                {ultima && c !== ultima && <span className={c.preco > ultima.preco ? 'subiu' : 'baixou'}>{c.preco > ultima.preco ? '+' : ''}{n((c.preco / ultima.preco - 1) * 100)}%</span>}
              </td>
              <td>{!c.data && <button className="link" aria-label={`Apagar cotação de ${c.forn}`} onClick={() => apagar(c.forn)}>apagar</button>}</td>
            </tr>
          ))}
          {!comparar.length && <tr><td colSpan="6" className="muted">Sem compra registrada nos últimos 5 anos.</td></tr>}
        </tbody>
      </table>
      <form className="cotar" onSubmit={gravar}>
        <input aria-label="Fornecedor da cotação" placeholder="Fornecedor" list="fornecedores-cotacao" value={forn} onChange={(e) => setForn(e.target.value)} />
        <datalist id="fornecedores-cotacao">{fornecedores.map((f) => <option key={f.valor} value={f.valor} />)}</datalist>
        <input aria-label="Preço cotado" placeholder="Preço" inputMode="decimal" value={preco} onChange={(e) => setPreco(e.target.value)} />
        <button className="btn btn-sm">Salvar cotação</button>
        <span className="spacer" />
        {marcado
          ? <button type="button" className="link" onClick={retirar}>Tirar da lista</button>
          : <button type="button" className="link" onClick={adicionar}>Incluir na lista</button>}
      </form>
    </div>
  )
}
