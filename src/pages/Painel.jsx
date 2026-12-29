import { Fragment, useEffect, useState } from 'react'
import { brl } from '../lib/format'
import { semAcento } from '../lib/compras'
import { supabase } from '../lib/supabase'

const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '—')
const diaSemana = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })
const nomeMes = (m) => new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')
const soma = (l) => l.reduce((s, t) => s + t.valor, 0)
const pct = (parte, todo) => (todo ? Math.round((parte / todo) * 100) : 0)
const mil = (v) => (Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil` : Math.round(v).toLocaleString('pt-BR'))
const contem = (texto, busca) => semAcento(busca).split(/\s+/).filter(Boolean).every((t) => semAcento(texto).includes(t))
const ABAS = [
  { id: 'caixa', rotulo: 'Financeiro', area: 'financeiro' },
  { id: 'orcamentos', rotulo: 'Orçamentos', area: 'vendas' },
  { id: 'sumidos', rotulo: 'Clientes sumidos', area: 'vendas' },
]

function Whats({ fone, nome, mensagem }) {
  const n = String(fone || '').replace(/\D/g, '')
  if (n.length < 10) return <span className="muted">sem telefone</span>
  const texto = mensagem ? `?text=${encodeURIComponent(mensagem)}` : ''
  return <a className="link" href={`https://wa.me/55${n}${texto}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp de ${nome}`}>WhatsApp</a>
}

