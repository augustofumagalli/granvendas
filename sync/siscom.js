// O que os extratores têm em comum: ler o SiSCom (sempre em transação somente
// leitura) e enviar o resultado para o Supabase com a conta do sincronizador.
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

// textos do SiSCom estão em WIN1252 num banco sem charset: o duplo CAST preserva os acentos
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

module.exports = { cfg, EMPRESA, conectar, texto, num, txt, data, arred, entrar, enviar }
