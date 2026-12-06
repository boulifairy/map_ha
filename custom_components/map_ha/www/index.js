/**
 * 地图HA集成 —— 主面板脚本（挂在 www/index.html 上）
 *
 * 这个文件负责「页面这一层」的所有交互，地图绘制本身在 js/mapgaode.js，
 * 设备浮层卡片在 js/panel.js（window.DL），公共工具在 js/utils.js。
 *
 * 主要流程：
 *     1. 取令牌（URL 参数 → localStorage/sessionStorage → 父窗口 hass）
 *     2. 取 HA 配置（家坐标）和全部 zone，然后 map.init() 建图
 *     3. 取 /api/states，把 device_tracker 塞进浮层列表，并每 10 秒刷新一次状态
 *     4. 绑定浮层里的按钮：显示轨迹 / 回家路线 / 播放控制 / 时间范围浮层
 *
 * 全局状态（都在这个文件里第一段声明）：
 *     map               js/map.js 里的地图门面对象，map.getMap().map 才是高德实例
 *     homePoint         家的经纬度，来自 /api/config；拿不到时兜底成北京
 *     trackRangeFrom/To 当前查询的轨迹时间范围（window 上的变量，独立轨迹页也读它）
 *     trackMode         轨迹方式 drive / bike / walk，只影响配色、图标与回放速度
 *
 * 调试提示：左下角有一个常驻版本标记（__tag），显示「前端 v版本 · 地图就绪/未初始化」，
 *          遇到白屏先看这一行，再看页面顶部红条（#authTip）里的具体原因。
 */

var MAPHA_VERSION = '1.0.7';

var map = new Map();
var homePoint = null;
var backhomeTrackEnabled = false;
var backhomeTrackType = null;
var getDataMode = null; // 'client','server'
var url = null;
var storage = null;
var authToken = null;
var newTokens = null;
var newToken = null;

function __AM() {
    // 真正的高德地图实例在 map.getMap().map 里；map.map 从来不是有效路径
    try {
        var impl = map && map.getMap ? map.getMap() : null;
        return impl && impl.map ? impl.map : null;
    } catch (e) { return null; }
}

function mapHasSatellite() {
    // 卫星图是独立瓦片图层，套上 'amap://styles/dark' 会被涂成灰片
    try {
        var m = __AM();
        if (!m || !m.getLayers) { return false; }
        var layers = m.getLayers() || [];
        for (var i = 0; i < layers.length; i++) {
            var cn = layers[i] && layers[i].CLASS_NAME ? layers[i].CLASS_NAME : '';
            if (/Satellite/i.test(cn)) { return true; }
        }
    } catch (e) {
        console.warn("mapHasSatellite failed:", e);
    }
    return false;
}

function applyTheme(isDarkMode) {
    if (!map) {
        console.warn("applyTheme: map object is not ready yet.");
        return;
    }

    // 主题只是锦上添花，任何异常都不能阻断后面加载设备
    try {
        if (isDarkMode && !mapHasSatellite()) {
            map.setMapStyle('amap://styles/dark');
        } else {
            map.setMapStyle('amap://styles/normal');
        }
    } catch (e) {
        console.warn("applyTheme failed:", e);
    }
}

const darkModeMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');


