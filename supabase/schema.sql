-- =====================================================================
-- GranVendas · Schema Supabase (Postgres)
-- Rode este arquivo no Supabase: SQL Editor > New query > cole tudo > Run
-- =====================================================================

-- ---------- PERFIS (vendedores) ----------
create table if not exists perfis (
  id uuid primary key references auth.users(id) on delete cascade,
  nome text not null default 'Vendedor',
  telefone text,
  papel text not null default 'vendedor', -- vendedor | gestor
  criado_em timestamptz default now()
);

-- ---------- CONFIGURAÇÕES do vendedor ----------
create table if not exists configuracoes (
  perfil_id uuid primary key references perfis(id) on delete cascade,
  hora_inicio text not null default '08:00',
  hora_fim text not null default '18:00',
  meta_visitas int not null default 8
);

-- ---------- PRODUTOS (preços e estoque) — compartilhado ----------
create table if not exists produtos (
  id uuid primary key default gen_random_uuid(),
  codigo text unique,
  descricao text not null,
  unidade text default 'UN',
  preco numeric(12,2) not null default 0, -- preço principal (usado nos orçamentos) = à vista
  preco_vista numeric(12,2),              -- preço à vista
  preco_prazo numeric(12,2),              -- preço a prazo
  margem_vista numeric(6,2),              -- margem/markup do à vista em % (MG %)
  margem_prazo numeric(6,2),              -- margem/markup do a prazo em % (MG %)
  preco_revenda_vista numeric(12,2),      -- lista REVENDA (piso p/ descontos maiores) à vista
  preco_revenda_prazo numeric(12,2),      -- lista REVENDA a prazo
  margem_revenda_vista numeric(6,2),      -- MG % da lista REVENDA à vista
  margem_revenda_prazo numeric(6,2),      -- MG % da lista REVENDA a prazo
  estoque numeric(12,2) not null default 0,
  ativo boolean default true,
  atualizado_em timestamptz default now()
);
create index if not exists idx_produtos_desc on produtos using gin (to_tsvector('portuguese', descricao));

-- ---------- CLIENTES — compartilhado ----------
create table if not exists clientes (
  id uuid primary key default gen_random_uuid(),
  cnpj text unique,
  razao_social text not null,
  nome_fantasia text,
  telefone text,
  email text,
  logradouro text, numero text, bairro text, municipio text, uf text, cep text,
  lat double precision, lng double precision,
  observacao text,
  criado_por uuid references perfis(id),
  criado_em timestamptz default now()
);

-- ---------- ORÇAMENTOS ----------
create table if not exists orcamentos (
  id uuid primary key default gen_random_uuid(),
  numero serial,
  cliente_id uuid references clientes(id) on delete set null,
  cliente_nome text,
  perfil_id uuid references perfis(id) on delete cascade,
  vendedor_nome text, -- snapshot do nome do vendedor (orçamentos são visíveis a todos)
  status text not null default 'rascunho', -- rascunho | enviado | fechado | perdido
  total numeric(12,2) not null default 0,
  observacao text,
  validade_dias int default 7,
  condicao_pagamento text, -- condição escolhida (snapshot do rótulo)
  criado_em timestamptz default now(),
  enviado_em timestamptz,
  fechado_em timestamptz
);

-- ---------- CONDIÇÕES DE PAGAMENTO (compartilhadas: gestor e vendedor) ----------
create table if not exists condicoes_pagamento (
  id uuid primary key default gen_random_uuid(),
  nome text not null,                          -- descrição da condição
  tipo text not null default 'dias',           -- 'dias' | 'meses'
  parcelas jsonb not null default '[]'::jsonb,  -- ex: [30,60,90] (dias) ou [1,2,3] (meses)
  codigo int,                                  -- código da condição
  parcelas_manuais boolean default false,      -- parcelas informadas manualmente
  prazo_maximo int,                            -- prazo máximo da parcela (dias)
  num_parcelas int,                            -- nº de parcelas
  prazo_entre int,                             -- prazo entre parcelas (dias)
  primeira_a_vista boolean default false,      -- 1ª parcela à vista
  tipo_juros text default 'Juros Simples',
  formas jsonb default '[]'::jsonb,            -- formas permitidas: cheque/cartao/boleto/carteira/transferencia
  prazo_medio numeric(10,2),                   -- prazo médio (dias)
  ativo boolean default true,                  -- inativa = not ativo
  criado_em timestamptz default now()
);

