#!/usr/bin/env python3
"""把上线需要的文件挑进 dist/。

    python tools/build-dist.py

为什么要挑而不是整目录传：仓库根目录里有 server/（后端源码、含部署说明）、
tests/、tools/、cloudfunctions/、README.md。用 `wrangler pages deploy .` 会把它们
一起推到公网——那不只是丑，是把后端代码和部署清单公开了。

这个脚本只做三件事：清空 dist、按白名单复制、检查有没有漏进不该传的东西。
"""

import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, 'dist')

# 单个文件：首页和它的直接依赖
FILES = [
    'index.html',
    'style.css',
    'data.js',
    'html2canvas.min.js',
    'og.jpg',
    'apple-touch-icon.png',
]

# 整目录复制
DIRS = ['js', 'css', 'fonts', 'coins3d']

# 目录里不传的文件：admin 字体只有后台页用；.chars.txt 是裁字体的中间产物
SKIP = {
    'fonts/ZCOOLXiaoWei-admin.woff2',
    'fonts/NotoSerifSC-subset.chars.txt',
    'fonts/ZCOOLXiaoWei-subset.chars.txt',
}

# 一旦出现在 dist 里就说明白名单写错了，直接报错退出
FORBIDDEN = ['server', 'tests', 'tools', 'cloudfunctions', 'README.md',
             'DEPLOY-TG.md', '.git', 'cloudbaserc.json']


def main():
    if os.path.isdir(DIST):
        shutil.rmtree(DIST)
    os.makedirs(DIST)

    for name in FILES:
        src = os.path.join(ROOT, name)
        if not os.path.isfile(src):
            sys.exit('缺少文件：' + name)
        shutil.copy2(src, os.path.join(DIST, name))

    for d in DIRS:
        src_dir = os.path.join(ROOT, d)
        if not os.path.isdir(src_dir):
            sys.exit('缺少目录：' + d)
        for cur, _subdirs, files in os.walk(src_dir):
            for f in files:
                abs_path = os.path.join(cur, f)
                rel = os.path.relpath(abs_path, ROOT).replace('\\', '/')
                if rel in SKIP:
                    continue
                out = os.path.join(DIST, rel)
                os.makedirs(os.path.dirname(out), exist_ok=True)
                shutil.copy2(abs_path, out)

    leaked = [n for n in FORBIDDEN if os.path.exists(os.path.join(DIST, n))]
    if leaked:
        sys.exit('dist 里出现了不该上线的目录：' + '、'.join(leaked))

    count = size = 0
    for cur, _subdirs, files in os.walk(DIST):
        for f in files:
            count += 1
            size += os.path.getsize(os.path.join(cur, f))

    print('dist/ 就绪：%d 个文件，%.1f MB' % (count, size / 1024 / 1024))
    print('确认 index.html 里的 <meta name="tg-api"> 指向你的 Worker 再上传。')


if __name__ == '__main__':
    main()
