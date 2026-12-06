/**
 * 页面级配置与公共小工具（index.html / track.html / debug.html 都会先加载它）。
 *
 * 这里只放两类东西：
 *   1. 从 URL 参数和本地存储里读出来的全局变量（HomeAssistantWebAPIUrl、GaodeMapKey、
 *      DeviceTrackerIDList、LongTimeToken 等），老代码直接引用这些名字，改名要全局搜。
 *   2. 令牌解析、顶部提示条这类被多个页面共用的小函数。
 *
 * 参数来源（都由后端 __init__.py 拼进面板 URL）：
 *   hasstoken           HA 长期访问令牌
 *   gaodekey / jscode   高德 JS API 的 key 与安全密钥
 *   devicetrackeridlist 集成配置里勾选的设备，逗号分隔
 */

HomeAssistantWebAPIUrl="./../.."

const query = new URLSearchParams(location.search)

// URLSearchParams.get() 在参数不存在时返回 null，不是空字符串；统一兜底成 ""
function getUrlParam(name) {
    var v = query.get(name);
    return v === null ? "" : v;
}

GaodeMapKey = getUrlParam('gaodekey')
GaodeMapjscode = getUrlParam('jscode')

// 独立页面（track.html / debug.html）需要自己拿到 key，这里把面板上带过来的值存一份
try {
    if (GaodeMapKey) { localStorage.setItem('map_ha_gaodekey', GaodeMapKey); }
    if (GaodeMapjscode) { localStorage.setItem('map_ha_jscode', GaodeMapjscode); }
} catch (e) { }

var hasstoken = getUrlParam('hasstoken')
LongTimeToken = hasstoken === "" ? "" : "Bearer " + hasstoken
DeviceTrackerIDList = getUrlParam('devicetrackeridlist')

// ---------------------------------------------------------------------------
// 2026 兼容：统一解析 HA 访问令牌
// 顺序：URL 里的长期令牌 → 本地/会话存储 → 同源父窗口里的 hass 对象
// 任何一步抛异常都跳过，最后返回 null 由页面给出明确提示。
// ---------------------------------------------------------------------------
function getHaAuthToken() {
    if (typeof LongTimeToken === "string") {
        var t = LongTimeToken.trim();
        if (t !== "" && t.toLowerCase() !== "bearer") {
            return t.toLowerCase().indexOf("bearer ") === 0 ? t : "Bearer " + t;
        }
    }

    var stores = [];
    try { stores.push(window.localStorage); } catch (e) { }
    try { stores.push(window.sessionStorage); } catch (e) { }

    for (var i = 0; i < stores.length; i++) {
        var s = stores[i];
        if (!s) {
            continue;
        }
        try {
            var raw = s.getItem("hassTokens") || s.getItem("tokens");
            if (raw) {
                var o = JSON.parse(raw);
                if (o && o.access_token) {
                    return (o.token_type || "Bearer") + " " + o.access_token;
                }
            }
        } catch (e) { }
        try {
            var legacy = s.getItem("authToken");
            if (legacy) {
                return "Bearer " + legacy;
            }
        } catch (e) { }
    }

    try {
        var p = window.parent;
        if (p && p !== window && p.document) {
            var ha = p.document.querySelector("home-assistant");
            if (ha && ha.hass && ha.hass.auth && ha.hass.auth.data && ha.hass.auth.data.access_token) {
                var data = ha.hass.auth.data;
                return (data.token_type || "Bearer") + " " + data.access_token;
            }
        }
    } catch (e) { }

    return null;
}

// 页面顶部提示条（index.html / card.html 里有 #authTip 容器）
function showAuthTip(html) {
    var el = document.getElementById("authTip");
    if (!el) {
        console.warn("[map_ha] " + html);
        return;
    }
    el.innerHTML = html;
    el.style.display = "block";
}

function hideAuthTip() {
    var el = document.getElementById("authTip");
    if (el) {
        el.style.display = "none";
    }
}

function authTipForStatus(status, what) {
    if (status === 401 || status === 403) {
        showAuthTip("Home Assistant 拒绝了请求（" + status + "）：地图页面没有拿到有效的访问令牌。" +
            "请在「设置 → 设备与服务 → 地图HA集成 → 配置」里填写长期访问令牌，保存后重启 HA 再刷新。");
    } else if (status === 0) {
        showAuthTip("无法连接 Home Assistant（网络错误）：请检查 HomeAssistantWebAPIUrl 或反向代理配置。");
    } else if (status >= 400) {
        showAuthTip("请求 " + what + " 失败：HTTP " + status + "。");
    }
}