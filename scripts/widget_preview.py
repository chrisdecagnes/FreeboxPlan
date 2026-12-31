"""Aperçus du widget pour l'App Store Homey : 1024 x 1024, fond transparent,
formes simples, sans texte (règles de la boutique). Usage : python3 scripts/widget_preview.py"""
from PIL import Image, ImageDraw

S = 4  # sur-échantillonnage pour des bords lisses
W = 1024 * S
RED = (205, 30, 37, 255)
GREEN = (46, 160, 90, 255)


def draw(path, card, ink, soft):
    im = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    r = lambda *a: [v * S for v in a]
    # carte du widget
    d.rounded_rectangle(r(112, 272, 912, 752), radius=56 * S, fill=card)
    # pastille d'état (Internet OK) et titre
    d.ellipse(r(176, 336, 240, 400), fill=GREEN)
    d.rounded_rectangle(r(272, 344, 592, 392), radius=24 * S, fill=ink)
    d.rounded_rectangle(r(688, 344, 848, 392), radius=24 * S, fill=soft)
    # trois tuiles : débit, appareils, répéteurs
    for i, x in enumerate((176, 416, 656)):
        d.rounded_rectangle(r(x, 448, x + 192, 688), radius=32 * S, fill=soft)
        d.rounded_rectangle(r(x + 32, 496, x + 160, 560), radius=20 * S, fill=RED if i == 0 else ink)
        d.rounded_rectangle(r(x + 32, 600, x + 128, 632), radius=16 * S, fill=ink)
    im.resize((1024, 1024), Image.LANCZOS).save(path)


draw('widgets/summary/preview-light.png', (255, 255, 255, 255), (60, 64, 72, 255), (236, 238, 242, 255))
draw('widgets/summary/preview-dark.png', (40, 42, 48, 255), (225, 228, 235, 255), (64, 67, 75, 255))
print('aperçus écrits')
