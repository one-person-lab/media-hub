-- 控制面大块 JSON（积分账本 / 订单）：先整份落库，业务仍按原结构读写；细表 002 留给后续拆分
create table if not exists control_json (
  name text primary key,
  body jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
