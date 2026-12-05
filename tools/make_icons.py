"""Draws the Quran Memorizer icon (gold star on teal) and writes every Android / iOS / web size."""
import math, glob, os
from PIL import Image, ImageDraw
TEAL, GOLD = '#0f5c58', '#c8962e'
def draw(size, scale=1.0, bg=True, round_=False):
    S = size * 4
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if bg:
        if round_: d.ellipse([0, 0, S - 1, S - 1], fill=TEAL)
        else: d.rectangle([0, 0, S, S], fill=TEAL)
    cx = cy = S / 2; R = S * 0.36 * scale; r = R * 0.80
    pts = [(cx + (R if k % 2 == 0 else r) * math.cos(math.pi / 2 + k * math.pi / 8),
            cy - (R if k % 2 == 0 else r) * math.sin(math.pi / 2 + k * math.pi / 8)) for k in range(16)]
    d.polygon(pts, fill=GOLD)
    c = R * 0.42; d.ellipse([cx - c, cy - c, cx + c, cy + c], fill=TEAL)
    return im.resize((size, size), Image.LANCZOS)
res = 'android/app/src/main/res'
for dpi, n in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
    draw(n).convert('RGB').save(f'{res}/mipmap-{dpi}/ic_launcher.png')
    draw(n, round_=True).save(f'{res}/mipmap-{dpi}/ic_launcher_round.png')
    fg = int(n * 108 / 48)  # adaptive icon foreground: 108dp canvas, art inside the 66dp safe zone
    draw(fg, scale=0.62, bg=False).save(f'{res}/mipmap-{dpi}/ic_launcher_foreground.png')
open(f'{res}/values/ic_launcher_background.xml', 'w').write(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0F5C58</color>\n</resources>\n')
draw(1024).convert('RGB').save('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png')
# splash screens: teal with the star in the middle
for p in glob.glob(f'{res}/drawable*/splash.png') + glob.glob('ios/App/App/Assets.xcassets/Splash.imageset/*.png'):
    w, h = Image.open(p).size
    im = Image.new('RGB', (w, h), TEAL); s = int(min(w, h) * 0.45)
    star = draw(s, bg=False); im.paste(star, ((w - s) // 2, (h - s) // 2), star); im.save(p)
for n, f in [(192, 'icon-192.png'), (512, 'icon-512.png'), (180, 'apple-touch-icon.png')]:
    draw(n).convert('RGB').save(f'www/icons/{f}')
draw(512, scale=0.75).convert('RGB').save('www/icons/icon-maskable-512.png')
draw(512).convert('RGB').save('store-icon-512.png')  # Google Play listing icon
print('icons written')
