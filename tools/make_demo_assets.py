"""產生虛擬範例用的圖片與短片：web/assets/demo/demo-care.jpg、demo-market.jpg、demo-reunion.jpg、demo-clip.mp4。
（範例聲音檔 demo-voice.mp3 由 tools/make_voice.py 用真人聲產生）
"""
import os
import shutil
import subprocess

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, "web", "assets", "demo")
import sys
sys.path.insert(0, os.path.join(HERE, "tools"))
from make_icon import font  # noqa: E402

W, H = 1200, 675


def card(name, top, bottom, title, lines, deco):
    img = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(img)
    for y in range(H):
        t = y / H
        d.line([(0, y), (W, y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    deco(d)
    img = img.filter(ImageFilter.SMOOTH)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([60, 60, W - 60, 220], radius=30, fill=(255, 255, 255))
    d.text((W // 2, 140), title, font=font(70), fill=top if sum(top) < 450 else (40, 40, 60), anchor="mm")
    y = 280
    for ln in lines:
        d.rounded_rectangle([110, y - 8, W - 110, y + 70], radius=20, fill=(255, 255, 255, 230))
        d.text((150, y + 31), ln, font=font(42, "Bold"), fill=(40, 40, 60), anchor="lm")
        y += 100
    d.text((W - 40, H - 30), "資料助秘建立FB留言板・虛擬範例", font=font(22, "Regular"), fill=(255, 255, 255), anchor="rm")
    img.save(os.path.join(OUT, name), quality=88)


def main():
    os.makedirs(OUT, exist_ok=True)

    def circles(cols):
        def f(d):
            import random
            r = random.Random(len(cols))
            for _ in range(18):
                x, y, s = r.randint(0, W), r.randint(200, H), r.randint(40, 160)
                d.ellipse([x - s, y - s, x + s, y + s], fill=r.choice(cols))
        return f
    card("demo-care.jpg", (30, 120, 80), (120, 200, 140), "長照 2.0 喘息服務",
         ["① 撥打長照專線 1966", "② 照管專員到家評估", "③ 個管師安排服務"], circles([(80, 170, 110), (60, 150, 95), (140, 210, 150)]))
    card("demo-market.jpg", (200, 80, 30), (250, 170, 60), "歲末祈福・環保市集",
         ["時間：12/21（日）上午 9～12 點", "地點：社區活動中心前廣場", "請自備環保杯與購物袋"], circles([(230, 120, 50), (250, 150, 70), (210, 90, 40)]))
    card("demo-reunion.jpg", (110, 60, 180), (200, 140, 240), "慈園第八屆同學會",
         ["日期：明年 1/18（六）中午", "地點：板橋（餐廳確定後公告）", "在留言板留言 +1 報名"], circles([(150, 100, 210), (180, 130, 230), (130, 80, 190)]))
    ff = shutil.which("ffmpeg")
    if ff:
        src = os.path.join(OUT, "demo-care.jpg")
        subprocess.run([ff, "-y", "-loglevel", "error", "-loop", "1", "-i", src, "-vf",
                        "scale=1280:-2,zoompan=z='min(zoom+0.0015,1.25)':d=125:s=960x540:fps=25,format=yuv420p",
                        "-t", "5", "-c:v", "libx264", "-crf", "30", "-movflags", "+faststart",
                        os.path.join(OUT, "demo-clip.mp4")], check=True)
    print("ok", os.listdir(OUT))


if __name__ == "__main__":
    main()
