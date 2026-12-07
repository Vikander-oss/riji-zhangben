# 打包 1.20.16：飞牛 fpk + 小程序 zip，并做包内核验
import io, os, tarfile, zipfile

BASE = r"D:\Program Files\fnAPP\日历账本"
FPK_SRC = os.path.join(BASE, "diarybook_fpk")
TEMPLATE = os.path.join(BASE, "diarybook-1.20.8.fpk")
FPK_OUT = os.path.join(BASE, "diarybook-1.20.16.fpk")
MP_SRC = os.path.join(BASE, "miniprogram")
ZIP_OUT = os.path.join(BASE, "shiguang-shouzhang-miniprogram-1.20.16.zip")

SKIP_DIRS = {".git", "__pycache__"}
SKIP_FILES = {"project.private.config.json", ".DS_Store"}


def build_fpk():
    inner = io.BytesIO()
    with tarfile.open(fileobj=inner, mode="w:gz") as ti:
        ti.add(os.path.join(FPK_SRC, "app", "server"), arcname="server")
        ti.add(os.path.join(FPK_SRC, "app", "ui"), arcname="ui")
        ti.add(os.path.join(FPK_SRC, "config"), arcname="config")
    inner.seek(0)
    with tarfile.open(TEMPLATE, "r:*") as old, tarfile.open(FPK_OUT, "w:gz") as out:
        for m in old.getmembers():
            if m.name in ("app.tgz", "manifest", "ICON.PNG", "ICON_256.PNG"):
                continue
            data = old.extractfile(m) if m.isfile() else None
            out.addfile(m, data)
        info = tarfile.TarInfo("app.tgz")
        info.size = len(inner.getvalue())
        info.mode = 0o644
        info.mtime = 0
        out.addfile(info, inner)
        out.add(os.path.join(FPK_SRC, "manifest"), arcname="manifest")
        out.add(os.path.join(FPK_SRC, "ICON.PNG"), arcname="ICON.PNG")
        out.add(os.path.join(FPK_SRC, "ICON_256.PNG"), arcname="ICON_256.PNG")


def build_zip():
    files = []
    for root, dirs, names in os.walk(MP_SRC):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
        for name in sorted(names):
            if name in SKIP_FILES:
                continue
            full = os.path.join(root, name)
            files.append((full, os.path.relpath(full, MP_SRC).replace(os.sep, "/")))
    with zipfile.ZipFile(ZIP_OUT, "w", zipfile.ZIP_DEFLATED) as z:
        for full, rel in files:
            z.write(full, rel)
    return len(files)


def verify():
    bad = []
    print("== fpk ==")
    with tarfile.open(FPK_OUT, "r:*") as t:
        man = t.extractfile("manifest").read().decode("utf-8")
        app = t.extractfile("app.tgz").read()
    with tarfile.open(fileobj=io.BytesIO(app), mode="r:*") as t2:
        inner = t2.getnames()
        js = t2.extractfile("ui/app.js").read().decode("utf-8")
        css = t2.extractfile("ui/style.css").read().decode("utf-8")
        py = t2.extractfile("server/server.py").read().decode("utf-8")
    print("版本:", [l for l in man.splitlines() if l.startswith("version")])
    print("app.tgz 条目数:", len(inner), "含 server/ui/config:",
          all(any(x.startswith(k) for x in inner) for k in ("server", "ui", "config")))
    checks = {
        "1.20.15 触屏 touch 通道仍在": "box.addEventListener('touchstart'" in js and "viaTouch" in js,
        "1.20.15 pointercancel 兜底仍在": "const onCancel = () =>" in js and "'pointercancel'" in js,
        "1.20.15 让位逻辑仍在": "applyShifts" in js and "translateY(' + d + 'px)'" in js,
        "1.20.15 图标尺寸未回退": "width: 24px; height: 38px" in css,
        "manifest 版本 1.20.16": "version = 1.20.16" in man,
        "后端版本号 1.20.16": 'APP_VERSION = "1.20.16"' in py,
        "包内无 .bak": not any(".bak" in x for x in inner),
    }
    for k, v in checks.items():
        print("  ", k, "OK" if v else "缺失")
        if not v:
            bad.append(k)
    print("fpk 大小:", os.path.getsize(FPK_OUT), "缺失项:", bad)

    print("== zip ==")
    with zipfile.ZipFile(ZIP_OUT) as z:
        names = z.namelist()
        bz = z.testzip()
        hw = z.read("pages/home/home.wxml").decode("utf-8")
        hj = z.read("pages/home/home.js").decode("utf-8")
        hc = z.read("pages/home/home.wxss").decode("utf-8")
        aw = z.read("pages/account/account.wxml").decode("utf-8")
        aj = z.read("pages/account/account.js").decode("utf-8")
        ac = z.read("pages/account/account.wxss").decode("utf-8")
        bjs = z.read("pages/settings/books/books.js").decode("utf-8")
        bwxml = z.read("pages/settings/books/books.wxml").decode("utf-8")
        bwxss = z.read("pages/settings/books/books.wxss").decode("utf-8")
    print("文件数:", len(names), "坏项:", bz)
    if bz:
        bad.append("zip 有坏条目")
    zchecks = {
        # 当天弹层可滚动
        "遮罩拆成独立一层": '<view class="mask-bg" bindtap="closeSheet" catchtouchmove="stopTouch"></view>' in hw,
        "弹层本体已脱离遮罩": '<view class="sheet day-sheet" catchtap="stopTouch"' in hw,
        "mask-bg 绝对定位": ".mask-bg {" in hc and "position: absolute" in hc,
        "弹层压在遮罩上": ".mask .sheet {" in hc and "z-index: 1" in hc,
        "弹层内部可滚动": "-webkit-overflow-scrolling: touch" in hc and "overflow-y: auto" in hc,
        "账号页弹层同样可滚动": "-webkit-overflow-scrolling: touch" in ac,
        # 手柄热区放大
        "主页手柄 64rpx": "width: 64rpx" in hc,
        "账本页手柄 64rpx": "width: 64rpx" in ac,
        "手柄上下补 6rpx 热区": ".cat-grip::after" in hc and ".cat-grip::after" in ac,
        "按下态样式": ".cat-grip-on {" in hc and ".cat-grip-on {" in ac,
        "两处 wxml 用按下态": "cat-grip-on" in hw and "cat-grip-on" in aw,
        # 拖动不用等长按
        "主页 80ms 兜底计时": "}, 80)" in hj and "gripPress" in hj,
        "账本页 80ms 兜底计时": "}, 80)" in aj and "gripPress" in aj,
        "移动 4px 立即激活": "< 4 &&" in hj and "< 4 &&" in aj,
        "松手清按下态": "setData({ gripPress: -1 })" in hj and "setData({ gripPress: -1 })" in aj,
        "未量到格子不误判": "if (!rects.length) return -1" in hj and "if (!rects.length) return -1" in aj,
        "落点无效不更新": "if (to < 0) return" in hj and "if (to < 0) return" in aj,
        # 1.20.15 账本排序不能回退
        "账本排序让位仍在": "shifts" in bwxml and "const shifts = []" in bjs,
        "账本排序图标未回退": "width: 50rpx" in bwxss,
    }
    for k, v in zchecks.items():
        print("  ", k, "OK" if v else "缺失")
        if not v:
            bad.append(k)
    print("zip 大小:", os.path.getsize(ZIP_OUT), "缺失项:", bad)
    if bad:
        raise SystemExit("包内核验有缺失")


build_fpk()
n = build_zip()
print("zip 打包文件数:", n)
verify()
