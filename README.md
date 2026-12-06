# 地图HA集成 (map_ha)

基于高德地图的 Home Assistant 中文地图面板与卡片，支持设备定位、区域圈、回家路线与历史轨迹回放。

- 中文名称：**地图HA集成**
- 英文名称：**map_ha**
- 集成域名：`map_ha`
- 仓库：`map_ha`
- 版本：1.0.15（语义化版本，1.0.x 递增）

> 与官方 `map` 集成（OSM 底图）互不冲突，可同时安装。侧边栏默认显示「地图」，在集成配置里可以改成任意名字（默认值见 `DEFAULT_PANEL_NAME`）。

## 命名说明

| 用途 | 取值 | 能不能改 |
|---|---|---|
| 侧边栏显示名 | 默认「地图」 | 可以，集成 → 配置 → 侧边栏名称 |
| 集成列表名称 | 地图HA集成 | 固定（manifest） |
| 英文名 | map_ha | 固定 |
| 域名 / 目录 | `map_ha` | 固定，HA 要求小写字母数字下划线 |
| 面板路径 | `/map_ha` | 固定，由域名决定 |
| 前端资源 | `/map_ha/` | 直接从集成目录 `custom_components/map_ha/www` 读取，不再依赖 `config/www` 的拷贝 |

侧边栏标题是纯文本，技术上可以带下划线，但会原样显示成 `map_ha` 这种样子，所以默认用中文名。

本项目修改自 [cxlwill/ha-inkwavemap](https://github.com/cxlwill/ha-inkwavemap)（墨澜地图），并参考 [dscao/gaode_maps](https://github.com/dscao/gaode_maps) 的增强版本；代码与文档在此基础上做了 2026 版兼容修复与重命名。

## 功能

1. 侧边栏整页面板 + 仪表盘自定义卡片两种入口（同一个页面，卡片通过 `devicetrackeridlist` 过滤到单台设备）
2. 高德底图、卫星图层、实时路况、比例尺
3. `device_tracker` 点位聚合、区域圈与标签、在家成员
4. 回家路线与预计时间（驾车 / 骑行 / 步行）
5. 历史轨迹查询与动画回放，支持显示上报时间
6. 随系统主题自动切换深色 / 浅色
7. 点击设备图标快速打开实体详情

## 安装

### 方式一：HACS

HACS → 集成 → 右上角「自定义存储库」，填入：

```
https://github.com/boulifairy/map_ha
```

类型选「集成」，下载后重启 Home Assistant。

### 方式二：手动

把 `custom_components/map_ha` 整个目录复制到 `/config/custom_components/map_ha`，重启 HA。

## 配置

设置 → 设备与服务 → 添加集成 → 搜索「地图HA集成」。

| 字段 | 说明 |
|---|---|
| 侧边栏名称 | 默认「地图」，可改成任意名字，改完重载集成即生效（面板卡片标题会跟着变） |
| 高德地图 Web 端 key | 高德开放平台创建，服务平台必须选 **Web端(JS API)** |
| 安全密钥 jscode | 2021-12 之后申请的 key 必须填，否则地图白屏 |
| ha 的长期访问令牌 | **建议填**。头像 → 安全 → 长期访问令牌 |
| 追踪设备 | 不选表示显示所有带坐标的 `device_tracker` |

API 申请：https://console.amap.com/dev/key/app

修改「追踪设备」后需要重载集成（或重启）才会生效；修改令牌后同样需要重启，因为令牌会拼进面板 URL。

## 2026 兼容修复

原版在 HA 2025.12 / 2026.x 上会出现「底图正常但没有设备和轨迹」，原因是几个静默失败：

1. `config.js` 用 `query.get('hasstoken','')` 取值，但 `URLSearchParams.get()` 参数缺失时返回 `null`，`if (hasstoken=='')` 判断失效，令牌被拼成 `Bearer null`，所有 `/api/states` 请求 401。
2. 三个 AJAX 都没有 `error` 回调，401 和网络错误完全不提示。
3. 旧卡片页 `card.js` 的 `query.get('idlist','')` 同样返回 `null`，`IDLists.replaceAll()` 直接抛异常（该页已删除）。
4. 设备筛选用 `idlist != "" && idlist.indexOf(...)` 做数组与字符串混判，配置为空时容易把所有设备过滤掉。
5. `index.html` 里 `src="xx.js?"+Math.random()` 引号提前闭合，缓存参数从未生效。

前端资源直接从集成目录提供，地址是 `/map_ha/<文件名>`（面板入口仍是 `/map_ha`）；`/local/map_ha/` 仍会同步一份供 track.html 与老书签使用。

依赖：除 jQuery 1.12.4（`js/jquery-1.12.4.min.js`，面板 DOM 操作使用）外，不依赖任何第三方 UI 库；easyui、layui、laydate 已全部移除。

本版处理：令牌多级回退（URL → localStorage/sessionStorage → 同源父窗口 hass）、全部请求补错误提示、主题异常不阻断设备加载、筛选逻辑修正、统一 `?v=版本号` 缓存参数、URL 参数 quote 编码、卸载时移除额外注册的 JS。

## 排错

- 页面顶部出现红条：现在会明确写出 401、网络错误、实体列表为空、没有带坐标的实体、勾选设备匹配不到中的哪一种。
- 地图白屏或提示 `INVALID_USER_KEY`：key 类型选错，或缺少 jscode。
- 没有回家路线：key 需具备路径规划权限，且设备不在家圈内。
- 改了配置看不到变化：`Ctrl+F5` 强刷。

## 致谢

- [墨澜 / cxlwill](https://github.com/cxlwill/ha-inkwavemap) 原始项目
- [dscao](https://github.com/dscao/gaode_maps) 增强版与长期维护
- [shaonianzhentan/google_maps](https://github.com/shaonianzhentan/google_maps) 参考实现

## 许可

沿用上游 LICENSE。