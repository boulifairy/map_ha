/**
 * 设备浮层（左上角那张卡片）的逻辑。
 *
 * 这个文件只负责「名单 + 卡片外壳」这一块 UI，不碰地图：
 *     - 维护 rows（每行：id / name / state / checked / cat）
 *     - 分类页签（全部 / 人员 / 设备 / 区域）、搜索过滤、勾选圆点、点行选中
 *     - 全选 / 取消全选（只作用于当前分类里能看到的行）
 *     - 右下角拖动柄改宽高（尺寸存 localStorage 的 map_ha.panel）
 *     - 对外暴露 window.DL，供 index.js 和 js/map.js 调用
 *
 * 行的分类 cat：
 *     person  人员（person.* 实体）
 *     device  设备（device_tracker.* 实体）
 *     zone    区域（zone.* 实体，没有勾选框，点一下只把地图居中过去）
 *
 * 对外接口（window.DL）：
 *     init(opts)                初始化，opts = { onSelect(row), onToggle(row, checked) }
 *     isOpen() / show() / hide() / toggle()   卡片显隐
 *     getRows()                 取全部行数据
 *     getSelected()             取当前选中行
 *     getChecked()              取所有勾选的行
 *     setSelected(id)           设置选中行（会重绘画）
 *     setCat(cat)               切分类页签
 *     getValue(id, col)         读某一行的某个字段
 *     updateRow(id, patch)      局部更新一行
 *     insertRow(index, data)    插入一行（默认勾选）
 *     checkAll(checked)         全选 / 全不选（传 undefined 则自动取反）
 *
 * 注意：DOM 结构在 index.html 里（#deviceListWin / #dlpTabs / #dlpList / #dlpQ /
 *       #dlpClose / #dlpCnt / #dlpCheckAll / #dlpGrip），样式在 css/panel.css
 *       （类名统一 .dlp- 前缀）。改结构时三处要一起改。
 */
