"""Cuts the installer's two pictures out of the banner. Needs Pillow: python assets/installer.py"""
from PIL import Image

banner = Image.open('docs/images/banner.png').convert('RGB')
night = banner.getpixel((5, 5))
logo = banner.crop((100, 206, 232, 346))

side = Image.new('RGB', (328, 628), night)
side.paste(banner.crop((1200, 50, 1528, 600)), (0, 78))
# The network fades out towards the logo.
fade = Image.new('L', (1, 628))
fade.putdata([min(255, max(0, int((y - 190) * 1.6))) for y in range(628)])
side = Image.composite(side, Image.new('RGB', side.size, night), fade.resize(side.size))
side.paste(logo, (98, 48))
side.save('src-tauri/installer/side.bmp')

head = Image.new('RGB', (300, 114), night)
head.paste(banner.crop((1230, 230, 1530, 344)), (0, 0))
small = logo.resize((75, 80), Image.LANCZOS)
head = Image.blend(Image.new('RGB', head.size, night), head, 0.5)
head.paste(Image.composite(small, head.crop((205, 17, 280, 97)), small.convert('L').point(lambda v: min(255, max(0, (v - 20) * 4)))), (205, 17))
head.save('src-tauri/installer/head.bmp')