create table if not exists orcamento_itens (
  id uuid primary key default gen_random_uuid(),
  orcamento_id uuid references orcamentos(id) on delete cascade,
  produto_id uuid references produtos(id),
  descricao text not null,
  unidade text,
  quantidade numeric(12,2) not null default 1,
  preco_unit numeric(12,2) not null default 0,
  subtotal numeric(12,2) not null default 0
);

-- ---------- VISITAS ----------
create table if not exists visitas (
  id uuid primary key default gen_random_uuid(),
  perfil_id uuid references perfis(id) on delete cascade,
  cliente_id uuid references clientes(id) on delete set null,
  cliente_nome text,
  lat double precision, lng double precision,
  foto_url text,
  observacao text,
  data date not null default current_date,
  criado_em timestamptz default now()
);

-- ---------- ROTAS (km rodados por dia) ----------
create table if not exists rotas (
  id uuid primary key default gen_random_uuid(),
  perfil_id uuid references perfis(id) on delete cascade,
  data date not null default current_date,
  km numeric(10,2) not null default 0,
  iniciado_em timestamptz,
  encerrado_em timestamptz,
  motivo_fim text,
  unique (perfil_id, data)
);

-- ---------- PONTOS DO TRAJETO (GPS capturado com a plataforma ligada) ----------
create table if not exists rota_pontos (
  id uuid primary key default gen_random_uuid(),
  perfil_id uuid references perfis(id) on delete cascade,
  data date not null default current_date,
  lat double precision not null,
  lng double precision not null,
  capturado_em timestamptz default now()
);
create index if not exists idx_rota_pontos_perfil_data on rota_pontos (perfil_id, data, capturado_em);

-- ---------- IMPORTAÇÕES DE PREÇO (histórico) ----------
create table if not exists importacoes_preco (
  id uuid primary key default gen_random_uuid(),
  perfil_id uuid references perfis(id),
  arquivo text,
  qtd_atualizada int default 0,
  qtd_criada int default 0,
  criado_em timestamptz default now()
);

-- =====================================================================
-- Cria perfil automaticamente quando um usuário é criado
-- =====================================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.perfis (id, nome) values (new.id, coalesce(new.raw_user_meta_data->>'nome', 'Vendedor'))
  on conflict (id) do nothing;
  insert into public.configuracoes (perfil_id) values (new.id) on conflict do nothing;
  return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- =====================================================================
-- ROW LEVEL SECURITY
-- =====================================================================
alter table perfis enable row level security;
alter table configuracoes enable row level security;
alter table produtos enable row level security;
alter table clientes enable row level security;
alter table orcamentos enable row level security;
alter table orcamento_itens enable row level security;
alter table visitas enable row level security;
alter table rotas enable row level security;
alter table rota_pontos enable row level security;
alter table condicoes_pagamento enable row level security;
alter table importacoes_preco enable row level security;

-- Perfis: cada um vê/edita o próprio
create policy "perfil_proprio" on perfis for all using (auth.uid() = id) with check (auth.uid() = id);
create policy "config_propria" on configuracoes for all using (auth.uid() = perfil_id) with check (auth.uid() = perfil_id);

-- Gestor pode LISTAR todos os perfis (tela Equipe). SECURITY DEFINER evita recursão de RLS.
create or replace function public.is_gestor()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.perfis
    where id = auth.uid() and papel = 'gestor'
  );
$$;
create policy "perfil_gestor_le_todos" on perfis for select using (public.is_gestor());

-- Produtos e clientes: todos autenticados leem e escrevem (base compartilhada da empresa)
create policy "produtos_auth" on produtos for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy "clientes_auth" on clientes for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy "importacoes_auth" on importacoes_preco for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy "condicoes_auth" on condicoes_pagamento for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Orçamentos/itens/visitas/rotas: cada vendedor só o que é seu
-- Orçamentos: todos os autenticados leem; escrita do dono (ou gestor)
create policy "orc_leitura_todos" on orcamentos for select using (auth.role() = 'authenticated');
create policy "orc_insere_proprio" on orcamentos for insert with check (auth.uid() = perfil_id);
create policy "orc_edita_dono_ou_gestor" on orcamentos for update
  using (auth.uid() = perfil_id or public.is_gestor())
  with check (auth.uid() = perfil_id or public.is_gestor());
create policy "orc_exclui_dono_ou_gestor" on orcamentos for delete
  using (auth.uid() = perfil_id or public.is_gestor());
