-- TBA 球员数据库（Supabase / PostgreSQL）
-- 用法：Supabase 控制台 → SQL Editor → 新建查询 → 整段粘贴 → Run
-- 重复执行也安全：建表 if not exists、策略先 drop 再建、初始数据只在表为空时灌入
-- 旧版本（把 name 当主键）的库也能直接跑，会自动换成 id 主键、姓名从此允许重复

create table if not exists public.players (
    id          uuid primary key default gen_random_uuid(),
    name        text not null,
    number      int,
    position    text,
    height      int,
    weight      int,
    photo       text,
    offense     int default 0,
    defense     int default 0,
    stamina     int default 0,
    awareness   int default 0,
    toughness   int default 0,
    consistency int default 0,
    updated_at  timestamptz default now()
);

comment on table public.players is 'TBA 全明星球员，页面上的铅笔/新增/删除直接改这里';

-- 认领关系：这一行的 owner_email 就是能改它的人（邮箱 = 登录名 + @tba.local）
alter table public.players add column if not exists owner_email text;
create unique index if not exists players_owner_email_key
    on public.players (lower(owner_email)) where owner_email is not null;

-- 旧库迁移：主键从 name 换成 id（姓名不再要求唯一）
do $$
declare
    pk_col  text;
    pk_name text;
begin
    select c.conname, a.attname
      into pk_name, pk_col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
     where c.conrelid = 'public.players'::regclass and c.contype = 'p';

    if pk_col = 'name' then
        execute format('alter table public.players drop constraint %I', pk_name);
        pk_col := null;
    end if;

    if not exists (
        select 1 from information_schema.columns
         where table_schema = 'public' and table_name = 'players' and column_name = 'id'
    ) then
        alter table public.players add column id uuid;
    end if;

    update public.players set id = gen_random_uuid() where id is null;
    alter table public.players alter column id set default gen_random_uuid();
    alter table public.players alter column id set not null;

    if pk_col is null then
        alter table public.players add constraint players_pkey primary key (id);
    end if;
end $$;

-- ---------------- 权限 ----------------
alter table public.players enable row level security;

-- 表级授权：RLS 策略只有在角色本身有权限的前提下才生效。
-- 没有这段，anon / authenticated 连表都摸不到，会直接报 permission denied for table players
grant usage on schema public to anon, authenticated;

-- 按列授权：owner_email 只给登录用户看，匿名访客读不到（否则谁都能读到别人的登录名）
revoke all on public.players from anon, authenticated;
grant select (id, name, number, position, height, weight, photo,
              offense, defense, stamina, awareness, toughness, consistency, updated_at)
    on public.players to anon;
grant select (id, name, number, position, height, weight, photo,
              offense, defense, stamina, awareness, toughness, consistency, updated_at, owner_email)
    on public.players to authenticated;
grant insert, delete on public.players to authenticated;
-- 可改的列里故意不含 owner_email：认领关系只能由管理员在后台写，用户抢不走别人的卡
grant update (name, number, position, height, weight, photo,
              offense, defense, stamina, awareness, toughness, consistency, updated_at)
    on public.players to authenticated;

-- 读：所有人（页面对游客也能看）
drop policy if exists "players readable by everyone" on public.players;
create policy "players readable by everyone"
    on public.players for select
    using (true);

-- 改：只能改自己那张（owner_email 等于自己账号邮箱），管理员不受限
drop policy if exists "players editable by logged in" on public.players;
drop policy if exists "players editable by owner" on public.players;
create policy "players editable by owner"
    on public.players for update
    to authenticated
    using (lower(owner_email) = lower(auth.jwt() ->> 'email')
           or (auth.jwt() -> 'app_metadata' ->> 'tba_role') = 'admin')
    with check (lower(owner_email) = lower(auth.jwt() ->> 'email')
           or (auth.jwt() -> 'app_metadata' ->> 'tba_role') = 'admin');

