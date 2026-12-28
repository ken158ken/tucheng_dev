#!/usr/bin/env python3
"""國圖館內補抓（2026-12-28 寫，還沒在館內跑過）。只用 Python 內建模組。
要在連著國圖館內網路的電腦上跑：
  python3 補抓.py --out ~/ncl_dl2            先重取 25 本書目頁，再抓全部缺頁
  python3 補抓.py --out ~/ncl_dl2 --dry      只列出要做什麼，不連網
  python3 補抓.py --out ~/ncl_dl2 --only 022_002_00001728   只做某一本
同資料夾要有 補抓清單.tsv、重取書目頁.tsv。存到 <out>/<書資料夾>/<原頁檔名>.jpg，已存在的跳過，可中斷後重跑。
規則：單線、每張隔 0.5 秒；遇到 403、429、連線被重設、回來的不是圖就整個停下，不重試。404 記下來繼續（那一頁館方沒有）。
書目頁約三成機率回精簡版（沒列書頁），這不算被擋；照 12/26 實測的做法同一本最多要 12 次。"""
import argparse, collections, os, re, sys, time, urllib.request, urllib.error
H = os.path.dirname(os.path.abspath(__file__))
HOST = 'https://tm.ncl.edu.tw'
UA = 'tucheng-research/1.0'
SUF = re.compile(r'(_watered_watered_72dpi|_wm)?\.jpg$')

def book_urls(h, bid):
    u = sorted(set(re.findall(r'/TM_DO/[^<"\s]+?\.jpg', h)))
    u = [x for x in u if not re.match(r'(cca-|pc-)', os.path.basename(x))]
    deep = [x for x in u if x.count('/') >= 5 or '_noshow/' in x]
    if deep:
        g = collections.Counter(os.path.dirname(x) for x in deep)
        main = g.most_common(1)[0][0]
        if g[main] >= 5: return [x for x in deep if os.path.dirname(x) == main]
    wm = [x for x in u if x.endswith('_wm.jpg') and os.path.basename(x).startswith(bid)]
    return wm if len(wm) >= 5 else []

class Blocked(Exception): pass

def get(url, referer=None, ua=UA):
    req = urllib.request.Request(url, headers={'User-Agent': ua, **({'Referer': referer} if referer else {})})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        if e.code == 404: return 404, b''
        raise Blocked(f'HTTP {e.code} {url}')
    except Exception as e:
        raise Blocked(f'{type(e).__name__} {e} {url}')

def rows(name):
    L = [l.rstrip('\n').split('\t') for l in open(os.path.join(H, name), encoding='utf-8') if l.strip()]
    return L[1:]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True); ap.add_argument('--dry', action='store_true')
    ap.add_argument('--only'); ap.add_argument('--gap', type=float, default=0.5)
    ap.add_argument('--page-ua', default=UA, help='書目頁用的 User-Agent；圖片一律 tucheng-research/1.0')
    a = ap.parse_args()
    out = os.path.expanduser(a.out); os.makedirs(out, exist_ok=True)
    log = open(os.path.join(out, '_補抓紀錄.log'), 'a', encoding='utf-8')
    def say(*x):
        s = time.strftime('[%F %T] ') + ' '.join(map(str, x)); print(s, flush=True); log.write(s + '\n'); log.flush()
    jobs = [(bid, d, u) for bid, name, k, d, u in rows('補抓清單.tsv')]
    refetch = rows('重取書目頁.tsv')
    if a.only:
        jobs = [j for j in jobs if j[0] == a.only]; refetch = [r for r in refetch if r[0] == a.only]
    try:
        # 第一步：重取書目頁
        for bid, name, d, why in refetch:
            bd = os.path.join(out, d); pf = os.path.join(bd, '_page_full.html')
            if os.path.exists(pf): h = open(pf, errors='ignore').read()
            elif a.dry: say('要重取書目頁', bid, name); continue
            else:
                h = ''
                for i in range(12):
                    st, body = get(f'{HOST}/article?u={bid}', ua=a.page_ua)
                    h = body.decode('utf-8', 'ignore')
                    if book_urls(h, bid): break
                    time.sleep(2)
                os.makedirs(bd, exist_ok=True)
                if not book_urls(h, bid):
                    open(os.path.join(bd, '_page_仍是精簡版.html'), 'w', encoding='utf-8').write(h)
                    say('書目頁還是沒列書頁', bid, name); continue
                open(pf, 'w', encoding='utf-8').write(h)
            bu = book_urls(h, bid); say('書目頁列了', len(bu), '張', bid, name)
            jobs += [(bid, d, u) for u in bu]
        # 第二步：抓圖
        say('要抓', len(jobs), '張')
        ok = have = miss = 0
        for n, (bid, d, u) in enumerate(jobs, 1):
            bd = os.path.join(out, d); f = os.path.join(bd, SUF.sub('.jpg', os.path.basename(u)))
            if os.path.exists(f) and os.path.getsize(f) > 0: have += 1; continue
            if a.dry: continue
            os.makedirs(bd, exist_ok=True)
            st, body = get(HOST + u, referer=f'{HOST}/article?u={bid}')
            if st == 404: miss += 1; say('404', bid, u)
            elif body[:2] != b'\xff\xd8': raise Blocked(f'回來的不是圖 {u}')
            else:
                open(f + '.part', 'wb').write(body); os.replace(f + '.part', f); ok += 1
            if n % 200 == 0: say(f'進度 {n}/{len(jobs)} 新抓 {ok} 已有 {have} 沒有 {miss}')
            time.sleep(a.gap)
        say(f'做完：新抓 {ok}、已有 {have}、館方沒有 {miss}')
    except Blocked as e:
        say('被擋或連線有問題，停下不重試：', e); sys.exit(2)

if __name__ == '__main__':
    main()