create policy "orc_itens_leitura_todos" on orcamento_itens for select using (auth.role() = 'authenticated');
create policy "orc_itens_escrita_dono_ou_gestor" on orcamento_itens for all
  using (exists (select 1 from orcamentos o where o.id = orcamento_id and (o.perfil_id = auth.uid() or public.is_gestor())))
  with check (exists (select 1 from orcamentos o where o.id = orcamento_id and (o.perfil_id = auth.uid() or public.is_gestor())));
-- Visitas: leitura/edição do dono (gestor também lê e edita); exclusão só do gestor
create policy "visitas_le_dono_ou_gestor" on visitas for select using (auth.uid() = perfil_id or public.is_gestor());
create policy "visitas_insere_proprio" on visitas for insert with check (auth.uid() = perfil_id);
create policy "visitas_edita_dono_ou_gestor" on visitas for update
  using (auth.uid() = perfil_id or public.is_gestor())
  with check (auth.uid() = perfil_id or public.is_gestor());
create policy "visitas_exclui_gestor" on visitas for delete using (public.is_gestor());
create policy "rotas_proprio" on rotas for all using (auth.uid() = perfil_id) with check (auth.uid() = perfil_id);
create policy "rota_pontos_proprio" on rota_pontos for all using (auth.uid() = perfil_id) with check (auth.uid() = perfil_id);
-- Gestor pode ler rotas e pontos de trajeto de todos os vendedores
create policy "rotas_le_gestor" on rotas for select using (public.is_gestor());
create policy "rota_pontos_le_gestor" on rota_pontos for select using (public.is_gestor());

-- Pausas do expediente (visita/almoço/particular): KM não conta durante a pausa
create table if not exists rota_pausas (
  id uuid primary key default gen_random_uuid(),
  perfil_id uuid references perfis(id) on delete cascade,
  data date not null,
  tipo text not null, -- visita | almoco | particular
  inicio timestamptz not null default now(),
  fim timestamptz
);
alter table rota_pausas enable row level security;
create policy "pausas_le_dono_ou_gestor" on rota_pausas for select using (auth.uid() = perfil_id or public.is_gestor());
create policy "pausas_insere_proprio" on rota_pausas for insert with check (auth.uid() = perfil_id);
create policy "pausas_edita_proprio" on rota_pausas for update using (auth.uid() = perfil_id) with check (auth.uid() = perfil_id);

-- Roteiro do dia: sequência de clientes que o vendedor planeja visitar
create table if not exists roteiro_itens (
  id uuid primary key default gen_random_uuid(),
  perfil_id uuid references perfis(id) on delete cascade,
  data date not null,
  cliente_id uuid references clientes(id) on delete cascade, -- nulo em endereço avulso
  nome text,          -- endereço avulso: nome/descrição
  endereco text,      -- endereço avulso: endereço escrito
  lat double precision,
  lng double precision,
  ordem int not null default 0,
  visitado_em timestamptz,
  criado_em timestamptz default now()
);
alter table roteiro_itens enable row level security;
create policy "roteiro_le_dono_ou_gestor" on roteiro_itens for select using (auth.uid() = perfil_id or public.is_gestor());
create policy "roteiro_escreve_proprio" on roteiro_itens for all using (auth.uid() = perfil_id) with check (auth.uid() = perfil_id);

-- Gestor pode LER (acompanhamento) visitas/rotas/pontos/orçamentos de todos os vendedores
create policy "orc_gestor_le" on orcamentos for select using (public.is_gestor());
create policy "visitas_gestor_le" on visitas for select using (public.is_gestor());
create policy "rotas_gestor_le" on rotas for select using (public.is_gestor());
create policy "rota_pontos_gestor_le" on rota_pontos for select using (public.is_gestor());

-- =====================================================================
-- STORAGE: bucket para fotos das visitas
-- =====================================================================
insert into storage.buckets (id, name, public) values ('visitas', 'visitas', true)
on conflict (id) do nothing;

create policy "visitas_upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'visitas');
create policy "visitas_leitura" on storage.objects for select
  using (bucket_id = 'visitas');
create policy "visitas_apaga_foto" on storage.objects for delete to authenticated
  using (bucket_id = 'visitas' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_gestor()));