-- 新增：只有管理员。管理员身份写在 JWT 的 app_metadata 里，前端改不了
drop policy if exists "players insertable by logged in" on public.players;
drop policy if exists "players insertable by admin" on public.players;
create policy "players insertable by admin"
    on public.players for insert
    to authenticated
    with check ((auth.jwt() -> 'app_metadata' ->> 'tba_role') = 'admin');

-- 删除：只有管理员
drop policy if exists "players deletable by logged in" on public.players;
drop policy if exists "players deletable by admin" on public.players;
create policy "players deletable by admin"
    on public.players for delete
    to authenticated
    using ((auth.jwt() -> 'app_metadata' ->> 'tba_role') = 'admin');

-- 更新时间戳
create or replace function public.touch_updated_at()
returns trigger as $$
begin
    new.updated_at = now();
    return new;
end;
$$ language plpgsql;

drop trigger if exists players_touch_updated_at on public.players;
create trigger players_touch_updated_at
    before update on public.players
    for each row execute function public.touch_updated_at();

-- ---------------- 头像存储（Storage） ----------------
-- 公开读的桶 photos：页面按 public 地址直接显示；传/换头像谁都能做，删文件只有管理员
-- 上传前浏览器已经压到长边 480、几十 KB，2MB 上限很宽松
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
    set public = true,
        file_size_limit = 2097152,
        allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "photos readable by everyone" on storage.objects;
create policy "photos readable by everyone"
    on storage.objects for select
    using (bucket_id = 'photos');

drop policy if exists "photos insertable by logged in" on storage.objects;
create policy "photos insertable by logged in"
    on storage.objects for insert
    to authenticated
    with check (bucket_id = 'photos');

drop policy if exists "photos updatable by logged in" on storage.objects;
create policy "photos updatable by logged in"
    on storage.objects for update
    to authenticated
    using (bucket_id = 'photos')
    with check (bucket_id = 'photos');

drop policy if exists "photos deletable by logged in" on storage.objects;
drop policy if exists "photos deletable by admin" on storage.objects;
create policy "photos deletable by admin"
    on storage.objects for delete
    to authenticated
    using (bucket_id = 'photos' and (auth.jwt() -> 'app_metadata' ->> 'tba_role') = 'admin');

