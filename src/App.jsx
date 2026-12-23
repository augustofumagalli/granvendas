import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import Layout from './components/Layout'
import Login from './pages/Login'
import Home from './pages/Home'
import Produtos from './pages/Produtos'
import Clientes from './pages/Clientes'
import Orcamentos from './pages/Orcamentos'
import Visitas from './pages/Visitas'
import Roteiro from './pages/Roteiro'
import Relatorios from './pages/Relatorios'
import Configuracoes from './pages/Configuracoes'
import Equipe from './pages/Equipe'
import Acompanhamento from './pages/Acompanhamento'
import Compras from './pages/Compras'
import Painel from './pages/Painel'

function Protegida({ children }) {
  const { session, carregando } = useAuth()
  if (carregando) return <div className="spin" />
  if (!session) return <Navigate to="/login" replace />
  return <Layout>{children}</Layout>
}

export default function App() {
  const { session } = useAuth()
  return (
    <Routes>
      <Route path="/login" element={session ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/" element={<Protegida><Home /></Protegida>} />
      <Route path="/produtos" element={<Protegida><Produtos /></Protegida>} />
      <Route path="/clientes" element={<Protegida><Clientes /></Protegida>} />
      <Route path="/orcamentos" element={<Protegida><Orcamentos /></Protegida>} />
      <Route path="/visitas" element={<Protegida><Visitas /></Protegida>} />
      <Route path="/roteiro" element={<Protegida><Roteiro /></Protegida>} />
      <Route path="/relatorios" element={<Protegida><Relatorios /></Protegida>} />
      <Route path="/configuracoes" element={<Protegida><Configuracoes /></Protegida>} />
      <Route path="/equipe" element={<Protegida><Equipe /></Protegida>} />
      <Route path="/acompanhamento" element={<Protegida><Acompanhamento /></Protegida>} />
      <Route path="/compras" element={<Protegida><Compras /></Protegida>} />
      <Route path="/painel" element={<Protegida><Painel /></Protegida>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
