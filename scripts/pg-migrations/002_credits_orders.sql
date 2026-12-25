-- 会员与积分控制面（先落表；业务读写可逐步从 JSON 迁过来）
create table if not exists credit_accounts (
  user_id text primary key,
  trial_ends_at timestamptz,
  last_daily date,
  member_plan_id text,
  member_cycle text,
  member_started_at timestamptz,
  member_expires_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists credit_grants (
  id bigserial primary key,
  user_id text not null,
  amount integer not null,
  remaining integer not null,
  source text not null,
  label text not null default '',
  issued_at timestamptz not null default now(),
  expires_at timestamptz
);

create index if not exists credit_grants_user on credit_grants (user_id);

create table if not exists credit_ledger (
  id bigserial primary key,
  user_id text not null,
  delta integer not null,
  scene text,
  label text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists credit_ledger_user on credit_ledger (user_id, created_at desc);

create table if not exists credit_orders (
  id text primary key,
  user_id text not null,
  kind text not null,
  ref_id text,
  cycle text,
  price numeric(12, 2) not null,
  status text not null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  wx_out_trade_no text,
  meta jsonb not null default '{}'::jsonb
);

create index if not exists credit_orders_user on credit_orders (user_id, created_at desc);
