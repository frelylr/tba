#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一次性把 42 张球员卡变成"每人一个账号、只能改自己那张"。

做的事：
  1. 读 accounts.csv（你填好「真实姓名」列的那份）
  2. 真实姓名 → 拼音 → 登录名（重名自动加 1/2/3；「登录名」列填了就优先用你填的）
  3. 用 Supabase 管理接口建账号，密码统一 123456（已存在的账号跳过，不重置密码）
  4. 把登录名拼成 xxx@tba.local 写进 players.owner_email，完成"这张卡归他"
  5. 加 --rename 时顺手把卡片姓名改成真实姓名
  6. 导出一张「昵称 / 真实姓名 / 登录名 / 密码」的表格，发群里用

用法（PowerShell）：
  $env:SUPABASE_SERVICE_KEY = '你的 service_role key'   # 只在当前窗口有效，不进仓库
  python tools/create_accounts.py accounts.csv --rename

只演练不写入：
  python tools/create_accounts.py accounts.csv --rename --dry-run

注意：service_role key 能绕过所有权限，别提交、别截图、别写进代码。用完关掉窗口即可。
"""

import argparse
import csv
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

try:
    from pypinyin import lazy_pinyin
except ImportError:
    sys.exit('缺 pypinyin：先跑  python -m pip install pypinyin -i https://pypi.tuna.tsinghua.edu.cn/simple')

DOMAIN = 'tba.local'
DEFAULT_PASSWORD = '123456'


def read_config_url():
    """从 js/config.js 里抠出项目地址，省得再填一次。"""
    here = os.path.dirname(os.path.abspath(__file__))
    cfg = os.path.join(here, '..', 'js', 'config.js')
    try:
        text = open(cfg, encoding='utf-8').read()
        m = re.search(r"url:\s*'([^']+)'", text)
        return m.group(1).rstrip('/') if m else ''
    except OSError:
        return ''


def http(method, url, key, body=None):
    data = json.dumps(body).encode('utf-8') if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header('apikey', key)
    req.add_header('Authorization', 'Bearer ' + key)
    req.add_header('Content-Type', 'application/json')
    if data is not None:
        req.add_header('Prefer', 'return=representation,resolution=merge-duplicates')
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode('utf-8')
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode('utf-8', 'replace')
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, raw


def slug(text):
    """真实姓名 → 登录名：只留小写字母和数字。"""
    py = ''.join(lazy_pinyin(text or ''))
    return re.sub(r'[^a-z0-9]', '', py.lower())


def build_usernames(rows):
    """重名加序号：张三、张三 → zhangsan、zhangsan1。"""
    used = set()
    for row in rows:
        base = row['username'] or slug(row['real_name'])
        if not base:
            base = 'player' + re.sub(r'\D', '', row['player_id'] or '')
        name, n = base, 1
        while name in used:
            name = base + str(n)
            n += 1
        used.add(name)
        row['username'] = name
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('csv_path', nargs='?', default='accounts.csv')
    ap.add_argument('--rename', action='store_true', help='同时把卡片姓名改成真实姓名')
    ap.add_argument('--reset-password', action='store_true', help='已存在的账号也把密码重置成 123456')
    ap.add_argument('--dry-run', action='store_true', help='只打印计划，不写库')
    ap.add_argument('--password', default=DEFAULT_PASSWORD)
    args = ap.parse_args()

    url = os.environ.get('SUPABASE_URL') or read_config_url()
    key = os.environ.get('SUPABASE_SERVICE_KEY', '')
    if not url:
        sys.exit('找不到项目地址：填 SUPABASE_URL 环境变量，或确认 js/config.js 里有真实 url')
    if not args.dry_run and not key:
        sys.exit('缺 SUPABASE_SERVICE_KEY：在 Supabase 控制台 Settings → API Keys 里复制 service_role key，\n'
                 '在当前 PowerShell 窗口执行  $env:SUPABASE_SERVICE_KEY = \'...\'  （不要写进文件）')

    with open(args.csv_path, encoding='utf-8-sig', newline='') as f:
        rows = [{k: (v or '').strip() for k, v in r.items()} for r in csv.DictReader(f)]

    todo = [r for r in rows if r['real_name']]
    skipped = [r for r in rows if not r['real_name']]
    if not todo:
        sys.exit('CSV 里「真实姓名」一列还都是空的，先填好再跑')

    build_usernames(todo)

    print('记录总数 %d，待建号 %d，未填真实姓名跳过 %d' % (len(rows), len(todo), len(skipped)))
    if skipped:
        print('跳过：' + '、'.join(r['nickname'] or r['player_id'] for r in skipped))

    done, failed = [], []
    for r in todo:
        email = r['username'] + '@' + DOMAIN
        player_patch = {'owner_email': email}
        if args.rename:
            player_patch['name'] = r['real_name']

        if args.dry_run:
            print('[演练] %-10s %-8s -> %-14s 卡片改名=%s' % (r['nickname'], r['real_name'], email, '是' if args.rename else '否'))
            done.append((r, email))
            continue

        status, payload = http('POST', url + '/auth/v1/admin/users', key, {
            'email': email, 'password': args.password, 'email_confirm': True,
        })
        if status in (200, 201):
            note = '新建'
        elif status == 422:
            note = '已存在'
            if args.reset_password:
                # 找到已有用户再改密码
                uid = find_user_id(url, key, email)
                if uid:
                    http('PUT', url + '/auth/v1/admin/users/' + uid, key, {'password': args.password})
                    note = '已存在·已重置密码'
        else:
            failed.append((r, '建号失败 %s %s' % (status, payload)))
            print('✗ %s（%s）建号失败：%s' % (r['nickname'], email, payload))
            continue

        q = urllib.parse.quote(r['player_id'], safe='')
        st2, p2 = http('PATCH', url + '/rest/v1/players?id=eq.' + q, key, player_patch)
        if st2 not in (200, 204):
            failed.append((r, '绑定失败 %s %s' % (st2, p2)))
            print('✗ %s 绑定失败：%s' % (email, p2))
            continue

        print('✓ %-10s %-8s -> %-14s %s' % (r['nickname'], r['real_name'], email, note))
        done.append((r, email))

    # 发群用的表
    out = os.path.splitext(args.csv_path)[0] + '-out.csv'
    with open(out, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(['中文名', '登录名', '密码', '卡片昵称'])
        for r, email in done:
            w.writerow([r['real_name'], r['username'], args.password, r['nickname']])

    print('\n成功 %d 条，失败 %d 条' % (len(done), len(failed)))
    print('发群用的表格：' + os.path.abspath(out))
    if failed:
        print('失败的：')
        for r, why in failed:
            print('  - %s：%s' % (r['nickname'], why))
        sys.exit(1)


def find_user_id(url, key, email):
    page = 1
    while True:
        status, payload = http('GET', '%s/auth/v1/admin/users?page=%d&per_page=200' % (url, page), key)
        if status != 200 or not payload or not payload.get('users'):
            return None
        for u in payload['users']:
            if (u.get('email') or '').lower() == email.lower():
                return u.get('id')
        page += 1


if __name__ == '__main__':
    main()