-- ---------------- 初始数据（只在表为空时灌入，不会覆盖你改过的值） ----------------
insert into public.players (name, number, position, height, weight, photo, offense, defense, stamina, awareness, toughness, consistency)
select * from (values
    ('天宇', null, 'SG', null, null, 'caotianyu.png', 70, 60, 70, 55, 50, 65),
    ('旭哥', null, 'PF', null, null, 'liuxu.png', 70, 70, 60, 60, 60, 55),
    ('俊辰', null, 'SG', null, null, 'sunjunchen.png', 45, 70, 75, 50, 70, 50),
    ('杰哥', null, 'PF', null, null, 'yangwenjie.png', 60, 65, 60, 70, 50, 70),
    ('冬冬', null, 'PF', null, null, 'zhaodongdong.png', 60, 70, 60, 60, 60, 65),
    ('大爽子', null, 'SG', null, null, 'jinshuang.png', 60, 60, 55, 75, 70, 50),
    ('轩昂', null, 'PF', null, null, 'liuxuanang.png', 50, 45, 55, 40, 70, 75),
    ('雨神', null, 'SF', null, null, 'wangyu.png', 75, 70, 75, 50, 55, 70),
    ('小付', null, 'PF', null, null, 'fuyulin.png', 55, 75, 60, 45, 75, 65),
    ('正南', null, 'PF', null, null, 'lizhengnan.png', 80, 75, 70, 65, 65, 65),
    ('齐哥', null, 'PG', null, null, 'qiyongxin.png', 65, 60, 65, 75, 60, 50),
    ('徐晗', null, 'PF', null, null, 'xuhan.png', 70, 70, 60, 65, 60, 65),
    ('子龙', 0, 'PG', 176, 95, 'chengzilong.png', 55, 40, 35, 65, 60, 60),
    ('倪队', 1, 'PF', 183, 90, 'niminglong.png', 95, 90, 80, 85, 75, 90),
    ('小超', 3, 'PG', 172, 75, 'liangchao.png', 95, 95, 90, 90, 80, 90),
    ('皮队', 5, 'SF', 180, 80, 'libo.png', 80, 80, 75, 85, 80, 90),
    ('大博', 6, 'C', 187, 95, 'xubo.png', 90, 85, 90, 85, 75, 80),
    ('猪猪', 10, 'C', 188, 110, 'zhangbinlei.png', 80, 65, 40, 55, 80, 85),
    ('老赵', 12, 'SF', 175, 60, 'zhaozhixu.png', 70, 60, 70, 60, 55, 80),
    ('小绿人', 13, 'SG', 170, 70, 'liuxinyu.png', 80, 70, 65, 80, 80, 60),
    ('老袁', 14, 'SG', 172, 85, 'yuanziping.png', 70, 60, 60, 65, 60, 75),
    ('阿凯', 14, 'PF', 186, 88, 'yangkai.png', 85, 85, 80, 90, 80, 80),
    ('砸哥', 17, 'PF', 183, 70, 'guoxinjie.png', 85, 75, 65, 50, 60, 60),
    ('晨哥', 20, 'PG', 176, 75, 'zhaochen.jpg', 95, 85, 90, 90, 85, 95),
    ('小邵', 22, 'SF', 180, 90, 'shaoqihang.png', 85, 90, 90, 80, 85, 75),
    ('南哥', 24, 'SF', null, null, 'jiangnan.png', 100, 100, 100, 100, 100, 100),
    ('宝哥', 25, 'PF', 180, 90, 'zhangfubao.png', 90, 75, 75, 90, 75, 90),
    ('大超', 27, 'SG', 177, 75, 'liupeichao.jpg', 80, 90, 95, 80, 90, 70),
    ('飞哥', 28, 'SF', 180, 70, 'luoyunfei.png', 75, 70, 70, 65, 65, 60),
    ('阔哥', 30, 'PF', 181, 78, 'likuo.png', 80, 60, 50, 70, 65, 75),
    ('小迪迪', 35, 'SG', 180, 70, 'jiangyudi.png', 95, 80, 90, 80, 80, 90),
    ('大屁股', 37, 'PG', 175, 80, 'wangming.png', 60, 60, 50, 65, 65, 70),
    ('阿软', 66, 'SF', 180, 85, 'wangchangyuan.png', 75, 65, 65, 60, 70, 70),
    ('小豆', 77, 'PF', 186, 80, 'douxiangjing.png', 85, 80, 70, 70, 65, 70),
    ('小泽', 79, 'PF', 180, 80, 'yuzexin.png', 80, 90, 90, 80, 85, 80),
    ('猷哥', null, 'SF', 178, 90, 'zhouyou.jpg', 75, 75, 65, 65, 60, 60),
    ('胡哥', null, 'C', 182, 100, 'huge.jpg', 50, 99, 60, 90, 80, 80),
    ('连长', null, 'PG', 175, 75, 'lianzhang.jpg', 85, 80, 90, 80, 80, 90),
    ('小房', null, 'SF', 182, 80, 'xiaofang.jpg', 90, 70, 80, 90, 70, 95),
    ('包包', null, 'SF', 180, 60, 'baohuhe.jpg', 80, 75, 75, 60, 65, 80),
    ('雷+1', null, 'PF', 180, 90, 'liubo.jpg', 80, 75, 70, 70, 80, 75),
    ('老雷', 99, 'PF', 180, 70, 'fulei.png', 75, 80, 75, 50, 60, 65)
) as v(name, number, position, height, weight, photo, offense, defense, stamina, awareness, toughness, consistency)
where not exists (select 1 from public.players);
