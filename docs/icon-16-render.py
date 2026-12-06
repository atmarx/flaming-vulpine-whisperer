# usage: render.py grid.txt out-prefix   (grid rows of palette letters; ' ' = transparent)
import sys
from PIL import Image, ImageDraw
PAL = {'.': (255, 243, 230, 255), 'O': (232, 120, 42, 255), 'L': (246, 170, 96, 255), 'D': (92, 44, 20, 255),
       'W': (255, 255, 255, 255), 'K': (26, 20, 20, 255), 'P': (226, 98, 112, 255), 'C': (250, 226, 200, 255), ' ': (0, 0, 0, 0)}
rows = [l.rstrip('\n') for l in open(sys.argv[1]) if l.strip('\n') and not l.startswith('#')]
n = len(rows); rows = [r.ljust(n) for r in rows]
im = Image.new('RGBA', (n, n))
for y, r in enumerate(rows):
    for x, c in enumerate(r[:n]): im.putpixel((x, y), PAL[c])
im.save(sys.argv[2] + '.png')
# preview: 12x zoom with grid, plus 1x and 2x on light and dark toolbars
z = 12; big = im.resize((n * z, n * z), Image.NEAREST)
sheet = Image.new('RGBA', (n * z + 140, max(n * z, 120) + 20), (200, 200, 200, 255))
sheet.alpha_composite(big, (10, 10))
for bg, y0 in (((249, 249, 251, 255), 10), ((43, 42, 51, 255), 70)):
    ImageDraw.Draw(sheet).rectangle((n * z + 20, y0, n * z + 130, y0 + 50), fill=bg)
    sheet.alpha_composite(im, (n * z + 30, y0 + 17)); sheet.alpha_composite(im.resize((n * 2, n * 2), Image.NEAREST), (n * z + 60, y0 + 9))
sheet.save(sys.argv[2] + '-preview.png')
