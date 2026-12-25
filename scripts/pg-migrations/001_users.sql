-- 用户表：与 users-db SQLite 列对齐，store_key 仍作主键便于 OAuth 多身份映射
create table if not exists users (
  store_key text primary key,
  id text not null unique,
  email text not null default '',
  name text not null default '',
  created_at timestamptz not null default now(),
  github_id text,
  google_id text,
  wechat_id text,
  wechat_open_id text
);

create index if not exists users_email on users (email);
create index if not exists users_github_id on users (github_id);
create index if not exists users_google_id on users (google_id);
create index if not exists users_wechat_id on users (wechat_id);