$(function() {
//alert(txtDrawStart);
	storage=window.localStorage;
	try{
		authToken = storage.getItem("authToken"); //旧版模式
		newTokens = JSON.parse(storage.getItem("tokens")); //新版HA:0.76~0.77.1
	}
	catch(ex){
		null;
	}

	if (LongTimeToken != "")  //config.js配置的长期有效token
	{
		newToken = LongTimeToken;
	}
	else
	{
		if (newTokens == null)
		{
			newTokens = JSON.parse(storage.getItem("hassTokens")); //新版0.77.2
		}
		if (newTokens != null)
		{
			newToken = newTokens.token_type + " " + newTokens.access_token; //新版模式
		}
	}

	// 2026 兼容：上面几种都拿不到时，用统一的解析函数再找一次
	if (newToken == null || newToken == "undefined undefined") {
		newToken = getHaAuthToken();
	}

	if (authToken == null && newToken == null)
	{
		showAuthTip("没有拿到 Home Assistant 的访问令牌，设备列表和轨迹会是空的。" +
			"请在「设置 → 设备与服务 → 地图HA集成 → 配置」里填写长期访问令牌（推荐），保存后重启 HA。");
	}
	
	getDataMode = "client";  //不再使用server模式，client模式安全性没问题

	// 播放控制是图标按钮，不再用 easyui linkbutton
	$('#btnDrawStart').attr('title', txtDrawStart[lang]);
	$('#btnDrawPause').attr('title', txtDrawPause[lang]);
	$('#btnDrawResume').attr('title', txtDrawResume[lang]);
	$('#btnDrawStop').attr('title', txtDrawStop[lang]);
		
	// 时间范围：默认最近 24 小时，精确到分钟。
	// 老版本这里用 laydate 双月日历，现在换成两个原生 datetime-local + 一排快捷范围，不再依赖第三方库。
	var __p2 = function (n) { return n < 10 ? '0' + n : '' + n; };
	var __fmtD = function (d) {
		return d.getFullYear() + '-' + __p2(d.getMonth() + 1) + '-' + __p2(d.getDate());
	};
	window.trackRangeFrom = new Date(Date.now() - 24 * 3600 * 1000);
	window.trackRangeTo = new Date();

	function __dayStart(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0); }
	function __dayEnd(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59); }
	/** 快捷范围：传入 'today'/'week'/'lastmonth' 等，返回 [起, 止] 两个 Date（粒度到天） */
	function __shortcutRange(kind) {
		var t = __dayStart(new Date());
		var monday = new Date(t); monday.setDate(t.getDate() - ((t.getDay() + 6) % 7));
		var lastMonday = new Date(monday); lastMonday.setDate(monday.getDate() - 7);
		var lastSunday = new Date(monday); lastSunday.setDate(monday.getDate() - 1);
		var monthStart = new Date(t.getFullYear(), t.getMonth(), 1);
		var lastMonthStart = new Date(t.getFullYear(), t.getMonth() - 1, 1);
		var lastMonthEnd = new Date(t.getFullYear(), t.getMonth(), 0);
		var yearStart = new Date(t.getFullYear(), 0, 1);
		var lastYearStart = new Date(t.getFullYear() - 1, 0, 1);
		var lastYearEnd = new Date(t.getFullYear() - 1, 11, 31);
		switch (kind) {
			case 'today': return [t, t];
			case 'yesterday': var y = new Date(t); y.setDate(t.getDate() - 1); return [y, y];
			case 'before': var b = new Date(t); b.setDate(t.getDate() - 2); return [b, b];
			case 'before2': var b2 = new Date(t); b2.setDate(t.getDate() - 3); return [b2, b2];
			case 'week': return [monday, t];
			case 'lastweek': return [lastMonday, lastSunday];
			case 'month': return [monthStart, t];
			case 'lastmonth': return [lastMonthStart, lastMonthEnd];
			case 'year': return [yearStart, t];
			case 'lastyear': return [lastYearStart, lastYearEnd];
		}
		return [t, t];
	}

	/**
	 * 设置轨迹时间范围，并更新卡片上显示的那行文字（#trackRange）。
	 * keepTime=true  保留传入的时分（时间浮层里手选的值）
	 * keepTime=false 把范围拉回整天（快捷按钮「今天/昨天」用）
	 */
	function __setTrackRange(from, to, keepTime) {
		if (keepTime) {
			window.trackRangeFrom = new Date(from);
			window.trackRangeTo = new Date(to);
		} else {
			window.trackRangeFrom = __dayStart(from);
			window.trackRangeTo = __dayEnd(to);
		}
		$('#trackRange').text(__fmtDT(window.trackRangeFrom) + '  →  ' + __fmtDT(window.trackRangeTo));
	}
	/** 格式化成「MM-DD HH:mm」，给卡片上的范围文字用 */
	function __fmtDT(d) {
		var p = function (n) { return n < 10 ? '0' + n : '' + n; };
		return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
	}
	/** 格式化成 datetime-local 需要的「YYYY-MM-DDTHH:mm」 */
	function __fmtLocal(d) {
		var p = function (n) { return n < 10 ? '0' + n : '' + n; };
		return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
	}
	__setTrackRange(new Date(Date.now() - 24 * 3600 * 1000), new Date(), true);

	// 时间范围：自绘浮层，两个 datetime-local（日期+时分）+ 一排快捷范围
	/** 把当前范围回填进时间浮层的两个输入框 */
	function __syncPopInputs() {
		$('#rpFrom').val(__fmtLocal(window.trackRangeFrom));
		$('#rpTo').val(__fmtLocal(window.trackRangeTo));
	}
	__syncPopInputs();

	/**
	 * 应用浮层里选的时间范围。
	 * 两个输入框都填了才生效；起止顺序反了自动交换；应用后关闭浮层。
	 */
	function __applyPopRange() {
		var a = $('#rpFrom').val(), b = $('#rpTo').val();
		if (!a || !b) { return; }
		var fa = new Date(a), fb = new Date(b);
		if (isNaN(fa.getTime()) || isNaN(fb.getTime())) { return; }
		if (fa > fb) { var tmp = fa; fa = fb; fb = tmp; }
		__setTrackRange(fa, fb, true);
		$('#rangePop').hide();
	}

	$('#trackRange').on('click', function (e) {
		e.stopPropagation();
		__syncPopInputs();
		$('#rangePop').toggle();
	});
	$('#rangePop').on('click', function (e) { e.stopPropagation(); });
	$('#rangePop .dl-pop-quick button').on('click', function () {
		var r = __shortcutRange($(this).attr('data-p'));
		$('#rpFrom').val(__fmtLocal(__dayStart(r[0])));
		$('#rpTo').val(__fmtLocal(__dayEnd(r[1])));
		__applyPopRange();
	});
	$('#rpOk').on('click', __applyPopRange);
	$(document).on('click', function () { $('#rangePop').hide(); });
	// 轨迹方式：驾车/骑行/步行（历史点本身没有交通方式，这里决定轨迹的颜色、图标和回放速度）
	// 分段按钮 #cbTrackMode 用事件委托，选中的那个加 .on；正在看图时切方式会自动重查并重画
	window.trackMode = 'drive';
	$('#cbTrackMode').on('click', 'button', function () {
		var v = $(this).attr('data-v') || 'drive';
		if ($('#cbTrackMode').attr('data-value') === v) { return; }
		$('#cbTrackMode').attr('data-value', v);
		$('#cbTrackMode button').removeClass('on');
		$(this).addClass('on');
		window.trackMode = v;
		// 正在看轨迹时切方式，直接按新方式重画一次
		if ($('#btnQuery').text() == txtTrackHide[lang]) {
			$('#btnQuery').text(txtTrackShow[lang]);
			$('#btnQuery').click();
		}
	});
	
	$('#btnQuery').text(txtTrackShow[lang]);
	$('#btnBackhome').text(txtBackShow[lang]);
    
    let drawCount = 0; // 计数器，记录1秒内的调用次数
    let lastCallTime = 0; // 记录上一次调用的时间

    /**
     * 限频调用「回家路线」：高德路径规划有调用配额，1 秒内最多画 2 条，多的顺延到下一秒。
     * 多台车同时开启回家路线时靠这里避免一口气打满配额。
     */
    function drawDrivingMarkerWithLimit(deviceId, homePoint, backhomeTrackType) {
        const currentTime = Date.now();

        // 检查当前时间与上一次调用的时间差
        if (currentTime - lastCallTime >= 1000) {
            // 如果超过1秒，重置计数器
            drawCount = 0;
            lastCallTime = currentTime;
        }

        // 如果1秒内调用次数小于2次，则执行
        if (drawCount < 2) {
            map.drawdrivingmarker(deviceId, homePoint, backhomeTrackType);
            drawCount++; // 增加计数器
        } else {
            // 如果1秒内已经调用2次，则延迟到下一秒再执行
            setTimeout(() => {
                map.drawdrivingmarker(deviceId, homePoint, backhomeTrackType);
            }, 1000 - (currentTime - lastCallTime));
            drawCount = 0; // 重置计数器
            lastCallTime = Date.now(); // 更新上一次调用的时间
        }
    }
    
	var backhomeType = [];
	backhomeType.push({ "text": txtBackDrive[lang], "id": "drive" });
	backhomeType.push({ "text": txtBackRide[lang], "id": "ride" });
	backhomeType.push({ "text": txtBackWalk[lang], "id": "walk" });
	(function () {
		var opt = '';
		for (var i = 0; i < backhomeType.length; i++) {
			opt += '<option value="' + backhomeType[i].id + '">' + backhomeType[i].text + '</option>';
		}
		$('#cbBackhome').html(opt);
	})();
	let isComboboxEnabled = true; // 标志变量，记录下拉框是否可操作
    $("#cbBackhome").on('change', function () {
            if (!isComboboxEnabled) {
                return; // 如果下拉框不可操作，直接返回
            }

            // 禁用下拉框
            isComboboxEnabled = false;
            $("#cbBackhome").prop('disabled', true);

            // 设置2秒后重新启用下拉框
            setTimeout(() => {
                isComboboxEnabled = true;
                $("#cbBackhome").prop('disabled', false);
            }, 2000);

            // 原有的逻辑
            backhomeTrackType = this.value;
            var rows = DL.getChecked();

            for (var i = 0; i < rows.length; i++) {
                if (backhomeTrackEnabled == true) {
                    drawDrivingMarkerWithLimit(rows[i].id, homePoint, backhomeTrackType); // 替换为限频调用
                }
            }
            SaveStorage();
    });

	LoadStorage();
	trackBtnShow();
	
    // 角落常驻版本标记：一眼看出跑的是哪个版本的 index.js
	/** 左下角常驻版本标记：写一行字，顺便当作「地图是否就绪」的可视信号 */
	function __tag(text) {
		var d = document.getElementById('__maptag');
		if (!d) {
			d = document.createElement('div');
			d.id = '__maptag';
			d.style.cssText = 'position:fixed;left:10px;bottom:8px;z-index:99999;font:11px/1.5 "PingFang SC","Microsoft YaHei",sans-serif;' +
				'color:rgba(255,255,255,.55);background:rgba(0,0,0,.35);padding:2px 8px;border-radius:8px;pointer-events:none;';
			document.body.appendChild(d);
		}
		d.textContent = text;
	}
	__tag('前端 v' + MAPHA_VERSION + ' · 初始化中');

	// 面板依赖 panel.js 提供的 DL；文件没同步或缓存对不上时给出明确提示，而不是整页黑屏
	if (!window.DL) {
		showAuthTip('设备浮层脚本 panel.js 没有加载成功（版本不一致或缓存）。请删除 config/www/map_ha 目录后重启 Home Assistant。');
	} else {
		DL.init({
		onSelect: function (rowData) {
			if (!rowData.lon || !rowData.lat) {
				return;
			}
			map.center({ 'lon': rowData.lon, 'lat': rowData.lat });
		},
		onToggle: function (rowData, checked) {
			try {
				map.showdevicemarker(rowData.id, checked);
			} catch (e) { console.warn("切换设备显示失败", e); }
		}
	});
	}
	
	if (getDataMode == "client"){
		url = HomeAssistantWebAPIUrl + "/api/config";
	}else{
		url = phpUrl + "?type=getConfig";
	}
	//alert(url);
    $.ajax({
        type: "GET",
        url: url,
		beforeSend: function(request) {
			  request.setRequestHeader("x-ha-access", authToken);
			  request.setRequestHeader("Authorization", newToken);
		  },
        cache: false,
        async: false,
        dataType: "json",
        success: function(data) {
            if(typeof(data) === 'string') {
                data = $.parseJSON(data);
				//alert("data:"+data);
            }
            
            homePoint = {
                'lon': data.longitude, 
                'lat': data.latitude
            };
            //map.init(homePoint);
        },
		error: function(XMLHttpRequest, textStatus, errorThrown) {
                        authTipForStatus(XMLHttpRequest ? XMLHttpRequest.status : 0, "/api/config");
                    }
    });

    // 拿不到家坐标时给个兜底，避免后面 map.init(null) 直接抛错导致整页空白
    if (!homePoint) {
        homePoint = { 'lon': 116.397428, 'lat': 39.909230 };
    }
	
	//mengqi
	//读取所有的zone信息
	var arrZone = Array();
	if (getDataMode == "client"){
		url = HomeAssistantWebAPIUrl + "/api/states";
	}else{
		url = phpUrl + "?type=getStates";
	}
	$.ajax({
        type: "GET",
        url: url,
		beforeSend: function(request) {
			  request.setRequestHeader("x-ha-access", authToken);
			  request.setRequestHeader("Authorization", newToken);
		  },
        cache: false,
        async: false,
        dataType: "json",
        success: function(data) {
			var datajson = eval(data);
			$.each(datajson, function (i, n)
			{
				if (JSON.stringify(n.entity_id).search('zone.') >0 && n.attributes['longitude'] != undefined && n.attributes['latitude'] != null)				
				{
					arrZone.push({
						'longitude': n.attributes['longitude'], 
						'latitude': n.attributes['latitude'],
						'friendly_name': n.attributes['friendly_name'],
						'entity_id': n.entity_id,
						'radius': n.attributes['radius']
					});
				}
				
			});
        }
    });
	// 高德脚本没加载成功时，给明确提示而不是留一片白
    if (typeof AMap === "undefined") {
        showAuthTip("高德 JS API 没有加载成功：检查外网访问（webapi.amap.com），或 URL 里的 gaodekey 是否为空。");
    } else {
        if (!GaodeMapKey) {
            showAuthTip("URL 里没有 gaodekey 参数，地图无法创建。请通过侧边栏面板打开，或检查集成配置。");
        }
        try {
            map.init(homePoint, arrZone);
        } catch (e) {
            showAuthTip("地图初始化失败：" + (e && e.message ? e.message : e));
        }
    }

    // 看门狗：6 秒后地图还没建起来，就把原因直接写到提示条上
    // 之后继续轮询 30 秒，一旦地图起来了就把这条提示自动收回去（网络慢时不会一直挂着红条）
    /** 地图是否真的建起来了：必须走 map.getMap().map，map.map 不是有效路径 */
    function __mapReady() {
        return !!__AM();
    }
    setTimeout(function () {
        if (__mapReady()) { __tag('前端 v' + MAPHA_VERSION + ' · 地图就绪'); return; }
        __tag('前端 v' + MAPHA_VERSION + ' · 地图未初始化');
        var errs = (window.__mapHaErrs || []).join(' ｜ ');
        showAuthTip('地图没有初始化成功：' +
            (typeof AMap === 'undefined'
                ? '高德 JS API 未加载（检查 webapi.amap.com 是否能访问、gaodekey 是否有值）'
                : '高德 SDK 已加载但地图对象创建失败') +
            (errs ? '；脚本错误：' + errs : '；没有捕获到脚本错误，可能卡在网络请求'));
        var tip = document.getElementById('authTip');
        if (tip) { tip.dataset.watchdog = '1'; }
        var tries = 0;
        var timer = setInterval(function () {
            tries++;
            if (__mapReady()) {
                __tag('前端 v' + MAPHA_VERSION + ' · 地图就绪');
                if (tip && tip.dataset.watchdog === '1') {
                    tip.style.display = 'none';
                    tip.textContent = '';
                    tip.dataset.watchdog = '';
                }
                clearInterval(timer);
            } else if (tries > 20) {
                clearInterval(timer);
            }
        }, 1500);
    }, 6000);

    $("#toolbar_zoomin").click(function() {
        map.zoomin();
        syncToolbarState(['zoomin', 'zoomout']);
    });
    $("#toolbar_zoomout").click(function() {
        map.zoomout();
        syncToolbarState(['zoomin', 'zoomout']);
    });
	
    $("#toolbar_traffic").click(function() {
        map.traffic();
        syncToolbarState(['traffic']);
    });
	
	//mengqi
	
	$('#btnQuery').bind('click', function(){
	  try {
		if($('#btnQuery').text() == txtTrackShow[lang]) {
			// 优先用选中的行，其次用勾选的第一台，最后退到列表第一台
			var rows = DL.getSelected();
			if (!rows) {
				var checkedRows = DL.getChecked();
				if (checkedRows && checkedRows.length) { rows = checkedRows[0]; }
			}
			if (!rows) {
				var allRows = DL.getRows();
				if (allRows && allRows.length) { rows = allRows[0]; }
			}
			if (!rows) {
				showAuthTip("设备列表里没有可用设备，先确认存在带经纬度的 device_tracker。");
				return;
			}
			{
				$('#btnQuery').text(txtTrackHide[lang]).addClass('act');
				$('#dlStatus').text('查询中…');
				var arr = getLocationData(rows["id"]);
				window.__mapHaTrackInfo = null;
				map.query(arr,true);
				trackBtnShow();

				// 把这次画了多少东西回显出来，避免"点了没反应"没法判断
				var info = window.__mapHaTrackInfo;
				if (!info) {
					$('#dlStatus').text('取到 ' + (arr ? arr.length : 0) + ' 条记录，但绘制没有返回状态');
				} else if (!info.points) {
					$('#dlStatus').text('取到 ' + info.rows + ' 条历史，0 个坐标点');
				} else {
					$('#dlStatus').text('坐标点 ' + info.points + '，分 ' + info.segs + ' 段，里程约 ' +
						(info.dist >= 1000 ? (info.dist / 1000).toFixed(2) + ' km' : Math.round(info.dist) + ' 米'));
				}
			}
			
        } else {
			map.DrawStop();
			map.query(null,false);
            $('#btnQuery').text(txtTrackShow[lang]).removeClass('act');
			trackBtnShow();
        }
		SaveStorage();
	  } catch (e) {
		showAuthTip("查询轨迹出错：" + (e && e.message ? e.message : e) + "（时间框取值或轨迹绘制环节，详细堆栈见控制台）");
		console.error("map_ha 查询轨迹异常", e);
	  }
    });
	let isButtonEnabled = true; // 标志变量，记录按钮是否可点击

	// 打开独立的历史轨迹页（备用视图）
	$('#btnOpenTrack').bind('click', function () {
		var row = DL.getSelected();
		var url = 'track.html?v=' + Date.now();
		if (row && row.id) { url += '&entity=device_tracker.' + row.id; }
		window.open(url, '_blank');
	});

    $('#btnBackhome').bind('click', function () {
        if (!isButtonEnabled) {
            return; // 如果按钮不可点击，直接返回
        }

        // 禁用按钮
        isButtonEnabled = false;
        $('#btnBackhome').prop('disabled', true);

        // 设置2秒后重新启用按钮
        setTimeout(() => {
            isButtonEnabled = true;
            $('#btnBackhome').prop('disabled', false);
        }, 2000);

        if ($('#btnBackhome').text() == txtBackShow[lang]) {
            $('#btnBackhome').text(txtBackHide[lang]);
            backhomeTrackEnabled = true;
            var rows = DL.getChecked();

            for (var i = 0; i < rows.length; i++) {
                map.showdevicemarker(rows[i].id, true);
                drawDrivingMarkerWithLimit(rows[i].id, homePoint, backhomeTrackType); // 替换为限频调用
            }
        } else {
            $('#btnBackhome').text(txtBackShow[lang]);
            backhomeTrackEnabled = false;
        }
        map.drawdrivingmarkerShow(backhomeTrackEnabled);
        SaveStorage();
    });
    
	
	$('#btnDrawStart').bind('click', function(){
		map.DrawStart();
    });
	
	$('#btnDrawPause').bind('click', function(){
		map.DrawPause();
    });
	
	$('#btnDrawResume').bind('click', function(){
		map.DrawResume();
    });
	
	$('#btnDrawStop').bind('click', function(){
		map.DrawStop();
    });
	
	
    $("#toolbar_homepoint").click(function() {
        map.homepoint();
        syncToolbarState(['homepoint']);
    });
    $("#toolbar_homerange").click(function() {
        map.homerange();
        syncToolbarState(['homerange']);
    });
    $("#toolbar_devicelist").click(function() {
        map.devicelist();
        syncToolbarState(['devicelist']);
    });
    
});


