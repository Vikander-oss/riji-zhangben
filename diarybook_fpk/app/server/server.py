#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
日记账本 —— 飞牛 fnOS 应用内置服务

设计原则：
1. 只使用 Python 3 标准库（http.server / sqlite3 / json），不依赖 pip 安装任何第三方包，
   避免飞牛设备上拉取依赖失败导致应用起不来。
2. 数据存放在 TRIM_PKGVAR 目录下的 SQLite 文件，卸载时按系统选项保留或删除。
3. 同时对外提供 JSON API 与前端静态页面，前端与后端同源同端口，无跨域问题。
"""

import argparse
import base64
import csv
import gzip
import hashlib
import io
import hmac
import http.client
import json
import mimetypes
import os
import re
import secrets
import socket
import sqlite3
import ssl
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.parse
import urllib.request

from push_service import PushHub
import zipfile
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APP_VERSION = "1.20.16"
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# 提醒时间固定按中国标准时间算。NAS 容器如果跑在 UTC，19:00 会被当成 11:00，
# 定时通知就会「到点不发」。
CST = timezone(timedelta(hours=8))
DEFAULT_REMIND_TIME = "10:00"
REMIND_AHEAD_MAX = 365

# 农历换算表：1900–2099 年，每年一个 16 进制压缩值。
LUNAR_INFO = [
    0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
    0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
    0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
    0x06566, 0x0d4a0, 0x0ea50, 0x16a95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
    0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
    0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
    0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
    0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
    0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
    0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x05ac0, 0x0ab60, 0x096d5, 0x092e0,
    0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
    0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
    0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
    0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
    0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
    0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06aa0, 0x1a6c4, 0x0aae0,
    0x092e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
    0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
    0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
    0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
]

_LUNAR_BASE = datetime(1900, 1, 31).date()
_CN_MONTH = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"]
_CN_DIGIT = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"]


def norm_remind_aheads(value, default=None):
    """把「提前多久」归一成升序整数列表。

    旧库里 remind_ahead 是单个整数；新版本允许同时选当天、提前 3 天、提前 1 周。
    为了不迁移表结构，多选值以 JSON 数组存进同一列，读取时两种写法都认。
    """
    if isinstance(value, dict):
        value = value.get("aheads")
    if value is None:
        items = []
    elif isinstance(value, (list, tuple, set)):
        items = list(value)
    else:
        text = str(value).strip()
        if not text:
            items = []
        elif text.startswith("["):
            try:
                parsed = json.loads(text)
                items = parsed if isinstance(parsed, list) else [parsed]
            except Exception:
                items = re.split(r"[,，;；\s]+", text.strip("[]"))
        else:
            items = re.split(r"[,，;；\s]+", text)
    out = []
    for raw in items:
        try:
            n = int(float(str(raw).strip()))
        except (TypeError, ValueError):
            continue
        if n < 0 or n > REMIND_AHEAD_MAX:
            continue
        if n not in out:
            out.append(n)
    if not out:
        if default is not None:
            return norm_remind_aheads(default)
        return [0]
    return sorted(out)


def aheads_text(aheads):
    vals = norm_remind_aheads(aheads)
    return "、".join("当天" if n == 0 else ("提前%d天" % n) for n in vals)

# ---------- 登录令牌：自签名，不依赖数据库写入 ----------
# 早期版本把令牌写进 tokens 表，个别飞牛环境里写完读不到，表现为「刚登录就 401」。
# 现在令牌自带签名（HMAC），只要账号还在、没改过密码就能验，数据库里那份仅作兼容。
TOKEN_TTL = 30 * 86400
TOKEN_PREFIX = "dbk1"
DATA_DIR = ""
AUTH_KEY = None
REVOKED_TOKENS = {}
REVOKED_LOCK = threading.Lock()
REVOKED_FILE = ""
AUTH_KEY_LOCK = threading.Lock()

# 测试通知的后台任务：接口立即返回 job_id，前端再轮询结果，避免反向代理 504。
NOTIFY_JOBS = {}

NOTIFY_JOBS_LOCK = threading.Lock()

NOTIFY_JOB_TTL = 600

def _notify_job_set(job_id, **fields):
    now = time.time()
    with NOTIFY_JOBS_LOCK:
        rec = NOTIFY_JOBS.get(job_id) or {}
        rec.update(fields)
        rec["updated_at"] = now
        NOTIFY_JOBS[job_id] = rec
        # 清掉过期任务，数量很小，不需要定时器
        for k in list(NOTIFY_JOBS.keys()):
            if now - float(NOTIFY_JOBS[k].get("updated_at") or now) > NOTIFY_JOB_TTL:
                NOTIFY_JOBS.pop(k, None)
        return dict(rec)


def _notify_job_get(job_id, uid):
    with NOTIFY_JOBS_LOCK:
        rec = NOTIFY_JOBS.get(job_id)
        if not rec:
            return None
        if int(rec.get("uid") or 0) != int(uid or 0):
            return None
        return dict(rec)


# 只有管理员需要看到 AppID、代理、超时这些 NAS 出网参数。
# 家人账号只需要模板 ID、openid 是否已绑定和剩余天数。
PUSH_ADMIN_ONLY_FIELDS = ("appid", "has_secret", "miniprogram_state")


def _push_snapshot_for(engine, user):
    data = engine.snapshot()
    if (user or {}).get("role") != "admin":
        for key in PUSH_ADMIN_ONLY_FIELDS:
            data.pop(key, None)
    return data


def _auth_key():
    """读/生成签名密钥，放在数据目录，重启后令牌仍然有效。"""
    global AUTH_KEY
    if AUTH_KEY:
        return AUTH_KEY
    with AUTH_KEY_LOCK:
        if AUTH_KEY:
            return AUTH_KEY
        path = os.path.join(DATA_DIR or ".", "auth.key")
        try:
            with open(path, "rb") as f:
                key = f.read()
            if len(key) >= 16:
                AUTH_KEY = key
                return key
        except Exception:
            pass
        key = secrets.token_bytes(32)
        try:
            with open(path, "wb") as f:
                f.write(key)
            try:
                os.chmod(path, 0o600)
            except Exception:
                pass
        except Exception:
            pass
        AUTH_KEY = key
        return key


def _revoked_digest(token):
    """黑名单只存令牌的 SHA-256，磁盘上不留可直接使用的原文。"""
    return hashlib.sha256(str(token).encode("utf-8")).hexdigest()


def load_revoked_tokens():
    """启动时恢复登出黑名单，避免 NAS 重启后旧令牌重新可用。"""
    if not REVOKED_FILE or not os.path.isfile(REVOKED_FILE):
        return
    try:
        with open(REVOKED_FILE, "r", encoding="utf-8") as f:
            raw = json.load(f)
        now = int(time.time())
        if isinstance(raw, dict):
            with REVOKED_LOCK:
                REVOKED_TOKENS.clear()
                for key, exp in raw.items():
                    try:
                        exp = int(exp)
                    except (TypeError, ValueError):
                        continue
                    if exp > now:
                        REVOKED_TOKENS[str(key)] = exp
    except Exception:
        # 文件损坏不能拦住服务启动，内存里继续工作即可
        pass


def _save_revoked_tokens(snapshot):
    if not REVOKED_FILE:
        return
    try:
        folder = os.path.dirname(REVOKED_FILE)
        if folder:
            os.makedirs(folder, exist_ok=True)
        tmp = REVOKED_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(snapshot, f, ensure_ascii=False)
        os.replace(tmp, REVOKED_FILE)
        try:
            os.chmod(REVOKED_FILE, 0o600)
        except Exception:
            pass
    except Exception:
        pass


def _sign_token(uid, epoch, expire_ts, nonce):
    msg = ("%d.%d.%d.%s" % (int(uid), int(epoch), int(expire_ts), nonce)).encode("utf-8")
    sig = hmac.new(_auth_key(), msg, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(sig).rstrip(b"=").decode("ascii")


def make_token(uid, epoch=0):
    expire_ts = int(time.time()) + TOKEN_TTL
    # 加随机串：同一秒内重新登录不会生成同一个令牌（否则刚退出又被拉黑）
    nonce = secrets.token_urlsafe(8)
    sig = _sign_token(uid, epoch, expire_ts, nonce)
    return ("%s.%d.%d.%d.%s.%s" % (TOKEN_PREFIX, int(uid), int(epoch), expire_ts, nonce, sig)), expire_ts


def parse_token(token):
    """自签名令牌返回 (uid, epoch, expire_ts)，不是或校验失败返回 None。"""
    if not token or not str(token).startswith(TOKEN_PREFIX + "."):
        return None
    parts = str(token).split(".")
    if len(parts) != 6:
        return None
    try:
        uid = int(parts[1])
        epoch = int(parts[2])
        expire_ts = int(parts[3])
    except ValueError:
        return None
    if expire_ts <= int(time.time()):
        return None
    if not hmac.compare_digest(_sign_token(uid, epoch, expire_ts, parts[4]), parts[5]):
        return None
    return uid, epoch, expire_ts

def valid_date(value):
    """日期既校验格式，也校验真实存在（2026-13-40 这种挡掉）。"""
    if not isinstance(value, str) or not DATE_RE.match(value):
        return False
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError:
        return False
    return True
VALID_TYPES = ("income", "expense")

# ---------- 分类（1.20.0 起可自定义，这里是首次启动的默认值）----------
CAT_EXPENSE_DEFAULT = (
    "餐饮", "买菜", "交通", "购物", "居住", "水电燃气", "通讯",
    "医疗", "教育", "娱乐", "人情", "孩子", "其他",
)
CAT_INCOME_DEFAULT = ("工资", "奖金", "兼职", "理财收益", "报销", "红包", "其他")
CAT_NAME_MAX = 12

# ---------- 多账本 ----------
BOOK_LIFE = "生活账本"        # 内置：默认归宿
BOOK_RENQING = "人情账本"     # 内置：红白喜事、礼金往来
BOOK_BUILTIN = (BOOK_LIFE, BOOK_RENQING)
BOOK_NAME_MAX = 20
BOOK_ALL = "all"              # 综合视图的伪账本

# 人情强特征词：命中就进人情账本（优先于自定义账本的关键词）
RENQING_KEYWORDS = (
    "礼金", "彩礼", "红包", "份子", "随礼", "回礼", "结婚", "婚礼", "婚宴", "乔迁",
    "满月", "百日", "升学", "谢师", "白事", "丧事", "吊唁", "探视", "慰问", "寿宴",
    "祝寿", "喜酒", "伴娘", "伴郎", "生日礼", "见面礼", "压岁钱", "改口费", "订婚",
)

# 首次升级时按需补建的主题账本：只有真有记录命中，才建这本，避免空账本占地方
BOOK_SEEDS = (
    ("装修账本", (
        "装修", "瓷砖", "门窗", "衣柜", "鞋柜", "酒柜", "橱柜", "卫浴", "马桶", "地板",
        "吊顶", "乳胶漆", "墙纸", "壁纸", "水电", "防水", "家具", "家电", "空调", "窗帘",
        "灯具", "五金", "水泥", "砂子", "木工", "油漆", "半包", "全包", "硬装", "软装",
        "施工", "工人", "石材", "板材", "开关", "插座", "房价", "首付", "搬家",
    )),
    ("旅游账本", (
        "旅游", "旅行", "机票", "火车票", "高铁", "酒店", "民宿", "住宿", "门票", "景点",
        "导游", "签证", "自驾", "过路费", "游船", "滑雪", "露营", "度假",
    )),
    ("子女账本", (
        "子女", "孩子", "儿子", "女儿", "奶粉", "尿不湿", "幼儿园", "学费", "补习",
        "辅导", "兴趣班", "舞蹈", "钢琴", "画画", "教材", "校服", "文具", "玩具",
        "疫苗", "儿科", "托管", "夏令营",
    )),
)


def split_keywords(raw):
    """把「装修,瓷砖、家电」这类字符串拆成关键词列表。"""
    parts = re.split(r"[,，、;；\s]+", str(raw or ""))
    return [p for p in (x.strip() for x in parts) if p]


def classify_book(category, remark, books=None):
    """自动归类：人情强特征 → 自定义账本关键词（按顺序）→ 生活账本。"""
    text = ("%s %s" % (category or "", remark or "")).strip()
    if not text:
        return BOOK_LIFE
    for kw in RENQING_KEYWORDS:
        if kw in text:
            return BOOK_RENQING
    for b in (books or []):
        name = b.get("name") or ""
        if name in BOOK_BUILTIN:
            continue
        for kw in (b.get("keywords") or []):
            if kw and kw in text:
                return name
    return BOOK_LIFE


# ---------- 登录校验参数 ----------
PBKDF2_ROUNDS = 200000          # 密码哈希迭代次数
USERNAME_RE = re.compile(r"^[A-Za-z0-9_\u3400-\u4dbf\u4e00-\u9fff\u00b7.\-]{2,20}$")
USERNAME_HINT = "用户名为 2-20 位，可用中文、字母、数字、下划线、点、短横线或中文间隔号"
DEFAULT_USERNAME = "admin"
DEFAULT_PASSWORD = "admin"   # 仅作为极端兜底，新库首次启动会生成随机初始密码
INITIAL_PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def make_initial_password():
    """新库首次启动的随机密码：不再让公网 NAS 顶着 admin/admin 裸奔。"""
    return "".join(secrets.choice(INITIAL_PASSWORD_ALPHABET) for _ in range(12))
LOGIN_FAIL_WINDOW = 600         # 失败计数窗口：10 分钟
LOGIN_FAIL_LIMIT = 10           # 窗口内允许的失败次数
REGISTER_FAIL_LIMIT = 5         # 注册失败窗口内允许次数
INVITE_TTL = 7 * 86400          # 邀请码默认 7 天轮换
INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def username_key(value):
    """用户名归一化：NFKC、去首尾空格、转小写；用于唯一索引和登录匹配。"""
    normalized = unicodedata.normalize("NFKC", str(value or "")).strip().lower()
    return normalized


def make_invite_code():
    return "".join(secrets.choice(INVITE_ALPHABET) for _ in range(8))


def mask_secret(value):
    s = str(value or "")
    return (s[:2] + "****" + s[-2:]) if len(s) >= 4 else "****"

MIME_OVERRIDE = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
}


def now_str():
    # 数据库里的时间、界面上的“更新时间”也统一用北京时间，
    # 避免容器跑 UTC 时显示慢 8 小时。
    return datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S")


def month_bounds(year, month):
    """返回某月的 [起始日, 下月起始日) 两个日期字符串。"""
    start = date(year, month, 1)
    end = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    return start.isoformat(), end.isoformat()


# ---------------- 密码与令牌工具 ----------------
PW_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"


def generate_password(length=12):
    """生成首次登录用的随机密码（去掉易混淆字符）。"""
    return "".join(secrets.choice(PW_ALPHABET) for _ in range(length))


def hash_password(password, salt=None, rounds=PBKDF2_ROUNDS):
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, rounds)
    return "pbkdf2_sha256$%d$%s$%s" % (rounds, salt.hex(), dk.hex())


def verify_password(password, stored):
    try:
        algo, rounds, salt_hex, hash_hex = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(rounds)
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(dk.hex(), hash_hex)


# ---------------- 日记导出 / 导入 ----------------
WEEK_CN = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"]
META_PREFIXES = ("日记账本", "范围：", "排序：", "导出时间：", "共 ")
IMPORT_DATE_RE = re.compile(
    r"^[#>\s]*(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?"
    r"(?:[\s,，·]*?(?:星期|周)[一二三四五六日天])?\s*$"
)


def weekday_cn(ds):
    try:
        y, m, d = [int(x) for x in ds.split("-")]
        return WEEK_CN[date(y, m, d).weekday()]
    except Exception:
        return ""


def build_diary_txt(rows, span="全部", order_label="新日记在前"):
    """导出为可再次导入的纯文本：日期行 + 正文。"""
    lines = [
        "日记账本 · 日记导出",
        "范围：%s" % span,
        "排序：%s" % order_label,
        "共 %d 篇" % len(rows),
        "导出时间：%s" % now_str(),
        "",
        "=" * 40,
        "",
    ]
    for r in rows:
        lines.append(("%s %s" % (r["diary_date"], weekday_cn(r["diary_date"]))).rstrip())
        body = (r.get("content") or "").replace("\r\n", "\n").replace("\r", "\n").strip("\n")
        lines.append(body)
        lines.append("")
    return "\n".join(lines) + "\n"


def parse_diary_text(text):
    """把 TXT 拆成 [(YYYY-MM-DD, 内容)]；返回 (entries, bad_lines)。"""
    text = text.replace("\ufeff", "").replace("\r\n", "\n").replace("\r", "\n")
    entries, bad = [], []
    cur_date, buf, saw = None, [], False

    def flush():
        if cur_date is None:
            return
        body = "\n".join(buf).strip("\n").strip()
        entries.append((cur_date, body))

    for idx, raw in enumerate(text.split("\n"), 1):
        line = raw.rstrip()
        stripped = line.strip()
        if not stripped:
            if cur_date is not None:
                buf.append("")
            continue
        if stripped.startswith("=" * 10) or stripped.startswith(META_PREFIXES):
            continue
        if re.match(r"^={5,}$", stripped) or re.match(r"^-{5,}$", stripped):
            continue
        m = IMPORT_DATE_RE.match(stripped) if len(stripped) <= 30 else None
        if m:
            flush()
            y, mo, dy = int(m.group(1)), int(m.group(2)), int(m.group(3))
            try:
                d = date(y, mo, dy).isoformat()
            except ValueError:
                bad.append({"line": idx, "text": stripped[:60], "why": "日期不存在"})
                cur_date, buf = None, []
                continue
            cur_date, buf, saw = d, [], True
        else:
            if cur_date is None:
                bad.append({"line": idx, "text": stripped[:60], "why": "日期行之前的内容"})
            else:
                buf.append(line)
    flush()
    return entries, bad


# ---------- 账本导入：随手记 / 通用表格（CSV、XLSX，纯标准库） ----------
# 随手记 App 导出路径：设置 → 高级功能 → 备份与同步 → 备份与恢复 → 本地备份与恢复 → 导出Excel文件(CSV)
# 随手记 Web / 神象云：账本 → 设置 → 数据导出 → Excel(.xlsx)
ACC_TYPE_WORDS = {
    "transfer": ("转账", "转帐", "内部转", "账户互转", "transfer"),
    "expense": ("支出", "支", "出账", "消费", "花费", "付款", "expense", "debit"),
    "income": ("收入", "收", "入账", "进账", "退款", "income", "credit"),
}
ACC_TYPE_CN = {"income": "收入", "expense": "支出", "transfer": "转账"}
ACC_MAX_RECORDS = 20000


def _acc_type_of(text):
    t = re.sub(r"[\s\-_]", "", str(text or "")).lower()
    if not t:
        return None
    for key in ("transfer", "expense", "income"):
        for w in ACC_TYPE_WORDS[key]:
            if w in t:
                return key
    return None


def _acc_amount(text):
    """'￥1,280.00' '−35.5' '(20)' '12元' → float；认不出返回 None"""
    s = str(text or "").strip()
    if not s:
        return None
    s = s.replace("\u00a0", "").replace(" ", "")
    for ch in ("￥", "¥", "$", ",", "元", "RMB", "rmb"):
        s = s.replace(ch, "")
    neg = False
    if s.startswith("(") and s.endswith(")"):
        neg, s = True, s[1:-1]
    while s[:1] in ("-", "−", "—", "+"):
        if s[0] != "+":
            neg = not neg
        s = s[1:]
    try:
        value = float(s)
    except ValueError:
        return None
    return -value if neg else value


def _acc_date(text):
    """各种日期写法 → YYYY-MM-DD；认不出返回 None"""
    s = str(text or "").strip()
    if not s:
        return None
    if valid_date(s):
        return s
    m = re.match(r"^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})", s)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3))).isoformat()
        except ValueError:
            return None
    m = re.match(r"^(\d{4})(\d{2})(\d{2})$", s)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3))).isoformat()
        except ValueError:
            return None
    # Excel 日期序列号（1899-12-30 记为 0）
    if re.match(r"^\d{4,6}(\.\d+)?$", s):
        n = float(s)
        if 20000 <= n <= 80000:
            return (date(1899, 12, 30) + timedelta(days=int(n))).isoformat()
    return None


ACC_HEAD_ALIASES = (
    ("date", ("日期", "交易时间", "记账日期", "记账时间", "date", "time", "日期时间")),
    ("type", ("收支类型", "交易类型", "类型", "收支", "方向", "type")),
    ("amount", ("金额", "金额(元)", "money", "amount", "价格")),
    ("remark", ("备注", "说明", "注释", "摘要", "remark", "note", "memo")),
    ("merchant", ("商家", "商户", "店铺", "merchant", "shop")),
    ("account", ("账户", "账户名称", "account", "钱包", "银行卡")),
    ("member", ("成员", "member")),
)


def _acc_norm_head(text):
    s = str(text or "").strip().lower()
    s = re.sub(r"[（(].*?[)）]", "", s)
    s = re.sub(r"[\s:：*]", "", s)
    return s


def _acc_map_headers(header):
    """表头 → {字段: 列号}，认不出返回空 dict"""
    mapping = {}
    for idx, cell in enumerate(header):
        h = _acc_norm_head(cell)
        if not h:
            continue
        if "一级分类" in h or "主分类" in h:
            mapping.setdefault("cat1", idx)
            continue
        if "二级分类" in h or "子分类" in h:
            mapping.setdefault("cat2", idx)
            continue
        if h in ("分类", "类别", "目录", "分类名称", "category"):
            mapping.setdefault("category", idx)
            continue
        if "分类" in h and "category" not in mapping and "cat1" not in mapping:
            mapping.setdefault("category", idx)
            continue
        for key, aliases in ACC_HEAD_ALIASES:
            if key in mapping:
                continue
            for al in aliases:
                if h == al or (len(h) <= 8 and al in h):
                    mapping[key] = idx
                    break
    return mapping


def _acc_cell(row, idx):
    if idx is None or idx >= len(row):
        return ""
    return str(row[idx] or "").strip()


def parse_account_rows(rows):
    """把二维表格（CSV 或 xlsx 读出的行）解析成账本记录。"""
    header, mapping, start = [], {}, 0
    for i in range(min(12, len(rows))):
        cand = _acc_map_headers(rows[i])
        if "date" in cand and "amount" in cand:
            header, mapping, start = rows[i], cand, i + 1
            break
    guessed = False
    if not mapping:
        # 没有表头：按「日期 类型 分类 金额 备注」顺序猜
        mapping = {"date": 0, "type": 1, "category": 2, "amount": 3, "remark": 4}
        start = 1 if rows and _acc_date(_acc_cell(rows[0], 0)) is None else 0
        guessed = True

    records, skipped = [], []
    cnt = {"income": 0, "expense": 0}
    transfer = empty = bad_date = bad_amount = 0

    for offset, row in enumerate(rows[start:]):
        if not row or not any(str(c or "").strip() for c in row):
            continue
        line_no = start + offset + 1
        raw_date = _acc_cell(row, mapping.get("date"))
        d = _acc_date(raw_date)
        if not d:
            if raw_date:
                bad_date += 1
                if len(skipped) < 50:
                    skipped.append({"line": line_no, "reason": "日期认不出：%s" % raw_date[:20]})
            continue
        raw_amount = _acc_cell(row, mapping.get("amount"))
        amount = _acc_amount(raw_amount)
        if amount is None:
            bad_amount += 1
            if len(skipped) < 50:
                skipped.append({"line": line_no, "reason": "金额认不出：%s" % raw_amount[:20]})
            continue

        raw_type = _acc_cell(row, mapping.get("type"))
        type_ = _acc_type_of(raw_type)
        if type_ == "transfer":
            transfer += 1
            continue
        if type_ not in ("income", "expense"):
            type_ = "expense" if amount < 0 else "income"
        amount = round(abs(amount), 2)
        if amount <= 0:
            empty += 1
            continue

        category = _acc_cell(row, mapping.get("category"))
        if not category:
            c1 = _acc_cell(row, mapping.get("cat1"))
            c2 = _acc_cell(row, mapping.get("cat2"))
            category = "-".join([x for x in (c1, c2) if x])
        category = re.sub(r"\s+", " ", category)[:40] or "未分类"

        remark = _acc_cell(row, mapping.get("remark")) or _acc_cell(row, mapping.get("merchant"))
        remark = re.sub(r"\s+", " ", remark)[:80]

        records.append({
            "record_date": d, "type": type_, "type_text": ACC_TYPE_CN[type_],
            "category": category, "amount": amount, "remark": remark, "line": line_no,
        })
        cnt[type_] += 1

    mapping_desc = []
    for key, label in (("date", "日期"), ("type", "类型"), ("category", "分类"),
                       ("cat1", "一级分类"), ("cat2", "二级分类"), ("amount", "金额"),
                       ("remark", "备注"), ("merchant", "商家")):
        if key in mapping:
            mapping_desc.append("%s→第 %d 列" % (label, mapping[key] + 1))
    if guessed:
        mapping_desc.append("（没认出表头，已按 日期/类型/分类/金额/备注 的列顺序读取）")

    return {
        "headers": [str(c or "").strip() for c in header][:12],
        "mapping": mapping,
        "mapping_text": "，".join(mapping_desc),
        "records": records[:ACC_MAX_RECORDS],
        "skipped": skipped,
        "stats": {
            "total": len(records), "income": cnt["income"], "expense": cnt["expense"],
            "income_sum": round(sum(r["amount"] for r in records if r["type"] == "income"), 2),
            "expense_sum": round(sum(r["amount"] for r in records if r["type"] == "expense"), 2),
            "transfer_skipped": transfer, "bad_date": bad_date, "bad_amount": bad_amount,
            "zero_amount": empty, "truncated": len(records) > ACC_MAX_RECORDS,
        },
    }


def _decode_text(data):
    for enc in ("utf-8-sig", "utf-8", "gb18030", "big5", "latin-1"):
        try:
            return data.decode(enc), enc
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", "replace"), "utf-8"


def parse_csv_bytes(data):
    text, enc = _decode_text(data)
    # 分隔符：逗号 / 分号 / 制表符，取首行里出现最多的
    first = text.splitlines()[0] if text.splitlines() else ""
    delim = max((",", ";", "\t"), key=lambda ch: first.count(ch))
    rows = list(csv.reader(io.StringIO(text), delimiter=delim))
    result = parse_account_rows(rows)
    result["encoding"] = enc
    result["delimiter"] = {"\t": "Tab", ";": "分号"}.get(delim, "逗号")
    return result


_XLSX_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def _xlsx_col_index(ref):
    letters = re.match(r"([A-Z]+)", ref or "")
    if not letters:
        return None
    n = 0
    for ch in letters.group(1):
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def parse_xlsx_bytes(data):
    """用 zipfile + ElementTree 读第一个工作表，不依赖第三方库。"""
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise ValueError("不是有效的 .xlsx 文件")
    names = zf.namelist()
    shared = []
    if "xl/sharedStrings.xml" in names:
        root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
        for si in root.findall(_XLSX_NS + "si"):
            shared.append("".join(t.text or "" for t in si.iter(_XLSX_NS + "t")))
    sheet = "xl/worksheets/sheet1.xml"
    if sheet not in names:
        sheets = [n for n in names if n.startswith("xl/worksheets/sheet")]
        if not sheets:
            raise ValueError("这个 xlsx 里没有工作表")
        sheet = sorted(sheets)[0]
    root = ET.fromstring(zf.read(sheet))
    rows = []
    for rnode in root.iter(_XLSX_NS + "row"):
        cells = {}
        for cnode in rnode.findall(_XLSX_NS + "c"):
            idx = _xlsx_col_index(cnode.get("r"))
            if idx is None:
                continue
            t = cnode.get("t")
            v = cnode.find(_XLSX_NS + "v")
            if t == "s" and v is not None:
                try:
                    val = shared[int(v.text)]
                except (TypeError, ValueError, IndexError):
                    val = ""
            elif t == "inlineStr":
                val = "".join(x.text or "" for x in cnode.iter(_XLSX_NS + "t"))
            elif t == "str" and v is not None:
                val = v.text or ""
            elif v is not None:
                val = v.text or ""
            else:
                val = ""
            cells[idx] = val
        if cells:
            rows.append([cells.get(i, "") for i in range(max(cells) + 1)])
    return parse_account_rows(rows)


def parse_account_file(name, data):
    """按文件名后缀分流解析；返回 parse_account_rows 的结果"""
    lower = str(name or "").lower()
    if data[:4] == b"PK\x03\x04" or lower.endswith((".xlsx", ".xlsm")):
        return parse_xlsx_bytes(data)
    if data[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        raise ValueError("这是旧版 .xls，请在 Excel/WPS/在线表格里「另存为 .xlsx 或 .csv」后再导入")
    head = data[:400].lstrip()
    if head[:5].lower() in (b"<html", b"<tabl", b"<?xml") or b"<table" in data[:2000]:
        raise ValueError("这看起来是网页另存的假 Excel，请用表格软件另存为 .xlsx 或 .csv 后再导入")
    return parse_csv_bytes(data)


# ==================== 法定节假日自动同步 ====================
# 数据来源：开源项目 NateScarlet/holiday-cn（把国务院办公厅每年发布的
# 《关于XXXX年部分节假日安排的通知》结构化），提供逐年 JSON：
#   {"year":2026, "papers":["通知链接"], "days":[{"name":"元旦","date":"2026-01-01","isOffDay":true}, ...]}
# 国内优先走 jsDelivr 的多个 CDN 节点，最后才回落到 GitHub raw。
HOLIDAY_CACHE_NAME = "holiday.json"
REMINDER_TIME_RE = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")
HOLIDAY_URL_PATTERNS = (
    "https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json",
    "https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json",
    "https://gcore.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json",
    "https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/{year}.json",
)
HOLIDAY_REFRESH_SECONDS = 6 * 3600      # 常驻线程每 6 小时检查一次
HOLIDAY_START_DELAY = 15                # 启动后延迟，别和首页请求抢
HOLIDAY_MAX_BYTES = 400 * 1024
HOLIDAY_DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class HolidaySync:
    """抓取 + 缓存法定节假日安排。

    设计原则：
      1) 抓不到就沿用上一次成功的结果，绝不因为网络问题让日历变空；
      2) 校验严格（年份、日期格式、isOffDay 类型、至少有一条休息日），脏数据不入库；
      3) 后台守护线程定时同步，不阻塞任何 HTTP 请求。
    """

    def __init__(self, path):
        self.path = os.path.abspath(path)
        self.lock = threading.Lock()
        self.years = {}
        self.updated_at = 0
        self.source = ""
        self.last_error = ""
        self.last_try = 0
        self.thread = None
        self._load()

    # ---------------- 缓存 ----------------
    def _load(self):
        try:
            with open(self.path, "r", encoding="utf-8") as fp:
                raw = json.load(fp)
        except Exception:
            return
        if not isinstance(raw, dict):
            return
        years = raw.get("years")
        if isinstance(years, dict):
            for key, item in years.items():
                if self._valid(str(key), item):
                    self.years[str(key)] = item
        try:
            self.updated_at = int(raw.get("updated_at") or 0)
        except (TypeError, ValueError):
            self.updated_at = 0
        self.source = str(raw.get("source") or "")

    def _save(self):
        data = {
            "updated_at": self.updated_at,
            "source": self.source,
            "years": self.years,
        }
        tmp = self.path + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as fp:
                json.dump(data, fp, ensure_ascii=False, separators=(",", ":"))
            os.replace(tmp, self.path)
        except Exception as exc:
            self.last_error = "写入缓存失败：%s" % exc

    @staticmethod
    def _valid(year, item):
        """一日数据可用的最低要求：日期属于该年、isOffDay 是布尔、至少一天放假。"""
        if not isinstance(item, dict):
            return False
        days = item.get("days")
        if not isinstance(days, list) or len(days) < 3:
            return False
        off = 0
        for one in days:
            if not isinstance(one, dict):
                return False
            ds = str(one.get("date") or "")
            if not HOLIDAY_DAY_RE.match(ds) or not ds.startswith(year + "-"):
                return False
            if not isinstance(one.get("isOffDay"), bool):
                return False
            if one.get("isOffDay"):
                off += 1
        return off >= 1

    # ---------------- 抓取 ----------------
    @staticmethod
    def _http_json(url):
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "diarybook-holiday-sync/1.0 (+fnos)",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            status = getattr(resp, "status", 200)
            if status != 200:
                raise ValueError("HTTP %s" % status)
            body = resp.read(HOLIDAY_MAX_BYTES + 1)
        if len(body) > HOLIDAY_MAX_BYTES:
            raise ValueError("响应超过 %d 字节" % HOLIDAY_MAX_BYTES)
        return json.loads(body.decode("utf-8"))

    def fetch_year(self, year):
        """抓某一年，成功返回规整后的 dict，全部源失败抛 ValueError。"""
        year = str(int(year))
        errors = []
        for pat in HOLIDAY_URL_PATTERNS:
            url = pat.format(year=year)
            host = url.split("/")[2]
            try:
                raw = self._http_json(url)
            except Exception as exc:
                errors.append("%s: %s" % (host, exc))
                continue
            if not isinstance(raw, dict):
                errors.append("%s: 返回不是 JSON 对象" % host)
                continue
            item = {
                "days": raw.get("days"),
                "papers": raw.get("papers") or [],
                "source": host,
                "fetched_at": int(time.time()),
            }
            got = str(raw.get("year") or year)
            if got != year:
                errors.append("%s: 年份不符（%s）" % (host, got))
                continue
            if not self._valid(year, item):
                errors.append("%s: 数据校验未通过" % host)
                continue
            item["days"] = [
                {
                    "date": str(one["date"]),
                    "isOffDay": bool(one["isOffDay"]),
                    "name": str(one.get("name") or ""),
                }
                for one in item["days"]
            ]
            return item
        raise ValueError("；".join(errors)[:300] or "全部数据源不可用")

    # ---------------- 刷新 ----------------
    def refresh(self, years=None):
        """同步指定年份（默认今年 + 明年）。返回本次结果摘要。"""
        today_year = datetime.now(CST).date().year
        want = [today_year, today_year + 1] if years is None else years
        clean = []
        for one in want:
            try:
                y = int(one)
            except (TypeError, ValueError):
                continue
            if 1900 <= y <= 2100 and y not in clean:
                clean.append(y)
        if not clean:
            clean = [today_year, today_year + 1]

        self.last_try = int(time.time())
        ok_years = []
        failed = []
        for y in clean:
            try:
                item = self.fetch_year(y)
            except Exception as exc:
                failed.append("%d: %s" % (y, exc))
                continue
            with self.lock:
                self.years[str(y)] = item
            ok_years.append(y)

        with self.lock:
            if ok_years:
                self.updated_at = int(time.time())
                hosts = {self.years[str(y)]["source"] for y in ok_years}
                self.source = ", ".join(sorted(hosts))
                self.last_error = ""
            elif failed:
                self.last_error = "；".join(failed)[:300]
            self._save()

        return {
            "ok_years": ok_years,
            "failed": failed,
            "updated_at": self.updated_at,
            "source": self.source,
            "last_error": self.last_error,
        }

    # ---------------- 对外快照 ----------------
    def snapshot(self, year=None):
        with self.lock:
            years = {}
            for key, item in self.years.items():
                if year is not None and str(year) != key:
                    continue
                years[key] = {
                    "days": item.get("days") or [],
                    "papers": item.get("papers") or [],
                    "source": item.get("source") or "",
                    "fetched_at": int(item.get("fetched_at") or 0),
                }
            return {
                "updated_at": self.updated_at,
                "source": self.source,
                "last_error": self.last_error,
                "last_try": self.last_try,
                "years": years,
            }

    # ---------------- 后台线程 ----------------
    def start_background(self):
        if self.thread and self.thread.is_alive():
            return
        self.thread = threading.Thread(target=self._loop, name="holiday-sync", daemon=True)
        self.thread.start()

    def _loop(self):
        time.sleep(HOLIDAY_START_DELAY)
        while True:
            try:
                self.refresh()
            except Exception as exc:      # 线程绝不能因为一次失败就退出
                self.last_error = str(exc)[:200]
            time.sleep(HOLIDAY_REFRESH_SECONDS)


# 1.19.0 起推送服务独立到 push_service.py；旧 ReminderEngine / ReminderHub 已整体删除。

def _lunar_month_list(info):
    """把一年编码拆成 [(月, 天数, 是否闰月)]。"""
    months = [(m, 0) for m in range(1, 13)]
    leap = info % 16
    if leap:
        months.insert(leap, (leap, 1))
    for month, is_leap in months:
        if is_leap:
            days = ((info >> 16) & 1) + 29
        else:
            days = ((info >> (16 - month)) & 1) + 29
        yield month, days, is_leap


def _lunar_year_days(info):
    return sum(d for _, d, _ in _lunar_month_list(info))


def lunar_to_date(year, month, day):
    """农历 (年, 月, 日) → 公历 date；超出 1900–2099 或非法日期返回 None。"""
    try:
        year, month, day = int(year), int(month), int(day)
    except Exception:
        return None
    if year < 1900 or year > 2099 or month < 1 or month > 12 or day < 1 or day > 30:
        return None
    offset = 0
    for i in range(year - 1900):
        offset += _lunar_year_days(LUNAR_INFO[i])
    for m, days, is_leap in _lunar_month_list(LUNAR_INFO[year - 1900]):
        if is_leap:
            offset += days
            continue
        if m != month:
            offset += days
            continue
        if day > days:
            return None
        return _LUNAR_BASE + timedelta(days=offset + day - 1)
    return None


def lunar_text(month, day):
    """五月初五 / 腊月廿三 这类短写法。"""
    try:
        month, day = int(month), int(day)
    except Exception:
        return ""
    if month < 1 or month > 12 or day < 1 or day > 30:
        return ""
    m = _CN_MONTH[month - 1] + "月"
    if day == 10:
        d = "初十"
    elif day < 10:
        d = "初" + _CN_DIGIT[day - 1]
    elif day < 20:
        d = "十" + _CN_DIGIT[day - 11]
    elif day == 20:
        d = "二十"
    elif day < 30:
        d = "廿" + _CN_DIGIT[day - 21]
    else:
        d = "三十"
    return m + d


def solar_to_lunar(year, month, day):
    """公历 (年, 月, 日) → (农历年, 农历月, 农历日, 是否闰月)；超出 1900–2099 返回 None。"""
    try:
        target = datetime(int(year), int(month), int(day)).date()
    except Exception:
        return None
    if target < _LUNAR_BASE or target.year > 2099:
        return None
    offset = (target - _LUNAR_BASE).days
    ly = 1900
    while ly <= 2099:
        days = _lunar_year_days(LUNAR_INFO[ly - 1900])
        if offset < days:
            break
        offset -= days
        ly += 1
    if ly > 2099:
        return None
    for m, days, is_leap in _lunar_month_list(LUNAR_INFO[ly - 1900]):
        if offset < days:
            return ly, m, offset + 1, bool(is_leap)
        offset -= days
    return None


class Store:
    """SQLite 存取层。每次请求独立建连接，适合多线程 HTTP 服务。"""

    def __init__(self, db_path, data_only=False):
        self.db_path = os.path.abspath(db_path)
        self.data_only = bool(data_only)
        parent = os.path.dirname(self.db_path)
        if parent:
            os.makedirs(parent, exist_ok=True)
        self._init_schema()
        self.initial_password_file = None
        if not self.data_only:
            self._ensure_user()
            self._ensure_users()
            self._ensure_invite()

    def connect(self):
        conn = sqlite3.connect(self.db_path, timeout=15)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self):
        conn = self.connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS diary (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    diary_date TEXT NOT NULL UNIQUE,
                    content TEXT NOT NULL DEFAULT '',
                    create_time TEXT,
                    update_time TEXT
                );

                CREATE TABLE IF NOT EXISTS account_book (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    record_date TEXT NOT NULL,
                    type TEXT NOT NULL,
                    category TEXT NOT NULL,
                    amount REAL NOT NULL DEFAULT 0,
                    remark TEXT NOT NULL DEFAULT '',
                    create_time TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_account_date ON account_book (record_date);

                CREATE TABLE IF NOT EXISTS auth_user (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    username TEXT NOT NULL DEFAULT 'admin',
                    password_hash TEXT NOT NULL,
                    update_time TEXT
                );

                CREATE TABLE IF NOT EXISTS auth_token (
                    token TEXT PRIMARY KEY,
                    create_time TEXT,
                    expire_ts INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS anniv (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    anniv_date TEXT NOT NULL DEFAULT '',
                    lunar_date TEXT NOT NULL DEFAULT '',
                    kind TEXT NOT NULL DEFAULT 'birthday',
                    calendar TEXT NOT NULL DEFAULT 'solar',
                    repeat_mode TEXT NOT NULL DEFAULT 'both',
                    remind_time TEXT NOT NULL DEFAULT '10:00',
                    remind_ahead INTEGER NOT NULL DEFAULT 0,
                    note TEXT NOT NULL DEFAULT '',
                    create_time TEXT
                );

                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    display_name TEXT NOT NULL DEFAULT '',
                    role TEXT NOT NULL DEFAULT 'member',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    create_time TEXT,
                    update_time TEXT,
                    token_epoch INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS invite_codes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    code TEXT NOT NULL DEFAULT '',
                    code_hash TEXT NOT NULL UNIQUE,
                    create_uid INTEGER NOT NULL DEFAULT 1,
                    create_time REAL NOT NULL,
                    expire_ts REAL NOT NULL,
                    active INTEGER NOT NULL DEFAULT 1,
                    used_count INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS tokens (
                    token TEXT PRIMARY KEY,
                    uid INTEGER NOT NULL DEFAULT 1,
                    expire_ts INTEGER NOT NULL,
                    create_time TEXT
                );
                """
            )
            conn.commit()

            # 1.16.1：账号表补 token_epoch，改密码时 +1 让旧令牌当场失效
            user_cols = [r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()]
            if "token_epoch" not in user_cols:
                conn.execute("ALTER TABLE users ADD COLUMN token_epoch INTEGER NOT NULL DEFAULT 0")
                conn.commit()

            # 1.17.0：用户名唯一按归一化键判断（忽略大小写、首尾空格、全角半角）
            if "username_key" not in user_cols:
                conn.execute("ALTER TABLE users ADD COLUMN username_key TEXT NOT NULL DEFAULT ''")
                conn.commit()
            rows = conn.execute("SELECT id, username, username_key FROM users").fetchall()
            for row in rows:
                key = username_key(row["username"])
                if (row["username_key"] or "") != key:
                    conn.execute(
                        "UPDATE users SET username_key = ? WHERE id = ?",
                        (key, int(row["id"])),
                    )
            conn.commit()
            try:
                conn.execute(
                    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_key ON users(username_key)"
                )
                conn.commit()
            except sqlite3.Error as exc:
                sys.stdout.write(
                    "警告：username_key 唯一索引创建失败，请先处理重复用户名：%s\n" % exc
                )
                sys.stdout.flush()

            # 1.15.4 纪念日支持农历：老库补 calendar 列
            anniv_cols = [r["name"] for r in conn.execute("PRAGMA table_info(anniv)").fetchall()]
            if "calendar" not in anniv_cols:
                conn.execute("ALTER TABLE anniv ADD COLUMN calendar TEXT NOT NULL DEFAULT 'solar'")
            for col, ddl in (
                ("lunar_date", "TEXT NOT NULL DEFAULT ''"),
                ("repeat_mode", "TEXT NOT NULL DEFAULT 'both'"),
                ("remind_time", "TEXT NOT NULL DEFAULT '10:00'"),
                ("remind_ahead", "INTEGER NOT NULL DEFAULT 0"),
            ):
                if col not in anniv_cols:
                    conn.execute("ALTER TABLE anniv ADD COLUMN %s %s" % (col, ddl))
            conn.execute(
                "UPDATE anniv SET lunar_date = anniv_date"
                " WHERE calendar = 'lunar' AND lunar_date = ''"
            )
            conn.execute(
                "UPDATE anniv SET anniv_date = '', repeat_mode = 'lunar', remind_time = '08:00'"
                " WHERE calendar = 'lunar' AND anniv_date <> '' AND lunar_date <> ''"
            )
            conn.commit()

            # 老库升级：auth_user 没有 username 列时补上，已有用户默认 admin
            cols = [r["name"] for r in conn.execute("PRAGMA table_info(auth_user)").fetchall()]
            if "username" not in cols:
                conn.execute(
                    "ALTER TABLE auth_user ADD COLUMN username TEXT NOT NULL DEFAULT 'admin'"
                )
            conn.execute(
                "UPDATE auth_user SET username = ? WHERE username IS NULL OR username = ''",
                (DEFAULT_USERNAME,),
            )
            conn.commit()

            # 1.16.0 多用户：老 auth_token 里的令牌归到 1 号账号，登录不失效
            try:
                conn.execute(
                    "INSERT OR IGNORE INTO tokens (token, uid, expire_ts, create_time)"
                    " SELECT token, 1, expire_ts, create_time FROM auth_token"
                )
            except sqlite3.Error:
                pass

            # 1.7.0 多账本：账本表 + 老记录补账本归属
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS acc_book (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    keywords TEXT NOT NULL DEFAULT '',
                    builtin INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    create_time TEXT
                );
                """
            )
            acc_cols = [r["name"] for r in conn.execute("PRAGMA table_info(account_book)").fetchall()]
            if "book" not in acc_cols:
                conn.execute("ALTER TABLE account_book ADD COLUMN book TEXT NOT NULL DEFAULT ''")
            conn.commit()
            self._seed_books(conn)
            self._migrate_books(conn)
            self._normalize_book_order(conn)
            # 1.20.0 自定义分类：收入/支出各一套候选，可增删改名
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS acc_category (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    kind TEXT NOT NULL DEFAULT 'expense',
                    name TEXT NOT NULL,
                    sort INTEGER NOT NULL DEFAULT 0,
                    builtin INTEGER NOT NULL DEFAULT 0,
                    create_time TEXT
                );
                """
            )
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_acc_category ON acc_category (kind, name)"
            )
            # 1.20.4 简易开关表：分类是否已改成手动排序等，key 短小、值存字符串
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS app_flag (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL DEFAULT ''
                );
                """
            )
            conn.commit()
            self._seed_categories(conn)
        finally:
            conn.close()

    # ---------- 分类（1.20.0 自定义）----------
    def _seed_categories(self, conn):
        """首次启动灌入默认分类；已有数据不覆盖，用户删掉的不会再冒出来。"""
        row = conn.execute("SELECT COUNT(*) AS c FROM acc_category").fetchone()
        if row and int(row["c"]) > 0:
            return
        for kind, names in (("expense", CAT_EXPENSE_DEFAULT), ("income", CAT_INCOME_DEFAULT)):
            for i, name in enumerate(names):
                conn.execute(
                    "INSERT OR IGNORE INTO acc_category (kind, name, sort, builtin, create_time)"
                    " VALUES (?, ?, ?, 1, ?)",
                    (kind, name, i, now_str()),
                )
        conn.commit()

    # ---------- 账本（多账本）----------
    def _seed_books(self, conn):
        """生活账本、人情账本这两本是内置的，永远存在。"""
        for i, name in enumerate(BOOK_BUILTIN):
            row = conn.execute("SELECT id FROM acc_book WHERE name = ?", (name,)).fetchone()
            if not row:
                conn.execute(
                    "INSERT INTO acc_book (name, keywords, builtin, sort_order, create_time)"
                    " VALUES (?, '', 1, ?, ?)",
                    (name, i, now_str()),
                )
        conn.commit()

    def _migrate_books(self, conn):
        """老库升级：把还没有账本归属的记录按关键词归档。
        自定义主题账本只在真有记录命中时才创建，不凭空多出空账本。"""
        rows = conn.execute(
            "SELECT id, category, remark FROM account_book WHERE book IS NULL OR book = ''"
        ).fetchall()
        if not rows:
            return
        created = 0
        for r in rows:
            text = "%s %s" % (r["category"] or "", r["remark"] or "")
            name = None
            for kw in RENQING_KEYWORDS:
                if kw in text:
                    name = BOOK_RENQING
                    break
            if not name:
                for tname, kws in BOOK_SEEDS:
                    if any(kw in text for kw in kws):
                        name = tname
                        if not conn.execute("SELECT id FROM acc_book WHERE name = ?", (tname,)).fetchone():
                            conn.execute(
                                "INSERT INTO acc_book (name, keywords, builtin, sort_order, create_time)"
                                " VALUES (?, ?, 0, ?, ?)",
                                (tname, ",".join(kws), 20 + created, now_str()),
                            )
                            created += 1
                        break
            conn.execute(
                "UPDATE account_book SET book = ? WHERE id = ?", (name or BOOK_LIFE, r["id"])
            )
        conn.commit()

    def list_books(self, year=None):
        """账本列表：带上每本的笔数与收支合计，供切换条和「我的」页用。"""
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT name, keywords, builtin, sort_order FROM acc_book"
                " ORDER BY sort_order, id"
            ).fetchall()
            stats = {}
            sql = "SELECT book, type, COALESCE(SUM(amount), 0) AS amt, COUNT(*) AS cnt FROM account_book"
            params = []
            if year:
                sql += " WHERE record_date >= ? AND record_date < ?"
                params = ["%04d-01-01" % year, "%04d-01-01" % (year + 1)]
            sql += " GROUP BY book, type"
            for r in conn.execute(sql, params).fetchall():
                key = r["book"] or BOOK_LIFE
                s = stats.setdefault(key, {"income": 0.0, "expense": 0.0, "count": 0})
                s["count"] += int(r["cnt"])
                if r["type"] == "income":
                    s["income"] += float(r["amt"])
                else:
                    s["expense"] += float(r["amt"])
            books = []
            for r in rows:
                s = stats.get(r["name"], {"income": 0.0, "expense": 0.0, "count": 0})
                books.append(
                    {
                        "name": r["name"],
                        "keywords": split_keywords(r["keywords"]),
                        "builtin": bool(r["builtin"]),
                        "count": s["count"],
                        "income": round(s["income"], 2),
                        "expense": round(s["expense"], 2),
                    }
                )
            total = {"count": 0, "income": 0.0, "expense": 0.0}
            for s in stats.values():
                total["count"] += s["count"]
                total["income"] += s["income"]
                total["expense"] += s["expense"]
            return {
                "books": books,
                "all": {
                    "count": total["count"],
                    "income": round(total["income"], 2),
                    "expense": round(total["expense"], 2),
                },
                "year": year or 0,
            }
        finally:
            conn.close()

    def _books_for_classify(self, conn):
        rows = conn.execute(
            "SELECT name, keywords FROM acc_book ORDER BY builtin DESC, sort_order, id"
        ).fetchall()
        return [{"name": r["name"], "keywords": split_keywords(r["keywords"])} for r in rows]

    def _resolve_book(self, conn, book, category, remark):
        """有明确指定且账本存在就用它，否则按分类+备注自动归类。"""
        name = str(book or "").strip()
        if name and name != BOOK_ALL:
            row = conn.execute("SELECT name FROM acc_book WHERE name = ?", (name,)).fetchone()
            if row:
                return row["name"]
        return classify_book(category, remark, self._books_for_classify(conn))

    def save_book(self, name, keywords=""):
        conn = self.connect()
        try:
            if conn.execute("SELECT id FROM acc_book WHERE name = ?", (name,)).fetchone():
                return None
            nxt = conn.execute(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM acc_book"
            ).fetchone()[0]
            conn.execute(
                "INSERT INTO acc_book (name, keywords, builtin, sort_order, create_time)"
                " VALUES (?, ?, 0, ?, ?)",
                (name, ",".join(split_keywords(keywords)), nxt, now_str()),
            )
            conn.commit()
            return name
        finally:
            conn.close()

    def update_book(self, name, new_name=None, keywords=None):
        """改名或改关键词；改名时名下记录一起搬过去。返回 (ok, message)。"""
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT name, keywords, builtin FROM acc_book WHERE name = ?", (name,)
            ).fetchone()
            if not row:
                return False, "账本不存在"
            target = name
            if new_name and new_name != name:
                if row["builtin"]:
                    return False, "内置账本不能改名"
                if new_name in BOOK_BUILTIN:
                    return False, "「%s」是内置账本名字，请换一个" % new_name
                if conn.execute("SELECT id FROM acc_book WHERE name = ?", (new_name,)).fetchone():
                    return False, "已经有同名账本了"
                target = new_name
            kw = row["keywords"] if keywords is None else ",".join(split_keywords(keywords))
            conn.execute(
                "UPDATE acc_book SET name = ?, keywords = ? WHERE name = ?", (target, kw, name)
            )
            if target != name:
                conn.execute("UPDATE account_book SET book = ? WHERE book = ?", (target, name))
            conn.commit()
            return True, target
        finally:
            conn.close()

    def delete_book(self, name, fallback=BOOK_LIFE):
        """删自定义账本：名下记录退回生活账本，内置账本不允许删。"""
        conn = self.connect()
        try:
            row = conn.execute("SELECT builtin FROM acc_book WHERE name = ?", (name,)).fetchone()
            if not row:
                return False, "账本不存在"
            if row["builtin"]:
                return False, "内置账本不能删除"
            moved = conn.execute(
                "UPDATE account_book SET book = ? WHERE book = ?", (fallback, name)
            ).rowcount
            conn.execute("DELETE FROM acc_book WHERE name = ?", (name,))
            conn.commit()
            return True, "已删除，%d 笔退回%s" % (moved, fallback)
        finally:
            conn.close()

    # ---------- 账本手动排序（1.20.9）----------
    def _normalize_book_order(self, conn):
        """把 sort_order 抹平成 0..n-1，顺序本身不变。

        老库的自建账本 sort_order 从 20 起、内置是 0/1，中间有空档也没关系，
        但要求唯一且连续，front-end 拖动后写回才不会撞号。已经是 0..n-1 就直接返回，
        所以用户手动排好的顺序不会被重置。
        """
        rows = conn.execute(
            "SELECT id, sort_order FROM acc_book ORDER BY sort_order, id"
        ).fetchall()
        if not rows:
            return
        orders = [int(r["sort_order"] or 0) for r in rows]
        if orders == list(range(len(rows))):
            return
        for pos, r in enumerate(rows):
            if int(r["sort_order"] or 0) != pos:
                conn.execute(
                    "UPDATE acc_book SET sort_order = ? WHERE id = ?", (pos, int(r["id"]))
                )
        conn.commit()

    def set_book_order(self, names):
        """按前端给的账本名顺序写回 sort_order；没提到的账本接在后面，保持原有先后。"""
        if not isinstance(names, list) or not names:
            return False, "缺少排序后的账本列表"
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT name FROM acc_book ORDER BY sort_order, id"
            ).fetchall()
            if not rows:
                return False, "还没有账本"
            valid = [r["name"] for r in rows]
            want = []
            for x in names:
                nm = str(x or "").strip()
                if nm in valid and nm not in want:
                    want.append(nm)
            if not want:
                return False, "排序列表里没有有效账本"
            tail = [n for n in valid if n not in want]
            for pos, nm in enumerate(want + tail):
                conn.execute(
                    "UPDATE acc_book SET sort_order = ? WHERE name = ?", (pos, nm)
                )
            conn.commit()
            return True, want + tail
        finally:
            conn.close()

    # ---------- 日记 ----------
    def get_diary(self, d):
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT content, update_time FROM diary WHERE diary_date = ?", (d,)
            ).fetchone()
            if not row:
                return {"date": d, "content": "", "exists": False, "update_time": ""}
            return {
                "date": d,
                "content": row["content"] or "",
                "exists": True,
                "update_time": row["update_time"] or "",
            }
        finally:
            conn.close()

    def save_diary(self, d, content):
        conn = self.connect()
        try:
            ts = now_str()
            row = conn.execute(
                "SELECT id, create_time FROM diary WHERE diary_date = ?", (d,)
            ).fetchone()
            if row:
                conn.execute(
                    "UPDATE diary SET content = ?, update_time = ? WHERE diary_date = ?",
                    (content, ts, d),
                )
            else:
                conn.execute(
                    "INSERT INTO diary (diary_date, content, create_time, update_time)"
                    " VALUES (?, ?, ?, ?)",
                    (d, content, ts, ts),
                )
            conn.commit()
            return True
        finally:
            conn.close()

    def delete_diary(self, d):
        conn = self.connect()
        try:
            cur = conn.execute("DELETE FROM diary WHERE diary_date = ?", (d,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()

    def count_diary(self, year=None, month=None):
        """日记总篇数（可按年/月过滤），给分页列表显示「共 N 篇」。"""
        cond, params = [], []
        if year and month:
            cond.append("substr(diary_date, 1, 7) = ?")
            params.append("%04d-%02d" % (year, month))
        elif year:
            cond.append("substr(diary_date, 1, 4) = ?")
            params.append("%04d" % year)
        where = (" WHERE " + " AND ".join(cond)) if cond else ""
        conn = self.connect()
        try:
            row = conn.execute("SELECT COUNT(*) FROM diary" + where, params).fetchone()
            return int(row[0] or 0)
        finally:
            conn.close()

    def list_diary(self, limit, offset=0, year=None, month=None, q=None):
        cond, params, tokens = [], [], []
        if q:
            for token in re.split(r"[\s,，;；、]+", q.strip()):
                if not token:
                    continue
                tokens.append(token)
                frags, ps = ["(content LIKE ?)"], ["%" + token + "%"]
                for sql, pp in self._date_search_conds(token, "diary_date"):
                    frags.append(sql)
                    ps.extend(pp)
                cond.append("(" + " OR ".join(frags) + ")")
                params.extend(ps)
        elif year and month:
            cond.append("substr(diary_date, 1, 7) = ?")
            params.append("%04d-%02d" % (year, month))
        elif year:
            cond.append("substr(diary_date, 1, 4) = ?")
            params.append("%04d" % year)
        where = (" WHERE " + " AND ".join(cond)) if cond else ""
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT id, diary_date, content, update_time FROM diary" + where
                + " ORDER BY diary_date DESC LIMIT ? OFFSET ?",
                params + [limit, offset],
            ).fetchall()
            out = []
            for r in rows:
                text = r["content"] or ""
                if tokens:
                    preview, hit = self._diary_snippet(text, tokens)
                else:
                    preview = text.strip().replace("\r", " ").replace("\n", " ")[:60]
                    hit = ""
                out.append(
                    {
                        "id": r["id"],
                        "diary_date": r["diary_date"],
                        # 列表只需要 60 字预览。以前这里返回完整正文，
                        # 主页一次拉 200 篇长日记会下载好几 MB；正文仍由
                        # /api/diary/<date> 单独取，旧版小程序也能继续显示。
                        "content": preview,
                        "preview": preview,
                        "hit": hit,
                        "update_time": r["update_time"] or "",
                        "length": len(text),
                    }
                )
            return out
        finally:
            conn.close()

    @staticmethod
    def _diary_snippet(text, tokens, width=40):
        """命中词前后各取一段，方便列表里直接看到命中位置"""
        flat = text.replace("\r", " ").replace("\n", " ")
        low = flat.lower()
        pos, word = -1, ""
        for t in tokens:
            p = low.find(t.lower())
            if p >= 0 and (pos < 0 or p < pos):
                pos, word = p, t
        if pos < 0:
            return flat.strip()[:60], ""
        start = max(0, pos - width)
        end = min(len(flat), pos + len(word) + width)
        seg = flat[start:end].strip()
        return (("…" if start > 0 else "") + seg + ("…" if end < len(flat) else "")), word

    def list_diary_full(self, year=None, month=None, start=None, end=None, order="desc"):
        cond, params = [], []
        if year and month:
            cond.append("substr(diary_date, 1, 7) = ?")
            params.append("%04d-%02d" % (year, month))
        elif year:
            cond.append("substr(diary_date, 1, 4) = ?")
            params.append("%04d" % year)
        if start:
            cond.append("diary_date >= ?")
            params.append(start)
        if end:
            cond.append("diary_date <= ?")
            params.append(end)
        where = (" WHERE " + " AND ".join(cond)) if cond else ""
        direction = "ASC" if str(order).lower() == "asc" else "DESC"
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT id, diary_date, content, update_time FROM diary" + where
                + " ORDER BY diary_date " + direction, params,
            ).fetchall()
            return [
                {
                    "id": r["id"],
                    "diary_date": r["diary_date"],
                    "content": r["content"] or "",
                    "update_time": r["update_time"] or "",
                }
                for r in rows
            ]
        finally:
            conn.close()

    def import_diary_bulk(self, entries, mode="skip", max_len=200000):
        """批量写入日记：一次连接、一个事务，几千篇也只要不到 1 秒。"""
        created = updated = skipped = empty = 0
        conn = self.connect()
        try:
            existing = set()
            for r in conn.execute("SELECT diary_date FROM diary").fetchall():
                existing.add(r["diary_date"])
            ts = now_str()
            conn.execute("BEGIN")
            for d, c in entries:
                if not c.strip():
                    empty += 1
                    continue
                if d in existing and mode != "overwrite":
                    skipped += 1
                    continue
                content = c[:max_len]
                if d in existing:
                    conn.execute(
                        "UPDATE diary SET content = ?, update_time = ? WHERE diary_date = ?",
                        (content, ts, d),
                    )
                    updated += 1
                else:
                    conn.execute(
                        "INSERT INTO diary (diary_date, content, create_time, update_time) VALUES (?, ?, ?, ?)",
                        (d, content, ts, ts),
                    )
                    existing.add(d)
                    created += 1
            conn.commit()
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise
        finally:
            conn.close()
        return {"created": created, "updated": updated, "skipped": skipped, "empty": empty}

    def diary_years(self):
        """日记覆盖到的年份，倒序，用于列表页年份筛选。"""
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT DISTINCT substr(diary_date, 1, 4) AS y FROM diary ORDER BY y DESC"
            ).fetchall()
            return [int(r["y"]) for r in rows if r["y"] and r["y"].isdigit()]
        finally:
            conn.close()

    def diary_marks(self):
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT diary_date FROM diary ORDER BY diary_date"
            ).fetchall()
            return [r["diary_date"] for r in rows]
        finally:
            conn.close()

    # ---------- 生日 / 纪念日 ----------
    @staticmethod
    def _next_solar(solar, today):
        """公历：只取月日，逐年找下一个（今天算 0 天）。"""
        try:
            parts = [int(x) for x in str(solar).split("-")]
        except Exception:
            return None
        if len(parts) == 3:
            m, d = parts[1], parts[2]
        elif len(parts) == 2:
            m, d = parts[0], parts[1]
        else:
            return None
        for year in (today.year, today.year + 1, today.year + 2):
            try:
                cand = datetime(year, m, d).date()
            except ValueError:
                if m == 2 and d == 29:
                    cand = datetime(year, 3, 1).date()
                else:
                    continue
            if cand >= today:
                return cand
        return None

    @staticmethod
    def _next_lunar(lunar, today):
        """农历：按农历月日逐年换算成公历；小月没有三十就按廿九。"""
        try:
            mm, dd = [int(x) for x in str(lunar).split("-")]
        except Exception:
            return None
        for ly in (today.year - 1, today.year, today.year + 1):
            cand = lunar_to_date(ly, mm, dd)
            if not cand and dd == 30:
                cand = lunar_to_date(ly, mm, 29)
            if cand and cand >= today:
                return cand
        return None

    @staticmethod
    def _lunar_md_text(lunar):
        """'06-25' → '六月廿五'，给主页显示「农历六月廿五」用。"""
        try:
            mm, dd = [int(x) for x in str(lunar).split("-")]
            return lunar_text(mm, dd)
        except Exception:
            return ""

    def _anniv_rows(self):
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT id, name, anniv_date, lunar_date, kind, calendar, repeat_mode,"
                " remind_time, remind_ahead, note FROM anniv ORDER BY anniv_date, id"
            ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()

    def list_anniv(self):
        today = datetime.now(CST).date()
        out = []
        for r in self._anniv_rows():
            solar = str(r.get("anniv_date") or "")
            lunar = str(r.get("lunar_date") or "")
            mode = str(r.get("repeat_mode") or "")
            if mode not in ("solar", "lunar", "both"):
                mode = "lunar" if (r.get("calendar") == "lunar") else "solar"
            nxt_s = self._next_solar(solar, today) if mode in ("solar", "both") else None
            nxt_l = self._next_lunar(lunar, today) if mode in ("lunar", "both") else None
            cands = [x for x in (nxt_s, nxt_l) if x]
            nxt = min(cands) if cands else None
            aheads = norm_remind_aheads(r.get("remind_ahead"))
            # 最早的那次提醒决定「提醒日」；列表展示仍列出全部档位。
            lead = max(aheads)
            remind_day = (nxt - timedelta(days=lead)) if nxt else None
            text = []
            ps = solar.split("-") if solar else []
            if len(ps) == 3:
                text.append("%d年%d月%d日" % (int(ps[0]), int(ps[1]), int(ps[2])))
            elif len(ps) == 2:
                text.append("%d月%d日" % (int(ps[0]), int(ps[1])))
            if lunar:
                try:
                    mm, dd = [int(x) for x in lunar.split("-")]
                    text.append("农历" + lunar_text(mm, dd))
                except Exception:
                    pass
            if not text:
                text.append(str(r.get("calendar") or "solar"))
            out.append(
                {
                    "id": r["id"],
                    "name": r["name"],
                    "date": solar,
                    "solarDate": solar,
                    "lunarDate": lunar,
                    "calendar": mode,
                    "repeat": mode,
                    "dateText": " · ".join(text),
                    "kind": r["kind"],
                    "note": r["note"] or "",
                    "next": nxt.strftime("%Y-%m-%d") if nxt else "",
                    "daysLeft": (nxt - today).days if nxt else -1,
                    "nextText": "%d月%d日" % (nxt.month, nxt.day) if nxt else "",
                    "nextSolar": nxt_s.strftime("%Y-%m-%d") if nxt_s else "",
                    "nextLunar": nxt_l.strftime("%Y-%m-%d") if nxt_l else "",
                    "nextLunarText": self._lunar_md_text(lunar),
                    "remindTime": r.get("remind_time") or DEFAULT_REMIND_TIME,
                    "remindAhead": aheads[0],
                    "remindAheads": aheads,
                    "remindDate": remind_day.strftime("%Y-%m-%d") if remind_day else "",
                    "remindLeft": (remind_day - today).days if remind_day else -1,
                    "aheadText": aheads_text(aheads),
                    "solarYear": int(ps[0]) if len(ps) == 3 else 0,
                }
            )
        # 设置页统一按「还有几天」从少到多；日期异常的排到最后。
        out.sort(key=lambda x: (x["daysLeft"] if x["daysLeft"] >= 0 else 99999, x["name"]))
        return out

    def anniv_upcoming(self, days=None):
        """days 为 None 时返回全部（主页用），否则只留 days 天内。"""
        out = [x for x in self.list_anniv() if x["next"]]
        if days is not None:
            out = [x for x in out if x["daysLeft"] <= days]
        out.sort(key=lambda x: (x["daysLeft"], x["name"]))
        return out

    def anniv_today(self):
        """今天该提醒的日子（含提前 N 天）。

        公历、农历分开算：选「都提醒」时，两个日子各按自己的提前天数提醒，
        不会因为只取最近的那个而漏掉另一个。
        """
        today = datetime.now(CST).date()
        out = []
        for r in self._anniv_rows():
            solar = str(r.get("anniv_date") or "")
            lunar = str(r.get("lunar_date") or "")
            mode = str(r.get("repeat_mode") or "")
            if mode not in ("solar", "lunar", "both"):
                mode = "lunar" if (r.get("calendar") == "lunar") else "solar"
            aheads = norm_remind_aheads(r.get("remind_ahead"))
            nxt_s = self._next_solar(solar, today) if mode in ("solar", "both") else None
            nxt_l = self._next_lunar(lunar, today) if mode in ("lunar", "both") else None
            # 公历、农历刚好同一天时只推一条
            cands = [("solar", nxt_s), ("lunar", nxt_l)]
            if nxt_s and nxt_l and nxt_s == nxt_l:
                cands = [("both", nxt_s)]
            kind_word = "生日" if r.get("kind") == "birthday" else (
                "纪念日" if r.get("kind") == "anniv" else "日子")
            ps = solar.split("-") if solar else []
            text = []
            if len(ps) == 3:
                text.append("%d年%d月%d日" % (int(ps[0]), int(ps[1]), int(ps[2])))
            if lunar:
                try:
                    mm, dd = [int(x) for x in lunar.split("-")]
                    text.append("农历" + lunar_text(mm, dd))
                except Exception:
                    pass
            date_text = " · ".join(text)
            for cal, nxt in cands:
                if not nxt:
                    continue
                left = (nxt - today).days
                if left < 0 or left not in aheads:
                    continue
                head = "今天" if left <= 0 else "还有%d天" % left
                cal_word = "" if mode != "both" or cal == "both" else ("农历" if cal == "lunar" else "公历")
                tip = (head + cal_word + str(r.get("name") or "") + kind_word)[:20]
                out.append(
                    {
                        "id": r["id"],
                        "name": r["name"],
                        "kind": r.get("kind"),
                        "remindTime": r.get("remind_time") or DEFAULT_REMIND_TIME,
                        "match": nxt.strftime("%Y-%m-%d"),
                        "calendar": cal,
                        "ahead": left,
                        "dateText": date_text,
                        "tip": tip,
                    }
                )
        return out

    def save_anniv(self, name, anniv_date, lunar_date="", kind="birthday", note="",
                   repeat_mode="both", remind_time=DEFAULT_REMIND_TIME, remind_ahead=0):
        aheads = norm_remind_aheads(remind_ahead)
        conn = self.connect()
        try:
            cur = conn.execute(
                "INSERT INTO anniv (name, anniv_date, lunar_date, kind, calendar, repeat_mode,"
                " remind_time, remind_ahead, note, create_time)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    name,
                    anniv_date,
                    lunar_date,
                    kind,
                    "lunar" if repeat_mode == "lunar" else "solar",
                    repeat_mode,
                    remind_time,
                    json.dumps(aheads, separators=(",", ":")),
                    note,
                    now_str(),
                ),
            )
            conn.commit()
            return cur.lastrowid
        finally:
            conn.close()

    def update_anniv(self, rec_id, name, anniv_date, lunar_date, kind, note,
                     repeat_mode="both", remind_time=DEFAULT_REMIND_TIME, remind_ahead=0):
        aheads = norm_remind_aheads(remind_ahead)
        conn = self.connect()
        try:
            cur = conn.execute(
                "UPDATE anniv SET name = ?, anniv_date = ?, lunar_date = ?, kind = ?,"
                " calendar = ?, repeat_mode = ?, remind_time = ?, remind_ahead = ?, note = ?"
                " WHERE id = ?",
                (
                    name,
                    anniv_date,
                    lunar_date,
                    kind,
                    "lunar" if repeat_mode == "lunar" else "solar",
                    repeat_mode,
                    remind_time,
                    json.dumps(aheads, separators=(",", ":")),
                    note,
                    rec_id,
                ),
            )
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()

    def delete_anniv(self, rec_id):
        conn = self.connect()
        try:
            cur = conn.execute("DELETE FROM anniv WHERE id = ?", (rec_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()

    # ---------- 账本 ----------
    def save_account(self, record_date, type_, category, amount, remark, book=""):
        conn = self.connect()
        try:
            who = self._resolve_book(conn, book, category, remark)
            conn.execute(
                "INSERT INTO account_book (record_date, type, category, amount, remark, book, create_time)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (record_date, type_, category, amount, remark, who, now_str()),
            )
            conn.commit()
            return who
        finally:
            conn.close()

    def update_account(self, rec_id, record_date, type_, category, amount, remark, book=""):
        conn = self.connect()
        try:
            who = self._resolve_book(conn, book, category, remark)
            cur = conn.execute(
                "UPDATE account_book SET record_date = ?, type = ?, category = ?, amount = ?,"
                " remark = ?, book = ? WHERE id = ?",
                (record_date, type_, category, amount, remark, who, rec_id),
            )
            conn.commit()
            return cur.rowcount > 0, who
        finally:
            conn.close()

    def delete_account(self, rec_id):
        conn = self.connect()
        try:
            cur = conn.execute("DELETE FROM account_book WHERE id = ?", (rec_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()

    def import_account_bulk(self, records, dedupe=True, book="", auto_book=True):
        """批量写入账本：一次连接、一个事务。dedupe=True 时跳过完全相同的记录。"""
        added = dup = bad = 0
        conn = self.connect()
        try:
            existing = set()
            if dedupe:
                for r in conn.execute(
                    "SELECT record_date, type, category, amount, remark, book FROM account_book"
                ).fetchall():
                    existing.add((r["record_date"], r["type"], r["category"],
                                  round(float(r["amount"]), 2), r["remark"] or "",
                                  r["book"] or BOOK_LIFE))
            ts = now_str()
            conn.execute("BEGIN")
            for item in records:
                d = str(item.get("record_date") or "")
                type_ = str(item.get("type") or "")
                if not valid_date(d) or type_ not in VALID_TYPES:
                    bad += 1
                    continue
                try:
                    amount = round(abs(float(item.get("amount") or 0)), 2)
                except (TypeError, ValueError):
                    bad += 1
                    continue
                if amount <= 0:
                    bad += 1
                    continue
                category = str(item.get("category") or "未分类")[:40]
                remark = str(item.get("remark") or "")[:80]
                row_book = str(item.get("book") or "").strip()
                if auto_book and not row_book:
                    who = self._resolve_book(conn, book, category, remark)
                else:
                    who = self._resolve_book(conn, row_book or book, category, remark)
                key = (d, type_, category, amount, remark, who)
                if dedupe and key in existing:
                    dup += 1
                    continue
                conn.execute(
                    "INSERT INTO account_book (record_date, type, category, amount, remark, book, create_time)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (d, type_, category, amount, remark, who, ts),
                )
                existing.add(key)
                added += 1
            conn.commit()
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise
        finally:
            conn.close()
        return {"added": added, "duplicate": dup, "invalid": bad}

    # ---------- 账本搜索（金额 / 备注 / 分类 / 日期 / 收支类型） ----------
    @staticmethod
    def _date_search_conds(t, col="record_date"):
        """把像日期的搜索词转成日期条件：2017-08-19、2017-8、2017、08-19、2017年8月19日"""
        s = (t.replace("年", "-").replace("月", "-").replace("日", "")
             .replace("/", "-").replace(".", "-").replace("．", "-")).rstrip("-")
        out = []
        m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", s)
        if m:
            out.append(("(%s = ?)" % col,
                        ["%04d-%02d-%02d" % (int(m.group(1)), int(m.group(2)), int(m.group(3)))]))
        elif re.match(r"^(\d{4})-(\d{1,2})$", s):
            m2 = re.match(r"^(\d{4})-(\d{1,2})$", s)
            out.append(("(%s LIKE ?)" % col, ["%04d-%02d-%%" % (int(m2.group(1)), int(m2.group(2)))]))
        elif re.match(r"^\d{4}$", s):
            out.append(("(%s LIKE ?)" % col, [s + "-%"]))
        elif re.match(r"^(\d{1,2})-(\d{1,2})$", s):
            m3 = re.match(r"^(\d{1,2})-(\d{1,2})$", s)
            out.append(("(%s LIKE ?)" % col, [("%%-%02d-%02d" % (int(m3.group(1)), int(m3.group(2))))]))
        return out

    def _search_token_conds(self, token):
        """一个搜索词 → 若干组条件（组内 OR，组间 AND）"""
        groups = []
        like = "%" + token + "%"
        groups.append(("(category LIKE ? OR remark LIKE ? OR book LIKE ?)", [like, like, like]))
        if token in ("收入", "入账"):
            groups.append(("(type = 'income')", []))
        elif token in ("支出", "花费", "消费"):
            groups.append(("(type = 'expense')", []))
        m = re.match(r"^(>=|<=|>|<)\s*(\d+(?:\.\d+)?)$", token)
        if m:
            groups.append(("(amount %s ?)" % m.group(1), [float(m.group(2))]))
        elif re.match(r"^\d+(\.\d+)?$", token):
            # 金额按「等于」匹配：搜 800 不会带出 8000
            groups.append(("(ROUND(amount, 2) = ?)", [float(token)]))
        groups.extend(self._date_search_conds(token))
        return groups

    def _account_where(self, date_str=None, year=None, month=None, book=None, q=None):
        conds, params = [], []
        if q:
            for token in re.split(r"[\s,，;；、]+", q.strip()):
                if not token:
                    continue
                groups = self._search_token_conds(token)
                frags, ps = [], []
                for sql, pp in groups:
                    frags.append(sql)
                    ps.extend(pp)
                conds.append("(" + " OR ".join(frags) + ")")
                params.extend(ps)
            # 搜索时不受年份/月份/账本限制，跨全部年份、全部账本查
            date_str, year, month, book = None, None, None, None
        if date_str:
            conds.append("record_date = ?")
            params.append(date_str)
        elif year and month:
            start, end = month_bounds(year, month)
            conds.append("record_date >= ? AND record_date < ?")
            params.extend([start, end])
        elif year:
            conds.append("record_date >= ? AND record_date < ?")
            params.extend(["%04d-01-01" % year, "%04d-01-01" % (year + 1)])
        if book and book != BOOK_ALL:
            conds.append("book = ?")
            params.append(book)
        where = ("WHERE " + " AND ".join(conds)) if conds else ""
        return where, params

    def list_account(self, date_str=None, year=None, month=None, book=None, q=None):
        where, params = self._account_where(date_str, year, month, book, q)
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT id, record_date, type, category, amount, remark, book, create_time"
                " FROM account_book " + where + " ORDER BY record_date DESC, id DESC",
                params,
            ).fetchall()

            income = conn.execute(
                "SELECT COALESCE(SUM(amount), 0) FROM account_book " + where
                + (" AND type='income'" if where else "WHERE type='income'"),
                params,
            ).fetchone()[0]
            expense = conn.execute(
                "SELECT COALESCE(SUM(amount), 0) FROM account_book " + where
                + (" AND type='expense'" if where else "WHERE type='expense'"),
                params,
            ).fetchone()[0]

            items = []
            for r in rows:
                items.append(
                    {
                        "id": r["id"],
                        "record_date": r["record_date"],
                        "type": r["type"],
                        "type_text": "收入" if r["type"] == "income" else "支出",
                        "category": r["category"],
                        "amount": round(float(r["amount"]), 2),
                        "remark": r["remark"] or "",
                        "book": r["book"] or BOOK_LIFE,
                        "create_time": r["create_time"] or "",
                    }
                )
            return {
                "list": items,
                "stats": {
                    "income": round(float(income), 2),
                    "expense": round(float(expense), 2),
                    "balance": round(float(income) - float(expense), 2),
                    "count": len(items),
                },
            }
        finally:
            conn.close()

    def account_years(self):
        """账目覆盖到的年份与笔数，倒序。前端年份选择器靠它把没数据的年份置灰。"""
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT substr(record_date, 1, 4) AS y, COUNT(*) AS c,"
                " COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0) AS income,"
                " COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0) AS expense"
                " FROM account_book GROUP BY y ORDER BY y DESC"
            ).fetchall()
            out = []
            for r in rows:
                if not (r["y"] and r["y"].isdigit()):
                    continue
                out.append(
                    {
                        "year": int(r["y"]),
                        "count": int(r["c"]),
                        "income": round(float(r["income"]), 2),
                        "expense": round(float(r["expense"]), 2),
                    }
                )
            return out
        finally:
            conn.close()

    def account_marks(self, year=None, month=None):
        conn = self.connect()
        try:
            sql = (
                "SELECT record_date,"
                " COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0) AS income,"
                " COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0) AS expense,"
                " COUNT(*) AS cnt"
                " FROM account_book"
            )
            params = []
            if year:
                y = int(year)
                m = int(month or 1)
                start = "%04d-%02d-01" % (y, m)
                ny, nm = (y + 1, 1) if m == 12 else (y, m + 1)
                end = "%04d-%02d-01" % (ny, nm)
                sql += " WHERE record_date >= ? AND record_date < ?"
                params = [start, end]
            sql += " GROUP BY record_date ORDER BY record_date"
            rows = conn.execute(sql, params).fetchall()
            return [
                {
                    "date": r["record_date"],
                    "income": round(float(r["income"]), 2),
                    "expense": round(float(r["expense"]), 2),
                    "count": int(r["cnt"]),
                }
                for r in rows
            ]
        finally:
            conn.close()

    def account_stats(self, date_str=None, year=None, month=None, book=None):
        where, params = self._account_where(date_str, year, month, book)
        conn = self.connect()
        try:
            base = self.list_account(date_str, year, month, book)

            cat_rows = conn.execute(
                "SELECT type, category, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS cnt"
                " FROM account_book " + where + " GROUP BY type, category"
                " ORDER BY total DESC",
                params,
            ).fetchall()

            book_rows = conn.execute(
                "SELECT book,"
                " COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0) AS income,"
                " COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0) AS expense,"
                " COUNT(*) AS cnt"
                " FROM account_book " + where + " GROUP BY book ORDER BY expense DESC",
                params,
            ).fetchall()

            day_rows = conn.execute(
                "SELECT record_date,"
                " COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0) AS income,"
                " COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0) AS expense"
                " FROM account_book " + where + " GROUP BY record_date ORDER BY record_date",
                params,
            ).fetchall()

            # 按年统计时，额外给出 12 个月的合计，供账本页按月展开
            months = []
            if year and not month and not date_str:
                mon_where = "WHERE record_date >= ? AND record_date < ?"
                mon_params = ["%04d-01-01" % year, "%04d-01-01" % (year + 1)]
                if book and book != BOOK_ALL:
                    mon_where += " AND book = ?"
                    mon_params.append(book)
                mon_rows = conn.execute(
                    "SELECT substr(record_date, 1, 7) AS ym,"
                    " COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0) AS income,"
                    " COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0) AS expense,"
                    " COUNT(*) AS cnt"
                    " FROM account_book " + mon_where
                    + " GROUP BY ym ORDER BY ym",
                    mon_params,
                ).fetchall()
                for r in mon_rows:
                    months.append(
                        {
                            "ym": r["ym"],
                            "month": int(r["ym"][5:7]),
                            "income": round(float(r["income"]), 2),
                            "expense": round(float(r["expense"]), 2),
                            "balance": round(float(r["income"]) - float(r["expense"]), 2),
                            "count": int(r["cnt"]),
                        }
                    )

            return {
                "stats": base["stats"],
                "months": months,
                "books": [
                    {
                        "book": r["book"] or BOOK_LIFE,
                        "income": round(float(r["income"]), 2),
                        "expense": round(float(r["expense"]), 2),
                        "count": int(r["cnt"]),
                    }
                    for r in book_rows
                ],
                "categories": [
                    {
                        "type": r["type"],
                        "category": r["category"],
                        "total": round(float(r["total"]), 2),
                        "count": int(r["cnt"]),
                    }
                    for r in cat_rows
                ],
                "daily": [
                    {
                        "date": r["record_date"],
                        "income": round(float(r["income"]), 2),
                        "expense": round(float(r["expense"]), 2),
                    }
                    for r in day_rows
                ],
            }
        finally:
            conn.close()

    # ---------- 1.20.0 账本页：全账目统计 + 年/月矩阵 + 游标分页 ----------
    def account_summary(self, book=None):
        """一次给出「所选账本全部账目」的统计与年×月矩阵。
        只走聚合，不读行数据；金额口径与明细一致。"""
        where, params = self._account_where(None, None, None, book, None)
        conn = self.connect()
        try:
            ym_rows = conn.execute(
                "SELECT substr(record_date, 1, 7) AS ym,"
                " COUNT(*) AS cnt,"
                " COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0) AS income,"
                " COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0) AS expense"
                " FROM account_book " + where + " GROUP BY ym ORDER BY ym DESC",
                params,
            ).fetchall()

            years = {}
            order = []
            for r in ym_rows:
                ym = r["ym"] or ""
                if len(ym) != 7 or not ym[:4].isdigit():
                    continue
                y = int(ym[:4])
                if y not in years:
                    years[y] = {
                        "year": y, "count": 0, "income": 0.0, "expense": 0.0, "balance": 0.0,
                        "months": [{"month": m, "count": 0, "income": 0.0, "expense": 0.0} for m in range(1, 13)],
                    }
                    order.append(y)
                node = years[y]
                inc = round(float(r["income"]), 2)
                exp = round(float(r["expense"]), 2)
                cnt = int(r["cnt"])
                node["count"] += cnt
                node["income"] = round(node["income"] + inc, 2)
                node["expense"] = round(node["expense"] + exp, 2)
                node["months"][int(ym[5:7]) - 1] = {
                    "month": int(ym[5:7]), "count": cnt, "income": inc, "expense": exp,
                }
            out_years = []
            for y in sorted(order, reverse=True):
                node = years[y]
                node["balance"] = round(node["income"] - node["expense"], 2)
                out_years.append(node)

            total_inc = round(sum(n["income"] for n in out_years), 2)
            total_exp = round(sum(n["expense"] for n in out_years), 2)
            return {
                "stats": {
                    "income": total_inc,
                    "expense": total_exp,
                    "balance": round(total_inc - total_exp, 2),
                    "count": sum(n["count"] for n in out_years),
                },
                "years": out_years,
            }
        finally:
            conn.close()

    def account_page(self, book=None, year=None, month=None, limit=50, cursor=None):
        """明细游标分页：按 record_date DESC, id DESC，游标是「日期_id」，
        比 offset 稳（翻页途中删一条也不会错位）。"""
        where, params = self._account_where(None, year, month, book, None)
        if cursor:
            try:
                c_date, c_id = cursor.split("_", 1)
                c_id = int(c_id)
            except Exception:
                c_date, c_id = None, None
            if c_date:
                extra = " AND (record_date < ? OR (record_date = ? AND id < ?))"
                params = list(params) + [c_date, c_date, c_id]
                where = (where if where else "WHERE 1=1") + extra
        limit = max(1, min(int(limit or 50), 500))
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT id, record_date, type, category, amount, remark, book, create_time"
                " FROM account_book " + where + " ORDER BY record_date DESC, id DESC LIMIT ?",
                list(params) + [limit + 1],
            ).fetchall()
        finally:
            conn.close()
        has_more = len(rows) > limit
        rows = rows[:limit]
        items = [
            {
                "id": r["id"],
                "record_date": r["record_date"],
                "type": r["type"],
                "type_text": "收入" if r["type"] == "income" else "支出",
                "category": r["category"],
                "amount": round(float(r["amount"]), 2),
                "remark": r["remark"] or "",
                "book": r["book"] or BOOK_LIFE,
                "create_time": r["create_time"] or "",
            }
            for r in rows
        ]
        next_cursor = None
        if items and has_more:
            next_cursor = "%s_%d" % (items[-1]["record_date"], items[-1]["id"])
        return {"list": items, "hasMore": has_more, "nextCursor": next_cursor}

    # ---------- 分类候选（1.20.0）----------
    def list_categories(self):
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT id, kind, name FROM acc_category ORDER BY sort, id"
            ).fetchall()
            cnt_rows = conn.execute(
                "SELECT type, category, COUNT(*) AS cnt FROM account_book GROUP BY type, category"
            ).fetchall()
            counts = {}
            for r in cnt_rows:
                counts[(r["type"], r["category"])] = int(r["cnt"])
            out = {"expense": [], "income": []}
            for r in rows:
                kind = r["kind"] if r["kind"] in out else "expense"
                out[kind].append(
                    {"id": r["id"], "name": r["name"], "count": counts.get((kind, r["name"]), 0)}
                )
            # manual=true 表示用户手动排过序，前端就别再按笔数重排了
            out["manual"] = {
                "expense": self._flag_get(conn, "cat_manual_expense") == "1",
                "income": self._flag_get(conn, "cat_manual_income") == "1",
            }
            return out
        finally:
            conn.close()

    # ---------- 简易开关 ----------
    def _flag_get(self, conn, key):
        try:
            row = conn.execute("SELECT value FROM app_flag WHERE key = ?", (key,)).fetchone()
            return (row["value"] if row else "") or ""
        except Exception:
            return ""

    def _flag_set(self, conn, key, value):
        conn.execute(
            "INSERT INTO app_flag (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, str(value)),
        )

    # ---------- 分类排序（1.20.4 手动排序）----------
    def set_category_order(self, kind, ids):
        """按前端给的 id 顺序写回 sort；没提到的分类接在后面，保持原有先后。"""
        if kind not in VALID_TYPES:
            return False, "类型只能是收入或支出"
        if not isinstance(ids, list) or not ids:
            return False, "缺少排序后的分类列表"
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT id, name FROM acc_category WHERE kind = ? ORDER BY sort, id", (kind,)
            ).fetchall()
            if not rows:
                return False, "这个类型还没有分类"
            valid = [int(r["id"]) for r in rows]
            want = []
            for x in ids:
                try:
                    i = int(x)
                except (TypeError, ValueError):
                    continue
                if i in valid and i not in want:
                    want.append(i)
            if not want:
                return False, "排序列表里没有有效分类"
            tail = [i for i in valid if i not in want]
            for pos, cid in enumerate(want + tail):
                conn.execute(
                    "UPDATE acc_category SET sort = ? WHERE id = ? AND kind = ?",
                    (pos, cid, kind),
                )
            self._flag_set(conn, "cat_manual_" + kind, "1")
            conn.commit()
            return True, self.list_categories()
        finally:
            conn.close()

    def reset_category_order(self, kind):
        """恢复默认顺序：内置分类按原样，自定义分类排在后面按创建先后。"""
        if kind not in VALID_TYPES:
            return False, "类型只能是收入或支出"
        defaults = CAT_EXPENSE_DEFAULT if kind == "expense" else CAT_INCOME_DEFAULT
        conn = self.connect()
        try:
            rows = conn.execute(
                "SELECT id, name, builtin, create_time FROM acc_category WHERE kind = ?",
                (kind,),
            ).fetchall()
            if not rows:
                return False, "这个类型还没有分类"

            def key(r):
                nm = r["name"]
                if r["builtin"] and nm in defaults:
                    return (0, defaults.index(nm), 0)
                return (1, 0, r["create_time"] or "")

            for pos, r in enumerate(sorted(rows, key=key)):
                conn.execute(
                    "UPDATE acc_category SET sort = ? WHERE id = ? AND kind = ?",
                    (pos, int(r["id"]), kind),
                )
            self._flag_set(conn, "cat_manual_" + kind, "0")
            conn.commit()
            return True, self.list_categories()
        finally:
            conn.close()

    def category_used_count(self, kind, name):
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT COUNT(*) AS c FROM account_book WHERE type = ? AND category = ?",
                (kind, name),
            ).fetchone()
            return int(row["c"]) if row else 0
        finally:
            conn.close()

    def add_category(self, kind, name):
        if kind not in VALID_TYPES:
            return False, "类型只能是收入或支出"
        name = clean_text(name, CAT_NAME_MAX)
        if not name:
            return False, "分类名不能为空"
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT id FROM acc_category WHERE kind = ? AND name = ?", (kind, name)
            ).fetchone()
            if row:
                return False, "已经有这个分类了"
            mx = conn.execute(
                "SELECT COALESCE(MAX(sort), 0) AS m FROM acc_category WHERE kind = ?", (kind,)
            ).fetchone()
            conn.execute(
                "INSERT INTO acc_category (kind, name, sort, builtin, create_time) VALUES (?, ?, ?, 0, ?)",
                (kind, name, int(mx["m"] if mx else 0) + 1, now_str()),
            )
            conn.commit()
            return True, name
        finally:
            conn.close()

    def ensure_category(self, kind, name):
        """记账/导入时遇到的新分类自动补进候选，不用手工再加。"""
        if kind not in VALID_TYPES:
            return
        name = clean_text(name, CAT_NAME_MAX)
        if not name:
            return
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT id FROM acc_category WHERE kind = ? AND name = ?", (kind, name)
            ).fetchone()
            if row:
                return
            mx = conn.execute(
                "SELECT COALESCE(MAX(sort), 0) AS m FROM acc_category WHERE kind = ?", (kind,)
            ).fetchone()
            conn.execute(
                "INSERT OR IGNORE INTO acc_category (kind, name, sort, builtin, create_time) VALUES (?, ?, ?, 0, ?)",
                (kind, name, int(mx["m"] if mx else 0) + 1, now_str()),
            )
            conn.commit()
        finally:
            conn.close()

    def rename_category(self, cat_id, name):
        name = clean_text(name, CAT_NAME_MAX)
        if not name:
            return False, "分类名不能为空"
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT kind, name FROM acc_category WHERE id = ?", (cat_id,)
            ).fetchone()
            if not row:
                return False, "这个分类不存在"
            kind, old = row["kind"], row["name"]
            dup = conn.execute(
                "SELECT id FROM acc_category WHERE kind = ? AND name = ? AND id <> ?",
                (kind, name, cat_id),
            ).fetchone()
            if dup:
                return False, "已经有这个分类了"
            conn.execute("UPDATE acc_category SET name = ? WHERE id = ?", (name, cat_id))
            # 历史账目跟着改名，否则会变成找不到分类的孤儿
            conn.execute(
                "UPDATE account_book SET category = ? WHERE type = ? AND category = ?",
                (name, kind, old),
            )
            conn.commit()
            return True, name
        finally:
            conn.close()

    def delete_category(self, cat_id):
        """只从候选里删掉，历史账目保持原名不动。"""
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT kind, name FROM acc_category WHERE id = ?", (cat_id,)
            ).fetchone()
            if not row:
                return False, "这个分类不存在", 0
            used = conn.execute(
                "SELECT COUNT(*) AS c FROM account_book WHERE type = ? AND category = ?",
                (row["kind"], row["name"]),
            ).fetchone()
            conn.execute("DELETE FROM acc_category WHERE id = ?", (cat_id,))
            conn.commit()
            return True, row["name"], int(used["c"]) if used else 0
        finally:
            conn.close()

    # ---------- 汇总 ----------
    def meta(self):
        conn = self.connect()
        try:
            diary_cnt = conn.execute("SELECT COUNT(*) FROM diary").fetchone()[0]
            acc_cnt = conn.execute("SELECT COUNT(*) FROM account_book").fetchone()[0]
            first_diary = conn.execute(
                "SELECT MIN(diary_date) FROM diary"
            ).fetchone()[0]
            total_income = conn.execute(
                "SELECT COALESCE(SUM(amount), 0) FROM account_book WHERE type='income'"
            ).fetchone()[0]
            total_expense = conn.execute(
                "SELECT COALESCE(SUM(amount), 0) FROM account_book WHERE type='expense'"
            ).fetchone()[0]
            return {
                "version": APP_VERSION,
                "diary_count": int(diary_cnt),
                "account_count": int(acc_cnt),
                "first_diary_date": first_diary or "",
                "total_income": round(float(total_income), 2),
                "total_expense": round(float(total_expense), 2),
                "db_path": self.db_path,
                "db_size": os.path.getsize(self.db_path) if os.path.exists(self.db_path) else 0,
            }
        finally:
            conn.close()


    # ---------- 登录 / 令牌 ----------
    def _ensure_user(self):
        """首次启动时创建默认账号 admin，并生成一份随机初始密码。"""
        conn = self.connect()
        created = False
        try:
            row = conn.execute(
                "SELECT username, password_hash FROM auth_user WHERE id = 1"
            ).fetchone()
            if row:
                return
            password = make_initial_password()
            conn.execute(
                "INSERT INTO auth_user (id, username, password_hash, update_time)"
                " VALUES (1, ?, ?, ?)",
                (DEFAULT_USERNAME, hash_password(password), now_str()),
            )
            conn.commit()
            created = True
        finally:
            conn.close()

        self.initial_password_file = os.path.join(
            os.path.dirname(self.db_path), "初始密码.txt"
        )
        try:
            with open(self.initial_password_file, "w", encoding="utf-8") as fh:
                fh.write(
                    "拾光手账 首次登录账号：%s\n"
                    "拾光手账 首次登录密码：%s\n\n"
                    "这是随机生成的一次性初始密码，只在第一次启动时写入本文件。\n"
                    "登录后请到「我的 → 修改密码」改成自己的密码，并删除本文件。\n"
                    "若忘记密码，可删除数据库中的 auth_user / users 表数据后重启应用，"
                    "会重新生成随机密码并写入本文件。\n"
                    % (DEFAULT_USERNAME, password)
                )
            try:
                os.chmod(self.initial_password_file, 0o600)
            except OSError:
                pass
        except OSError:
            pass
        sys.stdout.write(
            "[%s] 首次启动，随机初始账号：%s，密码：%s（也写入 %s）\n"
            % (now_str(), DEFAULT_USERNAME, password, self.initial_password_file or "数据目录")
        )
        sys.stdout.flush()

    def _ensure_users(self):
        """把老的单账号 admin 迁进多用户表，并保证至少有一个管理员。"""
        conn = self.connect()
        try:
            row = conn.execute("SELECT COUNT(*) FROM users").fetchone()
            if int(row[0] or 0) > 0:
                return
            old = conn.execute(
                "SELECT username, password_hash FROM auth_user WHERE id = 1"
            ).fetchone()
            username = (old["username"] if old else "") or DEFAULT_USERNAME
            pwd_hash = (old["password_hash"] if old else "") or hash_password(DEFAULT_PASSWORD)
            conn.execute(
                "INSERT INTO users (username, username_key, password_hash, display_name, role, enabled,"
                " create_time, update_time) VALUES (?, ?, ?, ?, 'admin', 1, ?, ?)",
                (username, username_key(username), pwd_hash, "管理员", now_str(), now_str()),
            )
            conn.commit()
        finally:
            conn.close()

    # ---------- 邀请码 ----------
    def _ensure_invite(self):
        """保证存在一个当前有效邀请码；到期或没有时自动生成。"""
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT * FROM invite_codes WHERE active = 1 ORDER BY id DESC LIMIT 1"
            ).fetchone()
            if row and float(row["expire_ts"] or 0) > time.time():
                return dict(row)
            if row:
                conn.execute(
                    "UPDATE invite_codes SET active = 0, code = ? WHERE id = ?",
                    ("****", int(row["id"])),
                )
            for _ in range(20):
                code = make_invite_code()
                code_hash = hashlib.sha256(code.encode("utf-8")).hexdigest()
                exists = conn.execute(
                    "SELECT 1 FROM invite_codes WHERE code_hash = ?", (code_hash,)
                ).fetchone()
                if exists:
                    continue
                now = time.time()
                conn.execute(
                    "INSERT INTO invite_codes (code, code_hash, create_uid, create_time, expire_ts, active, used_count)"
                    " VALUES (?, ?, 1, ?, ?, 1, 0)",
                    (code, code_hash, now, now + INVITE_TTL),
                )
                conn.commit()
                return {
                    "code": code,
                    "expire_ts": now + INVITE_TTL,
                    "create_time": now,
                    "used_count": 0,
                }
            raise RuntimeError("生成邀请码失败")
        finally:
            conn.close()

    def invite_current(self):
        row = self._ensure_invite()
        remaining = max(0, int(float(row.get("expire_ts") or 0) - time.time()))
        return {
            "code": row.get("code") or "",
            "expire_ts": int(float(row.get("expire_ts") or 0)),
            "remaining_seconds": remaining,
            "remaining_days": max(0, (remaining + 86399) // 86400),
            "ttl_seconds": INVITE_TTL,
            "used_count": int(row.get("used_count") or 0),
        }

    def rotate_invite(self, uid=1):
        conn = self.connect()
        try:
            conn.execute(
                "UPDATE invite_codes SET active = 0, code = ? WHERE active = 1",
                ("****",),
            )
            for _ in range(20):
                code = make_invite_code()
                code_hash = hashlib.sha256(code.encode("utf-8")).hexdigest()
                exists = conn.execute(
                    "SELECT 1 FROM invite_codes WHERE code_hash = ?", (code_hash,)
                ).fetchone()
                if exists:
                    continue
                now = time.time()
                conn.execute(
                    "INSERT INTO invite_codes (code, code_hash, create_uid, create_time, expire_ts, active, used_count)"
                    " VALUES (?, ?, ?, ?, ?, 1, 0)",
                    (code, code_hash, int(uid), now, now + INVITE_TTL),
                )
                conn.commit()
                return self.invite_current()
            raise RuntimeError("生成邀请码失败")
        finally:
            conn.close()

    def invite_check(self, code):
        """只校验不消费；注册成功后再消费，避免用户名冲突白烧邀请码。"""
        code = str(code or "").strip().upper()
        if not code:
            raise ValueError("请填写邀请码")
        row = self._ensure_invite()
        if not hmac.compare_digest(
            hashlib.sha256(code.encode("utf-8")).hexdigest(), row["code_hash"]
        ):
            raise ValueError("邀请码无效或已过期")
        if float(row["expire_ts"] or 0) <= time.time():
            raise ValueError("邀请码无效或已过期")
        return True

    def invite_consume(self, code):
        """校验并消费一次邀请码；失败抛 ValueError，调用方统一提示。"""
        self.invite_check(code)
        row = self._ensure_invite()
        conn = self.connect()
        try:
            conn.execute(
                "UPDATE invite_codes SET used_count = used_count + 1 WHERE id = ?",
                (int(row["id"]),),
            )
            conn.commit()
        finally:
            conn.close()
        return True

    # ---------- 多用户 ----------
    def list_users(self, only_enabled=False):
        conn = self.connect()
        try:
            sql = ("SELECT id, username, display_name, role, enabled, create_time"
                   " FROM users")
            if only_enabled:
                sql += " WHERE enabled = 1"
            sql += " ORDER BY id"
            return [dict(r) for r in conn.execute(sql).fetchall()]
        finally:
            conn.close()

    def get_user_by_id(self, uid):
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT id, username, display_name, role, enabled, token_epoch FROM users WHERE id = ?",
                (int(uid),),
            ).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()

    def get_user_by_username(self, username):
        conn = self.connect()
        try:
            key = username_key(username)
            row = conn.execute(
                "SELECT id, username, display_name, role, enabled, password_hash"
                " FROM users WHERE username_key = ?",
                (key,),
            ).fetchone()
            if not row:
                # 兼容迁移前的旧库：还没有 username_key 的记录
                row = conn.execute(
                    "SELECT id, username, display_name, role, enabled, password_hash"
                    " FROM users WHERE username = ?",
                    (str(username),),
                ).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()

    def create_user(self, username, password, display_name=""):
        """注册：账号唯一，密码只存哈希，返回新账号 id。"""
        conn = self.connect()
        try:
            key = username_key(username)
            exists = conn.execute(
                "SELECT id FROM users WHERE username_key = ? OR username = ?",
                (key, username),
            ).fetchone()
            if exists:
                raise ValueError("这个用户名已经被注册了")
            cur = conn.execute(
                "INSERT INTO users (username, username_key, password_hash, display_name, role, enabled,"
                " create_time, update_time) VALUES (?, ?, ?, ?, 'member', 1, ?, ?)",
                (username, key, hash_password(password), display_name or username,
                 now_str(), now_str()),
            )
            conn.commit()
            return int(cur.lastrowid)
        finally:
            conn.close()

    def verify_user_password(self, username, password):
        user = self.get_user_by_username(username)
        if not user or not int(user.get("enabled") or 0):
            return None
        if not verify_password(password, user.get("password_hash") or ""):
            return None
        return user

    def set_user_password(self, uid, password):
        conn = self.connect()
        try:
            conn.execute(
                "UPDATE users SET password_hash = ?, update_time = ? WHERE id = ?",
                (hash_password(password), now_str(), int(uid)),
            )
            conn.commit()
        finally:
            conn.close()

    def set_user_display_name(self, uid, name):
        conn = self.connect()
        try:
            conn.execute(
                "UPDATE users SET display_name = ?, update_time = ? WHERE id = ?",
                (str(name)[:40], now_str(), int(uid)),
            )
            conn.commit()
        finally:
            conn.close()

    def verify_password(self, password, uid=1):
        """只校验密码（改密码时用），按账号 id 校验。"""
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT password_hash FROM users WHERE id = ?", (int(uid),)
            ).fetchone()
        finally:
            conn.close()
        return bool(row) and verify_password(password, row["password_hash"] or "")

    def rename_user(self, uid, username):
        other = self.get_user_by_username(username)
        if other and int(other["id"]) != int(uid):
            raise ValueError("这个用户名已经被注册了")
        if other:
            return
        conn = self.connect()
        try:
            conn.execute(
                "UPDATE users SET username = ?, username_key = ?, update_time = ? WHERE id = ?",
                (username, username_key(username), now_str(), int(uid)),
            )
            conn.commit()
        finally:
            conn.close()

    def set_credentials(self, password, username=None, uid=1):
        """改密码（可同时改账号）；只让这个账号自己的旧令牌失效。"""
        conn = self.connect()
        try:
            if username:
                conn.execute(
                    "UPDATE users SET username = ?, username_key = ?, password_hash = ?, update_time = ?"
                    " WHERE id = ?",
                    (username, username_key(username), hash_password(password), now_str(), int(uid)),
                )
            else:
                conn.execute(
                    "UPDATE users SET password_hash = ?, update_time = ? WHERE id = ?",
                    (hash_password(password), now_str(), int(uid)),
                )
            conn.execute("DELETE FROM tokens WHERE uid = ?", (int(uid),))
            conn.commit()
        finally:
            conn.close()

    def set_password(self, password, uid=1):
        self.set_credentials(password, None, uid)

    def create_token(self, uid=1):
        """签发自签名令牌：账号在、密码没改过就认，不依赖 tokens 表写入。"""
        uid = int(uid or 1)
        user = self.get_user_by_id(uid)
        epoch = int((user or {}).get("token_epoch") or 0)
        return make_token(uid, epoch)

    def check_token(self, token):
        """有效令牌返回账号信息 {id, username, display_name, role}，无效返回 None。"""
        if not token:
            return None
        parsed = parse_token(token)
        if parsed:
            uid, epoch, expire_ts = parsed
            now = int(time.time())
            digest = _revoked_digest(token)
            with REVOKED_LOCK:
                dead = REVOKED_TOKENS.get(digest, 0)
                if dead and dead <= now:
                    REVOKED_TOKENS.pop(digest, None)
                    dead = 0
            if dead:
                return None
            user = self.get_user_by_id(uid)
            if not user or not int(user.get("enabled") or 0):
                return None
            if int(user.get("token_epoch") or 0) != epoch:
                return None
            return user
        # 兼容 1.16.0 之前写进 tokens 表的老令牌
        conn = self.connect()
        try:
            row = conn.execute(
                "SELECT uid, expire_ts FROM tokens WHERE token = ?", (token,)
            ).fetchone()
            if not row:
                return None
            if int(row["expire_ts"]) <= int(time.time()):
                conn.execute("DELETE FROM tokens WHERE token = ?", (token,))
                conn.commit()
                return None
            uid = int(row["uid"] or 1)
        finally:
            conn.close()
        return self.get_user_by_id(uid)

    def revoke_token(self, token):
        if not token:
            return
        parsed = parse_token(token)
        if parsed:
            # 自签名令牌无法从库里删，记一份短期黑名单并落盘；
            # 只存 SHA-256，重启后仍然有效，到期条目顺手清掉。
            digest = _revoked_digest(token)
            with REVOKED_LOCK:
                REVOKED_TOKENS[digest] = parsed[2]
                now = int(time.time())
                for k in [k for k, v in REVOKED_TOKENS.items() if v <= now]:
                    REVOKED_TOKENS.pop(k, None)
                snapshot = dict(REVOKED_TOKENS)
            _save_revoked_tokens(snapshot)
            return
        conn = self.connect()
        try:
            conn.execute("DELETE FROM tokens WHERE token = ?", (token,))
            conn.commit()
        finally:
            conn.close()

    def bump_token_epoch(self, uid):
        """改密码/改账号时调用：令牌里的 epoch 对不上，旧令牌立刻失效。"""
        conn = self.connect()
        try:
            conn.execute(
                "UPDATE users SET token_epoch = COALESCE(token_epoch, 0) + 1, update_time = ? WHERE id = ?",
                (now_str(), int(uid)),
            )
            conn.commit()
        finally:
            conn.close()

    def revoke_all_tokens(self, uid=None):
        conn = self.connect()
        try:
            if uid is None:
                conn.execute("DELETE FROM tokens")
            else:
                conn.execute("DELETE FROM tokens WHERE uid = ?", (int(uid),))
            conn.commit()
        finally:
            conn.close()
        if uid is not None:
            self.bump_token_epoch(uid)

# ---------------- 每个账号一个数据库 ----------------
DATA_DIR = ""
ROOT_STORE = None
_USER_STORES = {}
_USER_STORES_LOCK = threading.Lock()


def user_store(uid):
    """1 号账号用系统库（老数据就在里面），其余账号各自一个 users/u<id>.db。"""
    uid = int(uid or 1)
    with _USER_STORES_LOCK:
        hit = _USER_STORES.get(uid)
        if hit is not None:
            return hit
        if uid <= 1 or ROOT_STORE is None:
            st = ROOT_STORE
        else:
            path = os.path.join(DATA_DIR, "users", "u%d.db" % uid)
            st = Store(path, data_only=True)
        _USER_STORES[uid] = st
        return st


def to_int(value, default=None, minimum=None, maximum=None):
    try:
        n = int(value)
    except (TypeError, ValueError):
        return default
    if minimum is not None and n < minimum:
        return default
    if maximum is not None and n > maximum:
        return default
    return n


def clean_text(value, max_len, default=""):
    if value is None:
        return default
    text = str(value).strip()
    if len(text) > max_len:
        text = text[:max_len]
    return text


class AppHandler(BaseHTTPRequestHandler):
    server_version = "DiaryBook/" + APP_VERSION
    protocol_version = "HTTP/1.1"

    root = None        # 系统库：账号、令牌，由 main() 注入
    web_dir = None     # 由 main() 注入
    data_dir = ""      # 每个账号的数据库放在 data_dir/users/u<id>.db
    holiday = None
    hub = None         # 多账号推送调度

    @property
    def store(self):
        """当前登录账号的数据库；未登录时退回系统库（登录、注册等公开接口用）。"""
        user = self._current_user()
        return self.store_for(int(user["id"]) if user else 1)

    @property
    def push(self):
        user = self._current_user()
        uid = int(user["id"]) if user else 1
        if self.hub is None:
            return None
        return self.hub.engine(uid, self.store_for(uid))

    def store_for(self, uid):
        return user_store(uid)

    def _current_user(self):
        # HTTP keep-alive 下同一个 handler 会连续处理多个请求；令牌必须一起缓存，
        # 否则前一个匿名请求的 None 会污染后面带令牌的请求（网页端刚登录就 401）。
        tk = self._token()
        if getattr(self, "_user_loaded", False) and getattr(self, "_user_token", None) == tk:
            return getattr(self, "_user_cache", None)
        self._user_loaded = True
        self._user_token = tk
        self._user_cache = None
        if self.root is not None:
            try:
                self._user_cache = self.root.check_token(tk)
            except Exception:
                self._user_cache = None
        return self._user_cache

    def push_defaults(self):
        return self.hub.shared_defaults() if self.hub is not None else {}

    def _wx_shared_credentials(self):
        """AppID/AppSecret 是全站共用的推送配置，不再用于账号绑定。"""
        d = self.push_defaults()
        return str(d.get("appid") or ""), str(d.get("secret") or "")

    @staticmethod
    def _wx_appid_mismatch(client_appid, server_appid):
        """小程序带上来的 AppID 与 NAS 推送配置不一致时，code 一定换不到 openid。"""
        client_appid = str(client_appid or "").strip()
        server_appid = str(server_appid or "").strip()
        if client_appid and server_appid and client_appid != server_appid:
            return (
                "小程序 AppID 与 NAS 配置不一致：当前小程序是 %s，NAS 里填的是 %s。"
                "到「我的 → 推送提醒」把 AppID 改成当前小程序的后再试。"
                % (client_appid, server_appid)
            )
        return ""

    def _is_admin(self):
        user = self._current_user()
        return bool(user) and user.get("role") == "admin"

    def _require_admin(self):
        if self._is_admin():
            return True
        self._send_json({"ok": False, "error": "只有管理员能做这个操作", "code": "forbidden"}, 403)
        return False

    # ---------------- 基础工具 ----------------
    def log_message(self, fmt, *args):
        # 导出下载会把 token 放在查询串里；日志里必须打码，
        # 否则 NAS 日志、容器日志一旦被人看到就等于拿到 30 天登录令牌。
        line = fmt % args
        line = re.sub(r"(?i)(token=)[^&\s]+", r"\1***", line)
        sys.stdout.write("[%s] %s %s\n" % (now_str(), self.address_string(), line))
        sys.stdout.flush()

    def _cors(self):
        # 只反射同源请求，不再给任意网站发 Access-Control-Allow-Origin: *。
        # 小程序直连不发 Origin，不受影响；网页本身与后端同源，也不需要跨域头。
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return
        try:
            o = urllib.parse.urlsplit(origin)
            host = (self.headers.get("Host") or "").strip().lower()
            same = bool(o.netloc) and o.netloc.lower() == host
            local = (o.hostname or "").lower() in ("localhost", "127.0.0.1", "::1")
            if not (same or local):
                return
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        except Exception:
            return
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        # 日记列表/日历标记这类响应挺大，压缩一下能少走不少流量（手机上最明显）
        gz = False
        if len(body) > 1024 and "gzip" in (self.headers.get("Accept-Encoding") or "").lower():
            try:
                body = gzip.compress(body, 5)
                gz = True
            except Exception:
                pass
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        if gz:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_error_json(self, message, status=400):
        self._send_json({"ok": False, "error": message}, status)

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None
        if length <= 0:
            return {}
        if length > 20 * 1024 * 1024:
            return None
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None
        return data if isinstance(data, dict) else None

    def _split(self):
        parts = urllib.parse.urlsplit(self.path)
        segments = [s for s in parts.path.split("/") if s]
        # 经飞牛反向代理访问时路径形如 /cgi/ThirdParty/diarybook/api/...，去掉前缀
        if len(segments) >= 3 and segments[0] == "cgi" and segments[1] == "ThirdParty":
            segments = segments[3:]
        if segments[:1] == ["index.cgi"]:
            segments = segments[1:]
        query = urllib.parse.parse_qs(parts.query)
        return segments, query

    @staticmethod
    def _q(query, key, default=None):
        values = query.get(key)
        return values[0] if values else default

    # ---------------- 登录校验 ----------------
    # 公开接口（不需要令牌）：健康检查、登录状态、登录、退出
    PUBLIC_GET = (["health"], ["auth", "status"])
    PUBLIC_POST = (["auth", "login"], ["auth", "register"], ["auth", "logout"])

    login_fail = {}                 # {ip: [失败时间戳...]}
    login_fail_lock = threading.Lock()

    def _client_ip(self):
        return self.client_address[0] if self.client_address else "-"

    def _token(self):
        """令牌只从 Authorization: Bearer 读取；不再支持 ?token=，避免令牌进浏览器历史。"""
        auth = self.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return None

    def _authed(self):
        return self._current_user() is not None

    def _require_auth(self):
        if self._authed():
            return True
        self._send_json(
            {"ok": False, "error": "未登录或登录已过期", "code": "unauthorized"}, 401
        )
        return False

    def _login_blocked(self):
        ip = self._client_ip()
        now = time.time()
        with self.login_fail_lock:
            hits = [t for t in self.login_fail.get(ip, []) if now - t < LOGIN_FAIL_WINDOW]
            self.login_fail[ip] = hits
            return len(hits) >= LOGIN_FAIL_LIMIT

    def _login_fail_add(self):
        ip = self._client_ip()
        with self.login_fail_lock:
            self.login_fail.setdefault(ip, []).append(time.time())

    def _login_fail_clear(self):
        with self.login_fail_lock:
            self.login_fail.pop(self._client_ip(), None)

    # ---------------- HTTP 方法入口 ----------------
    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        segments, query = self._split()
        if segments[:1] != ["api"]:
            return self._serve_static("/".join(segments))
        path = segments[1:]
        if path not in self.PUBLIC_GET and not self._require_auth():
            return
        self._route_get_api(path, query)

    def do_POST(self):
        # 部分接口不需要请求体（如生成绑定码/轮换邀请码）。如果 keep-alive
        # 连接里残留未读的 {}，下一次请求会被解析成 "{}POST"。POST 一律关闭连接。
        self.close_connection = True
        segments, _ = self._split()
        if segments[:1] != ["api"]:
            return self._send_error_json("不支持的接口", 404)
        path = segments[1:]
        if path not in self.PUBLIC_POST and not self._require_auth():
            return
        self._route_post_api(path)

    def do_PUT(self):
        segments, _ = self._split()
        if segments[:1] != ["api"]:
            return self._send_error_json("不支持的接口", 404)
        if not self._require_auth():
            return
        self._route_put_api(segments[1:])

    def do_DELETE(self):
        segments, _ = self._split()
        if segments[:1] != ["api"]:
            return self._send_error_json("不支持的接口", 404)
        if not self._require_auth():
            return
        self._route_delete_api(segments[1:])

    # ---------------- GET ----------------
    def _route_get_api(self, path, query):
        store = self.store

        if path == ["auth", "status"]:
            user = self._current_user()
            return self._send_json(
                {
                    "ok": True,
                    "app": "diarybook",
                    "version": APP_VERSION,
                    "authed": user is not None,
                    "username": (user or {}).get("username", ""),
                    "name": (user or {}).get("display_name", ""),
                    "is_admin": bool(user) and (user or {}).get("role") == "admin",
                }
            )

        if path == ["health"]:
            return self._send_json({"ok": True, "app": "diarybook", "version": APP_VERSION})

        if path == ["admin", "invite"]:
            if not self._require_admin():
                return
            return self._send_json({"ok": True, "data": self.root.invite_current()})

        if path == ["holiday"]:
            return self._send_json({"ok": True, "data": self.holiday.snapshot()})

        if path == ["push", "settings"]:
            if not self._require_auth():
                return
            return self._send_json({"ok": True, "data": _push_snapshot_for(self.push, self._current_user())})

        if path == ["push", "diagnose"]:
            # 自检最坏要 30~40 秒（逐个地址探测 + 取 token），同步返回会被反向代理 504。
            # 改成 POST 起后台任务、GET 轮询结果，与「发送测试」同一套机制。
            if not self._require_auth():
                return
            user = self._current_user() or {}
            job_id = clean_text(self._q(query, "job"), 80)
            if not job_id:
                return self._send_error_json("缺少 job 参数：请先 POST /api/push/diagnose 发起自检", 400)
            job = _notify_job_get(job_id, user.get("id"))
            if not job:
                return self._send_error_json("自检任务不存在或已过期，请重新点一次「一键自检」", 404)
            data = job.get("data") or {}
            return self._send_json({
                "ok": True,
                "data": {
                    "status": job.get("status") or "running",
                    "summary": data.get("summary") or "",
                    "steps": data.get("steps") or [],
                },
            })

        if path == ["push", "test", "status"]:
            if not self._require_auth():
                return
            user = self._current_user() or {}
            job_id = clean_text(self._q(query, "job"), 80)
            if not job_id:
                return self._send_error_json("缺少 job 参数", 400)
            job = _notify_job_get(job_id, user.get("id"))
            if not job:
                return self._send_error_json("测试任务不存在或已过期，请重新点一次「发送测试通知」", 404)
            status = job.get("status") or "running"
            data = {
                "job_id": job_id,
                "status": status,
                "sent": status == "ok",
                "error": job.get("error") or "",
                "message": job.get("message") or "",
            }
            return self._send_json({"ok": True, "data": data})

        if path == ["meta"]:
            data = store.meta()
            user = self._current_user() or {}
            data["username"] = user.get("username", "")
            data["name"] = user.get("display_name", "")
            data["is_admin"] = bool(user) and user.get("role") == "admin"
            return self._send_json({"ok": True, "data": data})

        if path == ["diary", "marks"]:
            return self._send_json({"ok": True, "dates": store.diary_marks()})

        # 主页一屏需要的当月数据：日记 + 账目标记 + 有日记的年份，一次请求拿全
        if path == ["month"]:
            year = to_int(self._q(query, "year"), None, 1970, 3000)
            month = to_int(self._q(query, "month"), None, 1, 12)
            if year is None:
                year = month = None
            limit = to_int(self._q(query, "limit"), 200, 1, 500)
            return self._send_json({
                "ok": True,
                "list": store.list_diary(limit, 0, year, month, None),
                "marks": store.account_marks(year, month),
                "years": store.diary_years(),
            })

        if path == ["home"]:
            # 主页一次拿齐：整月日记、当月账目标记、年份、账目统计、账本、纪念日
            year = to_int(self._q(query, "year"), None, 1970, 3000)
            month = to_int(self._q(query, "month"), None, 1, 12)
            if year is None:
                year = month = None
            limit = to_int(self._q(query, "limit"), 200, 1, 500)
            books = store.list_books(year)
            return self._send_json({
                "ok": True,
                "list": store.list_diary(limit, 0, year, month, None),
                "marks": store.account_marks(year, month),
                "years": store.diary_years(),
                "stats": store.account_stats(None, year, month, None),
                "books": books.get("books") or [],
                "anniv": store.anniv_upcoming(365),
            })

        if path == ["diary", "list"]:
            limit = to_int(self._q(query, "limit"), 20, 1, 500)
            offset = to_int(self._q(query, "offset"), 0, 0)
            year = to_int(self._q(query, "year"), None, 1970, 3000)
            month = to_int(self._q(query, "month"), None, 1, 12)
            if year is None:
                year = month = None
            q = (self._q(query, "q") or "").strip() or None
            payload = {
                "ok": True,
                "list": store.list_diary(limit, offset, year, month, q),
                "years": store.diary_years(),
                "q": q or "",
            }
            # 首屏带一次总数，分页列表可以显示「共 N 篇」；搜索时总数意义不同，不带。
            if offset == 0 and not q:
                payload["total"] = store.count_diary(year, month)
            return self._send_json(payload)

        if len(path) == 2 and path[0] == "diary":
            d = path[1]
            if not valid_date(d):
                return self._send_error_json("日期格式应为 YYYY-MM-DD", 400)
            return self._send_json({"ok": True, "data": store.get_diary(d)})

        if path == ["book", "list"]:
            year = to_int(self._q(query, "year"), None, 1970, 3000)
            return self._send_json({"ok": True, "data": store.list_books(year or None)})

        if path == ["anniv"]:
            if not self._require_auth():
                return
            days = to_int(self._q(query, "days"), 30, 1, 365)
            return self._send_json(
                {
                    "ok": True,
                    "data": {
                        "list": store.list_anniv(),
                        "upcoming": store.anniv_upcoming(days),
                        "days": days,
                    },
                }
            )

        if path == ["anniv", "upcoming"]:
            if not self._require_auth():
                return
            raw_days = self._q(query, "days")
            days = None if raw_days in (None, "") else to_int(raw_days, 30, 1, 365)
            return self._send_json({"ok": True, "data": store.anniv_upcoming(days)})

        if path == ["account", "years"]:
            return self._send_json({"ok": True, "data": {"years": store.account_years()}})

        if path == ["account", "marks"]:
            return self._send_json({"ok": True, "marks": store.account_marks()})

        if path == ["account", "list"]:
            d = self._q(query, "date")
            if d is not None and not valid_date(d):
                return self._send_error_json("日期格式应为 YYYY-MM-DD", 400)
            year = to_int(self._q(query, "year"), None, 1970, 3000)
            month = to_int(self._q(query, "month"), None, 1, 12)
            if year is None:
                year = month = None
            book = (self._q(query, "book") or "").strip() or None
            q = (self._q(query, "q") or "").strip() or None
            data = store.list_account(d, year, month, book, q)
            limit = to_int(self._q(query, "limit"), None, 1, 5000)
            if limit and data.get("list"):
                data["total"] = len(data["list"])
                data["list"] = data["list"][:limit]
            return self._send_json({"ok": True, "data": data})

        if path == ["account", "summary"]:
            book = (self._q(query, "book") or "").strip() or None
            return self._send_json({"ok": True, "data": store.account_summary(book)})

        if path == ["account", "page"]:
            year = to_int(self._q(query, "year"), None, 1970, 3000)
            month = to_int(self._q(query, "month"), None, 1, 12)
            if year is None:
                year = month = None
            book = (self._q(query, "book") or "").strip() or None
            limit = to_int(self._q(query, "limit"), 50, 1, 500)
            cursor = (self._q(query, "cursor") or "").strip() or None
            data = store.account_page(book, year, month, limit, cursor)
            return self._send_json({"ok": True, "data": data})

        if path == ["account", "categories"]:
            return self._send_json({"ok": True, "data": store.list_categories()})

        if path == ["account", "stats"]:
            d = self._q(query, "date")
            if d is not None and not valid_date(d):
                return self._send_error_json("日期格式应为 YYYY-MM-DD", 400)
            year = to_int(self._q(query, "year"), None, 1970, 3000)
            month = to_int(self._q(query, "month"), None, 1, 12)
            if year is None:
                year = month = None
            book = (self._q(query, "book") or "").strip() or None
            return self._send_json({"ok": True, "data": store.account_stats(d, year, month, book)})

        if path == ["export", "diary"]:
            return self._export_diary(query)

        if path == ["export", "db"]:
            return self._send_db_file()

        return self._send_error_json("接口不存在", 404)

    def _send_db_file(self):
        path = self.store.db_path
        if not os.path.isfile(path):
            return self._send_error_json("数据库文件不存在", 404)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        filename = "diarybook-%s.db" % stamp
        tmp_path = None
        data = b""
        try:
            # 用 SQLite backup API 拿一致快照；直接读 .db 文件在写入时可能
            # 拿到半页数据或漏掉 WAL 里刚提交的内容。
            fd, tmp_path = tempfile.mkstemp(
                prefix=".diarybook-export-", suffix=".db",
                dir=os.path.dirname(path) or "."
            )
            os.close(fd)
            src = sqlite3.connect(path)
            dst = sqlite3.connect(tmp_path)
            try:
                src.backup(dst)
            finally:
                dst.close()
                src.close()
            with open(tmp_path, "rb") as f:
                data = f.read()
        except Exception as e:
            return self._send_error_json("数据库备份失败：%s" % e, 500)
        finally:
            if tmp_path:
                try:
                    os.remove(tmp_path)
                except Exception:
                    pass
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header(
            "Content-Disposition", 'attachment; filename="%s"' % filename
        )
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _export_diary(self, query):
        year = to_int(self._q(query, "year"), None, 1970, 3000)
        month = to_int(self._q(query, "month"), None, 1, 12)
        if year is None:
            year = month = None
        start = (self._q(query, "start") or "").strip()
        end = (self._q(query, "end") or "").strip()
        for v in (start, end):
            if v and not valid_date(v):
                return self._send_error_json("日期格式应为 YYYY-MM-DD", 400)
        order = (self._q(query, "order") or "desc").strip().lower()
        if order not in ("asc", "desc"):
            order = "desc"
        rows = self.store.list_diary_full(year, month, start or None, end or None, order)
        if start or end:
            span = "%s ~ %s" % (start or "最早", end or "最晚")
        elif year and month:
            span = "%d 年 %d 月" % (year, month)
        elif year:
            span = "%d 年" % year
        else:
            span = "全部"
        order_label = "旧日记在前" if order == "asc" else "新日记在前"
        fmt = (self._q(query, "format") or "txt").lower()
        if fmt == "json":
            return self._send_json({
                "ok": True, "count": len(rows), "list": rows,
                "range": span, "order": order, "order_label": order_label,
            })
        stamp = datetime.now().strftime("%Y%m%d-%H%M")
        body = build_diary_txt(rows, span, order_label).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Disposition", 'attachment; filename="diary-%s.txt"' % stamp)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    # ---------------- POST ----------------
    def _route_post_api(self, path):
        store = self.store

        if path == ["auth", "login"]:
            if self._login_blocked():
                return self._send_error_json("密码错误次数过多，请 10 分钟后再试", 429)
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            username = body.get("username")
            username = DEFAULT_USERNAME if username is None else str(username).strip()
            password = body.get("password")
            password = "" if password is None else str(password)
            if not username:
                return self._send_error_json("请输入账号", 400)
            if not password:
                return self._send_error_json("请输入密码", 400)
            if len(password) > 64:
                # 统一报“账号或密码不正确”，不额外暴露密码长度规则
                self._login_fail_add()
                return self._send_error_json("账号或密码不正确", 401)
            if not USERNAME_RE.match(username):
                return self._send_error_json("账号格式不合法", 400)
            user = self.root.verify_user_password(username, password)
            if not user:
                self._login_fail_add()
                return self._send_error_json("账号或密码不正确", 401)
            self._login_fail_clear()
            # 第一次登录时把这个账号的数据库建好（老管理员的库就是系统库本身）
            self.store_for(int(user["id"]))
            token, expire_ts = self.root.create_token(int(user["id"]))
            return self._send_json(
                {
                    "ok": True,
                    "token": token,
                    "expire_ts": expire_ts,
                    "ttl": TOKEN_TTL,
                    "username": user["username"],
                    "name": user.get("display_name") or "",
                }
            )

        if path == ["auth", "register"]:
            if self._login_blocked():
                return self._send_error_json("尝试太频繁，请 10 分钟后再试", 429)
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            username = "" if body.get("username") is None else str(body.get("username")).strip()
            password = "" if body.get("password") is None else str(body.get("password"))
            name = clean_text(body.get("name"), 40)
            invite_code = clean_text(body.get("invite_code"), 20).upper()
            if not USERNAME_RE.match(username):
                return self._send_error_json(USERNAME_HINT, 400)
            if not password:
                return self._send_error_json("请输入密码", 400)
            if len(password) > 64:
                return self._send_error_json("密码最长 64 位", 400)
            try:
                self.root.invite_check(invite_code)
            except ValueError as exc:
                return self._send_json(
                    {"ok": False, "error": str(exc), "code": "INVITE_INVALID"}, 403
                )
            try:
                uid = self.root.create_user(username, password, name)
            except ValueError as exc:
                self._login_fail_add()
                return self._send_json(
                    {"ok": False, "error": str(exc), "code": "USERNAME_TAKEN"}, 409
                )
            try:
                self.root.invite_consume(invite_code)
            except ValueError:
                pass
            self._login_fail_clear()
            self.store_for(uid)          # 建库 + 初始化账本
            user = self.root.get_user_by_id(uid)
            token, expire_ts = self.root.create_token(uid)
            return self._send_json({
                "ok": True,
                "token": token,
                "expire_ts": expire_ts,
                "ttl": TOKEN_TTL,
                "username": user["username"],
                "name": user.get("display_name") or "",
            })

        if path == ["auth", "logout"]:
            store.revoke_token(self._token())
            return self._send_json({"ok": True})

        if path == ["admin", "invite", "rotate"]:
            if not self._require_admin():
                return
            user = self._current_user() or {}
            return self._send_json({"ok": True, "data": self.root.rotate_invite(int(user.get("id") or 1))})

        if path == ["holiday", "refresh"]:
            # 只给管理员触发：这是主动向外部数据源发起同步，
            # 普通家人账号只读缓存，避免任意账号反复消耗 NAS 出网
            if not self._require_admin():
                return
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            years = body.get("years")
            if years is not None and not isinstance(years, list):
                return self._send_error_json("years 必须是数组", 400)
            if isinstance(years, list) and len(years) > 8:
                return self._send_error_json("一次最多同步 8 个年份", 400)
            result = self.holiday.refresh(years)
            return self._send_json(
                {"ok": True, "data": result, "snapshot": self.holiday.snapshot()}
            )

        if path == ["push", "settings"]:
            if not self._require_auth():
                return
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            shared = {
                k: body.get(k) for k in
                ("appid", "secret", "template_id", "miniprogram_state")
                if k in body
            }
            user = self._current_user() or {}
            if shared and user.get("role") != "admin":
                return self._send_error_json("只有管理员能修改微信参数", 403)
            if shared:
                self.hub.update_shared(shared)
            self.push.update_own(body)
            return self._send_json({"ok": True, "data": _push_snapshot_for(self.push, user)})

        # 一键自检：起后台任务立即返回 job_id，前端轮询 GET /api/push/diagnose?job=…
        # 这样最坏 30~40 秒的探测也不会撞上反向代理的 504。
        if path == ["push", "diagnose"]:
            if not self._require_auth():
                return
            user = self._current_user() or {}
            engine = self.push
            job_id = "%d%s" % (int(time.time() * 1000), os.urandom(3).hex())
            _notify_job_set(job_id, uid=int(user.get("id") or 0), status="running", data={})

            def _run_diagnose_job():
                try:
                    data = engine.diagnose()
                    _notify_job_set(job_id, status="ok", data=data)
                except Exception as exc:
                    _notify_job_set(
                        job_id, status="fail",
                        data={"summary": "自检本身出错：%s" % exc, "steps": []},
                    )

            threading.Thread(target=_run_diagnose_job, name="push-diagnose", daemon=True).start()
            return self._send_json({"ok": True, "data": {"job_id": job_id, "status": "running"}})

        if path == ["push", "subscribe"]:
            if not self._require_auth():
                return
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            count = body.get("count")
            code = clean_text(body.get("code"), 200)
            if count is None and not code:
                return self._send_error_json("缺少订阅条数或微信登录 code", 400)
            appid, _secret = self._wx_shared_credentials()
            conflict = self._wx_appid_mismatch(body.get("appid"), appid)
            if conflict:
                return self._send_json({"ok": False, "error": conflict})
            try:
                data = self.push.subscribe(count if count is not None else 1)
            except Exception as exc:
                return self._send_json({"ok": False, "error": "%s" % exc})
            return self._send_json({"ok": True, "data": data})

        # openid 只绑一次：订阅次数与它彻底解耦，NAS 出网抖动不会再吃掉一次授权。
        if path == ["push", "openid"]:
            if not self._require_auth():
                return
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            code = clean_text(body.get("code"), 200)
            if not code:
                return self._send_error_json("缺少微信登录 code", 400)
            appid, _secret = self._wx_shared_credentials()
            conflict = self._wx_appid_mismatch(body.get("appid"), appid)
            if conflict:
                return self._send_json({"ok": False, "error": conflict})
            try:
                data = self.push.bind_openid(code)
            except Exception as exc:
                return self._send_json({"ok": False, "error": "%s" % exc})
            return self._send_json({"ok": True, "data": data})

        if path == ["push", "test"]:
            if not self._require_auth():
                return
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            openid = clean_text(self.push.state.get("openid"), 64)
            tid = self.push._cfg("template_id")
            if not openid:
                return self._send_error_json("当前账号还没有 openid，请先在推送页点「订阅提醒」授权一次", 400)
            if not tid:
                return self._send_error_json("还没填订阅消息模板 ID", 400)
            if not (self.push._cfg("appid") and self.push._cfg("secret")):
                return self._send_error_json("这台 NAS 还没配置 AppID / AppSecret", 400)
            engine = self.push
            # 测试通知也真的消耗 1 天订阅额度：这里先原子预扣，
            # 否则连点测试会先把额度耗到 0，正式提醒直接 43101。
            with engine.lock:
                quota_before = max(0, int(engine.state.get("quota") or 0))
                if quota_before <= 0:
                    return self._send_error_json(
                        "订阅额度已用完，测试通知也会消耗 1 条，请先点「补满订阅」",
                        400,
                    )
                reserved_quota = quota_before - 1
                engine.state["quota"] = reserved_quota
                try:
                    engine._save()
                except Exception:
                    engine.state["quota"] = quota_before
                    return self._send_error_json("保存订阅额度失败，请稍后再试", 500)
            user = self._current_user() or {}
            job_id = "%d%s" % (int(time.time() * 1000), os.urandom(3).hex())
            engine = self.push
            _notify_job_set(
                job_id, uid=int(user.get("id") or 0), status="running",
                message="正在发送测试通知…", error="",
            )

            def _run_test_job():
                try:
                    ok, err, _code = engine.push(kind="daily", openid=openid)
                except Exception as exc:
                    ok, err = False, str(exc)
                quota_after = reserved_quota
                try:
                    with engine.lock:
                        if ok:
                            engine.state["last_error"] = ""
                        else:
                            # 失败不扣额度；43101 例外，说明订阅已失效，push() 已把额度置 0。
                            if "43101" not in (err or ""):
                                engine.state["quota"] = min(
                                    quota_before,
                                    max(0, int(engine.state.get("quota") or 0)) + 1,
                                )
                            engine.state["last_error"] = (err or "推送失败")[:300]
                        quota_after = int(engine.state.get("quota") or 0)
                        engine._save()
                except Exception:
                    pass
                if ok:
                    _notify_job_set(
                        job_id, status="ok", sent=True, error="",
                        message="测试通知已发送，同时消耗 1 条订阅额度，当前剩余 %d 条。" % quota_after,
                    )
                else:
                    _notify_job_set(
                        job_id, status="fail", sent=False,
                        error=err or "推送失败",
                        message="%s（本次未扣额度，当前剩余 %d 条）" % (err or "推送失败", quota_after),
                    )

            threading.Thread(target=_run_test_job, name="push-test", daemon=True).start()
            return self._send_json({
                "ok": True,
                "message": "正在发送测试通知，请稍候…",
                "data": {"job_id": job_id, "status": "running", "sent": False}
            })

        if path == ["push", "clear"]:
            if not self._require_auth():
                return
            return self._send_json({"ok": True, "data": self.push.clear()})

        if path == ["auth", "password"]:
            if not self._require_auth():
                return
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            user = self._current_user()
            uid = int(user["id"])
            new_password = str(body.get("password") or "")
            old_password = str(body.get("current_password") or "")
            new_username = body.get("username")
            new_username = "" if new_username is None else str(new_username).strip()
            new_name = body.get("name")
            if not new_password and not new_username and new_name is None:
                return self._send_error_json("请填写新密码、新账号或昵称", 400)
            if new_username and not USERNAME_RE.match(new_username):
                return self._send_error_json(USERNAME_HINT, 400)
            if new_password and len(new_password) > 64:
                return self._send_error_json("密码最长 64 位", 400)
            if (new_password or new_username) and not old_password:
                return self._send_error_json("改密码或改账号要先填当前密码", 400)
            if old_password and not self.root.verify_password(old_password, uid):
                # 这里必须是 400，不能是 401：小程序把 401 当成登录过期，
                # 会把用户直接踢回登录页，看起来像“改密码失败就退出”。
                return self._send_error_json("当前密码不正确", 400)
            if new_password:
                self.root.set_user_password(uid, new_password)
                self.root.revoke_all_tokens(uid)
            if new_username:
                try:
                    self.root.rename_user(uid, new_username)
                except ValueError as exc:
                    return self._send_error_json(str(exc), 409)
                self.root.revoke_all_tokens(uid)
            if new_name is not None:
                self.root.set_user_display_name(uid, clean_text(new_name, 40))
            if new_password or new_username:
                token, expire_ts = self.root.create_token(uid)
            else:
                # 只改昵称时沿用旧令牌；必须把原令牌的到期时间原样返回，
                # 否则小程序会把 expire_ts=0 当成“永不过期”。
                token = self._token()
                parsed = parse_token(token)
                expire_ts = parsed[2] if parsed else 0
            user = self.root.get_user_by_id(uid) or user
            return self._send_json(
                {
                    "ok": True,
                    "token": token,
                    "expire_ts": expire_ts,
                    "ttl": TOKEN_TTL,
                    "username": user.get("username") or "",
                    "name": user.get("display_name") or "",
                }
            )

        if path == ["diary", "import"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            text = body.get("text")
            text = "" if text is None else str(text)
            if not text.strip():
                return self._send_error_json("文件内容为空", 400)
            if len(text) > 4000000:
                return self._send_error_json("文件过大（上限 400 万字符）", 400)
            mode = str(body.get("mode") or "skip").strip().lower()
            if mode not in ("skip", "overwrite"):
                mode = "skip"
            entries, bad = parse_diary_text(text)
            if not entries:
                return self._send_error_json("没有识别到「一行日期 + 下面正文」格式的日记", 400)
            merged, seen = [], {}
            for d, c in entries:
                if d in seen:
                    idx = seen[d]
                    merged[idx] = (d, (merged[idx][1] + "\n\n" + c).strip())
                else:
                    seen[d] = len(merged)
                    merged.append((d, c))
            counts = self.store.import_diary_bulk(merged, mode)
            created = counts["created"]
            updated = counts["updated"]
            skipped = counts["skipped"]
            empty = counts["empty"]
            return self._send_json({
                "ok": True, "total": len(merged), "created": created,
                "updated": updated, "skipped": skipped, "empty": empty,
                "bad_count": len(bad), "bad": bad[:20],
            })

        if path == ["diary"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            d = clean_text(body.get("diary_date"), 10)
            if not valid_date(d):
                return self._send_error_json("日记日期格式应为 YYYY-MM-DD", 400)
            content = body.get("content")
            content = "" if content is None else str(content)
            if len(content) > 200000:
                return self._send_error_json("日记内容过长（上限 200000 字符）", 400)
            if not content.strip():
                # 不允许存空白日记：否则日历会显示“有日记”，点进去却什么都没有。
                # 真要删除请走 DELETE /api/diary/<date>。
                return self._send_error_json("日记内容不能为空", 400)
            store.save_diary(d, content)
            return self._send_json({"ok": True, "date": d})

        if path == ["anniv"]:
            if not self._require_auth():
                return
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            name = clean_text(body.get("name"), 40)
            if not name:
                return self._send_error_json("请填姓名或纪念日名称", 400)
            d = clean_text(body.get("date"), 10)
            if not valid_date(d):
                return self._send_error_json("日期格式应为 YYYY-MM-DD", 400)
            repeat = clean_text(body.get("repeat"), 10) or "both"
            if repeat not in ("solar", "lunar", "both"):
                repeat = "both"
            remind = clean_text(body.get("remind_time"), 5) or DEFAULT_REMIND_TIME
            if not REMINDER_TIME_RE.match(remind):
                remind = DEFAULT_REMIND_TIME
            ahead_value = body.get("remind_aheads") if "remind_aheads" in body else body.get("remind_ahead")
            aheads = norm_remind_aheads(ahead_value)
            try:
                y, m, dd = [int(x) for x in d.split("-")]
            except Exception:
                return self._send_error_json("日期格式应为 YYYY-MM-DD", 400)
            lunar = solar_to_lunar(y, m, dd)
            if not lunar:
                return self._send_error_json("这个日期超出农历表范围（1900-2099）", 400)
            lunar_str = "%02d-%02d" % (lunar[1], lunar[2])
            kind = clean_text(body.get("kind"), 20) or "birthday"
            if kind not in ("birthday", "anniv", "other"):
                kind = "other"
            note = clean_text(body.get("note"), 100)
            new_id = self.store.save_anniv(name, d, lunar_str, kind, note, repeat, remind, aheads)
            return self._send_json({"ok": True, "id": new_id, "lunar": lunar_str})

        if path == ["book"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            name = clean_text(body.get("name"), BOOK_NAME_MAX)
            if not name:
                return self._send_error_json("请填账本名称", 400)
            if name in BOOK_BUILTIN:
                return self._send_error_json("「%s」是内置账本，不用新建" % name, 400)
            keywords = str(body.get("keywords") or "")
            created = self.store.save_book(name, keywords)
            if not created:
                return self._send_error_json("已经有同名账本了", 400)
            return self._send_json({"ok": True, "name": created,
                                    "keywords": split_keywords(keywords)})

        if path == ["account", "parse"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON（或文件过大）", 400)
            name = str(body.get("name") or "")
            content = body.get("content")
            if not content:
                return self._send_error_json("没有收到文件内容", 400)
            try:
                data = base64.b64decode(str(content), validate=False)
            except Exception:
                return self._send_error_json("文件内容解码失败", 400)
            if len(data) > 20 * 1024 * 1024:
                return self._send_error_json("文件过大（上限 20MB）", 400)
            try:
                parsed = parse_account_file(name, data)
            except ValueError as e:
                return self._send_error_json(str(e), 400)
            except Exception as e:
                return self._send_error_json("文件解析失败：%s" % e, 400)
            if not parsed.get("records"):
                return self._send_error_json(
                    "没读到任何账目（识别到 %d 行有效数据）。请确认文件里至少有「日期」和「金额」两列，"
                    "或换一份随手记导出的 CSV/Excel 再试" % parsed["stats"]["total"], 400)
            # 给每条预览记录标上「按关键词会归到哪本账」，导入时也按这个走
            books = store.list_books().get("books") or []
            forced = clean_text(body.get("book"), BOOK_NAME_MAX)
            for rec in parsed["records"]:
                rec["book"] = forced or classify_book(
                    rec.get("category"), rec.get("remark"), books
                )
            return self._send_json({"ok": True, **parsed})

        if path == ["account", "import"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON（或文件过大）", 400)
            records = body.get("records")
            if not isinstance(records, list) or not records:
                return self._send_error_json("没有要导入的记录", 400)
            if len(records) > ACC_MAX_RECORDS:
                return self._send_error_json("一次最多导入 %d 条" % ACC_MAX_RECORDS, 400)
            dedupe = body.get("dedupe")
            dedupe = True if dedupe is None else bool(dedupe)
            counts = self.store.import_account_bulk(records, dedupe)
            try:
                for rec in records:
                    if isinstance(rec, dict):
                        self.store.ensure_category(
                            clean_text(rec.get("type"), 10) or "expense",
                            rec.get("category"),
                        )
            except Exception:
                pass
            return self._send_json({"ok": True, "total": len(records), **counts})

        if path == ["account"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            payload, error = self._validate_account(body)
            if error:
                return self._send_error_json(error, 400)
            book = self.store.save_account(**payload)
            # 手打的新分类自动存进候选项，下次直接点
            self.store.ensure_category(payload["type_"], payload["category"])
            return self._send_json({"ok": True, "book": book})

        if path == ["account", "categories"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            kind = clean_text(body.get("kind"), 10) or "expense"
            ok, info = self.store.add_category(kind, body.get("name"))
            if not ok:
                return self._send_error_json(info, 400)
            return self._send_json({"ok": True, "name": info})

        # 1.20.4 恢复「按常用（笔数）排序」：清掉手动顺序
        if path == ["account", "categories", "reset"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            kind = clean_text(body.get("kind"), 10) or "expense"
            ok, info = self.store.reset_category_order(kind)
            if not ok:
                return self._send_error_json(info, 400)
            return self._send_json({"ok": True, "data": info})

        return self._send_error_json("接口不存在", 404)

    def _validate_account(self, body):
        d = clean_text(body.get("record_date"), 10)
        if not valid_date(d):
            return None, "记账日期格式应为 YYYY-MM-DD"
        type_ = clean_text(body.get("type"), 10)
        if type_ not in VALID_TYPES:
            return None, "类型只能是 income（收入）或 expense（支出）"
        category = clean_text(body.get("category"), 40)
        if not category:
            return None, "请填写分类，例如餐饮、交通、工资"
        try:
            amount = float(body.get("amount"))
        except (TypeError, ValueError):
            return None, "金额必须是数字"
        if amount <= 0 or amount > 100000000:
            return None, "金额必须大于 0，且不超过 1 亿"
        remark = clean_text(body.get("remark"), 200)
        book = clean_text(body.get("book"), BOOK_NAME_MAX)
        return {
            "record_date": d,
            "type_": type_,
            "category": category,
            "amount": round(amount, 2),
            "remark": remark,
            "book": book,
        }, None

    # ---------------- PUT ----------------
    def _route_put_api(self, path):
        if path == ["book"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            name = clean_text(body.get("name"), BOOK_NAME_MAX)
            if not name:
                return self._send_error_json("缺少账本名称", 400)
            new_name = clean_text(body.get("new_name"), BOOK_NAME_MAX) or None
            keywords = body.get("keywords")
            keywords = None if keywords is None else str(keywords)
            ok, info = self.store.update_book(name, new_name, keywords)
            if not ok:
                return self._send_error_json(info, 400)
            return self._send_json({"ok": True, "name": info})

        if len(path) == 2 and path[0] == "anniv":
            if not self._require_auth():
                return
            rec_id = to_int(path[1], None, 1)
            if rec_id is None:
                return self._send_error_json("ID 不合法", 400)
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            name = clean_text(body.get("name"), 40)
            if not name:
                return self._send_error_json("请填姓名或纪念日名称", 400)
            d = clean_text(body.get("date"), 10)
            if not valid_date(d):
                return self._send_error_json("日期格式应为 YYYY-MM-DD", 400)
            repeat = clean_text(body.get("repeat"), 10) or "both"
            if repeat not in ("solar", "lunar", "both"):
                repeat = "both"
            remind = clean_text(body.get("remind_time"), 5) or DEFAULT_REMIND_TIME
            if not REMINDER_TIME_RE.match(remind):
                remind = DEFAULT_REMIND_TIME
            ahead_value = body.get("remind_aheads") if "remind_aheads" in body else body.get("remind_ahead")
            aheads = norm_remind_aheads(ahead_value)
            try:
                y, m, dd = [int(x) for x in d.split("-")]
            except Exception:
                return self._send_error_json("日期格式应为 YYYY-MM-DD", 400)
            lunar = solar_to_lunar(y, m, dd)
            if not lunar:
                return self._send_error_json("这个日期超出农历表范围（1900-2099）", 400)
            lunar_str = "%02d-%02d" % (lunar[1], lunar[2])
            kind = clean_text(body.get("kind"), 20) or "birthday"
            if kind not in ("birthday", "anniv", "other"):
                kind = "other"
            ok = self.store.update_anniv(
                rec_id, name, d, lunar_str, kind,
                clean_text(body.get("note"), 100), repeat, remind, aheads
            )
            if not ok:
                return self._send_error_json("这条不存在", 404)
            return self._send_json({"ok": True, "lunar": lunar_str})

        if len(path) == 2 and path[0] == "account":
            rec_id = to_int(path[1], None, 1)
            if rec_id is None:
                return self._send_error_json("记录 ID 不合法", 400)
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            payload, error = self._validate_account(body)
            if error:
                return self._send_error_json(error, 400)
            ok, book = self.store.update_account(
                rec_id,
                payload["record_date"],
                payload["type_"],
                payload["category"],
                payload["amount"],
                payload["remark"],
                payload["book"],
            )
            if not ok:
                return self._send_error_json("记录不存在", 404)
            return self._send_json({"ok": True, "book": book})

        if path == ["account", "books", "order"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            ok, info = self.store.set_book_order(body.get("names"))
            if not ok:
                return self._send_error_json(info, 400)
            return self._send_json({"ok": True, "names": info})

        if path == ["account", "categories", "order"]:
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            kind = clean_text(body.get("kind"), 10) or "expense"
            ok, info = self.store.set_category_order(kind, body.get("ids"))
            if not ok:
                return self._send_error_json(info, 400)
            return self._send_json({"ok": True, "data": info})

        if len(path) == 3 and path[:2] == ["account", "categories"]:
            cat_id = to_int(path[2], None, 1)
            if cat_id is None:
                return self._send_error_json("分类 ID 不合法", 400)
            body = self._read_json()
            if body is None:
                return self._send_error_json("请求体不是合法 JSON", 400)
            ok, info = self.store.rename_category(cat_id, body.get("name"))
            if not ok:
                return self._send_error_json(info, 400)
            return self._send_json({"ok": True, "name": info})

        return self._send_error_json("接口不存在", 404)

    # ---------------- DELETE ----------------
    def _route_delete_api(self, path):
        if path == ["book"]:
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            name = (self._q(query, "name") or "").strip()
            if not name:
                return self._send_error_json("缺少账本名称", 400)
            ok, info = self.store.delete_book(name)
            if not ok:
                return self._send_error_json(info, 400)
            return self._send_json({"ok": True, "message": info})

        if path == ["anniv"]:
            if not self._require_auth():
                return
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            rec_id = to_int(self._q(query, "id"), None, 1)
            if rec_id is None:
                return self._send_error_json("缺少 id", 400)
            ok = self.store.delete_anniv(rec_id)
            return self._send_json({"ok": True, "deleted": ok})

        if len(path) == 2 and path[0] == "diary":
            d = path[1]
            if not valid_date(d):
                return self._send_error_json("日期格式应为 YYYY-MM-DD", 400)
            ok = self.store.delete_diary(d)
            return self._send_json({"ok": True, "deleted": ok})

        if len(path) == 2 and path[0] == "account":
            rec_id = to_int(path[1], None, 1)
            if rec_id is None:
                return self._send_error_json("记录 ID 不合法", 400)
            ok = self.store.delete_account(rec_id)
            return self._send_json({"ok": True, "deleted": ok})

        if len(path) == 3 and path[:2] == ["account", "categories"]:
            cat_id = to_int(path[2], None, 1)
            if cat_id is None:
                return self._send_error_json("分类 ID 不合法", 400)
            ok, info, used = self.store.delete_category(cat_id)
            if not ok:
                return self._send_error_json(info, 404)
            return self._send_json({"ok": True, "name": info, "used": used})


        return self._send_error_json("接口不存在", 404)

    # ---------------- 静态文件 ----------------
    def _serve_static(self, rel):
        root = os.path.abspath(self.web_dir)
        rel = rel.strip("/")
        if rel in ("", "index.html"):
            rel = "index.html"

        full = os.path.abspath(os.path.join(root, rel))
        if not (full == root or full.startswith(root + os.sep)):
            return self._send_static_not_found()

        # 不允许直接读入口配置文件
        if os.path.basename(full) == "config" and os.path.dirname(full) == root:
            return self._send_static_not_found()

        if os.path.isdir(full):
            full = os.path.join(full, "index.html")

        if not os.path.isfile(full):
            # 非 API 路径统一回落到首页，方便前端做单页处理
            fallback = os.path.join(root, "index.html")
            if os.path.isfile(fallback):
                return self._send_file(fallback)
            return self._send_static_not_found()

        return self._send_file(full)

    def _send_file(self, full):
        ext = os.path.splitext(full)[1].lower()
        ctype = MIME_OVERRIDE.get(ext) or mimetypes.guess_type(full)[0] or "application/octet-stream"
        try:
            data = open(full, "rb").read()
        except OSError:
            return self._send_static_not_found()

        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        # 1.20.5：前端资源一律不落缓存。飞牛的 WebView 会长期复用旧 css/js，
        # 之前只写 no-cache（无 ETag/Last-Modified 可校验）时升级后仍跑旧代码。
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_static_not_found(self):
        body = "页面不存在".encode("utf-8")
        self.send_response(404)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass


def main():
    global DATA_DIR, ROOT_STORE, REVOKED_FILE
    parser = argparse.ArgumentParser(description="日记账本内置服务")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8650)
    parser.add_argument("--db", required=True, help="SQLite 数据库文件路径")
    parser.add_argument("--web", required=True, help="前端静态文件目录")
    args = parser.parse_args()

    if not os.path.isdir(args.web):
        sys.stdout.write("警告：静态目录不存在 %s\n" % args.web)

    DATA_DIR = os.path.dirname(os.path.abspath(args.db))
    REVOKED_FILE = os.path.join(DATA_DIR, "revoked_tokens.json")
    load_revoked_tokens()
    ROOT_STORE = Store(args.db)          # 系统库兼 1 号账号的数据库
    AppHandler.root = ROOT_STORE
    AppHandler.data_dir = DATA_DIR
    AppHandler.web_dir = args.web
    AppHandler.holiday = HolidaySync(
        os.path.join(DATA_DIR, HOLIDAY_CACHE_NAME)
    )
    snap = AppHandler.holiday.snapshot()
    sys.stdout.write(
        "节假日数据：已缓存 %d 个年份，上次同步 %s\n"
        % (len(snap.get("years") or {}),
           time.strftime("%Y-%m-%d %H:%M", time.localtime(snap["updated_at"]))
           if snap.get("updated_at") else "从未同步")
    )
    sys.stdout.flush()
    AppHandler.holiday.start_background()

    hub = PushHub(DATA_DIR)
    hub.root_store = ROOT_STORE
    hub.store_getter = user_store
    hub.engine(1, ROOT_STORE).store = ROOT_STORE
    AppHandler.hub = hub
    hub.start_background()
    if hub.shared_defaults().get("appid") and hub.shared_defaults().get("secret"):
        sys.stdout.write("写日记提醒：已配置微信参数，按各账号自己的时间推送\n")
    else:
        sys.stdout.write("写日记提醒：尚未配置 AppID / AppSecret，推送不可用\n")
    sys.stdout.flush()

    httpd = ThreadingHTTPServer((args.host, args.port), AppHandler)
    httpd.daemon_threads = True
    sys.stdout.write(
        "日记账本服务已启动：http://%s:%d   数据文件：%s\n"
        % (args.host, args.port, args.db)
    )
    sys.stdout.flush()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()








