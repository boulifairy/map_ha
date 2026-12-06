/**
 * 仪表盘卡片：自定义元素 <gaode-map>。
 *
 * 这个文件由集成在注册面板时用 add_extra_js_url 注入到 HA 前端，不参与面板页加载。
 * 卡片本身不重画地图，而是把面板页 index.html 用 iframe 嵌进来，再用
 * devicetrackeridlist 参数过滤成只显示配置的那一台设备 —— 这样面板与卡片共用一套代码，
 * 不会出现「卡片版还是旧 UI」的情况。
 *
 * 参数 base 由后端传入（/map_ha），指向面板页所在目录。
 *
 * 卡片配置：
 *   type: custom:gaode-map
 *   entity_id: device_tracker.xxx   必填
 *   zoom: 16                        可选，默认由后端 ZOOM 决定
 */
const CARD_VERSION = '1.0.10'

// 面板页所在目录由集成在注册 js 时以 ?base= 传进来（/map_ha_assets 或 /local/map_ha），
// 卡片 iframe 跟着走，就不会出现卡片指向一个不存在的旧目录的情况。
const CARD_BASE = (function () {
  try {
    var list = document.querySelectorAll('script[src]')
    for (var i = 0; i < list.length; i++) {
      var m = /[?&]base=([^&]+)/.exec(list[i].src || '')
      if (m) { return decodeURIComponent(m[1]).replace(/\/$/, '') }
    }
  } catch (e) { }
  return '/local/map_ha'
})()

customElements.whenDefined('ha-panel-lovelace').then(() => {
  const LitElement = Object.getPrototypeOf(customElements.get("ha-panel-lovelace"));
  const html = LitElement.prototype.html;
  const css = LitElement.prototype.css;

  customElements.define('gaode-map', class extends LitElement {

    static properties = {
      hass: {},
      stateObj: {},
      config: {},
      gaodekey: {}
    };


    static styles = css`iframe{border: none; width: 100%;}`

    constructor() {
      super();
      try {
        this.auth = JSON.parse(sessionStorage['MAPHA_AUTH'] || 'null')
      } catch (e) { this.auth = null }
    }

    static getStubConfig() {
      return {
        entity_id: "device_tracker.xxx",
        zoom: 16
      }
    }

    setConfig(config) {
      if (!config.entity_id) {
        throw new Error('你需要定义一个实体');
      }
      this.config = config;
    }

    // 卡片不再单独维护一套 easyui 页面，直接复用侧边栏面板页，用 devicetrackeridlist 过滤到单台设备
    _src(entity_id, zoom) {
      const a = this.auth || {}
      const q = [
        'hasstoken=' + encodeURIComponent(a.hasstoken || ''),
        'gaodekey=' + encodeURIComponent(a.gaodekey || ''),
        'jscode=' + encodeURIComponent(a.jscode || ''),
        'devicetrackeridlist=' + encodeURIComponent(entity_id || ''),
        'v=' + CARD_VERSION
      ]
      return CARD_BASE + '/index.html?' + q.join('&')
    }

    render() {
      if (this.auth && this.auth.hasstoken) {
        let height = this.offsetWidth == 0 ? this.parentElement.offsetWidth : this.offsetWidth
        let entity_id = null

        const { config, stateObj } = this
        if (stateObj) {
          entity_id = stateObj.entity_id
          height = 300
        } else {
          entity_id = config.entity_id
        }

        return html`<iframe style="height: ${height}px; border: none; width: 100%;"
          src=${this._src(entity_id, config && config.zoom)}
          ></iframe>${stateObj ? html`<ha-attributes .hass=${this.hass} .stateObj=${stateObj}></ha-attributes>` : ''}`
      } else {
        if (!this.loading) {
          this.loading = true
          this.hass.callWS({ type: 'map_ha', data: { type: 'gaodekey' } }).then((res) => {
            this.auth = res
            try { sessionStorage['MAPHA_AUTH'] = JSON.stringify(res) } catch (e) { }
            this.requestUpdate()
          })
        }
        return html`高德地图卡片加载中...`
      }
    }
  })

  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "gaode-map",
    name: "高德地图",
    preview: true,
    description: "高德地图卡片"
  });

})