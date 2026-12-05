from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
import homeassistant.helpers.config_validation as cv
import voluptuous as vol
from homeassistant.components import websocket_api, frontend
from homeassistant.components.http import StaticPathConfig

import datetime
import logging
from urllib.parse import quote

from .manifest import manifest
DOMAIN = manifest.domain
VERSION = manifest.version

CONFIG_SCHEMA = cv.deprecated(DOMAIN)

_LOGGER = logging.getLogger(__name__)

PANEL_URL_KEY = f"{DOMAIN}_js_url"

# 侧边栏默认显示名（可在集成配置里改）
DEFAULT_PANEL_NAME = "地图HA集成"

SCHEMA_WEBSOCKET = websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
    {
        "type": DOMAIN,
        vol.Optional("data"): dict,
    }
)

async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:

    hasstoken = entry.data.get('longtoken', "") or ""
    if hasstoken == "null":
        hasstoken = ""
    gaodekey = entry.data.get('gaodekey') or ""
    jscode = entry.data.get('jscode') or ""
    # 侧边栏标题可自定义；老配置没有这个字段时用默认名
    panel_name = (entry.data.get('panelname') or "").strip() or DEFAULT_PANEL_NAME
    trackerids = entry.options.get('trackerids')
    if isinstance(trackerids, list):
        devicetrackeridlist = ','.join(trackerids)
    else:
        devicetrackeridlist = ''

    await hass.http.async_register_static_paths([
        StaticPathConfig("/map_ha_www", hass.config.path("custom_components/" + DOMAIN + "/www"), False)
    ])

    # 参数统一做 URL 编码：令牌里出现特殊字符时不会再被截断
    panel_url = (
        "/map_ha_www/index.html"
        f"?hasstoken={quote(hasstoken, safe='')}"
        f"&gaodekey={quote(gaodekey, safe='')}"
        f"&jscode={quote(jscode, safe='')}"
        f"&devicetrackeridlist={quote(devicetrackeridlist, safe='')}"
        f"&v={VERSION}"
    )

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

    js_url = f'/map_ha_www/map.js?v={VERSION}'
    frontend.add_extra_js_url(hass, js_url)
    hass.data[PANEL_URL_KEY] = js_url
    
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
    frontend.async_remove_panel(hass, DOMAIN)
    # 重载集成时把上一次注册的额外 JS 移除，避免重复注册
    js_url = hass.data.pop(PANEL_URL_KEY, None)
    if js_url:
        try:
            frontend.remove_extra_js_url(hass, js_url)
        except (KeyError, ValueError):
            pass
    return True
