/* 设备浮层：替代原来的 easyui 表格窗口，参照 HA 自带地图的卡片样式 */
(function (window) {
    var rows = [];
    var selectedId = null;
    var opts = {};
    var keyword = '';

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function hue(str) {
        var h = 0;
        str = String(str || '');
        for (var i = 0; i < str.length; i++) { h = (h * 31 + str.charCodeAt(i)) % 360; }
        return h;
    }

    function initial(row) {
        var n = String(row.name || row.id || '?').replace(/^device_tracker\./, '');
        return n.slice(0, 1).toUpperCase();
    }

    function find(id) {
        for (var i = 0; i < rows.length; i++) {
            if (rows[i].id === id) { return rows[i]; }
        }
        return null;
    }

    function el(id) { return document.getElementById(id); }

    function render() {
        var list = el('dlpList');
        if (!list) { return; }
        var kw = keyword.trim().toLowerCase();
        var html = '';
        for (var i = 0; i < rows.length; i++) {
            var r = rows[i];
            var nm = r.name || r.id;
            var st = r.state || '---';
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

    var DL = {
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
            var q = el('dlpQ');
            if (q && !q.getAttribute('data-bound')) {
                q.setAttribute('data-bound', '1');
                q.addEventListener('input', function () { keyword = this.value; render(); });
            }
            var x = el('dlpClose');
            if (x && !x.getAttribute('data-bound')) {
                x.setAttribute('data-bound', '1');
                x.addEventListener('click', function () { DL.hide(); });
            }
            render();
        },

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

        getRows: function () { return rows; },

        getSelected: function () { return selectedId ? find(selectedId) : null; },

        getChecked: function () {
            return rows.filter(function (r) { return r.checked; });
        },

        setSelected: function (id) { selectedId = id; render(); },

        getValue: function (id, col) {
            var r = find(id);
            return r ? r[col] : undefined;
        },

        updateRow: function (id, patch) {
            var r = find(id);
            if (!r) { return; }
            for (var k in patch) {
                if (Object.prototype.hasOwnProperty.call(patch, k)) { r[k] = patch[k]; }
            }
            render();
        },

        insertRow: function (index, data) {
            if (!data || !data.id || find(data.id)) { return; }
            data.checked = true;
            rows.splice(index < 0 ? 0 : index, 0, data);
            render();
            if (opts.onToggle) { opts.onToggle(data, true); }
        },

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