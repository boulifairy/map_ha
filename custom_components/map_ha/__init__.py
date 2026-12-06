"""地图HA集成（map_ha）的后端入口。

这个文件只做三件事，前端逻辑全部在 www/ 目录里：
1. 注册侧边栏面板：一个 iframe 指向 www/index.html，并带上令牌与高德 key 参数。
2. 把 www 目录挂成可访问的静态资源路径（/map_ha/<文件名>），让面板与卡片加载到
   集成目录里的文件本体，不再依赖 config/www 下的拷贝。
3. 注册一个 websocket 命令（type=map_ha），仪表盘卡片用它拿到 hasstoken/gaodekey/jscode。

文件结构与顺序：
    常量与路径定义
    MapHaAssetsView        —— /map_ha/<文件名> 的只读文件视图
    _async_register_static —— 注册上面那个视图
    _async_sync_assets     —— 顺带同步一份到 config/www（给 /local 老路径用）
    async_setup_entry      —— 组装面板 URL、注册面板/JS/websocket
    async_unload_entry     —— 卸载时移除面板与额外注册的 JS
"""

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
import homeassistant.helpers.config_validation as cv
import voluptuous as vol
from homeassistant.components import websocket_api, frontend
from homeassistant.components.http import HomeAssistantView

import datetime
import logging
import mimetypes
import os
import shutil
from urllib.parse import quote

from .manifest import manifest
DOMAIN = manifest.domain
VERSION = manifest.version

CONFIG_SCHEMA = cv.deprecated(DOMAIN)

_LOGGER = logging.getLogger(__name__)

PANEL_URL_KEY = f"{DOMAIN}_js_url"

# 前端资源同步到 config/www/<ASSETS_NAME>，通过 Home Assistant 内置的 /local 访问
ASSETS_NAME = "map_ha"
ASSETS_URL = f"/local/{ASSETS_NAME}"

# 面板与卡片直接从集成目录读取文件，路径就是 /map_ha/<文件名>，不再经过 config/www 的拷贝，
# 避免两边文件不一致时出现「HTML 是新的、JS 还是旧的」这种部署混用问题。
# 注意：/map_ha 本身是侧边栏面板路由，所以这里用 /map_ha/{filename} 的子路径视图，
# 两者不冲突（面板只匹配精确的 /map_ha）。
ASSETS_STATIC = f"/{DOMAIN}"
ASSETS_SRC = os.path.join("custom_components", DOMAIN, "www")
ASSETS_STATIC_KEY = f"{DOMAIN}_static_ready"


class MapHaAssetsView(HomeAssistantView):
    """把集成目录里的 www 当静态目录提供。

    为什么不用 hass.http.async_register_static_paths：
        /map_ha 这个精确路径已经被侧边栏面板占用了，aiohttp 不允许同一路径再挂一个静态目录；
        所以这里用 /map_ha/{filename} 的子路径视图，两者可以共存。
    安全性：
        requires_auth=False（和 /local 一样匿名可读，令牌由 URL 参数传递），
        但做了目录穿越校验，只能读到 www 目录内的文件。
    """

    url = f"/{DOMAIN}/{{filename:.*}}"
    name = f"{DOMAIN}:assets"
    requires_auth = False

    def __init__(self, root: str) -> None:
        self._root = os.path.realpath(root)

    async def get(self, request, filename: str):
        from aiohttp import web

        # 空路径或目录路径（如 /map_ha/）都回落到 index.html
        rel = (filename or "").strip("/")
        if rel == "" or rel.endswith("/"):
            rel = (rel + "index.html").strip("/")

        target = os.path.realpath(os.path.join(self._root, rel))
        # 目录穿越保护：解析后必须仍在 www 目录内
        if not (target == self._root or target.startswith(self._root + os.sep)):
            return web.Response(status=403, text="forbidden")
        if not os.path.isfile(target):
            return web.Response(status=404, text="not found")

        # 按扩展名给 MIME；python 自带的 mimetypes 对 .js 有时给成 text/plain，这里强制纠正
        ctype, _ = mimetypes.guess_type(target)
        if target.endswith((".js", ".mjs")):
            ctype = "application/javascript"
        elif target.endswith(".css"):
            ctype = "text/css"
        elif target.endswith((".html", ".htm")):
            ctype = "text/html"

        return web.FileResponse(
            target,
            headers={
                "Content-Type": (ctype or "application/octet-stream") + (
                    "; charset=utf-8" if (ctype or "").startswith(("text/", "application/javascript")) else ""
                ),
                # 文件名带 ?v=版本号，这里就不让浏览器长期缓存，避免又出现新旧混用
                "Cache-Control": "no-cache",
            },
        )

# 侧边栏默认显示名（可在集成配置里改）
DEFAULT_PANEL_NAME = "地图"

SCHEMA_WEBSOCKET = websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
    {
        "type": DOMAIN,
        vol.Optional("data"): dict,
    }
)

async def _async_register_static(hass: HomeAssistant) -> bool:
    """把集成目录里的 www 挂到 /map_ha/<文件名>。

    注册成功返回 True；失败返回 False，调用方退回 /local 那份拷贝。
    """
    if hass.data.get(ASSETS_STATIC_KEY):
        return True

    try:
        hass.http.register_view(MapHaAssetsView(hass.config.path(ASSETS_SRC)))
    except Exception as err:  # noqa: BLE001
        _LOGGER.error("注册前端资源视图 %s 失败：%s", ASSETS_STATIC, err)
        return False

    hass.data[ASSETS_STATIC_KEY] = True
    _LOGGER.debug(
        "地图前端资源已挂到 %s/（来源 %s）", ASSETS_STATIC, hass.config.path(ASSETS_SRC)
    )
    return True