//mengqi
/** 记住「回家路线」下拉框的选择（方式），写在 localStorage.inkwavemap */
function SaveStorage(){
	var data = {'cbBackhome.state': $('#cbBackhome').val()};
	
	storage.inkwavemap = JSON.stringify(data);
}

/** 读回上次保存的回家方式，页面加载时调用一次 */
function LoadStorage(){
	var data = storage.inkwavemap;
	try
	{
		var dataObj = $.parseJSON(data);
		if (dataObj && dataObj['cbBackhome.state']) {
			$('#cbBackhome').val(dataObj['cbBackhome.state']);
		}
	}
	catch(ex)
	{
		null;
	}
}

/**
 * 拉取一台设备在 [trackRangeFrom, trackRangeTo] 区间内的历史位置。
 * 返回 [{ longitude, latitude, ts, updatedate, lnglat }]，坐标缺失的点直接丢弃；
 * 空结果、只有记录没有坐标这两种情况都会在页面顶部红条给出原因。
 */
function getLocationData(deviceId){
	var str_deviceid = "device_tracker." + deviceId;
	// 时间范围来自卡片上的时间浮层（window.trackRangeFrom / window.trackRangeTo）
	var __qFrom = window.trackRangeFrom || new Date(Date.now() - 24 * 3600 * 1000);
	var __qTo = window.trackRangeTo || new Date();
	var __fmtQ = function (d) {
		var p = function (n) { return n < 10 ? '0' + n : '' + n; };
		return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
			p(d.getHours()) + ':' + p(d.getMinutes());
	};
	var str_queryTimeFrom = getStandardDatetime(__fmtQ(__qFrom));
	var str_queryTimeTo = getStandardDatetime(__fmtQ(__qTo));
	
	if (getDataMode == "client"){
		url = HomeAssistantWebAPIUrl + "/api/history/period/"+ str_queryTimeFrom+ "?end_time="+ str_queryTimeTo+ "&filter_entity_id="+ str_deviceid;
	}else{
		url = phpUrl + "?type=getHistoryPeriodForDeviceId&timeFrom="+str_queryTimeFrom+"&timeTo="+str_queryTimeTo+"&deviceId="+deviceId;
	}
	
	var arr = new Array();
	//alert(url);
	$.ajax({
		type: "GET",
		url: url,
		beforeSend: function(request) {
			  request.setRequestHeader("x-ha-access", authToken);
			  request.setRequestHeader("Authorization", newToken);
		  },
		cache: false,
		async: false,
		dataType: "json",
		success: function(data) {
            // 没有历史记录、实体被 recorder 排除、或时间区间内无数据时这里会是空数组
            if (!data || !data.length || !data[0]) {
                showAuthTip("这段时间没有历史记录：可能 recorder 未保留、实体被 exclude，或区间内没有位置上报。");
                return;
            }
            var datajson = data[0];
            $.each(datajson, function (i, n) {
            if (//n.attributes["source_type"] == "gps" &&  取消过滤设备类型
                n.attributes['longitude'] !== null &&
                n.attributes['longitude'] !== undefined &&
                n.attributes['latitude'] !== null &&
                n.attributes['latitude'] !== undefined &&
                n.attributes['longitude'] !== "" &&
                n.attributes['latitude'] !== "") {
                    arr.push({
                        'longitude': n.attributes['longitude'],
                        'latitude': n.attributes['latitude'],
                        'ts': Date.parse(n.last_updated) || 0,
                        'updatedate': (n.attributes['lastseen'] ? '最后出现：'+n.attributes['lastseen'] +'<br/>': '') + 
                                       (n.attributes['latest_report_time'] ? '上报时间：' + n.attributes['latest_report_time'] +'<br/>记录时间：' : '') +
                                       (getDatetime(n.last_updated) ? '' + getDatetime(n.last_updated) : ''),
                        'lnglat': [n.attributes['longitude'], n.attributes['latitude']]
                    });
                }
            });
            //map.query(arr);
            if (arr.length === 0) {
                showAuthTip("查到 " + datajson.length + " 条历史记录，但都不带经纬度，无法绘制轨迹。");
            } else {
                hideAuthTip();
                console.info("map_ha 轨迹点：" + arr.length);
            }
        },
        error: function(xhr) {
            authTipForStatus(xhr ? xhr.status : 0, "history/period " + deviceId);
        }
	});
	return arr;
}

