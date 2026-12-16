"""アプリのアイコンを描く。同じ形から icon.svg と PNG（Pillow）を書き出す。
形: LoL のアイテム欄のような金縁の 6 マスに、剣・盾・ブーツ・宝珠を入れ、虫めがねを重ねる。
"""
from PIL import Image, ImageDraw

BG = '#101a2c'
GOLD, GOLD_DARK = '#c8aa6e', '#785a28'
SLOT = '#1e2a3a'
LENS = '#f0e6d2'

# (x, y, 中身の背景, 中身)
SLOTS = [
    (66, 96, '#7a2420', 'sword'),
    (196, 96, '#1f4f8a', 'shield'),
    (326, 96, '#5b3a8a', 'orb'),
    (66, 226, '#6b4a22', 'boot'),
    (196, 226, None, None),
    (326, 226, None, None),
]
CELL = 120


def shapes(rounded):
    out = []
    out.append(('rrect', (0, 0, 512, 512), 112 if rounded else 0, BG, None, 0))
    for x, y, fill, kind in SLOTS:
        out.append(('rrect', (x, y, x + CELL, y + CELL), 10, GOLD_DARK, None, 0))
        out.append(('rrect', (x + 6, y + 6, x + CELL - 6, y + CELL - 6), 7, GOLD, None, 0))
        out.append(('rrect', (x + 12, y + 12, x + CELL - 12, y + CELL - 12), 5, fill or SLOT, None, 0))
        cx, cy = x + CELL / 2, y + CELL / 2
        if kind == 'sword':
            out.append(('poly', [(cx + 26, cy - 38), (cx + 38, cy - 40), (cx + 36, cy - 28), (cx - 6, cy + 20), (cx - 20, cy + 6)], '#e6edf5'))
            out.append(('line', [(cx - 26, cy + 2), (cx - 2, cy + 26)], GOLD, 9))
            out.append(('line', [(cx - 14, cy + 14), (cx - 30, cy + 30)], GOLD, 8))
        elif kind == 'shield':
            out.append(('poly', [(cx, cy - 36), (cx + 32, cy - 24), (cx + 28, cy + 10), (cx, cy + 36), (cx - 28, cy + 10), (cx - 32, cy - 24)], '#d6dde6'))
            out.append(('poly', [(cx, cy - 22), (cx + 18, cy - 15), (cx + 15, cy + 6), (cx, cy + 22), (cx - 15, cy + 6), (cx - 18, cy - 15)], '#3d79c4'))
        elif kind == 'orb':
            out.append(('circle', (cx, cy), 30, '#c58af0'))
            out.append(('circle', (cx - 9, cy - 10), 10, '#f1dcff'))
        elif kind == 'boot':
            out.append(('poly', [(cx - 18, cy - 36), (cx + 8, cy - 36), (cx + 8, cy + 8), (cx + 34, cy + 16), (cx + 34, cy + 32), (cx - 18, cy + 32)], '#d9b27a'))
            out.append(('line', [(cx - 18, cy - 14), (cx + 8, cy - 14)], '#8a5f2c', 7))
    # 虫めがね
    out.append(('circle', (352, 334), 96, BG))
    out.append(('line', [(400, 382), (436, 418)], BG, 60))
    out.append(('ring', (352, 334), 64, LENS, 24))
    out.append(('line', [(402, 384), (432, 414)], LENS, 36))
    return out


def svg(rounded=True):
    parts = []
    for s in shapes(rounded):
        t = s[0]
        if t == 'rrect':
            (x0, y0, x1, y1), r, f = s[1], s[2], s[3]
            parts.append(f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" rx="{r}" fill="{f}"/>')
        elif t == 'poly':
            parts.append(f'<polygon points="{" ".join(f"{x:g},{y:g}" for x, y in s[1])}" fill="{s[2]}"/>')
        elif t == 'circle':
            (cx, cy), r = s[1], s[2]
            parts.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="{r}" fill="{s[3]}"/>')
        elif t == 'ring':
            (cx, cy), r = s[1], s[2]
            parts.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="{r}" fill="none" stroke="{s[3]}" stroke-width="{s[4]}"/>')
        elif t == 'line':
            (a, b), (c, d) = s[1]
            parts.append(f'<line x1="{a:g}" y1="{b:g}" x2="{c:g}" y2="{d:g}" stroke="{s[2]}" stroke-width="{s[3]}" stroke-linecap="round"/>')
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">\n  ' + '\n  '.join(parts) + '\n</svg>\n'


def png(size, rounded):
    S = 4
    k = size * S / 512
    im = Image.new('RGBA', (size * S, size * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for s in shapes(rounded):
        t = s[0]
        if t == 'rrect':
            box = [v * k for v in s[1]]
            box[2] -= 1; box[3] -= 1
            d.rounded_rectangle(box, radius=s[2] * k, fill=s[3])
        elif t == 'poly':
            d.polygon([(x * k, y * k) for x, y in s[1]], fill=s[2])
        elif t in ('circle', 'ring'):
            (cx, cy), r = s[1], s[2]
            box = ((cx - r) * k, (cy - r) * k, (cx + r) * k, (cy + r) * k)
            if t == 'circle':
                d.ellipse(box, fill=s[3])
            else:
                w = s[4] * k
                d.ellipse((box[0] - w / 2, box[1] - w / 2, box[2] + w / 2, box[3] + w / 2), outline=s[3], width=round(w))
        elif t == 'line':
            pts = [(x * k, y * k) for x, y in s[1]]
            w = s[3] * k
            d.line(pts, fill=s[2], width=round(w))
            for x, y in (pts[0], pts[-1]):
                d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=s[2])
    return im.resize((size, size), Image.LANCZOS)


if __name__ == '__main__':
    open('icon.svg', 'w', encoding='utf-8', newline='\n').write(svg())
    png(180, False).save('apple-touch-icon.png')
    png(192, True).save('icon-192.png')
    png(512, True).save('icon-512.png')