async def _async_sync_assets(hass: HomeAssistant) -> None:
    """把集成自带的 www 同步到 config/www/map_ha。

    每次加载都强制覆盖：之前用 .version 标记判断，标记和实际文件容易不一致，
    会导致 config/www/map_ha 里长期留着旧版 HTML，页面加载的仍是旧脚本。
    """

    def _sync() -> None:
        src = hass.config.path("custom_components", DOMAIN, "www")
        dst = hass.config.path("www", ASSETS_NAME)
        marker = os.path.join(dst, ".version")
        try:
            shutil.copytree(src, dst, dirs_exist_ok=True)
            with open(marker, "w", encoding="utf-8") as f:
                f.write(VERSION)
            _LOGGER.debug("地图前端资源已同步到 %s（版本 %s）", dst, VERSION)
        except OSError as err:
            _LOGGER.error("同步地图前端资源到 %s 失败：%s", dst, err)

    await hass.async_add_executor_job(_sync)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """集成加载时调用：算出面板地址，注册面板、卡片 JS 和 websocket 命令。"""

    # ---- 1. 从配置条目里取参数 ----
    # hasstoken：HA 长期令牌，前端用它直接请求 /api/states
    hasstoken = entry.data.get('longtoken', "") or ""
    if hasstoken == "null":
        # 早期版本存过字符串 "null"，这里统一当空值处理
        hasstoken = ""
    gaodekey = entry.data.get('gaodekey') or ""
    jscode = entry.data.get('jscode') or ""
    # 侧边栏标题可自定义；老配置没有这个字段时用默认名
    panel_name = (entry.data.get('panelname') or "").strip() or DEFAULT_PANEL_NAME
    # trackerids 在选项里，是用户勾选的设备列表；拼成逗号分隔串带给前端过滤
    trackerids = entry.options.get('trackerids')
    if isinstance(trackerids, list):
        devicetrackeridlist = ','.join(trackerids)
    else:
        devicetrackeridlist = ''

    # ---- 2. 决定前端资源的来源 ----
    # 优先从集成目录直接提供前端资源；失败时才退回 config/www 的拷贝
    static_ok = await _async_register_static(hass)
    base_url = ASSETS_STATIC if static_ok else ASSETS_URL
    # 仍然往 config/www 同步一份，供 /local 路径（track.html、老书签）继续可用
    await _async_sync_assets(hass)

    # ---- 3. 拼面板 URL ----
    # 参数统一做 URL 编码：令牌里出现特殊字符时不会再被截断
    panel_url = (
        f"{base_url}/index.html"
        f"?hasstoken={quote(hasstoken, safe='')}"
        f"&gaodekey={quote(gaodekey, safe='')}"
        f"&jscode={quote(jscode, safe='')}"
        f"&devicetrackeridlist={quote(devicetrackeridlist, safe='')}"
        f"&panelname={quote(panel_name, safe='')}"
        f"&v={VERSION}"
    )

    # ---- 4. 注册侧边栏面板（iframe 指向 index.html） ----
    try:
        frontend.async_register_built_in_panel(
            hass,
            component_name="iframe",
            sidebar_title=panel_name,
            sidebar_icon="mdi:map",
            frontend_url_path=DOMAIN,
            config={"url": panel_url},
            require_admin=False
        )
    except ValueError as err:
        # 面板路径已被别的集成占用时不阻断整个集成，静态资源仍可访问
        _LOGGER.error("注册侧边栏面板失败（路径 %s 被占用）：%s", DOMAIN, err)

    # ---- 5. 注册仪表盘卡片的 JS（www/map.js，自定义元素 gaode-map） ----
    # base 参数告诉前端「面板页在哪个目录」，卡片 iframe 跟着走，避免指向一个不存在的旧目录
    js_url = f'{base_url}/map.js?v={VERSION}&base={quote(base_url, safe="/")}'
    frontend.add_extra_js_url(hass, js_url)
    hass.data[PANEL_URL_KEY] = js_url

    # ---- 6. 注册 websocket 命令：卡片用它拿令牌与高德 key ----
    def receive_data(hass, connection, msg):
        data = msg['data']
        msg_type = data.get('type', '')
        if msg_type == 'gaodekey':
            connection.send_message(
                websocket_api.result_message(
                    msg["id"],
                    {
                        "hasstoken": hasstoken,
                        "gaodekey": gaodekey,
                        "jscode": jscode
                    }
                )
            )

    websocket_api.async_register_command(
            hass,
            DOMAIN,
            receive_data,
            SCHEMA_WEBSOCKET
        )

    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """集成重载/卸载时调用：移除面板，并撤掉上一步注册的额外 JS。"""
    frontend.async_remove_panel(hass, DOMAIN)
    # 重载集成时把上一次注册的额外 JS 移除，避免重复注册
    js_url = hass.data.pop(PANEL_URL_KEY, None)
    if js_url:
        try:
            frontend.remove_extra_js_url(hass, js_url)
        except (KeyError, ValueError):
            pass
    return True
