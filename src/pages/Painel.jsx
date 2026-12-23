import { useEffect, useState } from 'react'
import { brl } from '../lib/format'
import { semAcento } from '../lib/compras'
import { supabase } from '../lib/supabase'

const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '—')
const diaSemana = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })
const soma = (l) => l.reduce((s, t) => s + t.valor, 0)
const contem = (texto, busca) => semAcento(busca).split(/\s+/).filter(Boolean).every((t) => semAcento(texto).includes(t))
const ABAS = [
  { id: 'caixa', rotulo: 'Caixa', area: 'financeiro' },
  { id: 'sumidos', rotulo: 'Clientes sumidos', area: 'vendas' },
  { id: 'orcamentos', rotulo: 'Orçamentos sem resposta', area: 'vendas' },
]

function Whats({ fone, nome }) {
  const n = String(fone || '').replace(/\D/g, '')
  if (n.length < 10) return <span className="muted">sem telefone</span>
  return <a className="link" href={`https://wa.me/55${n}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp de ${nome}`}>WhatsApp</a>
}

export default function Painel() {
  const [areas, setAreas] = useState(null)
  const [erro, setErro] = useState('')
  const [aba, setAba] = useState(null)

  useEffect(() => {
    supabase.from('painel_dados').select('*').then(({ data, error }) => {
      if (error) return setErro('Não consegui carregar o painel. Verifique a internet e abra de novo.')
      if (!data.length) return setErro('Seu usuário ainda não tem acesso ao painel. Peça a liberação ao Augusto.')
      setAreas(Object.fromEntries(data.map((d) => [d.area, d])))
    })
  }, [])

  if (erro) return <div className="empty">{erro}</div>
  if (!areas) return <div className="spin" />

  const abas = ABAS.filter((a) => areas[a.area])
  const atual = abas.find((a) => a.id === aba) || abas[0]
  const dados = areas[atual.area].dados

  return (
    <div className="compras painel">
      <div className="compras-resumo">
        <div className="abas" role="tablist">
          {abas.map((a) => (
            <button key={a.id} role="tab" aria-selected={a.id === atual.id} className={a.id === atual.id ? 'on' : ''} onClick={() => setAba(a.id)}>{a.rotulo}</button>
          ))}
        </div>
        <span className="muted">SiSCom {new Date(areas[atual.area].gerado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
      </div>
      {atual.id === 'caixa' && <Caixa d={dados} abrir={setAba} temVendas={!!areas.vendas} />}
      {atual.id === 'sumidos' && <Sumidos lista={dados.sumidos} />}
      {atual.id === 'orcamentos' && <Orcamentos lista={dados.orcamentos} />}
    </div>
  )
}

function Caixa({ d, abrir, temVendas }) {
  const receber = soma(d.receber.seteDias)
  const pagar = soma(d.pagar.seteDias)
  const dias = [...new Set([...d.receber.seteDias, ...d.pagar.seteDias].map((t) => t.venc))].sort()
  const noDia = (l, dia) => soma(l.filter((t) => t.venc === dia))
  let acumulado = 0

  return (
    <div className="compras-rolagem painel-caixa">
      <div className="indicadores">
        <div><span>A receber em 7 dias</span><b className="baixou">{brl(receber)}</b><small>{d.receber.seteDias.length} títulos</small></div>
        <div><span>A pagar em 7 dias</span><b className="subiu">{brl(pagar)}</b><small>{d.pagar.seteDias.length} títulos</small></div>
        <div><span>Diferença</span><b className={receber - pagar < 0 ? 'subiu' : ''}>{brl(receber - pagar)}</b><small>sem contar o saldo em banco</small></div>
        <div><span>Atrasado a receber</span><b className="laranja">{brl(d.receber.totalAtrasado)}</b><small>{d.receber.atrasados.length} títulos no último ano</small></div>
        {d.pagar.totalAtrasado > 0 && <div><span>Atrasado a pagar</span><b className="subiu">{brl(d.pagar.totalAtrasado)}</b><small>{d.pagar.atrasados.length} títulos</small></div>}
      </div>

      <div className="blocos">
        <section>
          <h3>Dia a dia</h3>
          <table>
            <thead><tr><th>Dia</th><th className="num">Entra</th><th className="num">Sai</th><th className="num">Acumulado</th></tr></thead>
            <tbody>
              {dias.map((dia) => {
                const e = noDia(d.receber.seteDias, dia)
                const s = noDia(d.pagar.seteDias, dia)
                acumulado += e - s
                return (
                  <tr key={dia}>
                    <td>{diaSemana(dia)}</td>
                    <td className="num baixou">{e ? brl(e) : '—'}</td>
                    <td className="num subiu">{s ? brl(s) : '—'}</td>
                    <td className={`num forte ${acumulado < 0 ? 'subiu' : ''}`}>{brl(acumulado)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="muted">De 8 a 30 dias: {brl(d.receber.de8a30)} a receber e {brl(d.pagar.de8a30)} a pagar.</p>
        </section>

        <section>
          <h3>Hoje</h3>
          <table>
            <tbody>
              <tr><td>Vendas de hoje</td><td className="num">{d.vendasHoje.qtd}</td><td className="num forte">{brl(d.vendasHoje.valor)}</td></tr>
              <tr><td>Orçamentos feitos hoje</td><td className="num">{d.orcamentosHoje.qtd}</td><td className="num forte">{brl(d.orcamentosHoje.valor)}</td></tr>
              <tr>
                <td>Orçamentos sem resposta {temVendas && <button className="link" onClick={() => abrir('orcamentos')}>ver</button>}</td>
                <td className="num">{d.semResposta.qtd}</td><td className="num forte laranja">{brl(d.semResposta.valor)}</td>
              </tr>
              <tr>
                <td>Clientes sumidos {temVendas && <button className="link" onClick={() => abrir('sumidos')}>ver</button>}</td>
                <td className="num">{d.sumidos.qtd}</td><td className="num forte">{brl(d.sumidos.valorAno)} <span className="muted">/ano</span></td>
              </tr>
            </tbody>
          </table>
          <h3>Compras em andamento</h3>
          <table>
            <thead><tr><th>Fornecedor</th><th>Pedido</th><th>Entrega</th><th className="num">Falta chegar</th></tr></thead>
            <tbody>
              {d.compras.map((c, i) => (
                <tr key={i}><td>{c.forn}</td><td>{dataBr(c.emissao)}</td><td>{dataBr(c.entrega)}</td><td className="num forte">{brl(c.valor)}</td></tr>
              ))}
              {!d.compras.length && <tr><td colSpan="4" className="muted">Nenhum pedido de compra pendente.</td></tr>}
            </tbody>
          </table>
        </section>

        <Titulos titulo="A receber nos próximos 7 dias" lista={d.receber.seteDias} />
        <Titulos titulo="A pagar nos próximos 7 dias" lista={d.pagar.seteDias} />
        <Titulos titulo="Atrasados a receber" lista={d.receber.atrasados} />
      </div>
    </div>
  )
}

function Titulos({ titulo, lista }) {
  return (
    <section>
      <h3>{titulo} <span className="muted">{lista.length} títulos · {brl(soma(lista))}</span></h3>
      <table>
        <tbody>
          {lista.map((t, i) => (
            <tr key={i}><td>{dataBr(t.venc)}</td><td>{t.nome}</td><td className="num forte">{brl(t.valor)}</td></tr>
          ))}
          {!lista.length && <tr><td className="muted">Nada aqui.</td></tr>}
        </tbody>
      </table>
    </section>
  )
}

function Filtros({ busca, setBusca, vendedor, setVendedor, vendedores, children }) {
  return (
    <div className="compras-filtros painel-filtros">
      <label className="larga">
        Cliente
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou cidade" />
      </label>
      <label>
        Vendedor
        <select value={vendedor} onChange={(e) => setVendedor(e.target.value)}>
          <option value="">Todos</option>
          {vendedores.map((v) => <option key={v}>{v}</option>)}
        </select>
      </label>
      {children}
    </div>
  )
}

function Sumidos({ lista }) {
  const [busca, setBusca] = useState('')
  const [vendedor, setVendedor] = useState('')
  const vendedores = [...new Set(lista.map((c) => c.vendedor).filter(Boolean))].sort()
  const visiveis = lista.filter((c) => (!vendedor || c.vendedor === vendedor) && contem(`${c.nome} ${c.cidade}`, busca))

  return (
    <>
      <Filtros {...{ busca, setBusca, vendedor, setVendedor, vendedores }}>
        <div className="painel-total"><b>{visiveis.length}</b> clientes que compravam <b className="laranja">{brl(visiveis.reduce((s, c) => s + c.valorAno, 0))}</b> por ano</div>
      </Filtros>
      <div className="compras-rolagem">
        <table>
          <thead>
            <tr><th>Cliente</th><th>Vendedor</th><th>Última compra</th><th className="num">Parado há</th><th className="num">Comprava a cada</th><th className="num">Compras em 2 anos</th><th className="num">Comprava por ano</th><th>Contato</th></tr>
          </thead>
          <tbody>
            {visiveis.map((c) => (
              <tr key={c.codigo}>
                <td className="produto"><strong>{c.nome}</strong><div className="muted">{c.cidade}</div></td>
                <td data-rotulo="Vendedor">{c.vendedor || '—'}</td>
                <td data-rotulo="Última compra">{dataBr(c.ultima)}</td>
                <td className="num forte" data-rotulo="Parado há">{c.parado} dias</td>
                <td className="num" data-rotulo="Comprava a cada">{c.intervalo} dias</td>
                <td className="num" data-rotulo="Compras em 2 anos">{c.compras}</td>
                <td className="num forte" data-rotulo="Comprava por ano">{brl(c.valorAno)}</td>
                <td data-rotulo="Contato"><Whats fone={c.fone} nome={c.nome} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!visiveis.length && <div className="empty">Nenhum cliente com este filtro.</div>}
      </div>
    </>
  )
}

function Orcamentos({ lista }) {
  const [busca, setBusca] = useState('')
  const [vendedor, setVendedor] = useState('')
  const [todos, setTodos] = useState(false)
  const vendedores = [...new Set(lista.map((o) => o.vendedor).filter(Boolean))].sort()
  const visiveis = lista.filter((o) => (todos || !o.comprouDepois) && (!vendedor || o.vendedor === vendedor) && contem(`${o.cliente} ${o.numero}`, busca))
  const jaCompraram = lista.filter((o) => o.comprouDepois).length

  return (
    <>
      <Filtros {...{ busca, setBusca, vendedor, setVendedor, vendedores }}>
        <div className="painel-total">
          <b>{visiveis.length}</b> orçamentos · <b className="laranja">{brl(soma(visiveis))}</b>
          <label><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> Mostrar os {jaCompraram} de clientes que já compraram depois</label>
        </div>
      </Filtros>
      <div className="compras-rolagem">
        <table>
          <thead>
            <tr><th>Cliente</th><th>Orçamento</th><th>Data</th><th className="num">Há</th><th>Vendedor</th><th className="num">Valor</th><th>Contato</th></tr>
          </thead>
          <tbody>
            {visiveis.slice(0, 300).map((o) => (
              <tr key={o.numero} className={o.comprouDepois ? 'fora' : ''}>
                <td className="produto"><strong>{o.cliente}</strong>{o.comprouDepois && <div className="muted">já comprou depois deste orçamento</div>}</td>
                <td data-rotulo="Orçamento">{o.numero}</td>
                <td data-rotulo="Data">{dataBr(o.data)}</td>
                <td className="num" data-rotulo="Há">{o.dias} dias</td>
                <td data-rotulo="Vendedor">{o.vendedor || '—'}</td>
                <td className="num forte" data-rotulo="Valor">{brl(o.valor)}</td>
                <td data-rotulo="Contato"><Whats fone={o.fone} nome={o.cliente} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!visiveis.length && <div className="empty">Nenhum orçamento com este filtro.</div>}
      </div>
    </>
  )
}
