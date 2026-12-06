/**
 * 设备浮层（左下角那张卡片）的逻辑。
 *
 * 这个文件只负责「设备名单」这一块 UI，不碰地图：
 *     - 维护 rows（每台设备一行：id / name / state / checked）
 *     - 渲染列表、搜索过滤、勾选圆点、点行选中
 *     - 对外暴露 window.DL，供 index.js 和 js/map.js 调用
 *
 * 对外接口（window.DL）：
 *     init(opts)                初始化，opts = { onSelect(row), onToggle(row, checked) }
 *     isOpen() / show() / hide() / toggle()   卡片显隐
 *     getRows()                 取全部行数据
 *     getSelected()             取当前选中行
 *     getChecked()              取所有勾选的行
 *     setSelected(id)           设置选中行（会重绘画）
 *     getValue(id, col)         读某一行的某个字段
 *     updateRow(id, patch)      局部更新一行
 *     insertRow(index, data)    插入一行（默认勾选）
 *     checkAll(checked)         全选/全不选
 *
 * 注意：DOM 结构在 index.html 里（#deviceListWin / #dlpList / #dlpQ / #dlpClose / #dlpCnt），
 *       样式在 css/panel.css（类名统一 .dlp- 前缀）。改结构时三处要一起改。
 */
(function (window) {
    // ---- 内部状态 ----
    var rows = [];          // [{ id, name, state, checked, ... }]
    var selectedId = null;  // 当前选中的设备 id
    var opts = {};          // init 时传进来的回调
    var keyword = '';       // 搜索框内容

    // ---- 工具函数 ----

    /** HTML 转义，避免设备名里的特殊字符破坏结构 */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    /** 按设备 id 算一个稳定色相，用来给头像上色（同一设备每次刷新颜色一致） */
    function hue(str) {
        var h = 0;
        str = String(str || '');
        for (var i = 0; i < str.length; i++) { h = (h * 31 + str.charCodeAt(i)) % 360; }
        return h;
    }

    /** 头像字：取设备名首字母 */
    function initial(row) {
        var n = String(row.name || row.id || '?').replace(/^device_tracker\./, '');
        return n.slice(0, 1).toUpperCase();
    }

    /** 按 id 找行数据 */
    function find(id) {
        for (var i = 0; i < rows.length; i++) {
            if (rows[i].id === id) { return rows[i]; }
        }
        return null;
    }

    function el(id) { return document.getElementById(id); }

    // ---- 渲染 ----

    /**
     * 重绘列表。
     * 整段 innerHTML 重建（设备数量在几十台以内，性能足够，代码也简单）；
     * 每行结构：勾选圆点 + 彩色头像 + 名称/状态两行文字。
     */
    function render() {
        var list = el('dlpList');
        if (!list) { return; }
        var kw = keyword.trim().toLowerCase();
        var html = '';
        for (var i = 0; i < rows.length; i++) {
            var r = rows[i];
            var nm = r.name || r.id;
            var st = r.state || '---';
            // 搜索：名称或状态包含关键字才显示
            if (kw && String(nm).toLowerCase().indexOf(kw) < 0 && String(st).toLowerCase().indexOf(kw) < 0) {
                continue;
            }
            html += '<div class="dlp-item' + (r.id === selectedId ? ' sel' : '') + '" data-id="' + esc(r.id) + '">' +
                '<button class="dlp-chk' + (r.checked ? ' on' : '') + '" data-act="chk" type="button" title="在地图上显示/隐藏">✓</button>' +
                '<div class="dlp-ava" style="background:hsl(' + hue(r.id) + ',56%,50%)">' + esc(initial(r)) + '</div>' +
                '<div class="dlp-txt"><div class="dlp-nm">' + esc(nm) + '</div>' +
                '<div class="dlp-st">' + esc(st) + '</div></div>' +
                '</div>';
        }
        if (!html) {
            html = '<div class="dlp-st" style="padding:16px 10px 18px">没有匹配的设备</div>';
        }
        list.innerHTML = html;
        var cnt = el('dlpCnt');
        if (cnt) { cnt.textContent = rows.length; }
    }

    // ---- 对外模块 ----

    var DL = {
        /**
         * 初始化：绑定一次性事件（用 data-bound 标记防止重复绑定），然后首绘。
         * 事件用委托挂在列表容器上，列表重绘不会丢事件。
         */
        init: function (o) {
            opts = o || {};
            var list = el('dlpList');
            if (list && !list.getAttribute('data-bound')) {
                list.setAttribute('data-bound', '1');
                list.addEventListener('click', function (e) {
                    var item = e.target.closest ? e.target.closest('.dlp-item') : null;
                    if (!item) { return; }
                    var row = find(item.getAttribute('data-id'));
                    if (!row) { return; }
                    // 点勾选圆点：只切换「是否显示在地图上」，不改变选中行
                    var isChk = e.target.getAttribute && e.target.getAttribute('data-act') === 'chk';
                    if (isChk) {
                        row.checked = !row.checked;
                        render();
                        if (opts.onToggle) { opts.onToggle(row, row.checked); }
                        return;
                    }
                    // 点行本身：选中并把地图居中到这台设备
                    DL.setSelected(row.id);
                    if (opts.onSelect) { opts.onSelect(row); }
                });
            }
            // 搜索框实时过滤
            var q = el('dlpQ');
            if (q && !q.getAttribute('data-bound')) {
                q.setAttribute('data-bound', '1');
                q.addEventListener('input', function () { keyword = this.value; render(); });
            }
            // 右上角关闭按钮
            var x = el('dlpClose');
            if (x && !x.getAttribute('data-bound')) {
                x.setAttribute('data-bound', '1');
                x.addEventListener('click', function () { DL.hide(); });
            }
            render();
        },

        /** 卡片是否展开（display 判断 + offsetParent 判断，隐藏时 offsetParent 为 null） */
        isOpen: function () {
            var p = el('deviceListWin');
            return !!(p && p.style.display !== 'none' && p.offsetParent !== null);
        },

        show: function () {
            var p = el('deviceListWin');
            if (p) { p.style.display = 'flex'; }
            render();
        },

        hide: function () {
            var p = el('deviceListWin');
            if (p) { p.style.display = 'none'; }
        },

        toggle: function () {
            if (DL.isOpen()) { DL.hide(); } else { DL.show(); }
        },

        /** 取全部行（index.js 遍历设备时用） */
        getRows: function () { return rows; },

        getSelected: function () { return selectedId ? find(selectedId) : null; },

        getChecked: function () {
            return rows.filter(function (r) { return r.checked; });
        },

        setSelected: function (id) { selectedId = id; render(); },

        /** 读字段：等价于老的 datagrid getValue(id, field) */
        getValue: function (id, col) {
            var r = find(id);
            return r ? r[col] : undefined;
        },

        /** 局部更新一行（设备状态变化时用，避免整表重建） */
        updateRow: function (id, patch) {
            var r = find(id);
            if (!r) { return; }
            for (var k in patch) {
                if (Object.prototype.hasOwnProperty.call(patch, k)) { r[k] = patch[k]; }
            }
            render();
        },

        /** 插入一行（新发现的设备）；默认勾选并立刻通知 onToggle 去地图上画点 */
        insertRow: function (index, data) {
            if (!data || !data.id || find(data.id)) { return; }
            data.checked = true;
            rows.splice(index < 0 ? 0 : index, 0, data);
            render();
            if (opts.onToggle) { opts.onToggle(data, true); }
        },

        /** 全选 / 全不选 */
        checkAll: function (checked) {
            rows.forEach(function (r) {
                r.checked = checked;
                if (opts.onToggle) { opts.onToggle(r, checked); }
            });
            render();
        }
    };

    window.DL = DL;
})(window);