/** 播放控制条只在已画出轨迹时显示（主按钮为“显示轨迹”状态时收起） */
function trackBtnShow(){
	if($('#btnQuery').text() == txtTrackShow[lang]) {
		$('#dlpPlay').removeClass('on');
	}else{
		$('#dlpPlay').addClass('on');
	}
}

function getDevice(deviceId) {
    var getDeviceFun = function() {
		if (getDataMode == "client"){
			url = HomeAssistantWebAPIUrl + "/api/states/device_tracker." + deviceId;
		}else{
			url = phpUrl + "?type=getStatesForDeviceId&deviceId="+ deviceId;
		}
        $.ajax({
            type: "GET",
            url: url,
			beforeSend: function(request) {
			  request.setRequestHeader("x-ha-access", authToken);
			  request.setRequestHeader("Authorization", newToken);
		  },
            cache: false,
            async: true,
            success: function(data) {
                if(null == data) {
                    return;
                }
                if(typeof(data) === 'string') {
                    data = $.parseJSON(data);
                }
                if(null == data.attributes) {
                    return;
                }
             //   var deviceFullId = data.entity_id;
             //   var deviceId = deviceFullId.replace("device_tracker.", "");
             //   var deviceName = unicode2hanzi(data.attributes.friendly_name);
                var deviceName = data.attributes.friendly_name;
				var state_r = data.state;
				var state = data.attributes.address || "---";
				
				if (state_r == "not_home")
				{
					state_r = getLeftFiveChars(state);
				}
				else
				{
					state = state_r;
				}
				
			    
				
                if(null == deviceName) {
                    deviceName = deviceId;
                }
                updateDeviceList(deviceId, {'name': deviceName});
                
                var longitude = data.attributes.longitude;
                var latitude = data.attributes.latitude;
                if(null != longitude && null != latitude) {
                    if(longitude != getDeviceListValue(deviceId, 'lon') && latitude != getDeviceListValue(deviceId, 'lat')) {
                        updateDeviceList(deviceId, {'lon': longitude, 'lat': latitude, 'state': state ,'state_r': state_r});
                        map.drawdevicemarker(deviceId, deviceName, {'lon': longitude, 'lat': latitude});
                        // 注释掉以下代码，避免默认请求回家的时间
                        // map.drawDrivingMarkerWithLimit(deviceId, homePoint, backhomeTrackType);
                    }
                }
            }
        });
    };
    getDeviceFun();
    setInterval(getDeviceFun, 10000);
}

