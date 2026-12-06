/**
 * 高德底图实现（MapGaode）—— 所有真正画在地图上的东西都在这个文件里。
 *
 * 与其它文件的关系：
 *     js/map.js       地图门面（Map），只做转发，页面调用 map.xxx() 最终落到这里
 *     js/mapbaidu.js  百度底图实现，目前是空壳，保留结构便于以后替换底图
 *     index.js        页面交互层，负责调这里的 draw / query / drawdrivingmarker 等
 *
 * 实例里维护的图层（都是「同类东西放一个变量」，重新查询时按需清理）：
 *     map                  AMap.Map 实例，页面里要用 map.getMap().map 访问
 *     trafficLayer         实时路况瓦片图层
 *     homerangeLayerArr    所有 zone 的地理围栏（Circle），homepointLayerArr 是对应的标签
 *     devicesLayer         { 设备id: SimpleMarker }，一台设备一个点
 *     extraLayer           { 'person.xxx': SimpleMarker }，人员点位（不参与聚合）
 *     devicesDrivingLayer  { 设备id: AMap.Driving/Riding/Walking }，回家路线
 *     markerClusterer      点位聚合（gridSize 20，点密集时自动合并）
 *     trackPlaybackLayer   轨迹回放用的移动点，DrawlineArr 是回放路径
 *
 * 坐标：HA 存的是 WGS84，高德要 GCJ02，所以进出都过 getCustomCoordinate / getStandardCoordinate。
 */