(function (window) {
    // ---- 内部状态 ----
    var rows = [];          // [{ id, name, state, checked, cat }]
    var selectedId = null;  // 当前选中的行 id
    var opts = {};          // init 时传进来的回调
    var keyword = '';       // 搜索框内容
    var curCat = 'all';     // 当前页签：all / person / device / zone

    // 页签顺序与标题（渲染分组标题时也用这份表）
    var CAT_ORDER = ['person', 'device', 'zone'];
    var CAT_LABEL = { person: '人员', device: '设备', zone: '区域' };

    // 面板尺寸：最小 / 最大约束，以及底部给比例尺和工具条留的空白
    var MIN_W = 268, MIN_H = 340, BOTTOM_GAP = 76, SIDE_GAP = 24;

    // ---- 工具函数 ----

    /** HTML 转义，避免设备名里的特殊字符破坏结构 */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    /** 按 id 算一个稳定色相，用来给头像上色（同一行每次刷新颜色一致） */
    function hue(str) {
        var h = 0;
        str = String(str || '');
        for (var i = 0; i < str.length; i++) { h = (h * 31 + str.charCodeAt(i)) % 360; }
        return h;
    }

    /** 头像字：取名称首字母（去掉 device_tracker. 前缀再取） */
    function initial(row) {
        var n = String(row.name || row.id || '?').replace(/^(device_tracker|person|zone)\./, '');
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

    /** 一行的分类，老数据没有 cat 时按设备处理 */
    function catOf(r) { return r.cat || 'device'; }

    /**
     * 当前应该显示的行：先按页签过滤分类，再按搜索词过滤名称/状态。
     * 全选、计数、渲染都用这一份结果，保证「看到的」和「操作的」一致。
     */
    function visibleRows() {
        var kw = keyword.trim().toLowerCase();
        var out = [];
        for (var i = 0; i < rows.length; i++) {
            var r = rows[i];
            if (curCat !== 'all' && catOf(r) !== curCat) { continue; }
            if (kw) {
                var nm = String(r.name || r.id).toLowerCase();
                var st = String(r.state || '').toLowerCase();
                if (nm.indexOf(kw) < 0 && st.indexOf(kw) < 0) { continue; }
            }
            out.push(r);
        }
        return out;
    }

    // ---- 渲染 ----

    /** 单行 HTML：勾选圆点（区域没有）+ 头像 + 名称/状态 */
    function rowHtml(r) {
        var nm = r.name || r.id;
        var st = r.state || '---';
        var chk = r.chk === false
            ? '<span class="dlp-chk-sp"></span>'
            : '<button class="dlp-chk' + (r.checked ? ' on' : '') + '" data-act="chk" type="button" title="在地图上显示/隐藏">✓</button>';
        return '<div class="dlp-item' + (r.id === selectedId ? ' sel' : '') + '" data-id="' + esc(r.id) + '">' +
            chk +
            '<div class="dlp-ava" style="background:hsl(' + hue(r.id) + ',56%,50%)">' + esc(initial(r)) + '</div>' +
            '<div class="dlp-txt"><div class="dlp-nm">' + esc(nm) + '</div>' +
            '<div class="dlp-st">' + esc(st) + '</div></div>' +
            '</div>';
    }

    /**
     * 重绘列表。
     * 整段 innerHTML 重建（几十行以内性能足够，代码也简单）；
     * 「全部」页签下按 人员 / 设备 / 区域 分小标题，其它页签不显示小标题。
     */
    function render() {
        var list = el('dlpList');
        if (!list) { return; }
        var vis = visibleRows();
        var html = '';

        if (curCat === 'all') {
            for (var c = 0; c < CAT_ORDER.length; c++) {
                var cat = CAT_ORDER[c];
                var part = vis.filter(function (r) { return catOf(r) === cat; });
                if (!part.length) { continue; }
                html += '<div class="dlp-grp">' + CAT_LABEL[cat] + '<span>' + part.length + '</span></div>';
                for (var i = 0; i < part.length; i++) { html += rowHtml(part[i]); }
            }
        } else {
            for (var j = 0; j < vis.length; j++) { html += rowHtml(vis[j]); }
        }

        if (!html) {
            html = '<div class="dlp-st" style="padding:16px 10px 18px">没有匹配的条目</div>';
        }
        list.innerHTML = html;

        // 顶部计数：显示当前分类可见数量 / 总数
        var cnt = el('dlpCnt');
        if (cnt) { cnt.textContent = curCat === 'all' ? rows.length : vis.length; }

        // 全选按钮文案：当前可见的都已经勾上时显示「取消全选」
        var all = el('dlpCheckAll');
        if (all) {
            var withChk = vis.filter(function (r) { return r.chk !== false; });
            var allOn = withChk.length > 0 && withChk.every(function (r) { return r.checked; });
            all.textContent = allOn ? '取消全选' : '全选';
        }
    }

    // ---- 右下角拖动柄 ----

    /**
     * 让卡片可以拖右下角改宽高。
     * 用 pointer 事件（鼠标/触屏通用），拖动时禁掉文字选择，松手后把尺寸写进 localStorage。
     * 尺寸受视口限制：宽不小于 MIN_W，高不超过「视口 - 底部留白」，避免盖住比例尺。
     */
    function initResizer() {
        var box = el('deviceListWin');
        var grip = el('dlpGrip');
        if (!box || !grip || grip.getAttribute('data-bound')) { return; }
        grip.setAttribute('data-bound', '1');

        // 恢复上次拖出来的尺寸
        try {
            var saved = JSON.parse(localStorage.getItem('map_ha.panel') || 'null');
            if (saved && saved.w) { box.style.width = saved.w + 'px'; }
            if (saved && saved.h) { box.style.height = saved.h + 'px'; }
        } catch (e) { /* 存的是坏数据就按默认尺寸显示 */ }

        var start = null;

        grip.addEventListener('pointerdown', function (e) {
            e.preventDefault();
            e.stopPropagation();
            var r = box.getBoundingClientRect();
            start = { x: e.clientX, y: e.clientY, w: r.width, h: r.height };
            try { grip.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器忽略 */ }
            document.body.style.userSelect = 'none';
        });

        grip.addEventListener('pointermove', function (e) {
            if (!start) { return; }
            var w = Math.max(MIN_W, Math.min(start.w + (e.clientX - start.x), window.innerWidth - SIDE_GAP));
            var h = Math.max(MIN_H, Math.min(start.h + (e.clientY - start.y), window.innerHeight - BOTTOM_GAP));
            box.style.width = w + 'px';
            box.style.height = h + 'px';
        });

        function endDrag() {
            if (!start) { return; }
            start = null;
            document.body.style.userSelect = '';
            try {
                localStorage.setItem('map_ha.panel', JSON.stringify({
                    w: parseInt(box.style.width, 10) || box.offsetWidth,
                    h: parseInt(box.style.height, 10) || box.offsetHeight
                }));
            } catch (e) { /* 隐私模式下写不进去，忽略 */ }
        }
        grip.addEventListener('pointerup', endDrag);
        grip.addEventListener('pointercancel', endDrag);
    }

    // ---- 对外模块 ----

    var DL = {
        /**
         * 初始化：绑定一次性事件（用 data-bound 标记防止重复绑定），然后首绘。
         * 列表用事件委托，重绘不会丢事件。
         */
        init: function (o) {
            opts = o || {};

            // 列表：点勾选圆点 = 显隐；点行 = 选中并让地图居中
            var list = el('dlpList');
            if (list && !list.getAttribute('data-bound')) {
                list.setAttribute('data-bound', '1');
                list.addEventListener('click', function (e) {
                    var item = e.target.closest ? e.target.closest('.dlp-item') : null;
                    if (!item) { return; }
                    var row = find(item.getAttribute('data-id'));
                    if (!row) { return; }
                    var isChk = e.target.getAttribute && e.target.getAttribute('data-act') === 'chk';
                    if (isChk) {
                        row.checked = !row.checked;
                        render();
                        if (opts.onToggle) { opts.onToggle(row, row.checked); }
                        return;
                    }
                    DL.setSelected(row.id);
                    if (opts.onSelect) { opts.onSelect(row); }
                });
            }

            // 分类页签
            var tabs = el('dlpTabs');
            if (tabs && !tabs.getAttribute('data-bound')) {
                tabs.setAttribute('data-bound', '1');
                tabs.addEventListener('click', function (e) {
                    var b = e.target.closest ? e.target.closest('button[data-cat]') : null;
                    if (!b) { return; }
                    DL.setCat(b.getAttribute('data-cat'));
                });
            }

            // 全选 / 取消全选（只作用于当前页签 + 搜索条件下可见的行）
            var all = el('dlpCheckAll');
            if (all && !all.getAttribute('data-bound')) {
                all.setAttribute('data-bound', '1');
                all.addEventListener('click', function () { DL.checkAll(); });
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

            initResizer();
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

        /** 切分类页签，同步按钮上的 .on */
        setCat: function (cat) {
            curCat = cat || 'all';
            var tabs = el('dlpTabs');
            if (tabs) {
                var bs = tabs.querySelectorAll('button[data-cat]');
                for (var i = 0; i < bs.length; i++) {
                    bs[i].classList.toggle('on', bs[i].getAttribute('data-cat') === curCat);
                }
            }
            render();
        },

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

        /**
         * 插入一行（新发现的设备/人员/区域）；默认勾选并立刻通知 onToggle 去地图上画点。
         * data.cat 缺省为 device；data.chk === false 的行（区域）不参与勾选。
         */
        insertRow: function (index, data) {
            if (!data || !data.id || find(data.id)) { return; }
            if (data.chk !== false) { data.checked = true; }
            if (!data.cat) { data.cat = 'device'; }
            rows.splice(index < 0 ? 0 : index, 0, data);
            render();
            if (data.chk !== false && opts.onToggle) { opts.onToggle(data, true); }
        },

        /**
         * 全选 / 全不选。
         * 不传参数时自动取反：当前可见的都已勾上就全部取消，否则全部勾上。
         * 只影响当前页签 + 搜索条件下可见、且带勾选框的行。
         */
        checkAll: function (checked) {
            var vis = visibleRows().filter(function (r) { return r.chk !== false; });
            if (typeof checked !== 'boolean') {
                checked = !(vis.length > 0 && vis.every(function (r) { return r.checked; }));
            }
            vis.forEach(function (r) {
                r.checked = checked;
                if (opts.onToggle) { opts.onToggle(r, checked); }
            });
            render();
        }
    };

    window.DL = DL;
})(window);