/** 取字符串前 5 个字符，用来把长地址压成「XX路XX号」这种简短状态 */
function getLeftFiveChars(str) {
  if (str === null || str === undefined) {
    return "";
  }
  const len = str.length;
  if (len < 5) {
    return str;
  }
  return str.slice(0, 5);
}

/** 取字符串后 5 个字符（当前未使用，保留给需要截尾的场景） */
function getRightFiveChars(str) {
  if (str === null || str === undefined) {
    return "";
  }
  const len = str.length;
  if (len < 5) {
    return str;
  }
  return str.slice(-5);
}

    
$(document).on("zoomchange", function() {
    syncToolbarState(['zoomin', 'zoomout']);
});


$(document).on("mapInitFinished", function() {
    console.log("Map init finished. Setting up theme.");
    // 1. 立即根据当前系统设置应用主题
    applyTheme(darkModeMediaQuery.matches);
    // 2. 添加监听器，以便在系统主题变化时自动切换
    darkModeMediaQuery.addEventListener('change', (e) => {
        applyTheme(e.matches);
    });
    // 卫星/路况切换后重新判定：卫星图不能被暗色样式压成灰
    try {
        var mm = __AM();
        if (mm && mm.on) {
            mm.on('maptypechange', function () {
                applyTheme(darkModeMediaQuery.matches);
            });
        }
    } catch (e) { console.warn("绑定 maptypechange 失败", e); }
    syncToolbarState(['zoomin', 'zoomout', 'traffic', 'homepoint', 'homerange', 'devicelist']);
	if (getDataMode == "client"){
		url = HomeAssistantWebAPIUrl + "/api/states";
	}else{
		url = phpUrl + "?type=getAllDevices";
	}
    $.ajax({
        type: "GET",
        url: url,
        beforeSend: function(request) {
              request.setRequestHeader("x-ha-access", authToken);
              request.setRequestHeader("Authorization", newToken);
          },
        cache: false,
        async: true,
        dataType: "json",
        success: function (data) {
            hideAuthTip();
            if (!data || !data.length) {
                showAuthTip("Home Assistant 返回的实体列表为空，请检查 Recorder 或权限。");
                return;
            }
            var idlistRaw = (DeviceTrackerIDList || "").replaceAll("device_tracker.", "").trim();
            var idlist = idlistRaw === "" ? [] : idlistRaw.split(",");
            var matched = 0;
            for (var index in data) {
                var item = data[index];
                if (!item || !item.entity_id) {
                    continue;
                }

                if (item.entity_id.indexOf("device_tracker.") != 0)
                    continue;

				var deviceId = item.entity_id.replace("device_tracker.", "");

                // 只显示配置里勾选的设备；未配置时显示全部
                if (idlist.length > 0 && idlist.indexOf(deviceId) == -1)
                    continue;

                var attrs = item.attributes || {};
                if (attrs.hidden === true || item.state === "unavailable" || item.state === "unknown")
                    continue;

                if (!isFinite(attrs.longitude) || !isFinite(attrs.latitude))
                    continue;

                matched++;
                insertDeviceList(0, {
                    //checked: true,
                    id: deviceId,
                    name: 'loading...',
                    state: '---'
                });
                getDevice(deviceId);
            }
            if (matched === 0) {
                if (idlist.length > 0) {
                    showAuthTip("配置里勾选的设备没有匹配到（共 " + idlist.length + " 个）。" +
                        "可能设备已改名或被删除，请到「地图HA集成 → 配置」里重新勾选。");
                } else {
                    showAuthTip("没有找到带经纬度的 device_tracker 实体。路由器类 tracker 没有坐标，需要手机 App / GPS 类定位实体。");
                }
            }
        },
        error: function (xhr) {
            authTipForStatus(xhr ? xhr.status : 0, "/api/states");
        }
    });
});


