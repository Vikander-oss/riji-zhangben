"""拾光手账 1.19.9 微信订阅消息（服务端）—— 整块重写，只按官方文档来。

官方依据（《小程序订阅消息（用户通过弹窗订阅）开发指南》）：
1. 一次性订阅：用户点一次「允许」= 一次授权 = 之后可以给这个人下发 **一条**；
   同一天可以下发多条，条数取决于授权过几次。授权次数只能由用户自己点出来。
2. 下发接口：POST https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=ACCESS_TOKEN
   body 字段：touser / template_id / page / data / miniprogram_state / lang
3. data 的键必须与模板关键词完全一致；thing 类型最长 20 个字；date 类型建议 YYYY-MM-DD。
4. 40001 / 42001 = access_token 失效 → 重新获取后重发一次即可。
5. 43101 = 用户未订阅（或授权次数已用完）→ 不要再重试，让用户重新点订阅。
6. access_token 用 POST /cgi-bin/stable_token 获取（官方推荐，不会被别处调用顶掉）。

网络层回到 1.16.6（通知确实发成功过的那版）的写法：urllib.request.urlopen 直连
api.weixin.qq.com，交给标准库自己解析、自己换地址，失败重试 3 次。
不设代理、不设超时开关、不自己做 IP 探测——NAS 只有 IPv4，标准库够用。
"""
import json
import os
import re
import shutil
import socket
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

CST = timezone(timedelta(hours=8))

# ---------------- 模板与额度（模板固定：每日记录提醒 / 类目日历） ----------------
TEMPLATE_FIELDS = ("date1", "thing2")
THING_MAX = 20                  # thing 类型硬上限 20 个字符
SUB_MAX_ONCE = 30               # 一次点击最多上报几条授权（防御性上限）
QUOTA_MAX = 60                  # 本地记录的授权条数上限
DEFAULT_TIME = "10:00"
DEFAULT_PAGE = "pages/home/home"
DEFAULT_TIP = "今天还没写日记，点进来补一句"
ANNIV_PAGE = "pages/settings/anniv/anniv"
SHARED_KEYS = ("appid", "secret", "template_id", "miniprogram_state")
# 这些错误码重试没有意义：参数、权限或订阅关系的问题，再发一万次也一样。
NO_RETRY_CODES = (43101, 43107, 40037, 41030, 45168, 47003, 40003)
TIME_RE = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")

# ---------------- 网络参数（唯一一处，别处不再出现数字） ----------------
WX_HOST = "api.weixin.qq.com"
WX_TIMEOUT = 15.0               # 单次 urlopen 的超时（1.16.6 用的是 10 秒，那次是通的）
WX_TRIES = 3                    # 网络层最多试 3 次，间隔 1 秒、3 秒
SEND_GAP = 1.2                  # 同一用户连着发多条时留的间隔，避开 43108

TOKEN_CACHE = {}
TOKEN_LOCK = threading.Lock()


# ---------------- 小工具 ----------------
def _clean(value, max_len=200):
    return str(value or "").strip()[:max_len]


def _safe_int(value, default=0, min_value=None, max_value=None):
    try:
        n = int(float(value))
    except (TypeError, ValueError, OverflowError):
        return default
    if min_value is not None:
        n = max(min_value, n)
    if max_value is not None:
        n = min(max_value, n)
    return n