-- ============================================================
-- Compras (sugestão de compra com dados do SiSCom)
-- Têm preço de custo: acesso só para quem está em compras_equipe.
-- ============================================================
create table if not exists public.compras_equipe (
  user_id uuid primary key references auth.users(id) on delete cascade,
  envia boolean not null default false -- true = conta que o sincronizador usa
);
create table if not exists public.compras_dados (
  id int primary key default 1 check (id = 1),
  gerado_em timestamptz not null,
  dados jsonb not null
);
create table if not exists public.compras_cotacoes (
  codigo int not null,
  fornecedor text not null,
  preco numeric not null check (preco > 0),
  user_id uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  primary key (codigo, fornecedor)
);
create table if not exists public.compras_pedido (
  codigo int primary key,
  qtd numeric check (qtd >= 0),
  sugerido numeric, -- o que o sistema sugeria quando o comprador alterou
  incluido boolean not null default false,
  retirado boolean not null default false,
  atualizado_em timestamptz not null default now()
);
create table if not exists public.compras_historico (
  dia date primary key,
  resumo jsonb not null
);

create or replace function public.compras_membro(precisa_enviar boolean default false)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.compras_equipe where user_id = auth.uid() and (envia or not precisa_enviar));
$$;
revoke all on function public.compras_membro(boolean) from public, anon;
grant execute on function public.compras_membro(boolean) to authenticated;

alter table public.compras_equipe enable row level security;
alter table public.compras_dados enable row level security;
alter table public.compras_cotacoes enable row level security;
alter table public.compras_pedido enable row level security;
alter table public.compras_historico enable row level security;
revoke all on public.compras_equipe, public.compras_dados, public.compras_cotacoes, public.compras_pedido, public.compras_historico from anon, authenticated;
grant select on public.compras_equipe to authenticated;
grant select, insert, update on public.compras_dados, public.compras_historico to authenticated;
grant select, insert, update, delete on public.compras_cotacoes, public.compras_pedido to authenticated;

create policy equipe_propria on public.compras_equipe for select to authenticated using (user_id = auth.uid());
create policy dados_ler on public.compras_dados for select to authenticated using (public.compras_membro());
create policy dados_inserir on public.compras_dados for insert to authenticated with check (public.compras_membro(true));
create policy dados_atualizar on public.compras_dados for update to authenticated using (public.compras_membro(true)) with check (public.compras_membro(true));
create policy historico_ler on public.compras_historico for select to authenticated using (public.compras_membro());
create policy historico_inserir on public.compras_historico for insert to authenticated with check (public.compras_membro(true));
create policy historico_atualizar on public.compras_historico for update to authenticated using (public.compras_membro(true)) with check (public.compras_membro(true));
create policy cotacoes_equipe on public.compras_cotacoes for all to authenticated using (public.compras_membro()) with check (public.compras_membro());
create policy pedido_equipe on public.compras_pedido for all to authenticated using (public.compras_membro()) with check (public.compras_membro());

-- ============================================================
-- Painel: 'vendas' (clientes sumidos, orçamentos sem resposta) e 'financeiro' (caixa).
-- Acesso por lista explícita, por área.
-- ============================================================
create table if not exists public.painel_acesso (
  user_id uuid not null references auth.users(id) on delete cascade,
  area text not null check (area in ('vendas', 'financeiro')),
  primary key (user_id, area)
);
create table if not exists public.painel_dados (
  area text primary key check (area in ('vendas', 'financeiro')),
  gerado_em timestamptz not null,
  dados jsonb not null
);

create or replace function public.painel_membro(p_area text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.painel_acesso where user_id = auth.uid() and area = p_area);
$$;
revoke all on function public.painel_membro(text) from public, anon;
grant execute on function public.painel_membro(text) to authenticated;

alter table public.painel_acesso enable row level security;
alter table public.painel_dados enable row level security;
revoke all on public.painel_acesso, public.painel_dados from anon, authenticated;
grant select on public.painel_acesso to authenticated;
grant select, insert, update on public.painel_dados to authenticated;

create policy acesso_proprio on public.painel_acesso for select to authenticated using (user_id = auth.uid());
create policy painel_ler on public.painel_dados for select to authenticated using (public.painel_membro(area));
-- quem envia é a conta do sincronizador (compras_equipe.envia)
create policy painel_inserir on public.painel_dados for insert to authenticated with check (public.compras_membro(true));
create policy painel_atualizar on public.painel_dados for update to authenticated using (public.compras_membro(true)) with check (public.compras_membro(true));