$(document).on("updateDrivingTime", function(event, params) {
	var strState = null;
	var strState_r = getDeviceListValue(params['deviceId'],'state_r');
	var strState_time = isNaN(params['time']) ? params['time'] : formatSeconds(params['time']);
	if (strState_r != "")
	{
		strState = strState_r + "(";
		strState = strState + strState_time;
		strState = strState + ")";
	}
	else
	{
		strState = strState_time;
	}
    updateDeviceList(params['deviceId'], {state: strState });
});
$(document).on("updateDrivingState", function(event, params) {
    updateDeviceList(params['deviceId'], {state_r: params['state'] });
});

/**
 * 同步右上角工具按钮的图标：按 map.isXxx() 的结果在 _enable / _disable 两张图之间切换。
 * ids 是要刷新的按钮名数组，如 ['zoomin','zoomout']。
 */
function syncToolbarState(ids) {
    for(var idIndex in ids) {
        var id = ids[idIndex];
        if(eval("map.is" + id + "();")) {
            $("#toolbar_" + id).attr("src", "images/toolbar_" + id + "_enable.png");
        } else {
            $("#toolbar_" + id).attr("src", "images/toolbar_" + id + "_disable.png");
        }
    }
}

/**
 * 下面三个是对设备浮层（window.DL）的薄封装：
 * 保留老代码里的调用名字，将来换列表实现时只改 js/panel.js。
 */
function getDeviceListValue(deviceId, colName) {
    return DL.getValue(deviceId, colName);
}

function updateDeviceList(deviceId, newData) {
    DL.updateRow(deviceId, newData);
}

function insertDeviceList(index, newData) {
    DL.insertRow(index, newData);
}