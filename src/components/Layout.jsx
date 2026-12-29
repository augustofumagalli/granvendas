import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useExpediente } from '../context/ExpedienteContext'
import Icone from './Icone'

const itens = [
  { to: '/', ico: 'inicio', label: 'Início', end: true },
  { to: '/roteiro', ico: 'roteiro', label: 'Roteiro' },
  { to: '/orcamentos', ico: 'orcamentos', label: 'Orçamentos' },
  { to: '/visitas', ico: 'visitas', label: 'Visitas' },
  { to: '/painel', ico: 'painel', label: 'Painel' },
  { to: '/compras', ico: 'compras', label: 'Compras' },
  { to: '/produtos', ico: 'produtos', label: 'Produtos' },
  { to: '/clientes', ico: 'clientes', label: 'Clientes' }
]
const extras = [
  { to: '/relatorios', ico: 'relatorios', label: 'Relatórios' },
  { to: '/configuracoes', ico: 'config', label: 'Configurações' }
]

const ativo = ({ isActive }) => (isActive ? 'active' : '')

export default function Layout({ children }) {
  const { perfil, logout } = useAuth()
  const { ligada } = useExpediente()
  const local = useLocation()
  // Compras e Painel só aparecem para quem foi liberado
  const [liberado, setLiberado] = useState({})
  const [mais, setMais] = useState(false)
  useEffect(() => {
    Promise.all([
      supabase.from('compras_equipe').select('user_id').maybeSingle(),
      supabase.from('painel_acesso').select('area').limit(1),
    ]).then(([c, p]) => setLiberado({ '/compras': !!c.data, '/painel': !!p.data?.length }))
  }, [perfil?.id])
  useEffect(() => setMais(false), [local.pathname])

  const visiveis = itens.filter((i) => !(i.to in liberado) || liberado[i.to])
  // no celular cabem até 6 botões; passando disso, os últimos vão para "Mais"
  const naBarra = visiveis.length > 6 ? visiveis.slice(0, 4) : visiveis
  const noMais = visiveis.slice(naBarra.length)
  const link = (i) => (
    <NavLink key={i.to} to={i.to} end={i.end} className={ativo}>
      <Icone nome={i.ico} />
      <span>{i.label}</span>
    </NavLink>
  )

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <img className="marca" src="/logo-branco.png" alt="Grantubos" onError={(e) => { e.target.src = '/logo-grantubos.png' }} />
        <nav>{visiveis.map(link)}</nav>
        <div className="spacer" />
        {ligada && <span className="badge badge-verde em-rota">● Em rota</span>}
        <nav>{extras.map(link)}</nav>
        <div className="usuario">
          <div className="avatar">{(perfil?.nome || '?').trim().charAt(0).toUpperCase()}</div>
          <div className="quem">
            <b>{perfil?.nome || 'Vendedor'}</b>
            <small>{perfil?.papel === 'gestor' ? 'Gestor' : 'Vendedor'}</small>
          </div>
          <button className="icon-btn" onClick={logout} title="Sair" aria-label="Sair"><Icone nome="sair" tamanho={20} /></button>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <img src="/logo-branco.png" alt="Grantubos" onError={(e) => { e.target.src = '/logo-grantubos.png' }} />
          <div className="spacer" />
          {ligada && <span className="badge badge-verde">● Em rota</span>}
          {extras.map((i) => (
            <NavLink key={i.to} to={i.to} className="icon-btn" title={i.label} aria-label={i.label}><Icone nome={i.ico} tamanho={20} /></NavLink>
          ))}
          <button className="icon-btn" onClick={logout} title="Sair" aria-label="Sair"><Icone nome="sair" tamanho={20} /></button>
        </header>
        <main className="content">{children}</main>
      </div>

      <nav className="bottom-nav">
        {naBarra.map(link)}
        {noMais.length > 0 && (
          <button className={mais || noMais.some((i) => local.pathname.startsWith(i.to)) ? 'active' : ''} onClick={() => setMais(!mais)}>
            <Icone nome="mais" />
            <span>Mais</span>
          </button>
        )}
      </nav>
      {mais && (
        <div className="mais-fundo" onClick={() => setMais(false)}>
          <div className="mais-folha" onClick={(e) => e.stopPropagation()}>{noMais.map(link)}</div>
        </div>
      )}
    </div>
  )
}