def _safe_float(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _safe_bool(value, default=False):
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    return str(value).strip().lower() in ("1", "true", "yes", "on")


def _safe_json(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _write_json(path, data):
    tmp = "%s.tmp" % path
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass
    os.replace(tmp, path)


# ---------------- 微信接口错误 ----------------
class WxError(Exception):
    """微信明确返回了 errcode（参数、权限、订阅关系），不是网络问题。"""

    def __init__(self, code, msg):
        self.code = int(code or 0)
        self.msg = msg or ""
        super(WxError, self).__init__(self.text())

    def text(self):
        return explain_code(self.code, self.msg)


class WxNetError(Exception):
    """到微信服务器这一层失败：DNS、TCP、TLS、读超时。"""


ERROR_HINTS = {
    40001: "access_token 无效（40001）。已自动刷新，若反复出现请检查 AppSecret 是否被重置",
    40003: "openid 不对（40003 invalid openid），重新在小程序里点一次订阅",
    40013: "AppID 不对（40013 invalid appid），检查是否复制完整、有没有多余空格",
    40037: "模板 ID 不对（40037 invalid template_id），到公众平台重新复制「每日记录提醒」的 ID",
    40125: "AppSecret 不对（40125 invalid appsecret），重新复制或重置 Secret",
    40164: "调用 IP 不在白名单（40164），到公众平台把这个 NAS 的公网出口 IP 加进 IP 白名单",
    41030: "page 指向的页面不存在（41030），检查 page 是否在 app.json 里",
    42001: "access_token 已过期（42001），已自动刷新",
    43101: "用户未订阅或授权次数已用完（43101），需要用户自己再点一次订阅",
    43107: "该模板已被封禁（43107）",
    43108: "同一用户并发下发（43108），稍后重试",
    45009: "接口调用频率超限（45009），等一会儿再试",
    47003: "模板参数不符（47003），检查 date1 / thing2 的取值格式",
}


def explain_code(code, msg=""):
    code = int(code or 0)
    hint = ERROR_HINTS.get(code)
    raw = _clean(msg, 120)
    if hint:
        return "%s（微信原始信息：%s）" % (hint, raw) if raw else hint
    if code:
        return "微信返回 %s %s" % (code, raw)
    return raw or "未知错误"


# ---------------- 网络层：和 1.16.6 一样用标准库直连 ----------------
# 1.16.6（通知确实发成功过的那版）用的就是 urllib.request.urlopen(url, timeout=10)：
# 由标准库自己 DNS、自己挑地址、自己在多个 IPv4 之间换。后来的版本为了“优化”改成
# 自己建 socket、强制单 IP、加地址预算与探测，反而在链路抖动时更容易判死。这里退回那条路。
def _net_text(exc):
    """把底层异常翻成一句能看懂的话，带上 errno/超时，方便判断是 DNS 还是被丢包。"""
    reason = getattr(exc, "reason", exc)
    if isinstance(reason, socket.timeout) or isinstance(exc, socket.timeout):
        return "连不上 %s:443（每次 %.0f 秒超时，共试 %d 次）" % (WX_HOST, WX_TIMEOUT, WX_TRIES)
    if isinstance(reason, socket.gaierror):
        return "DNS 解析 %s 失败（%s）" % (WX_HOST, reason)
    if isinstance(reason, ConnectionResetError):
        return "连接被对端重置（%s，共试 %d 次）" % (reason.__class__.__name__, WX_TRIES)
    if isinstance(reason, OSError) and getattr(reason, "errno", None) is not None:
        return "连不上 %s:443（%s，errno=%s，共试 %d 次）" % (
            WX_HOST, reason.strerror or reason, reason.errno, WX_TRIES)
    return "连不上 %s:443（%s，共试 %d 次）" % (WX_HOST, reason, WX_TRIES)


def _https_json(host, path, payload=None):
    """对 api.weixin.qq.com 发一次 HTTPS 请求，返回解析后的 JSON。网络失败抛 WxNetError。"""
    url = "https://%s%s" % (host, path)
    headers = {"Accept": "application/json", "User-Agent": "shiguang-shouzhang/1.20.0"}
    body = None
    if payload is not None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    last = None
    for attempt in range(WX_TRIES):
        req = urllib.request.Request(url, data=body, headers=headers,
                                     method="POST" if body is not None else "GET")
        try:
            with urllib.request.urlopen(req, timeout=WX_TIMEOUT) as resp:
                raw = resp.read(65536)
        except Exception as exc:
            last = exc
            if attempt < WX_TRIES - 1:
                time.sleep(1.0 if attempt == 0 else 3.0)
                continue
            raise WxNetError(_net_text(exc))
        if not raw:
            raise WxNetError("微信返回了空响应")
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            raise WxNetError("微信返回的不是 JSON（前 80 字节：%s）" % raw[:80])
        if not isinstance(data, dict):
            raise WxNetError("微信返回格式不对")
        return data
    raise WxNetError(_net_text(last))


def _q(value):
    return urllib.parse.quote(_clean(value, 400), safe="")


# ---------------- 账号数据 ----------------
def _normal_user(raw):
    raw = raw if isinstance(raw, dict) else {}
    sent = raw.get("anniv_sent")
    if not isinstance(sent, dict):
        sent = {}
    else:
        sent = {str(k): _clean(v, 10) for k, v in sent.items()}
    return {
        "enabled": _safe_bool(raw.get("enabled"), False),
        "time": raw.get("time") if TIME_RE.match(str(raw.get("time") or "")) else DEFAULT_TIME,
        "quota": _safe_int(raw.get("quota"), 0, 0, 3650),
        "openid": _clean(raw.get("openid"), 64),
        "last_sent_date": _clean(raw.get("last_sent_date"), 10),
        "last_error": _clean(raw.get("last_error"), 300),
        "anniv_sent": sent,
        "retry_at": _safe_float(raw.get("retry_at"), 0),
        "fail_date": _clean(raw.get("fail_date"), 10),
        "fail_count": _safe_int(raw.get("fail_count"), 0, 0, 1000000),
        "last_ok_at": _safe_int(raw.get("last_ok_at"), 0, 0),
        "need_resub": _safe_bool(raw.get("need_resub"), False),
    }


class PushHub:
    """全站共享的微信参数 + 每个账号自己的开关/额度/openid，外加一分钟一次的推送循环。"""

    def __init__(self, data_dir):
        self.data_dir = os.path.abspath(data_dir)
        self.config_path = os.path.join(self.data_dir, "push_config.json")
        self.users_dir = os.path.join(self.data_dir, "push_users")
        os.makedirs(self.users_dir, exist_ok=True)
        try:
            os.chmod(self.users_dir, 0o700)
        except Exception:
            pass
        self.lock = threading.RLock()
        self.engines = {}
        self.root_store = None
        self.store_getter = None
        self.thread = None
        self.config = self._migrate_and_load()
        self._harden_legacy()
        self._archive_legacy()

    # ---- 迁移：旧 reminders.json / reminders/u*.json 一次性并入 ----
    def _archive_legacy(self):
        old_dir = os.path.join(self.data_dir, "reminders")
        sources = []
        if os.path.isfile(os.path.join(self.data_dir, "reminders.json")):
            sources.append(os.path.join(self.data_dir, "reminders.json"))
        if os.path.isdir(old_dir):
            for name in os.listdir(old_dir):
                if name.endswith(".json") and re.match(r"u\d+\.json$", name):
                    if not os.path.isfile(os.path.join(self.users_dir, name)):
                        return  # 还有没搬完的，整体不搬，避免丢可回滚数据
            sources.append(old_dir)
        if not sources:
            return
        backup = os.path.join(self.data_dir, "legacy_backup")
        if os.path.exists(backup):
            backup = "%s-%s" % (backup, time.strftime("%Y%m%d%H%M%S"))
        try:
            os.makedirs(backup, exist_ok=True)
            try:
                os.chmod(backup, 0o700)
            except Exception:
                pass
            for src in sources:
                dst = os.path.join(backup, os.path.basename(src))
                shutil.move(src, dst)
                if os.path.isfile(dst):
                    try:
                        os.chmod(dst, 0o600)
                    except Exception:
                        pass
        except Exception:
            pass

    def _harden_legacy(self):
        paths = [os.path.join(self.data_dir, "reminders.json")]
        old_dir = os.path.join(self.data_dir, "reminders")
        if os.path.isdir(old_dir):
            paths.extend(os.path.join(old_dir, n) for n in os.listdir(old_dir) if n.endswith(".json"))
        for path in paths:
            if not os.path.isfile(path):
                continue
            try:
                os.chmod(path, 0o600)
            except Exception:
                pass

    def _migrate_and_load(self):
        cfg = _safe_json(self.config_path)
        if not cfg:
            legacy = _safe_json(os.path.join(self.data_dir, "reminders.json"))
            for key in SHARED_KEYS + ("template_keys",):
                if legacy.get(key):
                    cfg[key] = legacy[key]
            if not cfg:
                folder = os.path.join(self.data_dir, "reminders")
                for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
                    if not name.endswith(".json"):
                        continue
                    raw = _safe_json(os.path.join(folder, name))
                    for key in SHARED_KEYS + ("template_keys",):
                        if not cfg.get(key) and raw.get(key):
                            cfg[key] = raw[key]
        cfg.setdefault("appid", "")
        cfg.setdefault("secret", "")
        cfg.setdefault("template_id", "")
        cfg.setdefault("miniprogram_state", "formal")
        cfg.setdefault("template_keys", [])
        if cfg.get("miniprogram_state") not in ("formal", "trial", "developer"):
            cfg["miniprogram_state"] = "formal"
        if not isinstance(cfg.get("template_keys"), list):
            cfg["template_keys"] = []
        cfg["appid"] = _clean(cfg.get("appid"), 300)
        cfg["secret"] = _clean(cfg.get("secret"), 300)
        cfg["template_id"] = _clean(cfg.get("template_id"), 300)
        # 1.19.4 起不支持出网代理与超时设置，历史残留键直接丢掉
        for gone in ("proxy", "timeout"):
            cfg.pop(gone, None)
        if not os.path.exists(self.config_path):
            _write_json(self.config_path, cfg)
        old_dir = os.path.join(self.data_dir, "reminders")
        if os.path.isdir(old_dir):
            for name in os.listdir(old_dir):
                if not re.match(r"u\d+\.json$", name):
                    continue
                dst = os.path.join(self.users_dir, name)
                if not os.path.exists(dst):
                    raw = _safe_json(os.path.join(old_dir, name))
                    if raw:
                        _write_json(dst, _normal_user(raw))
        if not os.path.exists(os.path.join(self.users_dir, "u1.json")):
            legacy = _safe_json(os.path.join(self.data_dir, "reminders.json"))
            if legacy:
                _write_json(os.path.join(self.users_dir, "u1.json"), _normal_user(legacy))
        return cfg

    # ---- 共享配置 ----
    def shared_defaults(self):
        with self.lock:
            return {k: self.config.get(k) for k in SHARED_KEYS if self.config.get(k)}

    def snapshot_config(self):
        with self.lock:
            return {
                "appid": self.config.get("appid") or "",
                "template_id": self.config.get("template_id") or "",
                "miniprogram_state": self.config.get("miniprogram_state") or "formal",
                "wx_configured": bool(self.config.get("appid") and self.config.get("secret")),
                "has_secret": bool(self.config.get("secret")),
            }

    def update_shared(self, body):
        changed = False
        with self.lock:
            for key in SHARED_KEYS:
                if key not in body:
                    continue
                val = _clean(body.get(key), 300)
                if key == "miniprogram_state" and val not in ("formal", "trial", "developer"):
                    continue
                if key == "template_id" and val != (self.config.get("template_id") or ""):
                    self.config["template_keys"] = []
                self.config[key] = val
                changed = True
            if changed:
                if any(k in body for k in ("appid", "secret")):
                    with TOKEN_LOCK:
                        TOKEN_CACHE.clear()
                _write_json(self.config_path, self.config)
        return self.snapshot_config()

    # ---- 微信接口 ----
    def _require_credentials(self):
        appid = self.config.get("appid") or ""
        secret = self.config.get("secret") or ""
        if not appid or not secret:
            raise WxError(0, "这台 NAS 还没配置小程序 AppID / AppSecret")
        return appid, secret

    def _api(self, path, payload=None):
        """所有请求的唯一出口：网络失败一律抛 WxNetError，微信报错交给上层判 errcode。"""
        return _https_json(WX_HOST, path, payload)

    def access_token(self, force=False):
        """POST /cgi-bin/stable_token——官方推荐的取法，不会被别处刷新顶掉。"""
        appid, secret = self._require_credentials()
        key = (appid, secret)
        now = time.time()
        with TOKEN_LOCK:
            hit = TOKEN_CACHE.get(key)
            if hit and not force and hit[1] > now:
                return hit[0]
        raw = self._api("/cgi-bin/stable_token", {
            "grant_type": "client_credential",
            "appid": appid,
            "secret": secret,
            "force_refresh": bool(force),
        })
        token = raw.get("access_token")
        if not token:
            raise WxError(raw.get("errcode") or 0, raw.get("errmsg") or "没取到 access_token")
        expires = _safe_int(raw.get("expires_in"), 7200, 60)
        with TOKEN_LOCK:
            TOKEN_CACHE[key] = (token, time.time() + max(60, expires - 300))
        return token

    def code2openid(self, code):
        appid, secret = self._require_credentials()
        if not code:
            raise WxError(0, "缺少微信登录 code")
        raw = self._api(
            "/sns/jscode2session?appid=%s&secret=%s&js_code=%s&grant_type=authorization_code"
            % (_q(appid), _q(secret), _q(code))
        )
        openid = raw.get("openid")
        if not openid:
            raise WxError(raw.get("errcode") or 0, raw.get("errmsg") or "换取 openid 失败")
        return openid

    def template_keys(self, tid, force=False):
        """读模板真实字段，避免把 date1/thing2 发错撞 47003。"""
        with self.lock:
            if not force and self.config.get("template_id") == tid and self.config.get("template_keys"):
                return list(self.config["template_keys"])
        token = self.access_token(force)
        raw = self._api("/wxaapi/newtmpl/gettemplate?access_token=%s" % _q(token))
        if raw.get("errcode"):
            raise WxError(raw.get("errcode"), raw.get("errmsg") or "")
        for item in raw.get("data") or []:
            if item.get("priTmplId") != tid:
                continue
            keys = re.findall(r"\{\{([A-Za-z_0-9]+)\.DATA\}\}", item.get("content") or "")
            if not keys:
                raise WxError(0, "模板内容里读不到字段")
            with self.lock:
                self.config["template_keys"] = keys
                _write_json(self.config_path, self.config)
            return keys
        raise WxError(40037, "这个模板 ID 不在当前 AppID 的模板列表里")

    # ---- 账号引擎 ----
    def engine(self, uid, store=None):
        uid = int(uid or 1)
        with self.lock:
            eng = self.engines.get(uid)
            if eng is None:
                eng = PushEngine(self, uid, os.path.join(self.users_dir, "u%d.json" % uid))
                self.engines[uid] = eng
            if store is not None:
                eng.store = store
            return eng

    def tick_all(self):
        if self.root_store is None:
            return
        try:
            users = self.root_store.list_users(only_enabled=True)
        except Exception:
            users = []
        for user in users:
            uid = int(user.get("id") or 0)
            if uid <= 0:
                continue
            store = None
            if self.store_getter is not None:
                try:
                    store = self.store_getter(user)
                except Exception:
                    store = None
            try:
                self.engine(uid, store).tick()
            except Exception as exc:
                sys.stdout.write("推送账号 %s 出错：%s\n" % (uid, exc))
                sys.stdout.flush()

    def start_background(self):
        if self.thread is not None:
            return

        def loop():
            while True:
                try:
                    self.tick_all()
                except Exception as exc:
                    sys.stdout.write("推送循环出错：%s\n" % exc)
                    sys.stdout.flush()
                time.sleep(60)

        self.thread = threading.Thread(target=loop, name="push-hub")
        self.thread.daemon = True
        self.thread.start()


class PushEngine:
    """一个账号的提醒：开关、时间、条数（授权次数）、openid、上次结果。"""

    def __init__(self, hub, uid, path):
        self.hub = hub
        self.uid = uid
        self.path = path
        self.lock = threading.RLock()
        self.store = None
        self.state = _normal_user(_safe_json(path))
        if not os.path.exists(path):
            self._save()

    def _save(self):
        _write_json(self.path, self.state)

    def _cfg(self, key):
        return self.hub.config.get(key)

    # ---- 对外快照 ----
    def snapshot(self):
        with self.lock:
            data = dict(self.state)
        data.update(self.hub.snapshot_config())
        data["openid_set"] = bool(data.get("openid"))
        data.pop("openid", None)
        data["time"] = data.get("time") or DEFAULT_TIME
        data["enabled"] = bool(data.get("enabled"))
        data["quota"] = int(data.get("quota") or 0)
        data["need_resub"] = bool(data.get("need_resub"))
        data["last_ok_at"] = int(data.get("last_ok_at") or 0)
        data["need_today"] = self.need_today()
        data["template_fields"] = list(TEMPLATE_FIELDS)
        return data

    def need_today(self):
        """今天一共要发几条：1 条日历提醒 + 今天到点的生日/纪念日。"""
        n = 1
        if self.store is not None:
            try:
                n += len(self.store.anniv_today() or [])
            except Exception:
                pass
        return n

    def update_own(self, body):
        with self.lock:
            if "enabled" in body:
                self.state["enabled"] = bool(body.get("enabled"))
            if "time" in body:
                val = _clean(body.get("time"), 5)
                if TIME_RE.match(val):
                    self.state["time"] = val
            if body.get("clear"):
                self.state["quota"] = 0
                self.state["openid"] = ""
                self.state["last_sent_date"] = ""
                self.state["last_error"] = ""
                self.state["anniv_sent"] = {}
                self.state["retry_at"] = 0
                self.state["fail_count"] = 0
                self.state["fail_date"] = ""
                self.state["need_resub"] = False
                self.state["last_ok_at"] = 0
            self._save()
        return self.snapshot()

    def subscribe(self, count=1):
        """用户在小程序里点了一次订阅，就 +1 条（一次授权只能发一条）。
        count 由前端上报：点了 1 次传 1，绝不默认补满。"""
        n = _safe_int(count, 0)
        if n < 1 or n > SUB_MAX_ONCE:
            raise ValueError("一次上报的授权条数必须是 1-%d" % SUB_MAX_ONCE)
        with self.lock:
            cur = int(self.state.get("quota") or 0)
            self.state["quota"] = min(QUOTA_MAX, cur + n)
            self.state["enabled"] = True
            self.state["need_resub"] = False
            self._save()
        return self.snapshot()

    def bind_openid(self, code):
        """openid 终身不变，与订阅次数无关：只负责“认人”，不负责加条数。"""
        openid = self.hub.code2openid(code)
        with self.lock:
            self.state["openid"] = openid
            self._save()
        return self.snapshot()

    def clear(self):
        return self.update_own({"clear": True})

    # ---- 自检：只报事实，一个结论 ----
    def diagnose(self):
        steps = []

        def add(name, ok, detail):
            steps.append({"name": name, "ok": bool(ok), "detail": detail})

        appid = self._cfg("appid") or ""
        secret = self._cfg("secret") or ""
        tid = self._cfg("template_id") or ""
        if appid and secret and tid:
            add("① 微信参数", True,
                "AppID %s…%s，Secret 已保存，模板 %s…%s"
                % (appid[:6], appid[-4:], tid[:6], tid[-4:]))
        else:
            lack = [n for n, v in (("AppID", appid), ("AppSecret", secret), ("模板 ID", tid)) if not v]
            add("① 微信参数", False, "缺 " + "、".join(lack) + "，到「编辑参数」补齐再自检")

        token_ok = False
        if appid and secret:
            started = time.time()
            try:
                self.hub.access_token(True)
                token_ok = True
                add("② 出网 / 取 access_token", True,
                    "成功，用时 %.1f 秒（POST /cgi-bin/stable_token，IPv4 直连）"
                    % (time.time() - started))
            except WxNetError as exc:
                add("② 出网 / 取 access_token", False,
                    "%s。这一步只测网络：连不上就是 NAS 出不了网，和参数、模板无关。" % exc)
            except WxError as exc:
                add("② 出网 / 取 access_token", False,
                    "网络是通的，微信拒绝了这次调用：%s。按提示改参数即可。" % exc)
            except Exception as exc:
                add("② 出网 / 取 access_token", False, "失败：%s" % exc)
        else:
            add("② 出网 / 取 access_token", False, "参数不全，跳过")

        if token_ok and tid:
            try:
                keys = self.hub.template_keys(tid, True)
                if set(TEMPLATE_FIELDS).issubset(set(keys)):
                    add("③ 模板字段", True, "模板存在，字段 %s，和 date1/thing2 对得上" % "/".join(keys))
                else:
                    add("③ 模板字段", False,
                        "这个模板的字段是 %s，不是 date1/thing2，发出去会报 47003，请重新选「每日记录提醒」"
                        % "/".join(keys))
            except WxError as exc:
                add("③ 模板字段", False, "%s" % exc)
            except WxNetError as exc:
                add("③ 模板字段", False, "网络又断了：%s" % exc)
        elif not tid:
            add("③ 模板字段", False, "还没填模板 ID，到「编辑参数」里选「每日记录提醒」")
        else:
            add("③ 模板字段", False, "上一步（② 出网）没过，读模板也要调微信接口，先修 ②")

        openid = self.state.get("openid") or ""
        add("④ 微信 openid", bool(openid),
            ("已绑定 %s…%s" % (openid[:6], openid[-4:])) if openid else
            "还没绑定：在提醒页点一次「订阅提醒（+1 条）」，它会顺手绑上（绑 openid 不消耗条数）")

        quota = int(self.state.get("quota") or 0)
        enabled = bool(self.state.get("enabled"))
        when = self.state.get("time") or DEFAULT_TIME
        need = self.need_today()
        if not enabled:
            add("⑤ 开关 / 条数", False,
                "「每天提醒」开关是关的，到点不发（时间 %s，剩 %d 条）。先把开关打开。" % (when, quota))
        elif quota <= 0:
            add("⑤ 开关 / 条数", False,
                "开关开着（%s），但可发条数是 0，一条也发不出去，点「订阅提醒（+1 条）」补" % when)
        else:
            add("⑤ 开关 / 条数", True,
                "开关开着（%s），可发 %d 条，今天需要 %d 条（1 条日历 + %d 条生日/纪念日）"
                % (when, quota, need, max(0, need - 1)))

        last_ok = int(self.state.get("last_ok_at") or 0)
        last_txt = time.strftime("%Y-%m-%d %H:%M", time.localtime(last_ok)) if last_ok else "从未成功发送过"
        err = self.state.get("last_error") or ""
        if bool(self.state.get("need_resub")):
            add("⑥ 最近一次结果", False, "订阅关系已失效（43101），要重新订阅。上次成功：%s" % last_txt)
        elif err:
            add("⑥ 最近一次结果", False, "上次失败：%s" % err)
        elif not last_ok:
            add("⑥ 最近一次结果", False, "还没有成功发送过任何一条，也没有失败记录：到点后回来看这一步")
        else:
            add("⑥ 最近一次结果", True, "上次成功：%s" % last_txt)

        bad = [s for s in steps if not s["ok"]]
        if not bad:
            summary = "六步全过：参数、出网、模板、openid、条数都正常。如果还是没收到，只剩两种可能——微信里把这个小程序的「接收通知」关了，或者到点时手机不在服务区被微信丢弃。先点「发送测试」看结果。"
        else:
            summary = "卡在第 %s 步：%s" % (bad[0]["name"][0], bad[0]["detail"])
        return {"ok": not bad, "summary": summary, "steps": steps}

    # ---- 组装消息 ----
    def _tip(self, fallback=DEFAULT_TIP):
        return _clean(fallback or DEFAULT_TIP, THING_MAX)

    def _build_data(self, tip):
        """模板只有 date1 / thing2。thing 硬上限 20 字，超了截 19 字 + …，不让微信报 47003。"""
        text = re.sub(r"[\r\n\t]+", " ", _clean(tip, 200)).strip()
        if len(text) > THING_MAX:
            text = text[: THING_MAX - 1] + "…"
        if not text:
            raise WxError(47003, "提醒文案为空")
        return {"date1": datetime.now(CST).strftime("%Y-%m-%d"), "thing2": text}

    def _page(self, kind):
        if kind == "anniv":
            return ANNIV_PAGE
        return "%s?d=%s" % (DEFAULT_PAGE, datetime.now(CST).strftime("%Y-%m-%d"))

    def _check_template(self, tid):
        try:
            keys = self.hub.template_keys(tid)
        except (WxNetError, WxError):
            return  # 网络问题不在这里拦，交给发送时的真实错误码
        if keys and not set(TEMPLATE_FIELDS).issubset(set(keys)):
            raise WxError(47003, "模板字段是 %s，不是 %s" % ("/".join(keys), "/".join(TEMPLATE_FIELDS)))

    # ---- 发送：返回 (ok, 错误文案, 错误码) ----
    def push(self, tip=None, kind="daily", openid=None):
        openid = openid or self.state.get("openid")
        tid = self._cfg("template_id")
        if not openid:
            return False, "还没有 openid：先在小程序里点一次「订阅提醒（+1 条）」", 40003
        if not tid:
            return False, "还没填订阅消息模板 ID", 40037
        try:
            data = self._build_data(tip or self._tip())
            self._check_template(tid)
        except WxError as exc:
            return False, exc.text(), exc.code
        payload = {
            "touser": openid,
            "template_id": tid,
            "page": self._page(kind),
            "lang": "zh_CN",
            "miniprogram_state": self._cfg("miniprogram_state") or "formal",
            "data": {k: {"value": v} for k, v in data.items()},
        }
        try:
            token = self.hub.access_token()
        except WxNetError as exc:
            return False, "网络失败：%s" % exc, -1
        except WxError as exc:
            return False, exc.text(), exc.code
        for attempt in (0, 1):
            try:
                raw = self.hub._api(
                    "/cgi-bin/message/subscribe/send?access_token=%s" % _q(token), payload
                )
            except WxNetError as exc:
                if attempt == 0:
                    time.sleep(0.5)
                    continue
                return False, "网络失败：%s" % exc, -1
            code = _safe_int(raw.get("errcode"), 0)
            if code == 0:
                return True, "", 0
            if code in (40001, 40014, 42001) and attempt == 0:
                try:
                    token = self.hub.access_token(force=True)
                except (WxNetError, WxError) as exc:
                    return False, str(exc), code
                continue
            return False, explain_code(code, raw.get("errmsg") or ""), code
        return False, "发送失败", -1

    def _record_failure(self, err, today, code=0):
        code = _safe_int(code, 0)
        with self.lock:
            if self.state.get("fail_date") != today:
                self.state["fail_date"] = today
                self.state["fail_count"] = 0
            self.state["fail_count"] = int(self.state.get("fail_count") or 0) + 1
            self.state["last_error"] = _clean(err or "推送失败", 300)
            if code == 43101:
                # 用户拒收或授权次数用完：清零并让页面提示重新订阅，绝不重试
                self.state["quota"] = 0
                self.state["need_resub"] = True
                self.state["retry_at"] = 0
            elif code in NO_RETRY_CODES:
                self.state["retry_at"] = time.time() + 86400
            elif code == -1:
                # 网络失败：不是“今天就这样了”，只要今天还没过完就每 10 分钟补一次
                now = datetime.now(CST)
                if now.hour < 23 or (now.hour == 23 and now.minute < 45):
                    self.state["retry_at"] = time.time() + 600
                else:
                    self.state["retry_at"] = time.time() + 86400
            else:
                self.state["retry_at"] = time.time() + 3600
            self._save()

    def _mark_sent(self, extra=None):
        with self.lock:
            self.state["quota"] = max(0, int(self.state.get("quota") or 0) - 1)
            self.state["last_error"] = ""
            self.state["last_ok_at"] = int(time.time())
            self.state["retry_at"] = 0
            self.state["fail_date"] = ""
            self.state["fail_count"] = 0
            if extra:
                self.state.update(extra)
            self._save()

    def tick(self):
        """每分钟跑一次。条数单位是「条」：同一天可以发多条，谁到点发谁。"""
        now = datetime.now(CST)
        today, hm = now.strftime("%Y-%m-%d"), now.strftime("%H:%M")
        with self.lock:
            st = dict(self.state)
        if not st.get("enabled"):
            return None
        if time.time() < float(st.get("retry_at") or 0):
            return None
        did = False
        due = []
        if self.store is not None:
            try:
                due = self.store.anniv_today() or []
            except Exception:
                due = []

        # ① 生日 / 纪念日：谁到点发谁，各占 1 条
        for item in sorted(due, key=lambda x: str(x.get("remindTime") or "00:00")):
            with self.lock:
                quota = int(self.state.get("quota") or 0)
                sent_map = dict(self.state.get("anniv_sent") or {})
            if quota <= 0:
                break
            rid = str(item.get("id"))
            sent_key = "%s#%s#%s#%s" % (today, rid, item.get("match") or "", item.get("calendar") or "")
            if sent_map.get(sent_key) == today or sent_map.get(rid) == today:
                continue
            if hm < str(item.get("remindTime") or "00:00"):
                continue
            ok, err, code = self.push(item.get("tip") or "今天有日子", "anniv")
            if ok:
                with self.lock:
                    self.state.setdefault("anniv_sent", {})[sent_key] = today
                self._mark_sent()
                did = True
                time.sleep(SEND_GAP)
            else:
                self._record_failure(err, today, code)
                if _safe_int(code, 0) in NO_RETRY_CODES:
                    return did

        # ② 日历提醒：一天一条，独立判断
        with self.lock:
            st = dict(self.state)
        if (
            st.get("last_sent_date") != today
            and int(st.get("quota") or 0) > 0
            and hm >= str(st.get("time") or DEFAULT_TIME)
        ):
            ok, err, code = self.push(self._tip(), "daily")
            if ok:
                self._mark_sent({"last_sent_date": today})
                did = True
            else:
                self._record_failure(err, today, code)

        # ③ 条数用完时别装没事：写清楚今天还差什么
        with self.lock:
            st = dict(self.state)
            if int(st.get("quota") or 0) <= 0 and st.get("last_sent_date") != today:
                msg = _clean(
                    "可发条数已用完，今天的日历提醒没发出去。点「订阅提醒（+1 条）」补几条即可。",
                    300,
                )
                if self.state.get("last_error") != msg:
                    self.state["last_error"] = msg
                    self._save()
        return did
