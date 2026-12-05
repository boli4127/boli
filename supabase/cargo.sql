-- =====================================================================
-- Есхат Cargo · 物流记账数据库
-- 用法：Supabase 控制台 → SQL Editor → New query → 粘贴整个文件 → Run。
-- 可以重复运行（以后更新版本时再运行一次即可），不会删除已有数据。
-- 和 Boli 账本共用同一个 Supabase 项目和同一个后台账号（admins 表）。
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- 管理员（与 setup.sql 相同；已存在时不会改动数据） ----------
create table if not exists public.admins (
  email text primary key
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

create or replace function public.claim_admin() returns boolean
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if v_email = '' then return false; end if;
  if not exists (select 1 from public.admins) then
    insert into public.admins (email) values (v_email) on conflict do nothing;
  end if;
  return public.is_admin();
end $$;

-- ---------- 数据表 ----------
-- 每张表都是 {id, doc(jsonb), deleted, created_at, updated_at}
-- doc 里放具体内容，以后加字段不用改表。
-- 删除只是标记 deleted = true（可以在「回收站」恢复），数据库里不允许真正删除。
do $$
declare t text;
begin
  foreach t in array array['cargo_clients','cargo_warehouses','cargo_shipments','cargo_payments'] loop
    execute format($f$
      create table if not exists public.%I (
        id         text primary key default gen_random_uuid()::text,
        doc        jsonb not null default '{}'::jsonb,
        deleted    boolean not null default false,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )$f$, t);
  end loop;
end $$;

create table if not exists public.cargo_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 操作记录：每一次新增 / 修改 / 删除 / 恢复都自动写进这里（只能追加，不能改、不能删）
create table if not exists public.cargo_log (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  actor   text,
  tbl     text not null,
  row_id  text not null,
  action  text not null,
  old_doc jsonb,
  new_doc jsonb
);
create index if not exists cargo_log_at_idx  on public.cargo_log (at desc);
create index if not exists cargo_log_row_idx on public.cargo_log (row_id);

-- ---------- 自动记录每一次操作 ----------
create or replace function public.cargo_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_actor  text := coalesce(auth.jwt() ->> 'email', current_user);
  v_action text;
  v_id     text;
  v_old    jsonb;
  v_new    jsonb;
begin
  if tg_op = 'INSERT' then
    v_action := 'create'; v_id := new.id; v_new := to_jsonb(new);
  elsif tg_op = 'UPDATE' then
    v_id := new.id; v_old := to_jsonb(old); v_new := to_jsonb(new);
    if coalesce((v_old->>'deleted')::boolean,false) = false and coalesce((v_new->>'deleted')::boolean,false) = true then
      v_action := 'delete';
    elsif coalesce((v_old->>'deleted')::boolean,false) = true and coalesce((v_new->>'deleted')::boolean,false) = false then
      v_action := 'restore';
    else
      v_action := 'update';
    end if;
  else
    v_action := 'purge'; v_id := old.id; v_old := to_jsonb(old);
  end if;
  insert into public.cargo_log (actor, tbl, row_id, action, old_doc, new_doc)
  values (v_actor, tg_table_name, v_id, v_action, v_old, v_new);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create or replace function public.cargo_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['cargo_clients','cargo_warehouses','cargo_shipments','cargo_payments','cargo_settings'] loop
    execute format('drop trigger if exists cargo_touch on public.%I', t);
    execute format('create trigger cargo_touch before update on public.%I for each row execute function public.cargo_touch()', t);
    execute format('drop trigger if exists cargo_audit on public.%I', t);
    execute format('create trigger cargo_audit after insert or update or delete on public.%I for each row execute function public.cargo_audit()', t);
  end loop;
end $$;

-- cargo_settings 没有 id / deleted 列，单独写一个记录函数
create or replace function public.cargo_audit_settings() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.cargo_log (actor, tbl, row_id, action, old_doc, new_doc)
  values (coalesce(auth.jwt() ->> 'email', current_user), tg_table_name,
          coalesce(new.key, old.key),
          case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'update' else 'purge' end,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists cargo_audit on public.cargo_settings;
create trigger cargo_audit after insert or update or delete on public.cargo_settings
  for each row execute function public.cargo_audit_settings();

-- ---------- 权限：只有管理员能看、能写；任何人都不能真正删除 ----------
alter table public.cargo_clients    enable row level security;
alter table public.cargo_warehouses enable row level security;
alter table public.cargo_shipments  enable row level security;
alter table public.cargo_payments   enable row level security;
alter table public.cargo_settings   enable row level security;
alter table public.cargo_log        enable row level security;

grant usage on schema public to anon, authenticated;
revoke all on public.cargo_clients, public.cargo_warehouses, public.cargo_shipments,
              public.cargo_payments, public.cargo_settings, public.cargo_log from anon;
grant select, insert, update on public.cargo_clients, public.cargo_warehouses,
              public.cargo_shipments, public.cargo_payments, public.cargo_settings to authenticated;
revoke delete on public.cargo_clients, public.cargo_warehouses, public.cargo_shipments,
              public.cargo_payments, public.cargo_settings from authenticated;
grant select on public.cargo_log to authenticated;
revoke insert, update, delete on public.cargo_log from authenticated;

do $$
declare t text;
begin
  foreach t in array array['cargo_clients','cargo_warehouses','cargo_shipments','cargo_payments','cargo_settings'] loop
    execute format('drop policy if exists cargo_sel on public.%I', t);
    execute format('drop policy if exists cargo_ins on public.%I', t);
    execute format('drop policy if exists cargo_upd on public.%I', t);
    execute format('create policy cargo_sel on public.%I for select to authenticated using (public.is_admin())', t);
    execute format('create policy cargo_ins on public.%I for insert to authenticated with check (public.is_admin())', t);
    execute format('create policy cargo_upd on public.%I for update to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

drop policy if exists cargo_sel on public.cargo_log;
create policy cargo_sel on public.cargo_log for select to authenticated using (public.is_admin());

grant execute on function public.is_admin() to authenticated;
grant execute on function public.claim_admin() to authenticated;

-- ---------- 实时同步（iPad 和手机同时打开时自动刷新） ----------
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['cargo_clients','cargo_warehouses','cargo_shipments','cargo_payments','cargo_settings'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- 完成
select 'Есхат Cargo 数据库已就绪 ✓' as result;
