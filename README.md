# 拾光手账

日记与账本的双端应用：**飞牛 NAS 端（fpk 网页应用）** + **微信小程序**，数据存在自己的 NAS 上，小程序直连 NAS 读写。

当前版本 **1.20.16**。

## 组成

| 部分 | 目录 | 技术 |
|---|---|---|
| 微信小程序 | `miniprogram/` | 原生小程序（WXML / WXSS / JS） |
| 飞牛 NAS 端 | `diarybook_fpk/` | Python 标准库 HTTP 服务 + 原生 HTML/JS 单页 |
| 发布包 | `release/` | `diarybook-1.20.16.fpk`、`shiguang-shouzhang-miniprogram-1.20.16.zip` |
| 文档与脚本 | `docs/` | 版本说明、打包脚本、自测脚本 |

两端共用一个 SQLite 数据库，后端不依赖任何第三方库（全程 Python 标准库）。

## 飞牛 NAS 端

```
cd diarybook_fpk/app/server
python3 server.py --host 0.0.0.0 --port 8650 --db /path/to/data.db --web ../ui
```

- `--db` 数据库文件路径（必填，首次运行自动建表）
- `--web` 前端静态目录（必填，指向 `diarybook_fpk/app/ui`）
- 启动后浏览器打开 `http://<NAS地址>:8650/`，首次进入用 `admin` 注册或登录
- 打 fpk 安装包：`docs/build_release_12016.py` 演示了用 fnpack 产物模板重建 fpk 的流程

主要能力：日记（农历、节假日、休班）、账本（多账本、分类自定义与排序、按年汇总、CSV 导入）、纪念日、微信订阅提醒、多用户与邀请码、小程序直连的登录鉴权。

## 微信小程序

1. 微信开发者工具「导入项目」，目录选 `miniprogram/`
2. 改 `miniprogram/utils/config.js` 里的 `DEFAULT_BASE`，填自己 NAS 的 HTTPS 地址
3. 该域名需加入小程序后台「request 合法域名」白名单，证书、域名、端口必须完全一致

小程序不含数据存储，所有读写都打到 NAS 端接口；主页日历点日期进入当天弹层（日记 / 账本两个 tab），账本页可「记一笔」。

## 版本要点（最近三版）

- **1.20.16**：分类标签拖动改成「按下即拖」、手柄热区放大到 64rpx；主页当天弹层遮罩拆成独立层，弹层内部恢复上下滑动
- **1.20.15**：飞牛端触屏拖动改走 touch 通道（修 pointercancel 卡死）；账本拖动时其余行实时让位；排序图标收小
- **1.20.14**：排序标识统一为「上三角 + 横线 + 下三角」，两端用 CSS 边框绘制

完整说明见 `docs/` 下的版本说明文件。

## 说明

- 仓库版把 `miniprogram/utils/config.js` 的默认 NAS 地址替换成了占位符 `https://your-nas.example.com:5556`，本地实际使用的地址不入库。
- 导入用的账本 CSV（含真实流水与姓名）未上传。
- 历史安装包、界面截图、调试脚本未上传，只保留当前版本源码与发布包。