function MapGaode() {
    this.map = null;
    this.trafficLayer = null;
    this.homerangeLayer = null;
	this.homerangeLayerArr = new Array();
    this.homepointLayer = null;
	this.homepointLayerArr = new Array();
    this.devicesLayer = {};
    this.extraLayer = {};      // 人员点位：{ 'person.xxx': SimpleMarker }，不参与聚合
    this.devicesDrivingLayer = {};
    this.markerClusterer = null;
    this.homeWindow = null;
	this.trackPlaybackLayer = null;
	this.trackPlaybackLine1 = null;
	this.trackPlaybackLine2 = null;
	this.trackPlaybackMass1 = null;
	this.trackPlaybackMass2 = null;
	this.DrawlineArr = [];
}
ZOOM = query.get('zoom') || 15;
MapGaode.prototype = {
    /**
     * 建图：加载 SimpleMarker 插件 → 创建 AMap.Map → 加比例尺/图层控件
     * → 画所有 zone（标签 + 圆形围栏）→ 建点位聚合 → 最后触发 mapInitFinished 事件。
     * index.js 监听 mapInitFinished 后才开始拉设备列表，所以这里必须最后一步触发。
     * @param {object} coordinate 家坐标 { lon, lat }，缺省时已由 index.js 兜底
     * @param {Array}  zone       所有 zone.* 实体整理出来的数组
     */
    init: function(coordinate,zone) {
        var that = this;

        AMapUI.loadUI(['overlay/SimpleMarker'], function(SimpleMarker) {
            AMap.SimpleMarker = SimpleMarker;

            var cCoordinate = that.getCustomCoordinate(coordinate);
            that.map = new AMap.Map('mapContainer', {
                resizeEnable: true,
                zoom: ZOOM,
                center: [cCoordinate.lon, cCoordinate.lat]
            });
            
            that.map.on('zoomchange', function() {
                $(document).trigger('zoomchange');
            });
            
            that.map.on('zoomend', function() {
                if (that.trackPlaybackLine1) {
                    var path = that.trackPlaybackLine1.getPath();
                    that.trackPlaybackLine1.setPath(path);
                }
                if (that.trackPlaybackLine2) {
                    var path = that.trackPlaybackLine2.getPath();
                    that.trackPlaybackLine2.setPath(path);
                }
            });
            
			// 比例尺放右下角：左下角被设备浮层占着，放左边会跟浮层底部按钮叠在一起
			that.map.addControl(new AMap.Scale({ position: 'RB' }));

			// 图层：卫星影像 + 路网。切换按钮在地图右上角 #layerBar（结构见 index.html），
			// 这里只负责图层的增删显隐，UI 在 index.js 里绑。
			// 不走高德自带的 AMap.MapType：它那块灰色卫星缩略图和暗色面板放一起很违和，
			// 而且切换时会把地图样式一起重算，卫星瓦片容易被涂灰。
			that.satelliteLayer = new AMap.TileLayer.Satellite({ zIndex: 3 });
			that.map.add(that.satelliteLayer);
			that.satelliteLayer.hide();
			that.satelliteVisible = false;

			that.roadNetLayer = new AMap.TileLayer.RoadNet({ zIndex: 5 });
			that.map.add(that.roadNetLayer);
			that.roadNetLayer.hide();
			that.roadNetVisible = false;
			
            //交通
            that.trafficLayer = new AMap.TileLayer.Traffic({
                map: that.map,
                zIndex: 4
            });
            that.traffic(false);
            
			var vhomepointLayerArr = new Array();
			var vhomerangeLayerArr = new Array();
			$.each(zone, function (i, n)
			{
				var cZone = that.getCustomCoordinate({'lon':n.longitude,'lat':n.latitude });
				
				//标注zone
				var vhomepointLayer = new AMap.SimpleMarker({
					map: that.map,
					iconLabel: n.friendly_name,
					iconTheme: 'default',
					iconStyle: 'green',
					position: [cZone.lon, cZone.lat]
				});
				
				vhomepointLayerArr.push(vhomepointLayer);
				
				//zone的地理围栏
				var vhomerangeLayer = new AMap.Circle({
					map: that.map,
					center: [cZone.lon, cZone.lat],
					radius: n.radius,
					fillOpacity:0.2,
					strokeWeight: 1,
					a : 123
				});
				vhomerangeLayerArr.push(vhomerangeLayer);
				
				if (n.entity_id == "zone.home")
				{
					that.homepointLayer = vhomepointLayer;
					that.homerangeLayer = vhomerangeLayer;
				}
				
			});
			that.homepointLayerArr = vhomepointLayerArr;
			that.homerangeLayerArr = vhomerangeLayerArr;
			that.homerange(true);
			that.homepoint(true);
			
            var sts = [{
                url: "images/blue.png",
                size: new AMap.Size(32, 32),
				//resizeEnable: true,
                offset: new AMap.Pixel(-16, -16)
				//offset: new AMap.Pixel(-26, 0)
            }]
            that.markerClusterer = new AMap.MarkerClusterer(
                that.map, 
                [], {
                styles: sts,
                gridSize: 20,
                zoomOnClick: true
            });
            that.markerClusterer.on('click', function({cluster, lnglat, target, markers}) {
                if(that.homerangeLayer.contains(lnglat)) {
                    var info = [];
                    info.push("<div style=\"width:200px;padding:0px 0px 0px 0px;\"><b>Stay Home List</b>");
                    info.push("<hr>");
                    for(var deviceId in that.devicesLayer) {
                        if(that.devicesLayer[deviceId].visible) {
                            if(that.homerangeLayer.contains(that.devicesLayer[deviceId].getPosition())) {
                                info.push("<li style=\"cursor: pointer;\" onclick=\"(function() { var event = new Event('hass-more-info', { bubbles: true, cancelable: false, composed: true }); event.detail = { entityId: 'device_tracker." + deviceId + "' }; parent.document.querySelector('home-assistant').dispatchEvent(event); })()\">" + that.devicesLayer[deviceId].getContent().innerText + "</li>");

                            }
                        }
                    }
                    info.push("</div></div>");
                    that.homeWindow = new AMap.InfoWindow({
                        content: info.join("<br/>")
                    });
                    that.homeWindow.open(that.map, markers[0].getPosition());
                }
            });

            $(document).trigger('mapInitFinished');
        });
    },
	
	/** 把 HA 的事件转发给父窗口（面板是 iframe，点设备点要能弹出 HA 的实体详情） */
	fireEvent: function(type, data = {}) {
		const event = new Event(type, {
		  bubbles: true,
		  cancelable: false,
		  composed: true
		});
		event.detail = data;
		parent.document.querySelector('home-assistant').dispatchEvent(event);
	},
	
	/** 画轨迹的入口：index.js 点「显示轨迹」时调这个，(null) 则表示清空 */
	query: function(coordinate) {
		this.drawTrackPlaybackmarker(coordinate);
	},
	
	/**
	 * 根据历史点画轨迹并准备回放。
	 *
	 * 处理要点：
	 *   1. 先清掉上一次的折线/移动点/聚合点，避免多层叠加
	 *   2. WGS84 → GCJ02 转换后再画
	 *   3. 按时间间隔断开分段：相邻两点的间隔超过「自适应阈值」就分成新的一段，
	 *      否则设备离线半天后会有一条直线「瞬移」穿过地图。
	 *      阈值不是写死的 10 分钟，而是看这台设备自己的上报节奏（见 __gapThreshold）：
	 *      每 30 分钟才上报一次的车机，如果按 10 分钟断，每段就只剩一个点，一个点画不出线，
	 *      最后地图上只有一堆点没有蓝线——这正是「有的设备有线、有的只有点」的原因。
	 *   4. 单点的段补一个圆点，否则地图上什么都看不到
	 *   5. 统计结果写进 window.__mapHaTrackInfo = { rows, points, segs, dist }，
	 *      面板用它回显「坐标点 N 个，分 M 段，里程约 X km」
	 *
	 * 配色按 window.trackMode 区分：驾车深蓝 #0A3D91 / 骑行青 #00897B / 步行橙 #E8710A。
	 */
	drawTrackPlaybackmarker: function(coordinate) {
        if(null == this.map) {
            showAuthTip("地图实例还没创建好，无法绘制轨迹，请稍后再点一次查询。");
            return;
        }
        if(!coordinate || coordinate.length === 0) {
            showAuthTip("这段时间没有带经纬度的定位记录，画不出轨迹（检查 recorder 是否保留该实体、所选时间段是否正确）。");
            return;
        }
		var that = this;
        //var cCoordinate = coordinate;

		// 供面板回显：这次到底画了多少东西
		window.__mapHaTrackInfo = { rows: (coordinate || []).length, points: 0, segs: 0, dist: 0 };

		// 重新查询前先清掉上一次的轨迹，否则会一层层叠上去
		try {
			if (that.trackPlaybackLayer) { that.map.remove(that.trackPlaybackLayer); that.trackPlaybackLayer = null; }
			if (that.trackPlaybackLineArr) { $.each(that.trackPlaybackLineArr, function (i, n) { that.map.remove(n); }); }
			that.trackPlaybackLineArr = [];
			if (that.trackPlaybackLine1) { that.map.remove(that.trackPlaybackLine1); that.trackPlaybackLine1 = null; }
			if (that.trackPlaybackLine2) { that.map.remove(that.trackPlaybackLine2); that.trackPlaybackLine2 = null; }
			if (that.trackPlaybackMass1 && that.trackPlaybackMass1.setMap) { that.trackPlaybackMass1.setMap(null); }
			if (that.trackPlaybackMass2 && that.trackPlaybackMass2.setMap) { that.trackPlaybackMass2.setMap(null); }
		} catch (e) { console.warn("清理旧轨迹失败", e); }
		
		var cCoordinate = new Array();
		$.each(coordinate, function (i, n)
		{
			var cPosition = that.getCustomCoordinate({'lon':n.longitude,'lat':n.latitude });
			cCoordinate.push({
								'longitude': cPosition.lon, 
								'latitude': cPosition.lat,
								'updatedate': n.updatedate,
								'ts': n.ts || 0,
								'lnglat': [ cPosition.lon,cPosition.lat]
							});
		});
		
		//alert(cCoordinate);
		
		
        //var marker, lineArr = [];
		//var cZone = that.getCustomCoordinate({'lon':n.longitude,'lat':n.latitude });
		//position: [cZone.lon, cZone.lat]
		var lineArr = [];
			var tMode = (window.trackMode || 'drive');
			var tCfg = tMode === 'walk'
				? { color: '#E8710A', icon: null, emoji: '🚶', offset: new AMap.Pixel(-13, -13), speed: 400 }
				: tMode === 'bike'
					? { color: '#00897B', icon: null, emoji: '🚴', offset: new AMap.Pixel(-13, -13), speed: 700 }
					: { color: '#0A3D91', icon: 'images/car.png', emoji: '', offset: new AMap.Pixel(-20, -7), speed: 1000 };
			//var trackPlaybackPosition = that.getCustomCoordinate({'lon':cCoordinate[0].longitude,'lat':cCoordinate[0].latitude });
			that.trackPlaybackStyle = tCfg;
			var tMarkerOpt = {
				map: that.map,
				position: [cCoordinate[0].longitude, cCoordinate[0].latitude],
				offset: tCfg.offset,
				autoRotation: tMode === 'drive',
				zIndex: 120
			};
			if (tCfg.icon) {
				tMarkerOpt.icon = tCfg.icon;
			} else {
				tMarkerOpt.content = '<div style="width:26px;height:26px;line-height:26px;text-align:center;font-size:19px;' +
					'background:#fff;border:2px solid ' + tCfg.color + ';border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,.3)">' +
					tCfg.emoji + '</div>';
				tMarkerOpt.offset = tCfg.offset;
			}
			that.trackPlaybackLayer = new AMap.Marker(tMarkerOpt);
			
			var lngX = cCoordinate[0].longitude, latY = cCoordinate[0].latitude;        
			lineArr.push(new AMap.LngLat(lngX, latY));
			
			$.each(cCoordinate, function (i, n)
			{
				lineArr.push(new AMap.LngLat(n.longitude, n.latitude));
			});
		   



			// 绘制轨迹：按时间间隔断开，避免设备离线半天后被一条直线“瞬移”连过去。
			// 阈值按这台设备自己的上报节奏算，见下面的 __gapThreshold。
			var __gapThreshold = function (list) {
				var gaps = [];
				for (var i = 1; i < list.length; i++) {
					var a = list[i - 1].ts, b = list[i].ts;
					if (a && b && b > a) { gaps.push(b - a); }
				}
				// 没有任何有效时间戳时退回保守的 10 分钟
				if (!gaps.length) { return 10 * 60 * 1000; }
				gaps.sort(function (x, y) { return x - y; });
				var med = gaps[Math.floor(gaps.length / 2)];   // 中位数间隔
				// 阈值 = 中位数 × 3（留出漏报容忍度），下限 10 分钟、上限 6 小时
				return Math.max(10 * 60 * 1000, Math.min(med * 3, 6 * 3600 * 1000));
			};
			var GAP_MS = __gapThreshold(cCoordinate);
			var segs = [], cur = [{ p: [cCoordinate[0].longitude, cCoordinate[0].latitude], ts: cCoordinate[0].ts }];
			$.each(cCoordinate, function (i, n) {
				if (i === 0) { return; }
				var prev = cur[cur.length - 1];
				if (prev.ts && n.ts && (n.ts - prev.ts) > GAP_MS) { segs.push(cur); cur = []; }
				cur.push({ p: [n.longitude, n.latitude], ts: n.ts });
			});
			segs.push(cur);

			that.trackPlaybackLineArr = [];
			var dist = 0;
			var __distOf = function (lat1, lon1, lat2, lon2) {
				var R = 6371000, rad = Math.PI / 180;
				var dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
				var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
					Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
				return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
			};
			$.each(segs, function (si, seg) {
				if (seg.length < 2) { return; }
				var segPath = [];
				$.each(seg, function (k, it) { segPath.push(new AMap.LngLat(it.p[0], it.p[1])); });
				for (var k = 1; k < seg.length; k++) {
					dist += __distOf(seg[k - 1].p[1], seg[k - 1].p[0], seg[k].p[1], seg[k].p[0]);
				}
				that.trackPlaybackLineArr.push(new AMap.Polyline({
					map: that.map,
					path: segPath,
					strokeColor: tCfg.color,  //线颜色，按轨迹方式区分
					strokeWeight: 4,      //线宽
					zIndex : 111
				}));
			});
			window.__mapHaTrackInfo = { rows: coordinate.length, points: cCoordinate.length, segs: segs.length, dist: dist };
			// 单点段补个圆点，否则只有一个位置时地图上看不到东西
			$.each(segs, function (si, seg) {
				if (seg.length !== 1) { return; }
				that.trackPlaybackLineArr.push(new AMap.CircleMarker({
					map: that.map,
					center: seg[0].p,
					radius: 5,
					strokeColor: '#fff',
					strokeWeight: 1,
					fillColor: tCfg.color,
					fillOpacity: 0.95,
					zIndex: 110
				}));
			});
			that.trackSegCount = segs.length;

			that.trackPlaybackLine1 = new AMap.Polyline({
				map: that.map,
				path: lineArr,
				strokeOpacity: 0,     //只作为回放路径，不显示
				strokeWeight: 3,
				zIndex : 111
			});
			that.trackPlaybackLine2 = new AMap.Polyline({
				map: that.map,
				strokeColor: "#F00",  //已走过的部分
				strokeWeight: 4,
				zIndex : 112
			});


			that.trackPlaybackLayer.on('moving',function(e){
			that.trackPlaybackLine2.setPath(e.passedPath);
			})
			that.map.setFitView();
			
			that.DrawlineArr = lineArr;

			// 整段时间只有一个坐标点时，折线长度为零，地图上什么也看不到，这里明确说明
			var uniqSeed = {};
			$.each(cCoordinate, function (i, n) {
				uniqSeed[n.longitude + ',' + n.latitude] = 1;
			});
			if (Object.keys(uniqSeed).length <= 1) {
				showAuthTip("这个设备在该时间段内只有 1 个坐标位置（没有移动），所以画不出轨迹线，地图上只能看到当前位置点。换个设备或换个时间段再试。");
			} else {
				hideAuthTip();
			}

			// 没加载到 MassMarks 插件时不要整段崩掉，轨迹线已经画出来了，直接收尾
			if (typeof AMap.MassMarks !== "function") {
				console.warn("AMap.MassMarks 插件不可用，跳过轨迹点锚点绘制");
				that.trackPlaybackMass1 = { visible: false, show: function(){}, hide: function(){} };
				that.trackPlaybackMass2 = { visible: false, show: function(){}, hide: function(){}, setPosition: function(){}, setLabel: function(){} };
				return;
			}

			//定义锚点样式
			var style = [{
			  url: 'images/mass0.png',
			  anchor: new AMap.Pixel(6, 6),
			  size: new AMap.Size(11, 11)
			},{
			  url: 'images/mass1.png',
			  anchor: new AMap.Pixel(4, 4),
			  size: new AMap.Size(7, 7)
			},{
			  url: 'images/mass2.png',
			  anchor: new AMap.Pixel(3, 3),
			  size: new AMap.Size(5, 5)
			}
		  ];
		  
		  //加载锚点数据，并实现锚点
		  that.trackPlaybackMass1 = new AMap.MassMarks(cCoordinate, {
				opacity:0.8,
				zIndex: 5,
				cursor:'pointer',
				style:style[0]
		  });
		  
		  //this.trackPlaybackMass1.setStyle(style[2]);
		  
		  that.trackPlaybackMass2 = new AMap.Marker({content:' ',map:that.map})
          
		  // 检测是否支持触摸事件
		  var isTouchDevice = 'ontouchstart' in window || navigator.msMaxTouchPoints;

		  if (isTouchDevice) {
		    // 触摸设备
		    that.trackPlaybackMass1.on('touchstart', function(e){
		 	that.trackPlaybackMass2.setPosition(e.data.lnglat);
			that.trackPlaybackMass2.setLabel({content: e.data.updatedate});
		    });
		  } else {
		  // 非触摸设备（电脑）
		    that.trackPlaybackMass1.on('mouseover', function(e){
			that.trackPlaybackMass2.setPosition(e.data.lnglat);
			that.trackPlaybackMass2.setLabel({content: e.data.updatedate});
		    });
		  }
		  that.trackPlaybackMass1.setMap(that.map);
		  
    },
	
	/** 开始回放：沿轨迹路径按速度移动标记（速度由 trackMode 决定：驾车 1000 / 骑行 700 / 步行 400） */
	DrawStart: function() {
		var that = this;
		if (!that.trackPlaybackLayer || !that.DrawlineArr) { return; }
		var speed = (that.trackPlaybackStyle && that.trackPlaybackStyle.speed) || 1000;
		that.trackPlaybackLayer.moveAlong(that.DrawlineArr, speed);
	},
	
	/** 暂停回放 */
	DrawPause: function() {
		this.trackPlaybackLayer.pauseMove();
	},
	
	/** 继续回放 */
	DrawResume: function() {
		this.trackPlaybackLayer.resumeMove();
	},
	
	/** 停止回放（标记停在当前位置，不回到起点） */
	DrawStop: function() {
		this.trackPlaybackLayer.stopMove();
	},
    
    /** GCJ02 → WGS84：高德坐标转回 HA 存的原始坐标 */
    getStandardCoordinate: function(coordinate) {
        return coordinateutil.gcj_decrypt(coordinate.lat, coordinate.lon);
    },
    
    /** WGS84 → GCJ02：HA 的坐标转成高德能用的坐标，所有绘制前都要过这一步 */
    getCustomCoordinate: function(coordinate) {
        return coordinateutil.gcj_encrypt(coordinate.lat, coordinate.lon);
    },
    
    /** 地图居中到某个坐标（点列表里的设备时用） */
    center: function(coordinate) {
        var cCoordinate = this.getCustomCoordinate(coordinate);
        this.map.setCenter([cCoordinate.lon, cCoordinate.lat]);
    },
    
    drawdevicemarker: function(deviceid, lableName, coordinate) {
        var that = this;
        var cCoordinate = this.getCustomCoordinate(coordinate);
        if(this.devicesLayer[deviceid]) {
            this.devicesLayer[deviceid].setPosition([cCoordinate.lon, cCoordinate.lat]);
        } else {
            this.devicesLayer[deviceid] = new AMap.SimpleMarker({
                map: that.map,
                iconLabel: lableName,
                iconTheme: 'fresh',
                iconStyle: 'blue',
                position: [cCoordinate.lon, cCoordinate.lat]
            });
            this.devicesLayer[deviceid].visible = true;
			
			this.devicesLayer[deviceid].on('click', (function(e) {
			  this.fireEvent('hass-more-info', { entityId: 'device_tracker.'+deviceid });
			}).bind(this));
			            
            this.updateMarkerClusterer();
        }
    },
    
    /** 重算聚合点：只把 visible 为 true 的设备交给 markerClusterer */
    updateMarkerClusterer: function() {
        var markers = [];
        for(var deviceid in this.devicesLayer) {
            if(this.devicesLayer[deviceid].visible) {
                markers.push(this.devicesLayer[deviceid]);
            }
        }
        this.markerClusterer.setMarkers(markers);
    },
    
    /** 显示/隐藏某台设备的点位（列表里点勾选圆点时调用），并同步聚合 */
    showdevicemarker: function(deviceid, flag) {
        if(this.devicesLayer[deviceid]) {
            if(flag) {
                this.devicesLayer[deviceid].show();
                this.devicesLayer[deviceid].visible = true;
            } else {
                this.devicesLayer[deviceid].hide();
                this.devicesLayer[deviceid].visible = false;
            }
            this.updateMarkerClusterer();
        }
    },
    
    /* ===== 人员点位（person.*）=====
       人员和设备分开存：人员不参与聚合、不参与回家路线，只是地图上的一个点。
       key 用完整实体名（person.xxx），避免和设备 id 撞车。 */
    /** 画（或移动）一个人；person 实体没有坐标时 index.js 已回退到它的 source tracker */
    drawextramarker: function(key, labelName, coordinate) {
        var that = this;
        if (!this.extraLayer) { this.extraLayer = {}; }
        var cCoordinate = this.getCustomCoordinate(coordinate);
        if (this.extraLayer[key]) {
            this.extraLayer[key].setPosition([cCoordinate.lon, cCoordinate.lat]);
            return;
        }
        this.extraLayer[key] = new AMap.SimpleMarker({
            map: this.map,
            iconLabel: labelName,
            iconTheme: 'fresh',
            iconStyle: 'orange',
            position: [cCoordinate.lon, cCoordinate.lat]
        });
        this.extraLayer[key].visible = true;
        this.extraLayer[key].on('click', (function() {
            this.fireEvent('hass-more-info', { entityId: key });
        }).bind(that));
    },

    /** 显示/隐藏一个人（列表里点它的勾选圆点时调用） */
    showextramarker: function(key, flag) {
        var m = this.extraLayer ? this.extraLayer[key] : null;
        if (!m) { return; }
        if (flag) { m.show(); m.visible = true; } else { m.hide(); m.visible = false; }
    },

    drawdrivingmarker: function(deviceid, coordinate, tracktype) {
        var that = this;
        if(null == this.devicesLayer[deviceid]) {
            return;
        }
        var cCoordinate = this.getCustomCoordinate(coordinate);
        var c = this.devicesLayer[deviceid].getPosition();
        if(this.devicesDrivingLayer[deviceid]) {
            this.devicesDrivingLayer[deviceid].clear();
        }
		
        /*
		$.each(that.homerangeLayerArr, function (i, n)
		{
			if(n.contains([c.lng, c.lat])){
				$(document).trigger('updateDrivingTime', {'deviceId': deviceid, 'time': 'Home'});
				
			}
		});		*/
		
		
        if(that.homerangeLayer.contains([c.lng, c.lat])) {
            $(document).trigger('updateDrivingState', {'deviceId': deviceid, 'state_r': 'Home'});
			//$(document).trigger('updateDrivingTime', {'deviceId': deviceid, 'time': 'Home'});

        } else {
			
			if (tracktype == "ride"){	//骑行
				this.devicesDrivingLayer[deviceid] = new AMap.Riding({
					map: this.devicesLayer[deviceid].visible ? that.map : null,
					hideMarkers: true,
					autoFitView: false
				});
			}else if (tracktype == "walk") {	//步行
				this.devicesDrivingLayer[deviceid] = new AMap.Walking({
					map: this.devicesLayer[deviceid].visible ? that.map : null,
					hideMarkers: true,
					autoFitView: false
				});
			} else {	//驾车
				this.devicesDrivingLayer[deviceid] = new AMap.Driving({
					map: this.devicesLayer[deviceid].visible ? that.map : null,
					hideMarkers: true,
					autoFitView: false
				});
			}
			
			
			
            this.devicesDrivingLayer[deviceid].search([c.lng, c.lat], [cCoordinate.lon, cCoordinate.lat]);
            this.devicesDrivingLayer[deviceid].on('complete', function(DrivingResult) {
                if(null == DrivingResult) {
                    return;
                }
                
                if(null == DrivingResult.routes) {
                    return;
                }
                
                var sum = 0;
                for(var index in DrivingResult.routes) {
                    sum += DrivingResult.routes[index].time;
                }
                $(document).trigger('updateDrivingTime', {'deviceId': deviceid, 'time': sum});
            });
        }
    },
    
	/** 统一控制所有「回家路线」图层的显隐 */
	drawdrivingmarkerShow: function(flag) {
		if(null == this.map) {
            return;
        }
        
        if(null == this.trafficLayer) {
            return;
        }
        
        if(flag) {
			
			$.each(this.devicesDrivingLayer, function (i, n)
			{
				//没有显示的方法，在前端重新查询实现展示
				null;
				
			});
		}else{
			$.each(this.devicesDrivingLayer, function (i, n)
			{
				n.clear();
			});
			
			
		}
	},
	
    zoomin: function() {
        if(null == this.map) {
            return;
        }
        
        if(this.map.getZoom() >= 18) {
            return;
        }
        
        this.map.zoomIn();
    },
    
    zoomout: function() {
        if(null == this.map) {
            return;
        }
        
        if(this.map.getZoom() <= 3) {
            return false;
        }
        
        this.map.zoomOut();
    },
    
    /**
     * 卫星图开关。flag 省略时取反。
     * hide/show 只切图层可见性，不碰地图样式，所以瓦片不会被涂灰。
     */
    satellite: function(flag) {
        if(null == this.map || null == this.satelliteLayer) {
            return;
        }

        if(null == flag) {
            flag = !this.satelliteVisible;
        }

        if(flag) {
            this.satelliteLayer.show();
        } else {
            this.satelliteLayer.hide();
        }
        this.satelliteVisible = !!flag;
    },

    issatellite: function() {
        return !!this.satelliteVisible;
    },

    /**
     * 路网开关。flag 省略时取反。跟卫星互不影响，可以叠着看。
     */
    roadnet: function(flag) {
        if(null == this.map || null == this.roadNetLayer) {
            return;
        }

        if(null == flag) {
            flag = !this.roadNetVisible;
        }

        if(flag) {
            this.roadNetLayer.show();
        } else {
            this.roadNetLayer.hide();
        }
        this.roadNetVisible = !!flag;
    },

    isroadnet: function() {
        return !!this.roadNetVisible;
    },

    traffic: function(flag) {
        if(null == this.map) {
            return;
        }
        
        if(null == this.trafficLayer) {
            return;
        }
        
        if(null == flag) {
            if(this.trafficLayer.visible) {
                this.trafficLayer.hide();
                this.trafficLayer.visible = false;
            } else {
                this.trafficLayer.show();
                this.trafficLayer.visible = true;
            }
        } else {
            if(flag) {
                this.trafficLayer.show();
                this.trafficLayer.visible = true;
            } else {
                this.trafficLayer.hide();
                this.trafficLayer.visible = false;
            }
        }
    },
    
    homerange: function(flag) {
        if(null == this.map) {
            return;
        }
        
        if(null == this.homerangeLayer) {
            return;
        }
        
        if(null == flag) {
            if(this.homerangeLayer.visible) {
                //this.homerangeLayer.hide();
                //this.homerangeLayer.visible = false;
				
				$.each(this.homerangeLayerArr, function (i, n)
				{
					n.hide();
					n.visible = false;
				});				
				
            } else {
                //this.homerangeLayer.show();
                //this.homerangeLayer.visible = true;
				
				$.each(this.homerangeLayerArr, function (i, n)
				{
					n.show();
					n.visible = true;
				});	
            }
        } else {
            if(flag) {
                //this.homerangeLayer.show();
                //this.homerangeLayer.visible = true;
				
				$.each(this.homerangeLayerArr, function (i, n)
				{
					n.show();
					n.visible = true;
				});	
            } else {
                //this.homerangeLayer.hide();
                //this.homerangeLayer.visible = false;
				
				$.each(this.homerangeLayerArr, function (i, n)
				{
					n.hide();
					n.visible = false;
				});	
            }
        }
    },
    
    homepoint: function(flag) {
        if(null == this.map) {
            return;
        }
        
        if(null == this.homepointLayer) {
            return;
        }
        
        if(null == flag) {
            if(this.homepointLayer.visible) {
                //this.homepointLayer.hide();
                //this.homepointLayer.visible = false;
				
				$.each(this.homepointLayerArr, function (i, n)
				{
					n.hide();
					n.visible = false;
				});		
				
            } else {
                //this.homepointLayer.show();
                //this.homepointLayer.visible = true;
				
				$.each(this.homepointLayerArr, function (i, n)
				{
					n.show();
					n.visible = true;
				});		
            }
        } else {
            if(flag) {
                //this.homepointLayer.show();
                //this.homepointLayer.visible = true;
				
				$.each(this.homepointLayerArr, function (i, n)
				{
					n.show();
					n.visible = true;
				});		
            } else {
                //this.homepointLayer.hide();
                //this.homepointLayer.visible = false;
				
				$.each(this.homepointLayerArr, function (i, n)
				{
					n.hide();
					n.visible = false;
				});		
            }
        }
    },
    
    iszoomin: function() {
        if(null == this.map) {
            return false;
        }
        
        if(this.map.getZoom() >= 18) {
            return false;
        }
        
        return true;
    },

    iszoomout: function() {
        if(null == this.map) {
            return false;
        }
        
        if(this.map.getZoom() <= 3) {
            return false;
        }
        
        return true;
    },

    istraffic: function() {
        if(null == this.map) {
            return false;
        }
        
        if(null == this.trafficLayer) {
            return false;
        }
        
        if(this.trafficLayer.visible) {
            return true;
        } else {
            return false;
        }
    },
    
    ishomerange: function() {
        if(null == this.map) {
            return false;
        }
        
        if(null == this.homerangeLayer) {
            return false;
        }
        
        if(this.homerangeLayer.visible) {
            return true;
        } else {
            return false;
        }
    },
    
    ishomepoint: function() {
        if(null == this.map) {
            return false;
        }
        
        if(null == this.homepointLayer) {
            return false;
        }
        
        if(this.homepointLayer.visible) {
            return true;
        } else {
            return false;
        }
    },
	
	//mengqi
	trackplayback: function(flag) {
        if(null == this.map) {
            return;
        }
        
        if(null == this.trackPlaybackLayer) {
            return;
        }
        // 轨迹点锚点可能因为插件缺失而没创建，这里用空对象兜底，避免开关轨迹时报错中断
        if(!this.trackPlaybackMass1) {
            this.trackPlaybackMass1 = {visible:false, show:function(){}, hide:function(){}};
        }
        if(!this.trackPlaybackMass2) {
            this.trackPlaybackMass2 = {visible:false, show:function(){}, hide:function(){}};
        }
        
        if(null == flag) {
            if(this.trackPlaybackLayer.visible) {
                this.trackPlaybackLayer.hide();
                this.trackPlaybackLayer.visible = false;
				this.trackPlaybackLine1.visible = false;
				this.trackPlaybackLine2.visible = false;
				this.trackPlaybackMass1.visible = false;
				this.trackPlaybackMass2.visible = false;
				this.trackPlaybackLine1.hide();
				this.trackPlaybackLine2.hide();
				this.trackPlaybackMass1.hide();
				this.trackPlaybackMass2.hide();
				
            } else {
                this.trackPlaybackLayer.show();
                this.trackPlaybackLayer.visible = true;
				this.trackPlaybackLine1.visible = true;
				this.trackPlaybackLine2.visible = true;
				this.trackPlaybackMass1.visible = true;
				this.trackPlaybackMass2.visible = true;
				this.trackPlaybackLine1.show();
				this.trackPlaybackLine2.show();
				this.trackPlaybackMass1.show();
				this.trackPlaybackMass2.show();
            }
        } else {
            if(flag) {
                this.trackPlaybackLayer.show();
                this.trackPlaybackLayer.visible = true;
				this.trackPlaybackLine1.visible = true;
				this.trackPlaybackLine2.visible = true;
				this.trackPlaybackMass1.visible = true;
				this.trackPlaybackMass2.visible = true;
				this.trackPlaybackLine1.show();
				this.trackPlaybackLine2.show();
				this.trackPlaybackMass1.show();
				this.trackPlaybackMass2.show();
            } else {
                this.trackPlaybackLayer.hide();
                this.trackPlaybackLayer.visible = false;
				this.trackPlaybackLine1.visible = false;
				this.trackPlaybackLine2.visible = false;
				this.trackPlaybackMass1.visible = false;
				this.trackPlaybackMass2.visible = false;
				this.trackPlaybackLine1.hide();
				this.trackPlaybackLine2.hide();
				this.trackPlaybackMass1.hide();
				this.trackPlaybackMass2.hide();
            }
        }
    }
}
