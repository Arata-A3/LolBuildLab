"""icon.svg と同じ形の PNG アイコンを書き出す（Pillow で描く）。"""
from PIL import Image, ImageDraw

def draw(size, rounded):
    s = 8  # 大きく描いてから縮めて、線のふちをなめらかにする
    k = size * s / 64
    im = Image.new('RGBA', (size * s, size * s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    box = (0, 0, size * s - 1, size * s - 1)
    if rounded:
        d.rounded_rectangle(box, radius=14 * k, fill='#14243d')
    else:
        d.rectangle(box, fill='#14243d')
    P = lambda *pts: [(x * k, y * k) for x, y in pts]
    def line(pts, w, color):
        d.line(P(*pts), fill=color, width=round(w * k), joint='curve')
        for x, y in P(pts[0], pts[-1]):
            r = w * k / 2
            d.ellipse((x - r, y - r, x + r, y + r), fill=color)
    line([(14, 50), (52, 50)], 3, '#4a5d7a')
    line([(15, 42), (26, 33), (35, 38), (49, 18)], 5, '#3987e5')
    for (x, y), r in [((26, 33), 4), ((49, 18), 5.5)]:
        d.ellipse(((x - r) * k, (y - r) * k, (x + r) * k, (y + r) * k), fill='#e8eef7')
    return im.resize((size, size), Image.LANCZOS)

draw(180, False).save('apple-touch-icon.png')
draw(192, True).save('icon-192.png')
draw(512, True).save('icon-512.png')