function Abas({ itens, atual, escolher, pequenas }) {
  return (
    <div className={'abas' + (pequenas ? ' pequenas' : '')} role="tablist">
      {itens.map((a) => (
        <button key={a.id} role="tab" aria-selected={a.id === atual} className={a.id === atual ? 'on' : ''} onClick={() => escolher(a.id)}>
          {a.rotulo}{a.qtd != null && <small> {a.qtd}</small>}
        </button>
      ))}
    </div>
  )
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
        <Abas itens={abas} atual={atual.id} escolher={setAba} />
        <span className="muted">SiSCom {new Date(areas[atual.area].gerado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
      </div>
      {atual.id === 'caixa' && <Financeiro d={dados} />}
      {atual.id === 'sumidos' && <Sumidos lista={dados.sumidos} />}
      {atual.id === 'orcamentos' && <Orcamentos d={dados} />}
    </div>
  )
}

// ---------- Financeiro ----------

function Financeiro({ d }) {
  const [parte, setParte] = useState('resumo')
  if (!d.saldos) return <div className="empty">Os dados novos do financeiro chegam na próxima atualização (a cada 30 minutos).</div>
  const receber = soma(d.receber.seteDias)
  const pagar = soma(d.pagar.seteDias)
  const f = d.faturamento
  const variacao = f.mesPassadoAteODia.valor ? Math.round((f.mes.valor / f.mesPassadoAteODia.valor - 1) * 100) : null
  const previsao = d.saldos.total + receber - pagar

  return (
    <div className="compras-rolagem painel-caixa">
      <div className="indicadores">
        <div><span>Saldo em caixa e bancos</span><b>{brl(d.saldos.total)}</b><small>{d.saldos.contas.length} contas com saldo</small></div>
        <div><span>A receber em 7 dias</span><b className="baixou">{brl(receber)}</b><small>{d.receber.seteDias.length} títulos</small></div>
        <div><span>A pagar em 7 dias</span><b className="subiu">{brl(pagar)}</b><small>{d.pagar.seteDias.length} títulos</small></div>
        <div className="destaque"><span>Previsão de saldo em 7 dias</span><b className={previsao < 0 ? 'subiu' : ''}>{brl(previsao)}</b><small>saldo + a receber − a pagar</small></div>
        <div>
          <span>Faturado no mês</span><b>{brl(f.mes.valor)}</b>
          <small>{variacao == null ? `${f.mes.notas} notas` : <><span className={variacao < 0 ? 'subiu' : 'baixou'}>{variacao > 0 ? '+' : ''}{variacao}%</span> contra o mesmo período do mês passado</>}</small>
        </div>
        <div><span>Atrasado a receber</span><b className="laranja">{brl(d.receber.totalAtrasado)}</b><small>{d.receber.atrasados.length} títulos de {d.devedores.length} clientes</small></div>
      </div>

      <Abas
        pequenas
        atual={parte}
        escolher={setParte}
        itens={[{ id: 'resumo', rotulo: 'Fluxo de caixa' }, { id: 'receber', rotulo: 'A receber' }, { id: 'pagar', rotulo: 'A pagar' }, { id: 'faturamento', rotulo: 'Faturamento' }, ...(d.analise ? [{ id: 'analise', rotulo: 'Análise e sugestões' }] : [])]}
      />

      {parte === 'resumo' && <Fluxo d={d} />}
      {parte === 'receber' && (
        <div className="blocos">
          <Idade titulo="A receber por idade" i={d.receber.idade} />
          <section>
            <h3>Quem está devendo <span className="muted">atrasados somados por cliente</span></h3>
            <table>
              <thead><tr><th>Cliente</th><th>Desde</th><th className="num">Títulos</th><th className="num">Valor</th><th /></tr></thead>
              <tbody>
                {d.devedores.map((c, i) => (
                  <tr key={i}>
                    <td>{c.nome}</td><td>{dataBr(c.desde)}</td><td className="num">{c.titulos}</td><td className="num forte">{brl(c.valor)}</td>
                    <td><Whats fone={c.fone} nome={c.nome} /></td>
                  </tr>
                ))}
                {!d.devedores.length && <tr><td colSpan="5" className="muted">Ninguém em atraso.</td></tr>}
              </tbody>
            </table>
          </section>
          <Titulos titulo="A receber nos próximos 7 dias" lista={d.receber.seteDias} />
        </div>
      )}
      {parte === 'pagar' && (
        <div className="blocos">
          <Idade titulo="A pagar por idade" i={d.pagar.idade} />
          <Titulos titulo="A pagar nos próximos 7 dias" lista={d.pagar.seteDias} />
          {d.pagar.atrasados.length > 0 && <Titulos titulo="Atrasados a pagar" lista={d.pagar.atrasados} />}
          <ComprasAndamento lista={d.compras} />
        </div>
      )}
      {parte === 'faturamento' && <Faturamento f={f} />}
      {parte === 'analise' && <Analise d={d} />}
    </div>
  )
}

function Fluxo({ d }) {
  const dias = [...new Set([...d.receber.seteDias, ...d.pagar.seteDias].map((t) => t.venc))].sort()
  const noDia = (l, dia) => soma(l.filter((t) => t.venc === dia))
  let saldo = d.saldos.total
  let saldoSemana = d.saldos.total
  const semanas = ['Próximos 7 dias', 'De 8 a 14 dias', 'De 15 a 21 dias', 'De 22 a 28 dias']

  return (
    <div className="blocos">
      <section>
        <h3>Dia a dia <span className="muted">partindo do saldo de hoje</span></h3>
        <table>
          <thead><tr><th>Dia</th><th className="num">Entra</th><th className="num">Sai</th><th className="num">Saldo previsto</th></tr></thead>
          <tbody>
            <tr><td>Saldo agora</td><td /><td /><td className="num forte">{brl(saldo)}</td></tr>
            {dias.map((dia) => {
              const e = noDia(d.receber.seteDias, dia)
              const s = noDia(d.pagar.seteDias, dia)
              saldo += e - s
              return (
                <tr key={dia}>
                  <td>{diaSemana(dia)}</td>
                  <td className="num baixou">{e ? brl(e) : '—'}</td>
                  <td className="num subiu">{s ? brl(s) : '—'}</td>
                  <td className={`num forte ${saldo < 0 ? 'subiu' : ''}`}>{brl(saldo)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h3>Próximas 4 semanas</h3>
        <table>
          <thead><tr><th>Período</th><th className="num">Entra</th><th className="num">Sai</th><th className="num">Saldo previsto</th></tr></thead>
          <tbody>
            {semanas.map((nome, i) => {
              const e = d.receber.semanas[i]
              const s = d.pagar.semanas[i]
              saldoSemana += e - s
              return (
                <tr key={nome}>
                  <td>{nome}</td><td className="num baixou">{brl(e)}</td><td className="num subiu">{brl(s)}</td>
                  <td className={`num forte ${saldoSemana < 0 ? 'subiu' : ''}`}>{brl(saldoSemana)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="muted">Conta só o que já está lançado no SiSCom. Vendas e compras novas mudam a previsão.</p>
      </section>

      <section>
        <h3>Onde está o dinheiro</h3>
        <table>
          <tbody>
            {d.saldos.contas.map((c) => (
              <tr key={c.nome}><td>{c.nome}</td><td className={`num forte ${c.saldo < 0 ? 'subiu' : ''}`}>{brl(c.saldo)}</td></tr>
            ))}
            <tr><td><b>Total</b></td><td className="num forte laranja">{brl(d.saldos.total)}</td></tr>
          </tbody>
        </table>
        <ComprasAndamento lista={d.compras} solto />
      </section>
    </div>
  )
}

function Idade({ titulo, i }) {
  const linhas = [
    ['Vencido há mais de 30 dias', i.vencidoMais30, 'subiu'],
    ['Vencido de 6 a 30 dias', i.vencido6a30, 'subiu'],
    ['Vencido há até 5 dias', i.vencidoAte5, 'laranja'],
    ['A vencer em até 30 dias', i.aVencer30, ''],
    ['A vencer depois de 30 dias', i.aVencerMais30, ''],
  ]
  return (
    <section>
      <h3>{titulo}</h3>
      <table>
        <tbody>
          {linhas.map(([nome, valor, cor]) => (
            <tr key={nome}>
              <td>{nome}</td>
              <td className="faixa"><i className={cor} style={{ width: `${pct(valor, i.total)}%` }} /></td>
              <td className={`num forte ${valor ? cor : ''}`}>{brl(valor)}</td>
            </tr>
          ))}
          <tr><td><b>Total em aberto</b></td><td /><td className="num forte">{brl(i.total)}</td></tr>
        </tbody>
      </table>
    </section>
  )
}

function ComprasAndamento({ lista, solto }) {
  const corpo = (
    <>
      <h3>Compras em andamento <span className="muted">{brl(soma(lista))} a chegar</span></h3>
      <table>
        <thead><tr><th>Fornecedor</th><th>Pedido</th><th>Entrega</th><th className="num">Falta chegar</th></tr></thead>
        <tbody>
          {lista.map((c, i) => (
            <tr key={i}><td>{c.forn}</td><td>{dataBr(c.emissao)}</td><td>{dataBr(c.entrega)}</td><td className="num forte">{brl(c.valor)}</td></tr>
          ))}
          {!lista.length && <tr><td colSpan="4" className="muted">Nenhum pedido de compra pendente.</td></tr>}
        </tbody>
      </table>
    </>
  )
  return solto ? corpo : <section>{corpo}</section>
}

function Faturamento({ f }) {
  const maior = Math.max(...f.meses.map((m) => m.valor), 1)
  const totalVend = f.vendedores.reduce((s, v) => s + v.valor, 0)
  return (
    <div className="blocos">
      <section className="larga">
        <h3>Últimos 12 meses <span className="muted">total da nota (com mão de obra) menos devoluções</span></h3>
        <div className="barras">
          {f.meses.map((m, i) => (
            <div key={m.mes} title={`${nomeMes(m.mes)}: ${brl(m.valor)} em ${m.notas} notas`}>
              <small>{mil(m.valor)}</small>
              <i className={i === f.meses.length - 1 ? 'on' : ''} style={{ height: `${Math.max(2, pct(m.valor, maior))}%` }} />
              <span>{nomeMes(m.mes)}</span>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3>Resumo</h3>
        <table>
          <tbody>
            <tr><td>Hoje</td><td className="num">{f.hoje.notas} notas</td><td className="num forte">{brl(f.hoje.valor)}</td></tr>
            <tr><td>Este mês, até hoje</td><td className="num">{f.mes.notas} notas</td><td className="num forte laranja">{brl(f.mes.valor)}</td></tr>
            <tr><td>Mês passado, até o mesmo dia</td><td className="num">{f.mesPassadoAteODia.notas} notas</td><td className="num forte">{brl(f.mesPassadoAteODia.valor)}</td></tr>
            <tr><td>Mês passado inteiro</td><td className="num">{f.mesPassado.notas} notas</td><td className="num forte">{brl(f.mesPassado.valor)}</td></tr>
            <tr><td>Este ano</td><td className="num">{f.ano.notas} notas</td><td className="num forte">{brl(f.ano.valor)}</td></tr>
          </tbody>
        </table>
      </section>
      <section>
        <h3>Por vendedor neste mês</h3>
        <table>
          <tbody>
            {f.vendedores.map((v) => (
              <tr key={v.nome}>
                <td>{v.nome}</td>
                <td className="faixa"><i style={{ width: `${pct(v.valor, totalVend)}%` }} /></td>
                <td className="num">{pct(v.valor, totalVend)}%</td>
                <td className="num forte">{brl(v.valor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}

// Para onde foi o dinheiro em 12 meses e o que eu (Claude) sugiro olhar primeiro
function Analise({ d }) {
  const a = d.analise
  const [aberto, setAberto] = useState(null)
  const grupo = (nome) => a.grupos.find((g) => g.nome === nome)
  const valorDe = (nomeGrupo, trecho) => soma((grupo(nomeGrupo)?.itens || []).filter((i) => i.nome.toUpperCase().includes(trecho)))
  const de100 = (v) => (a.faturamento ? ((v / a.faturamento) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '0')
  const merc = grupo('Mercadoria')?.valor || 0
  const impostos = grupo('Impostos')?.valor || 0
  const fronteira = valorDe('Impostos', 'FRONTEIRA')
  const banco = grupo('Empréstimos e tarifas de banco')?.valor || 0
  const tarifas = valorDe('Empréstimos e tarifas de banco', 'TARIFA')
  const pessoal = grupo('Pessoal')?.valor || 0
  const doisMaiores = a.fornecedores.slice(0, 2)
  const totalForn = soma(a.fornecedores)
  const sobra = a.faturamento - a.totalPago

  const sugestoes = [
    {
      tipo: sobra < a.faturamento * 0.05 ? 'atencao' : 'ok',
      titulo: `De cada R$ 100 faturados, R$ ${de100(a.totalPago)} saíram em pagamentos`,
      texto: `Em 12 meses entraram ${brl(a.faturamento)} em vendas e saíram ${brl(a.totalPago)} em contas pagas. A folga foi de ${brl(sobra)}. É uma conta de caixa, não de lucro: mercadoria comprada e ainda em estoque já conta como saída.`,
    },
    fronteira > 0 && {
      tipo: 'economizar',
      titulo: `ICMS Fronteira: ${brl(fronteira)}, ou ${pct(fronteira, merc)}% do que você comprou de mercadoria`,
      texto: 'É o imposto pago ao comprar de fora do estado. Com a mudança para o Lucro Real em 2027, a ideia é passar a aproveitar o crédito desse ICMS. Minha sugestão: combinar com o contador, antes de janeiro, quais notas dão crédito e como lançar cada entrada no SiSCom para não perder nenhum, e acompanhar aqui, mês a mês, quanto foi pago e quanto virou crédito.',
    },
    impostos > 0 && {
      tipo: 'atencao',
      titulo: `Impostos somam ${brl(impostos)}: R$ ${de100(impostos)} de cada R$ 100 faturados`,
      texto: 'É o segundo maior gasto, depois da mercadoria. Em 2026 a empresa esteve no Simples; em 2027 passa para o Lucro Real. Minha sugestão: guardar estes números como ponto de partida e comparar, a cada trimestre de 2027, quanto de imposto saiu de cada R$ 100 faturados, para confirmar que a troca compensou.',
    },
    banco > 0 && {
      tipo: 'economizar',
      titulo: `Empréstimos e bancos: ${brl(banco)} no ano${tarifas ? `, sendo ${brl(tarifas)} só de tarifas e juros` : ''}`,
      texto: `Tarifa e juro de rotativo é dinheiro que não volta. Minha sugestão: listar os contratos com o saldo devedor e a taxa de cada um, quitar primeiro o mais caro e evitar o rotativo usando a previsão de caixa desta tela. Hoje há ${brl(d.saldos.total)} em caixa e bancos.`,
    },
    doisMaiores.length === 2 && {
      tipo: 'atacar',
      titulo: `${doisMaiores[0].nome} e ${doisMaiores[1].nome} são ${pct(doisMaiores[0].valor + doisMaiores[1].valor, totalForn)}% das compras`,
      texto: `Com esse volume você tem força para negociar. Os descontos obtidos em 12 meses foram ${brl(a.descontos)} (${de100(a.descontos)}% do faturamento). Minha sugestão: pedir desconto por volume ou prazo maior aos dois, e manter um segundo fornecedor cotado para os itens que mais giram.`,
    },
    d.receber.totalAtrasado > 0 && {
      tipo: 'atacar',
      titulo: `${brl(d.receber.totalAtrasado)} atrasados de ${d.devedores.length} clientes`,
      texto: 'É dinheiro já vendido. Minha sugestão: cobrar esta semana, começando pelos maiores (aba A receber, com o WhatsApp de cada um), e combinar com os vendedores de avisar antes de vender de novo para quem está em atraso.',
    },
    pessoal > 0 && {
      tipo: 'ok',
      titulo: `Pessoal: ${brl(pessoal)}, ou R$ ${de100(pessoal)} de cada R$ 100 faturados`,
      texto: 'Inclui folha, encargos, comissão, vales, férias, 13º e plano de saúde. Vale acompanhar mês a mês: o que importa é quanto cada real de folha traz de venda.',
    },
  ].filter(Boolean)
  const rotulo = { economizar: 'Onde economizar', atacar: 'Onde atacar', atencao: 'Atenção', ok: 'Para acompanhar' }

  return (
    <div className="blocos">
      <section className="larga">
        <h3>Minhas sugestões <span className="muted">feitas pelo Claude com os pagamentos dos últimos 12 meses no SiSCom. São pontos para conversar, não uma decisão.</span></h3>
        <div className="sugestoes">
          {sugestoes.map((s) => (
            <div key={s.titulo} className={s.tipo}>
              <small>{rotulo[s.tipo]}</small>
              <b>{s.titulo}</b>
              <p>{s.texto}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="larga">
        <h3>Para onde foi o dinheiro <span className="muted">contas pagas desde {dataBr(a.de)} · clique numa linha para abrir</span></h3>
        <table>
          <thead><tr><th>Grupo</th><th /><th className="num">De cada R$ 100 faturados</th><th className="num">Média por mês</th><th className="num">Em 12 meses</th></tr></thead>
          <tbody>
            {a.grupos.map((g) => (
              <Fragment key={g.nome}>
                <tr className={aberto === g.nome ? 'aberta' : ''} onClick={() => setAberto(aberto === g.nome ? null : g.nome)} style={{ cursor: 'pointer' }}>
                  <td><b>{aberto === g.nome ? '▾' : '▸'} {g.nome}</b></td>
                  <td className="faixa"><i style={{ width: `${pct(g.valor, a.totalPago)}%` }} /></td>
                  <td className="num">R$ {de100(g.valor)}</td>
                  <td className="num">{brl(g.valor / 12)}</td>
                  <td className="num forte">{brl(g.valor)}</td>
                </tr>
                {aberto === g.nome && g.itens.map((i) => (
                  <tr key={i.nome} className="filho">
                    <td>{i.nome}<div className="muted">{i.favorecidos.map((f) => `${f.nome} ${brl(f.valor)}`).join(' · ')}</div></td>
                    <td />
                    <td className="num">R$ {de100(i.valor)}</td>
                    <td className="num">{brl(i.valor / 12)}</td>
                    <td className="num">{brl(i.valor)}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
            <tr><td><b>Total pago</b></td><td /><td className="num">R$ {de100(a.totalPago)}</td><td className="num">{brl(a.totalPago / 12)}</td><td className="num forte laranja">{brl(a.totalPago)}</td></tr>
          </tbody>
        </table>
      </section>
      {d.mercado?.ideias?.length > 0 && (
        <section className="larga">
          <h3>Novidades do mercado <span className="muted">pesquisa automática do Claude, toda segunda-feira · última em {dataBr(d.mercado.pesquisadoEm)} · confirme com cada empresa antes de decidir</span></h3>
          <div className="sugestoes">
            {d.mercado.ideias.map((i) => (
              <div key={i.titulo} className={i.desde === d.mercado.pesquisadoEm ? 'atacar' : ''}>
                <small>{i.tema}{i.desde === d.mercado.pesquisadoEm ? ' · novo' : ''}</small>
                <b>{i.titulo}</b>
                <p>{i.texto}</p>
                {i.link && <a href={i.link} target="_blank" rel="noopener noreferrer" className="muted">Fonte: {i.fonte || 'abrir'}</a>}
              </div>
            ))}
          </div>
        </section>
      )}
      {d.custos && <Economia c={d.custos} juros={tarifas} />}
      <section>
        <h3>De quem você compra mercadoria</h3>
        <table>
          <tbody>
            {a.fornecedores.map((f) => (
              <tr key={f.nome}><td>{f.nome}</td><td className="faixa"><i style={{ width: `${pct(f.valor, a.fornecedores[0].valor)}%` }} /></td><td className="num">{pct(f.valor, totalForn)}%</td><td className="num forte">{brl(f.valor)}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}

// Dica curta para cada conta que se repete todo mês
const DICAS = [
  [/INTERNET|TELEFON/, 'Peça à operadora a revisão do plano e cote um concorrente: plano antigo costuma custar mais que o de cliente novo.'],
  [/LUZ|ENERG/, 'Confira se a tarifa é a de comércio certa e desligue o que fica ligado à noite. Energia solar só compensa com conta bem maior.'],
  [/SERASA/, 'O valor muda muito de um mês para o outro: veja se o plano de consultas é o do seu volume e consulte só antes de vender a prazo.'],
  [/SISCOM|PBTEC|SOFTWARE/, 'Mensalidade de sistema: peça desconto para pagamento anual.'],
  [/SEGURO/, 'Cote com outro corretor na renovação, com a mesma cobertura.'],
  [/SEGURAN/, 'Cote outra empresa de monitoramento uma vez por ano.'],
  [/TRANSPORT|FRETE/, 'Junte as cargas e cote o frete com duas transportadoras antes de cada compra grande.'],
  [/COMBUST|VEICULO/, 'Acompanhe o gasto por veículo; o Roteiro do GranVendas mostra os quilômetros rodados para comparar.'],
  [/PUBLICIDADE/, 'Mantenha só o que traz cliente: compare o gasto com os orçamentos que chegaram por esse canal.'],
  [/ALUGUEL/, 'Negocie o reajuste antes do aniversário do contrato.'],
  [/TERC/, 'Serviço mensal: confira se o valor ainda corresponde ao que é entregue.'],
]

// Taxas de cartão, tarifas de banco e contas fixas, com sugestões de economia
function Economia({ c, juros }) {
  const cartao = c.cartoes
  const vendido = soma(cartao.modalidades)
  const taxa = cartao.modalidades.reduce((t, m) => t + m.taxa, 0)
  const media = (m) => (m.valor ? ((m.taxa / m.valor) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '0')
  const parcelado = cartao.modalidades.find((m) => m.nome === 'Crédito parcelado')
  const bancos = soma(c.tarifas)
  const pacote = c.tarifas.find((t) => t.nome.startsWith('Pacote'))
  const boletos = c.tarifas.find((t) => t.nome.startsWith('Boletos'))
  const fixas = c.fixas.filter((f) => !/BRADESCO/.test(f.nome))
  const dica = (f) => DICAS.find(([r]) => r.test(semAcento(`${f.tipo} ${f.nome}`).toUpperCase()))?.[1] || ''
  const referencia = { 'Débito': '0,75% a 1,4%', 'Crédito à vista': '2,7% a 3,2%', 'Crédito parcelado': 'de 4% (2x) a 9% ou mais (12x)' }
  return (
    <>
      <section className="larga">
        <h3>Cartões <span className="muted">vendas dos últimos 12 meses · taxa calculada pela tabela cadastrada no SiSCom</span></h3>
        <table>
          <thead><tr><th>Forma</th><th className="num">Vendido</th><th className="num">Taxa média que você paga</th><th className="num">Custo em 12 meses</th><th>O que o mercado anuncia</th></tr></thead>
          <tbody>
            {cartao.modalidades.map((m) => (
              <tr key={m.nome}><td><b>{m.nome}</b></td><td className="num">{brl(m.valor)}</td><td className="num">{media(m)}%</td><td className="num forte">{brl(m.taxa)}</td><td className="muted">{referencia[m.nome]}</td></tr>
            ))}
            <tr><td><b>Total</b></td><td className="num">{brl(vendido)}</td><td className="num">{media({ valor: vendido, taxa })}%</td><td className="num forte laranja">{brl(taxa)}</td><td /></tr>
          </tbody>
        </table>
        <div className="sugestoes" style={{ marginTop: 10 }}>
          {parcelado && (
            <div className="economizar">
              <small>Onde economizar</small>
              <b>O parcelado custa {brl(parcelado.taxa)}: {pct(parcelado.taxa, taxa)}% de tudo o que você paga de cartão</b>
              <p>Minha sugestão: preço à vista (Pix, dinheiro ou débito) diferente do preço parcelado, o que a lei permite, ou parcelar sem acréscimo só até 3 vezes. No Pix a loja não paga taxa. Se metade do parcelado virasse Pix, seriam cerca de {brl(parcelado.taxa / 2)} a menos por ano.</p>
            </div>
          )}
          <div className="atacar">
            <small>Onde atacar</small>
            <b>Renegociar a tabela da Stone com uma proposta concorrente na mão</b>
            <p>Sua tabela hoje vai de {cartao.tabela[0]?.taxa.toLocaleString('pt-BR')}% (débito) a {cartao.tabela[cartao.tabela.length - 1]?.taxa.toLocaleString('pt-BR')}% (parcelado longo). O débito está bom. No crédito à vista você paga 3,05% e o mercado anuncia de 2,7% a 3,2% para o seu volume, então há pouco a ganhar aí; o espaço maior é no parcelado e na bandeira Elo. Peça à Stone a revisão e leve uma simulação de outra maquininha.</p>
          </div>
          {cartao.elo.valor > 0 && (
            <div className="atencao">
              <small>Atenção</small>
              <b>Elo: {brl(cartao.elo.valor)} vendidos a uma taxa média de {media(cartao.elo)}%</b>
              <p>Na sua tabela a Elo custa bem mais que Visa e Master na mesma forma de pagamento (no débito, o dobro). Vale pedir à Stone a equiparação das bandeiras.</p>
            </div>
          )}
        </div>
      </section>
      <section>
        <h3>Bancos <span className="muted">tarifas debitadas em conta, 12 meses</span></h3>
        <table>
          <tbody>
            {c.tarifas.map((t) => (
              <tr key={t.nome}><td>{t.nome}<div className="muted">{t.bancos.map((b) => `${b.nome} ${brl(b.valor)}`).join(' · ')}</div></td><td className="num forte">{brl(t.valor)}</td></tr>
            ))}
            {juros > 0 && <tr><td>Juros e tarifas de empréstimo e rotativo<div className="muted">pagos por contas a pagar</div></td><td className="num forte">{brl(juros)}</td></tr>}
            <tr><td><b>Total</b></td><td className="num forte laranja">{brl(bancos + juros)}</td></tr>
          </tbody>
        </table>
        <p className="muted" style={{ marginTop: 8 }}>
          <b>Minha sugestão:</b> o peso está no crédito, não nas tarifas do dia a dia. Antes de contratar ou renovar empréstimo, peça o custo total (juros, tarifa de contratação e IOF) em dois bancos.
          {pacote && <> Os pacotes de serviço somam {brl(pacote.valor)} em {pacote.bancos.length} bancos: vale manter pacote pago só no banco principal e pedir isenção ou conta digital sem mensalidade nos outros.</>}
          {boletos && <> Boleto está barato ({brl(boletos.valor / Math.max(boletos.qtd, 1))} por lançamento), não é prioridade.</>}
        </p>
      </section>
      <section className="larga">
        <h3>Contas que se repetem todo mês <span className="muted">pagas em pelo menos 6 dos últimos 12 meses</span></h3>
        <table>
          <thead><tr><th>Conta</th><th className="num">Média por mês</th><th className="num">Em 12 meses</th><th>Minha sugestão</th></tr></thead>
          <tbody>
            {fixas.map((f) => (
              <tr key={f.nome + f.tipo}><td><b>{f.nome}</b><div className="muted">{f.tipo.toLowerCase()}</div></td><td className="num">{brl(f.valor / f.meses)}</td><td className="num forte">{brl(f.valor)}</td><td className="muted dica-conta">{dica(f)}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="muted" style={{ marginTop: 8 }}>As faixas de mercado vêm de tabelas públicas de maquininhas e bancos pesquisadas em dezembro de 2026. Elas mudam com o faturamento e o prazo de recebimento: confirme com cada empresa antes de decidir.</p>
      </section>
    </>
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

// ---------- Vendas ----------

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
                <td data-rotulo="Contato"><Whats fone={c.fone} nome={c.nome} mensagem={`Olá! Aqui é da Grantubos. Faz um tempo que não nos falamos e queria saber se posso ajudar em algum orçamento.`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!visiveis.length && <div className="empty">Nenhum cliente com este filtro.</div>}
      </div>
    </>
  )
}

const FAIXAS = [
  { id: 'cobrar', rotulo: 'Cobrar agora', dica: '3 a 7 dias', de: 3, ate: 7 },
  { id: 'esfriando', rotulo: 'Esfriando', dica: '8 a 30 dias', de: 8, ate: 30 },
  { id: 'perdendo', rotulo: 'Quase perdidos', dica: '31 a 60 dias', de: 31, ate: 60 },
  { id: 'novos', rotulo: 'Novos', dica: 'até 2 dias', de: 0, ate: 2 },
]

function Orcamentos({ d }) {
  const [busca, setBusca] = useState('')
  const [vendedor, setVendedor] = useState('')
  const [todos, setTodos] = useState(false)
  const [faixa, setFaixa] = useState('cobrar')
  const [periodo, setPeriodo] = useState(30)
  const lista = d.orcamentos
  const funil = d.funil?.[periodo]
  const vendedores = [...new Set(lista.map((o) => o.vendedor).filter(Boolean))].sort()
  const filtrados = lista.filter((o) => (todos || !o.comprouDepois) && (!vendedor || o.vendedor === vendedor) && contem(`${o.cliente} ${o.numero}`, busca))
  const naFaixa = (f) => filtrados.filter((o) => o.dias >= f.de && o.dias <= f.ate)
  const visiveis = faixa === 'todos' ? filtrados : naFaixa(FAIXAS.find((f) => f.id === faixa))
  const jaCompraram = lista.filter((o) => o.comprouDepois).length
  const paraCobrar = lista.filter((o) => o.dias >= 3 && !o.comprouDepois)
  const emAbertoDe = (nome) => soma(lista.filter((o) => o.vendedor === nome && !o.comprouDepois))
  const mensagem = (o) => `Olá${o.cliente && !/consumidor/i.test(o.cliente) ? ` ${o.cliente.split(' ')[0].toLowerCase().replace(/^./, (c) => c.toUpperCase())}` : ''}! Aqui é da Grantubos. Sobre o orçamento nº ${o.numero}, de ${brl(o.valor)}: posso ajudar em algo para fecharmos?`

  return (
    <div className="compras-rolagem painel-caixa">
      {funil && (
        <>
          <div className="indicadores">
            <div><span>Feitos hoje</span><b>{d.orcadosHoje.qtd}</b><small>{brl(d.orcadosHoje.valor)}</small></div>
            <div className="destaque"><span>Esperando resposta há 3 dias ou mais</span><b className="laranja">{brl(soma(paraCobrar))}</b><small>{paraCobrar.length} orçamentos para cobrar</small></div>
            <div><span>Viraram venda em {periodo} dias</span><b className="baixou">{pct(funil.total.fechados, funil.total.orcados)}%</b><small>{funil.total.fechados} de {funil.total.orcados} orçamentos</small></div>
            <div><span>Em dinheiro</span><b>{pct(funil.total.valorFechado, funil.total.valorOrcado)}%</b><small>{brl(funil.total.valorFechado)} de {brl(funil.total.valorOrcado)}</small></div>
            <div><span>Tempo para fechar</span><b>{funil.total.diasParaFechar == null ? '—' : funil.total.diasParaFechar < 1 ? 'no mesmo dia' : `${String(funil.total.diasParaFechar).replace('.', ',')} dias`}</b><small>média dos que fecharam</small></div>
          </div>
          <div className="blocos">
            <section className="larga">
              <h3>
                Por vendedor
                <span className="muted">clique no nome para ver só os orçamentos dele</span>
                <Abas pequenas atual={periodo} escolher={setPeriodo} itens={[{ id: 30, rotulo: '30 dias' }, { id: 90, rotulo: '90 dias' }]} />
              </h3>
              <table>
                <thead><tr><th>Vendedor</th><th className="num">Orçou</th><th className="num">Valor orçado</th><th className="num">Fechou</th><th className="num">Valor fechado</th><th>De cada 100, fechou</th><th className="num">Dias para fechar</th><th className="num">Em aberto agora</th></tr></thead>
                <tbody>
                  {funil.vendedores.map((v) => (
                    <tr key={v.nome} className={vendedor === v.nome ? 'aberta' : ''}>
                      <td><button className="link" onClick={() => setVendedor(vendedor === v.nome ? '' : v.nome)}>{v.nome}</button></td>
                      <td className="num">{v.orcados}</td>
                      <td className="num">{brl(v.valorOrcado)}</td>
                      <td className="num">{v.fechados}</td>
                      <td className="num forte">{brl(v.valorFechado)}</td>
                      <td className="faixa comtexto"><i style={{ width: `${pct(v.fechados, v.orcados)}%` }} /><b>{pct(v.fechados, v.orcados)}</b></td>
                      <td className="num">{v.diasParaFechar == null ? '—' : String(v.diasParaFechar).replace('.', ',')}</td>
                      <td className="num forte laranja">{brl(emAbertoDe(v.nome))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}

      <Abas
        pequenas
        atual={faixa}
        escolher={setFaixa}
        itens={[...FAIXAS.map((f) => ({ id: f.id, rotulo: `${f.rotulo} · ${f.dica}`, qtd: naFaixa(f).length })), { id: 'todos', rotulo: 'Todos', qtd: filtrados.length }]}
      />
      <Filtros {...{ busca, setBusca, vendedor, setVendedor, vendedores }}>
        <div className="painel-total">
          <b>{visiveis.length}</b> orçamentos · <b className="laranja">{brl(soma(visiveis))}</b>
          <label><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> Mostrar os {jaCompraram} de clientes que já compraram depois</label>
        </div>
      </Filtros>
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
              <td className="num" data-rotulo="Há">{o.dias === 0 ? 'hoje' : `${o.dias} dias`}</td>
              <td data-rotulo="Vendedor">{o.vendedor || '—'}</td>
              <td className="num forte" data-rotulo="Valor">{brl(o.valor)}</td>
              <td data-rotulo="Contato"><Whats fone={o.fone} nome={o.cliente} mensagem={mensagem(o)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!visiveis.length && <div className="empty">Nenhum orçamento com este filtro.</div>}
    </div>
  )
}
