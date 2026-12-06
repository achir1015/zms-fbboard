"""產生程式圖示：web/assets/icon.png（1024）、icon-256／180／512、packaging/icon.ico。

資料助秘系列的圓角方塊（這套用社群藍），中間是一塊釘著便條的留言板＋兩個對話泡泡（愛心、讚），
上方「FB留言板」標題列，左下角「資料助秘」標籤（不使用 Facebook 商標圖形）。字型 tools/fonts/NotoSansTC-VF.ttf（思源黑體，OFL）。
"""
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def font(size, weight="Black"):
    for p in (os.path.join(HERE, "tools", "fonts", "NotoSansTC-VF.ttf"), r"C:\Windows\Fonts\msjhbd.ttc"):
        try:
            f = ImageFont.truetype(p, size)
            try:
                f.set_variation_by_name(weight)
            except Exception:
                pass
            return f
        except Exception:
            continue
    return ImageFont.load_default()


def shadow(img, draw_fn, blur=16, alpha=110, offset=(8, 14)):
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(sh), offset, (0, 20, 60, alpha))
    return Image.alpha_composite(img, sh.filter(ImageFilter.GaussianBlur(blur)))


def main():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        gd.line([(0, y), (S, y)], fill=lerp((86, 160, 255), (14, 76, 200), y / S) + (255,))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([40, 40, S - 40, S - 40], radius=220, fill=255)
    img.paste(grad, (0, 0), mask)
    gloss = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(gloss).ellipse([-200, -520, S + 200, 420], fill=(255, 255, 255, 40))
    img = Image.alpha_composite(img, Image.composite(gloss, Image.new("RGBA", (S, S)), mask))

    # 留言板（軟木板＋木框）
    img = shadow(img, lambda dd, o, f: dd.rounded_rectangle([150 + o[0], 300 + o[1], 760 + o[0], 830 + o[1]], radius=40, fill=f), blur=22)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([150, 300, 760, 830], radius=40, fill=(160, 104, 56, 255))
    d.rounded_rectangle([185, 335, 725, 795], radius=22, fill=(232, 196, 140, 255))
    import random
    rnd = random.Random(3)
    for _ in range(260):                                                       # 軟木顆粒
        x, y = rnd.randint(195, 715), rnd.randint(345, 785)
        d.ellipse([x, y, x + 6, y + 6], fill=(205, 160, 100, 255))
    # 便條紙（三張）＋圖釘
    notes = [((225, 375, 455, 560), (255, 245, 157), -4, (230, 57, 70)), ((475, 380, 690, 545), (178, 242, 187), 3, (28, 126, 214)),
             ((240, 590, 500, 765), (165, 216, 255), 2, (47, 158, 68))]
    for (x0, y0, x1, y1), col, ang, pin in notes:
        n = Image.new("RGBA", (x1 - x0 + 40, y1 - y0 + 40), (0, 0, 0, 0))
        nd = ImageDraw.Draw(n)
        nd.rectangle([20, 20, x1 - x0 + 20, y1 - y0 + 20], fill=col + (255,))
        for k in range(3):                                                    # 便條上的字（線條）
            yy = 70 + k * 40
            nd.rounded_rectangle([45, yy, x1 - x0 - 5 - k * 30, yy + 14], radius=7, fill=(90, 90, 110, 150))
        n = n.rotate(ang, resample=Image.BICUBIC, expand=False)
        sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
        sh.paste((0, 0, 0, 70), (x0 - 12, y0 - 8, x1 + 18, y1 + 26))
        img = Image.alpha_composite(img, sh.filter(ImageFilter.GaussianBlur(10)))
        img.alpha_composite(n, (x0 - 20, y0 - 20))
        d = ImageDraw.Draw(img)
        px = (x0 + x1) // 2
        d.ellipse([px - 20, y0 - 4, px + 20, y0 + 36], fill=pin + (255,))
        d.ellipse([px - 9, y0 + 4, px + 3, y0 + 16], fill=(255, 255, 255, 160))
    # 對話泡泡：讚、愛心
    def bubble(cx, cy, r, col, tail_left=True):
        nonlocal img
        img = shadow(img, lambda dd, o, f: dd.ellipse([cx - r + o[0], cy - r + o[1], cx + r + o[0], cy + r + o[1]], fill=f), blur=16)
        dd = ImageDraw.Draw(img)
        dd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col)
        tx = cx - r * 0.55 if tail_left else cx + r * 0.55
        dd.polygon([(tx - 30, cy + r * 0.6), (tx + 30, cy + r * 0.75), (tx - (60 if tail_left else -60), cy + r + 40)], fill=col)
        return dd
    d = bubble(800, 470, 135, (255, 255, 255, 255))
    # 讚（大拇指）
    d.rounded_rectangle([735, 470, 775, 560], radius=10, fill=(24, 119, 242, 255))
    d.rounded_rectangle([780, 455, 870, 565], radius=26, fill=(24, 119, 242, 255))
    d.polygon([(785, 460), (800, 380), (835, 385), (830, 460)], fill=(24, 119, 242, 255))
    d = bubble(700, 700, 105, (255, 90, 110, 255), tail_left=False)
    hx, hy = 700, 705                                                          # 愛心
    d.ellipse([hx - 58, hy - 48, hx + 2, hy + 10], fill=(255, 255, 255, 255))
    d.ellipse([hx - 2, hy - 48, hx + 58, hy + 10], fill=(255, 255, 255, 255))
    d.polygon([(hx - 56, hy - 10), (hx + 56, hy - 10), (hx, hy + 55)], fill=(255, 255, 255, 255))

    # 標題列
    img = shadow(img, lambda dd, o, f: dd.rounded_rectangle([150 + o[0], 96 + o[1], 874 + o[0], 236 + o[1]], radius=50, fill=f), blur=14, alpha=90)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([150, 96, 874, 236], radius=50, fill=(10, 50, 130, 255), outline=(170, 210, 255, 255), width=6)
    d.text((512, 162), "FB留言板", font=font(96), fill=(255, 255, 255, 255), anchor="mm")
    # 左下「資料助秘」
    d.rounded_rectangle([96, 880, 470, 960], radius=34, fill=(255, 255, 255, 240))
    d.text((283, 919), "資料助秘", font=font(54), fill=(14, 76, 200, 255), anchor="mm")

    out = os.path.join(HERE, "web", "assets")
    os.makedirs(out, exist_ok=True)
    img.save(os.path.join(out, "icon.png"))
    for n in (512, 256, 192, 180, 57):
        img.resize((n, n), Image.LANCZOS).save(os.path.join(out, "icon-%d.png" % n))
    os.makedirs(os.path.join(HERE, "packaging"), exist_ok=True)
    img.save(os.path.join(HERE, "packaging", "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("ok")


if __name__ == "__main__":
    main()
