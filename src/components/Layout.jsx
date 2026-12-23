import { useEffect, useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useExpediente } from '../context/ExpedienteContext'

const itens = [
  { to: '/', ico: '🏠', label: 'Início', end: true },
  { to: '/roteiro', ico: '🧭', label: 'Roteiro' },
  { to: '/orcamentos', ico: '📄', label: 'Orçamentos' },
  { to: '/visitas', ico: '📍', label: 'Visitas' },
  { to: '/painel', ico: '📈', label: 'Painel' },
  { to: '/compras', ico: '🛒', label: 'Compras' },
  { to: '/produtos', ico: '📦', label: 'Produtos' },
  { to: '/clientes', ico: '🤝', label: 'Clientes' }
]

export default function Layout({ children }) {
  const { perfil, logout } = useAuth()
  const { ligada } = useExpediente()
  const nav = useNavigate()
  // Compras e Painel só aparecem para quem foi liberado
  const [liberado, setLiberado] = useState({})
  useEffect(() => {
    Promise.all([
      supabase.from('compras_equipe').select('user_id').maybeSingle(),
      supabase.from('painel_acesso').select('area').limit(1),
    ]).then(([c, p]) => setLiberado({ '/compras': !!c.data, '/painel': !!p.data?.length }))
  }, [perfil?.id])

  return (
    <div className="app-shell">
      <header className="topbar">
        <img src="/logo-branco.png" alt="Grantubos" onError={(e) => { e.target.src = '/logo-grantubos.png' }} />
        <div className="spacer" />
        {ligada && <span className="badge badge-verde" style={{ marginRight: 8 }}>● Em rota</span>}
        <button className="btn-ghost" style={{ color: '#fff' }} onClick={() => nav('/relatorios')} title="Relatórios">📊</button>
        <button className="btn-ghost" style={{ color: '#fff' }} onClick={() => nav('/configuracoes')} title="Configurações">⚙️</button>
        <button className="btn-ghost" style={{ color: '#fff' }} onClick={logout} title="Sair">⏻</button>
      </header>
      <main className="content">{children}</main>
      <nav className="bottom-nav">
        {itens.filter((i) => !(i.to in liberado) || liberado[i.to]).map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            <span className="ico">{i.ico}</span>
            {i.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
