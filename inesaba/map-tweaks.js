/*
 * いねさばマップ：地図本体への追加（以前は js/map.js に直接書いていたもの）
 *   - ズーム操作の細かさ（ホイール・ピンチ）
 *   - 左下の縮尺バー
 *   - 右クリックメニュー（ピンを刺す・共有する・座標をコピー）
 *   - 距離を測る
 *   - 右下の天気と時刻
 *
 * js/inesaba.js から読み込まれる。Dynmap 本体の map.js には手を入れない。
 */
(function () {
	var me = window.inesabaDynmap || window.dynmap;
	if (!me || !me.map) return;
	var map = me.map;

	// ---- ズーム操作（以前 map.js の L.map オプションに書いていた値）----
	// Leaflet はこれらを操作のたびに map.options から読むので、作成後に変えても効く
	map.options.zoomSnap = 0;
	// ＋/− のボタン・ダブルクリック・キーボードで 1 回に変わる量。Google マップと同じく 1 段
	// （以前は 0.2 で、押してもほとんど変わらなかった。ホイールとピンチには関係しない値）
	map.options.zoomDelta = 1;

	// ---- ホイール・トラックパッドの拡大・縮小（なめらかに）----
	// Leaflet の標準は、ホイールの量を少しためてから 0.25 秒のアニメーションで拡大し、そのアニメーション中に来た
	// ホイールは捨てる。そのため、速く回すと回した量の半分ほどしか拡大せず、トラックパッドでは小刻みに引っかかっていた。
	// ここでは、回した量を「行き先の倍率」に足していき、行き先へ「ばね」で近づける。カーソルの下の場所は動かさない。
	// ばね（減衰がちょうどよく、行き過ぎない）は速さがなめらかに変わるので、目盛りが来るたびに速さが跳ねない。
	// 以前は 1 コマで残りの 30% 進む形で、ホイールの目盛り（0.07 秒おきなど）が来るたびに速さが約 3 倍に跳ね上がっては
	// 落ちるのをくり返し、ガタガタして見えていた（スマホのピンチは指の動きにそのままついていくので、こうならない）。
	// 拡大・縮小の途中は地図の画像（タイル）を読み込まず、いまある画像を伸び縮みさせるだけにして、止まったときに
	// その倍率の画像を 1 回だけ読み込む（スマホのピンチと同じ扱い）。途中で通り過ぎる段の画像まで毎コマ読み込むと、
	// 1 段 → 6 段 → 1 段の往復で 700 枚近く読み込みに行き（止まった段だけなら 120 枚ほど）、Dynmap は同時に 5 枚までしか
	// 読み込まないので、止まった段の画像が後回しになってぼやけたままになり、カクつきの元にもなっていた。
	// その代わり、速く大きく引いたときは、止まるまで外側が黒いまま残る。
	// （Leaflet の内部の関数が見つからないとき＝Leaflet が大きく変わったときは、標準のまま）
	var WHEEL_UNITS_PER_LEVEL = 120;   // ホイール 1 目盛り（100）で 約 0.8 段（以前の 1 目盛りと同じくらい）
	var PINCH_UNITS_PER_LEVEL = 70;    // トラックパッドのピンチ（Ctrl 付きのホイールとして届く）。指の開き具合とほぼ同じ倍率になる
	var WHEEL_SPRING = 18;             // ばねの強さ（1/秒）。ホイール。大きいほどすばやく行き先に着く（止めてから 0.3 秒ほどで止まる）
	var WHEEL_SPRING_PINCH = 30;       // トラックパッドのピンチ。指についてくるように強め
	var WHEEL_IDLE_MS = 200;           // ホイールが止まり、行き先に着いてから、この時間で拡大を終える
	if (map.scrollWheelZoom && L.DomEvent.getWheelDelta && typeof map._move === 'function' &&
		typeof map._moveStart === 'function' && typeof map._moveEnd === 'function' && typeof map._limitZoom === 'function') {
		map.scrollWheelZoom.disable();
		var wheelZoom = null;   // 拡大・縮小の途中だけ { goal, v（今の速さ。段/秒）, spring, last, mouse, anchor, lastWheel, moved, held }

		// 途中のタイルを読み込ませない。拡大・縮小の間だけ、次の 2 つを止める（終わったら元に戻す）
		//   updateWhenZooming … true だと、倍率が次の段に変わるたびにその段のタイルを読み込む
		//   move の聞き手（_onMove）… PC では、地図が動いている間 0.2 秒おきにタイルを読み足す。引いている途中だと、
		//                          まだ前の段（細かすぎる段）のまま、広がった範囲を埋めようとして大量に読み込む
		//                          （スマホではもともと付いていない）
		var holdTileLoading = function (g) {
			g.held = [];
			map.eachLayer(function (layer) {
				if (!(layer instanceof L.GridLayer)) return;
				var h = { layer: layer, value: layer.options.updateWhenZooming, onMove: layer._onMove };
				layer.options.updateWhenZooming = false;
				if (h.onMove) map.off('move', h.onMove, layer);
				g.held.push(h);
			});
		};
		var releaseTileLoading = function (g) {
			for (var i = 0; i < g.held.length; i++) {
				var h = g.held[i];
				h.layer.options.updateWhenZooming = h.value;
				// 途中で地図から外れたレイヤー（マップの切り替え）には付け直さない
				if (h.onMove && map.hasLayer(h.layer)) map.on('move', h.onMove, h.layer);
			}
		};

		map.getContainer().addEventListener('wheel', function (e) {
			e.preventDefault();
			var units = L.DomEvent.getWheelDelta(e);   // 上へ回すと正（拡大）
			if (!units) return;
			if (!wheelZoom) {
				if (map._animatingZoom) return;   // ボタン・ダブルクリックの拡大（0.25 秒）の途中は待つ
				map._stop();
				wheelZoom = { goal: map.getZoom(), v: 0, last: performance.now(), moved: false };
				requestAnimationFrame(stepWheelZoom);
			}
			wheelZoom.spring = e.ctrlKey ? WHEEL_SPRING_PINCH : WHEEL_SPRING;
			wheelZoom.mouse = map.mouseEventToContainerPoint(e);
			wheelZoom.anchor = map.containerPointToLatLng(wheelZoom.mouse);   // いまカーソルの下にある場所
			wheelZoom.goal = map._limitZoom(wheelZoom.goal + units / (e.ctrlKey ? PINCH_UNITS_PER_LEVEL : WHEEL_UNITS_PER_LEVEL));
			wheelZoom.lastWheel = Date.now();
		}, { passive: false });

		var stepWheelZoom = function () {
			var g = wheelZoom;
			if (!g) return;
			// 前のコマからの時間で進める（コマの間隔が揺れても、動きの速さは変わらない。止まっていたコマは 0.05 秒までとみなす）
			var now = performance.now();
			var dt = Math.min(0.05, Math.max(0, (now - g.last) / 1000));
			g.last = now;
			var zoom = map.getZoom();
			// 減衰がちょうどよいばねの式（そのまま解いた形なので、コマが長くても暴れない）
			var w = g.spring, y0 = zoom - g.goal, k = Math.exp(-w * dt);
			var next = g.goal + (y0 + (g.v + w * y0) * dt) * k;
			g.v = (g.v - w * (g.v + w * y0) * dt) * k;
			// 端（いちばん寄った・引いた）を越えない
			var minZoom = map.getMinZoom(), maxZoom = map.getMaxZoom();
			if (next < minZoom) { next = minZoom; g.v = 0; }
			if (next > maxZoom) { next = maxZoom; g.v = 0; }
			// ほぼ着いたら、行き先にそろえる
			if (Math.abs(next - g.goal) < 0.002 && Math.abs(g.v) < 0.05) { next = g.goal; g.v = 0; }
			if (next !== zoom) {
				// カーソルの下にあった場所が、同じ画面の位置に来るように真ん中を決める
				var half = map.getSize().divideBy(2);
				var center = map.unproject(map.project(g.anchor, next).subtract(g.mouse.subtract(half)), next);
				if (!g.moved) {
					map._moveStart(true);
					holdTileLoading(g);
					g.moved = true;
				}
				// pinch: true … 「まだ拡大・縮小の途中」と伝える。タイルは並べ直さず、伸び縮みさせるだけになる
				map._move(center, next, { pinch: true });
			}
			if (next === g.goal && Date.now() - g.lastWheel > WHEEL_IDLE_MS) {
				wheelZoom = null;
				if (g.moved) {
					releaseTileLoading(g);
					// 途中の印を付けずに zoom を出し直す。これでタイルが止まった倍率の段に並べ直され、読み込まれる
					// （moveend だけだと、倍率の差が 1 段以内のときに前の段の画像を引き伸ばしたままになる）
					map.fire('zoom');
					map._moveEnd(true);   // zoomend・moveend（ラベルの並べ直しなど）
				}
				return;
			}
			requestAnimationFrame(stepWheelZoom);
		};
	}

	// ---- 最初に開いたときの位置 ----
	// URL で場所を指定していないときは、世界全体（いちばん引いた状態）ではなく、
	// 白椿市のあたりを 1 段寄せて見せる（いちばん引いた状態だと、まわりの黒い未描画の部分ばかりが目に入るため）
	var START_VIEW = { world: 'world', x: -100, y: 64, z: 150, zoomSteps: 1 };
	(function () {
		if (/[?&](x|z|zoom|place|worldname|mapname)=/.test(location.search)) return;
		function go() {
			if (!me.world || me.world.name !== START_VIEW.world || !me.getProjection) return false;
			map.setView(me.getProjection().fromLocationToLatLng({ x: START_VIEW.x, y: START_VIEW.y, z: START_VIEW.z }),
				map.getMinZoom() + START_VIEW.zoomSteps, { animate: false });
			return true;
		}
		if (!go()) $(me).one('mapchanged', go);   // まだ地図の準備ができていないときは、最初の表示を待つ
	})();

	// ---- 地図の色の濃さ（ズームに合わせて変える）----
	// 遠目のときは Google マップの航空写真くらいの落ち着いた色（彩度 45%）にして、ピンや文字を目立たせる。
	// 寄るほど建物の差し色（屋根のオレンジなど）が見えるよう、いちばん寄ったときに 75% まで戻す。
	// 色はズームのアニメーション（0.25 秒）と同時に、同じ長さで変える。拡大が終わってから色だけ
	// 「パッ」と変わると違和感が出るため。ピンチやホイールの途中は、細かく届く倍率に合わせて少しずつ変わる。
	var SAT_FAR = 0.45;        // 遠目（最小ズーム + SAT_FAR_STEPS まで）
	var SAT_NEAR = 0.75;       // いちばん寄ったとき
	var SAT_FAR_STEPS = 3;     // 最小ズームから何段目までを遠目とするか
	var tilePane = map.getPanes ? map.getPanes().tilePane : document.querySelector('.leaflet-tile-pane');

	function saturationFor(zoom) {
		var from = map.getMinZoom() + SAT_FAR_STEPS;
		var to = map.getMaxZoom();
		var t = to > from ? (zoom - from) / (to - from) : 1;
		t = Math.max(0, Math.min(1, t));
		return SAT_FAR + (SAT_NEAR - SAT_FAR) * t;
	}

	function applySaturation(zoom) {
		if (!tilePane || typeof zoom !== 'number' || isNaN(zoom)) return;
		tilePane.style.filter = 'saturate(' + saturationFor(zoom).toFixed(3) + ')';
	}

	if (tilePane) {
		tilePane.style.transition = 'filter 0.25s ease-out';
		map.on('zoomanim', function (e) { applySaturation(e.zoom); });            // ボタン・ダブルクリックのズーム（始まった瞬間に行き先の色へ）
		map.on('zoom zoomlevelschange', function () { applySaturation(map.getZoom()); }); // ピンチ・ホイール、マップの切り替え
		applySaturation(map.getZoom());
	}

	// ---- 縮尺バー（左下）----
	// z-index は左のパネル（#custom-sidebar：9999）より 1 つ下にする。同じ値だと、読み込み順しだいで
	// スマホで詳細シートを上まで広げたときに、縮尺バーがシートの上に出てしまう
	var scaleDiv = document.createElement('div');
	scaleDiv.id = 'scale-bar';
	scaleDiv.style.cssText = 'position: fixed; bottom: 10px; left: 10px; padding: 4px 8px; font-size: 11px; z-index: 9998; font-family: Arial, sans-serif; color: #fff; text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000;';

	var scaleText = document.createElement('div');
	scaleText.style.cssText = 'text-align: center; margin-bottom: 2px;';

	var scaleBar = document.createElement('div');
	scaleBar.style.cssText = 'height: 4px; background: #fff; border-left: 2px solid #fff; border-right: 2px solid #fff; width: 100px; box-shadow: 0 0 2px #000, 0 0 2px #000;';

	scaleDiv.appendChild(scaleText);
	scaleDiv.appendChild(scaleBar);
	document.body.appendChild(scaleDiv);

	function updateScale() {
		var zoom = map.getZoom();
		// SCALE_FACTOR: 縮尺の補正値（9ブロック=1表示だったので修正）
		var SCALE_FACTOR = 9.0;
		var blocksPerPixel = Math.pow(2, -zoom) * SCALE_FACTOR;
		var barWidthPixels = 100;
		var distance = barWidthPixels * blocksPerPixel;

		// きりのいい数字に丸める
		var niceDistances = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
		var niceDistance = niceDistances[0];
		for (var i = 0; i < niceDistances.length; i++) {
			if (niceDistances[i] <= distance) {
				niceDistance = niceDistances[i];
			}
		}

		scaleBar.style.width = (niceDistance / blocksPerPixel) + 'px';
		// 距離の単位は、一覧・詳細と同じ「ブロック」にそろえる（km は使わない）
		scaleText.textContent = String(niceDistance).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' ブロック';
	}

	updateScale();
	map.on('zoomend zoom', updateScale);

	// ---- 右クリックメニュー（Google マップ風）----
	var coordPopup = document.createElement('div');
	coordPopup.id = 'coord-popup';
	coordPopup.style.cssText = "display: none; position: fixed; background: #fff; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.3); padding: 0; font-size: 13px; font-family: 'Noto Sans JP', sans-serif; z-index: 10000; min-width: 180px; overflow: hidden; color: #333;";
	document.body.appendChild(coordPopup);

	var currentClickX, currentClickZ;

	var svgPin = '<svg width="16" height="16" viewBox="0 0 24 24" fill="#E74C3C" style="vertical-align: middle; margin-right: 8px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>';
	var svgShare = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1976d2" stroke-width="2" style="vertical-align: middle; margin-right: 8px;"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98"/></svg>';
	var svgCopy = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5f6368" stroke-width="2" style="vertical-align: middle; margin-right: 8px;"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>';
	var svgRuler = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2" style="vertical-align: middle; margin-right: 8px;"><path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/></svg>';
	var svgAdd = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2" stroke-linecap="round" style="vertical-align: middle; margin-right: 8px;"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>';

	function notify(message) {
		if (window.showToast) {
			window.showToast(message);
		} else {
			alert(message);
		}
	}

	map.on('contextmenu', function (e) {
		e.originalEvent.preventDefault();

		var loc = me.getProjection().fromLatLngToLocation(e.latlng, 64);
		currentClickX = Math.floor(loc.x);
		currentClickZ = Math.floor(loc.z);

		var menuItemStyle = 'padding: 10px 16px; cursor: pointer; border-bottom: 1px solid #eee; color: #333; display: flex; align-items: center;';
		var menuItemHover = 'onmouseover="this.style.background=\'#f5f5f5\'" onmouseout="this.style.background=\'#fff\'"';

		coordPopup.innerHTML =
			'<div style="padding: 12px 16px; background: #f8f9fa; border-bottom: 1px solid #eee;">' +
			'<div style="font-weight: 600; color: #333;">X: ' + currentClickX + ', Z: ' + currentClickZ + '</div>' +
			'</div>' +
			'<div id="menu-pin" style="' + menuItemStyle + '" ' + menuItemHover + '>' + svgPin + 'ピンを刺す</div>' +
			// 場所を追加（webmap.js があるときだけ。ゲームとの連携が必要）
			(window.inesabaWebmap ? '<div id="menu-add-place" style="' + menuItemStyle + '" ' + menuItemHover + '>' + svgAdd + 'ここに場所を追加</div>' : '') +
			'<div id="menu-share" style="' + menuItemStyle + '" ' + menuItemHover + '>' + svgShare + '共有する</div>' +
			'<div id="menu-copy" style="' + menuItemStyle + '" ' + menuItemHover + '>' + svgCopy + '座標をコピー</div>' +
			'<div id="menu-measure" style="' + menuItemStyle + 'border-bottom: none;" ' + menuItemHover + '>' + svgRuler + '距離を測る</div>';

		var clickLoc = { x: loc.x, z: loc.z };

		coordPopup.style.display = 'block';
		coordPopup.style.left = e.originalEvent.clientX + 'px';
		coordPopup.style.top = e.originalEvent.clientY + 'px';

		document.getElementById('menu-pin').onclick = function () {
			coordPopup.style.display = 'none';
			var pinItem = {
				obj: {
					x: currentClickX,
					y: 64,
					z: currentClickZ,
					label: 'ドロップされたピン',
					desc: 'X: ' + currentClickX + ', Z: ' + currentClickZ + ' の地点'
				},
				type: 'marker',
				label: 'ドロップされたピン',
				desc: 'X: ' + currentClickX + ', Z: ' + currentClickZ + ' の地点',
				setName: 'ピン',
				setKey: 'pin',
				setId: 'pin'
			};
			if (window.showMarkerDetailInSidebar) {
				window.showMarkerDetailInSidebar(pinItem);
			}
		};

		var addPlaceItem = document.getElementById('menu-add-place');
		if (addPlaceItem) {
			addPlaceItem.onclick = function () {
				coordPopup.style.display = 'none';
				window.inesabaWebmap.addPlaceAt({ x: currentClickX + 0.5, z: currentClickZ + 0.5 });
			};
		}

		document.getElementById('menu-share').onclick = function () {
			coordPopup.style.display = 'none';
			var shareUrl = window.location.origin + window.location.pathname +
				'?worldname=' + encodeURIComponent(me.world.name) +
				'&mapname=' + encodeURIComponent(me.maptype.options.name) +
				'&zoom=' + Math.round(map.getZoom()) +
				'&x=' + currentClickX + '&y=64&z=' + currentClickZ;

			if (navigator.clipboard) {
				navigator.clipboard.writeText(shareUrl).then(function () {
					notify('URLをコピーしました');
				});
			} else {
				alert('クリップボードへのアクセスが許可されていません');
			}
		};

		document.getElementById('menu-copy').onclick = function () {
			if (navigator.clipboard) {
				navigator.clipboard.writeText(currentClickX + ' ' + currentClickZ).then(function () {
					coordPopup.style.display = 'none';
					notify('座標をコピーしました');
				});
			}
		};

		document.getElementById('menu-measure').onclick = function () {
			coordPopup.style.display = 'none';
			startMeasure(clickLoc);
		};
	});

	// ---- 距離を測る ----
	// 地図をクリックするたびに点を足し、折れ線の合計距離を出す。
	// 点はワールド座標で持つので、マップタイプ（平面/俯瞰）を切り替えても描き直せる。
	var WALK_SPEED = 4.317;   // ブロック/秒（歩き）
	var SPRINT_SPEED = 5.612; // ブロック/秒（ダッシュ）
	var measure = null;

	function formatNumber(n) {
		return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
	}

	function formatDuration(seconds) {
		if (seconds < 60) {
			return '約' + Math.max(1, Math.round(seconds)) + '秒';
		}
		var m = Math.floor(seconds / 60);
		var s = Math.round((seconds - m * 60) / 10) * 10;
		if (s === 60) { m++; s = 0; }
		return '約' + m + '分' + (s ? s + '秒' : '');
	}

	function measureTotal() {
		var total = 0;
		for (var i = 1; i < measure.points.length; i++) {
			var a = measure.points[i - 1], b = measure.points[i];
			total += Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.z - a.z) * (b.z - a.z));
		}
		return total;
	}

	function drawMeasure() {
		if (!measure) return;
		measure.layer.clearLayers();
		var proj = me.getProjection();
		var latlngs = measure.points.map(function (p) {
			return proj.fromLocationToLatLng({ x: p.x, y: 64, z: p.z });
		});
		if (latlngs.length >= 2) {
			// 白い縁取り＋青い線で、どの地図の上でも見えるように
			L.polyline(latlngs, { color: '#ffffff', weight: 7, opacity: 0.8, interactive: false }).addTo(measure.layer);
			L.polyline(latlngs, { color: '#1a73e8', weight: 3, opacity: 1, interactive: false }).addTo(measure.layer);
		}
		latlngs.forEach(function (ll) {
			L.circleMarker(ll, { radius: 5, color: '#1a73e8', weight: 2, fillColor: '#ffffff', fillOpacity: 1, interactive: false }).addTo(measure.layer);
		});
		updateMeasurePanel();
	}

	function updateMeasurePanel() {
		if (!measure) return;
		var total = measureTotal();
		var n = measure.points.length;
		measure.panel.querySelector('.measure-total').innerHTML = n >= 2
			? '合計 <strong>' + formatNumber(total) + '</strong> ブロック'
			: '<span class="measure-placeholder">― ブロック</span>';
		measure.panel.querySelector('.measure-sub').textContent = n >= 2
			? '徒歩 ' + formatDuration(total / WALK_SPEED) + '・ダッシュ ' + formatDuration(total / SPRINT_SPEED)
			: '';
		measure.panel.querySelector('.measure-hint').textContent = n === 0
			? '地図をクリックして、始点を置いてください'
			: '地図をクリックして、点を追加';
		measure.panel.querySelector('#measure-undo').disabled = (n === 0);
	}

	function startMeasure(start) {
		stopMeasure();
		// 詳細パネルが開いていたら閉じる（スマホでは下のパネルと重なるため）
		if (document.body.classList.contains('detail-active') && window.inesabaCloseDetailPanel) {
			window.inesabaCloseDetailPanel();
		}

		var panel = document.createElement('div');
		panel.id = 'measure-panel';
		panel.innerHTML =
			'<div class="measure-head">' + svgRuler + '<span>距離を測る</span></div>' +
			'<div class="measure-total"></div>' +
			'<div class="measure-sub"></div>' +
			'<div class="measure-hint"></div>' +
			'<div class="measure-actions">' +
			'<button type="button" id="measure-undo">1つ戻す</button>' +
			'<button type="button" id="measure-end">終了</button>' +
			'</div>';
		document.body.appendChild(panel);

		measure = { points: [], layer: L.layerGroup().addTo(map), panel: panel };
		document.body.classList.add('inesaba-measuring');
		// ダブルクリックで点が2つ入ってズームしてしまうのを防ぐ
		if (map.doubleClickZoom) map.doubleClickZoom.disable();

		panel.querySelector('#measure-undo').onclick = function (e) {
			e.stopPropagation();
			if (measure && measure.points.length) {
				measure.points.pop();
				drawMeasure();
			}
		};
		panel.querySelector('#measure-end').onclick = function (e) {
			e.stopPropagation();
			stopMeasure();
		};

		if (start) measure.points.push({ x: start.x, z: start.z });
		drawMeasure();
	}

	function stopMeasure() {
		if (!measure) return;
		map.removeLayer(measure.layer);
		if (measure.panel.parentNode) measure.panel.parentNode.removeChild(measure.panel);
		measure = null;
		document.body.classList.remove('inesaba-measuring');
		if (map.doubleClickZoom) map.doubleClickZoom.enable();
	}

	map.on('click', function (e) {
		if (!measure) return;
		var loc = me.getProjection().fromLatLngToLocation(e.latlng, 64);
		measure.points.push({ x: loc.x, z: loc.z });
		drawMeasure();
	});

	// マップタイプを切り替えたら描き直し、ワールドを変えたら終了
	$(me).bind('mapchanged', function () { drawMeasure(); });
	$(me).bind('worldchanged', function () { stopMeasure(); });

	// Esc は計測の終了だけに使う（検索結果や詳細パネルは閉じない）。
	// capture で先に受け取り、ほかの Esc の処理に渡さない
	document.addEventListener('keydown', function (e) {
		if (e.key === 'Escape' && measure) {
			stopMeasure();
			e.stopPropagation();
		}
	}, true);

	window.inesabaStartMeasure = startMeasure;
	window.inesabaIsMeasuring = function () { return !!measure; };

	// メニュー外のクリック・地図の移動で閉じる
	document.addEventListener('click', function (e) {
		if (!coordPopup.contains(e.target)) {
			coordPopup.style.display = 'none';
		}
	});
	map.on('movestart', function () {
		coordPopup.style.display = 'none';
	});

	// ---- 天気（右下、ズームボタンの左）----
	// ふだんは天気のアイコンと「›」だけ。押すと、ゲーム内の時刻とオンラインの人数も出る（もう一度押すと閉じる）。
	// 時刻は 1 秒ごとに変わってうるさいので、見たい人だけ開く形にしている。開け閉めはブラウザに覚えておく。
	// Dynmap が数秒ごとに受け取っている更新（worldupdated）の hasStorm・isThundering・servertime・currentcount を使う。
	// 通信は増えない。servertime はその日の時刻（tick。0 = 朝6時、1日 = 24000）
	var TICKS_PER_SECOND = 20;
	var INFO_OPEN_KEY = 'inesaba-world-info-open';
	var INFO_CLOUD = '<path d="M6.5 15a4 4 0 0 1 0-8 5.5 5.5 0 0 1 10.6 1.2A3.4 3.4 0 0 1 17.5 15z" fill="#e8eaed" stroke="#80868b"/>';
	var INFO_ICONS = {
		// 晴れ（昼）：黄色い太陽
		sun: '<circle cx="12" cy="12" r="4" fill="#fbbc04" stroke="#f9ab00"/>' +
			'<path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" stroke="#f9ab00"/>',
		// 晴れ（夜）：月
		moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="#c5cae9" stroke="#5c6bc0"/>',
		// 雨：灰色の雲と青いしずく
		rain: INFO_CLOUD + '<path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5" stroke="#4285f4"/>',
		// 雷雨：灰色の雲と黄色いいなずま
		thunder: INFO_CLOUD + '<path d="M13 15.5l-2.5 3.5h3.5L11.5 23" stroke="#f9ab00"/>'
	};
	var INFO_PERSON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"' +
		' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
	var INFO_CHEVRON_SVG = '<svg class="world-info-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
		' stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

	var info = document.createElement('button');
	info.type = 'button';
	info.id = 'world-info';
	info.hidden = true; // データが来て、時刻が進むワールドだと分かるまでは出さない
	info.innerHTML =
		'<svg class="world-info-icon" width="18" height="18" viewBox="0 0 24 24" fill="none"' +
		' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"></svg>' +
		'<span class="world-info-details">' +
			'<span class="world-info-time"></span>' +
			'<span class="world-info-players" hidden>' + INFO_PERSON_SVG + '<span class="world-info-count"></span></span>' +
		'</span>' +
		INFO_CHEVRON_SVG;
	document.body.appendChild(info);
	var infoIcon = info.querySelector('.world-info-icon');
	var infoTime = info.querySelector('.world-info-time');
	var infoPlayers = info.querySelector('.world-info-players');
	var infoCount = info.querySelector('.world-info-count');

	var infoState = null;   // { ticks, at（受け取った時刻）, hasStorm, isThundering, players, advancing }

	// ワールドごとに「時刻が進むか」を覚えておき、次からは確かめるのを待たずにすぐ出す
	// （初めてのワールドだけ、2回分の更新を見比べるまで出さない）
	var ADVANCING_KEY = 'inesaba-world-advancing';
	var advancingMemo = {};
	try { advancingMemo = JSON.parse(localStorage.getItem(ADVANCING_KEY) || '{}') || {}; } catch (e) { advancingMemo = {}; }
	function rememberAdvancing(world, advancing) {
		if (!world || advancingMemo[world.name] === advancing) return;
		advancingMemo[world.name] = advancing;
		try { localStorage.setItem(ADVANCING_KEY, JSON.stringify(advancingMemo)); } catch (e) { /* 覚えられなくても動く */ }
	}

	// 開いているかどうか（前に開いていたら、次に来たときも開いておく）
	var infoOpen = false;
	try { infoOpen = localStorage.getItem(INFO_OPEN_KEY) === '1'; } catch (e) { /* 保存できない環境では毎回閉じた状態 */ }
	info.classList.toggle('open', infoOpen);
	info.setAttribute('aria-expanded', infoOpen ? 'true' : 'false');

	info.addEventListener('click', function () {
		infoOpen = !infoOpen;
		info.classList.toggle('open', infoOpen);
		info.setAttribute('aria-expanded', infoOpen ? 'true' : 'false');
		try { localStorage.setItem(INFO_OPEN_KEY, infoOpen ? '1' : '0'); } catch (e) { /* 覚えられなくても動く */ }
		renderInfo();
	});

	function isDaytime(ticks) {
		// Dynmap 本体（map.js）と同じ判定
		return ticks > 23100 || ticks < 12900;
	}

	// tick を「17:31」の形に
	function formatTicks(ticks) {
		var hours = (Math.floor(ticks / 1000) + 6) % 24;
		var minutes = Math.floor((ticks % 1000) * 60 / 1000);
		return hours + ':' + (minutes < 10 ? '0' : '') + minutes;
	}

	// 前の更新からの経過時間ぶん時計を進めた、今の tick
	function currentTicks() {
		var elapsed = (Date.now() - infoState.at) / 1000;
		return Math.floor(infoState.ticks + elapsed * TICKS_PER_SECOND) % 24000;
	}

	function renderInfo() {
		// ネザー・エンドなど時刻が進まないワールドでは、天気も時刻も変わらないので出さない
		if (!infoState || !infoState.advancing) {
			info.hidden = true;
			return;
		}
		var ticks = currentTicks();
		var day = isDaytime(ticks);
		var kind, label;
		if (infoState.isThundering) {
			kind = 'thunder'; label = '雷雨';
		} else if (infoState.hasStorm) {
			kind = 'rain'; label = '雨';
		} else {
			kind = day ? 'sun' : 'moon'; label = '晴れ';
		}
		if (info._kind !== kind) {
			infoIcon.innerHTML = INFO_ICONS[kind];
			info._kind = kind;
		}

		var worldName = (me.world && (me.world.title || me.world.name)) || '';
		var title = worldName + '　天気：' + label;
		if (infoOpen) {
			// 開いているときだけ時刻と人数を書き換える（閉じているときは見えないので触らない）
			var time = formatTicks(ticks);
			if (infoTime.textContent !== time) infoTime.textContent = time;
			title += '　ゲーム内の時刻：' + time + '（' + (day ? '昼' : '夜') + '）';
			var hasCount = typeof infoState.players === 'number';
			infoPlayers.hidden = !hasCount;
			if (hasCount) {
				var count = String(infoState.players);
				if (infoCount.textContent !== count) infoCount.textContent = count;
				title += '　オンライン：' + count + '人';
			}
			title += '（押すと閉じる）';
		} else {
			title += '（押すと時刻とオンラインの人数を表示）';
		}
		if (info.title !== title) {
			info.title = title;
			info.setAttribute('aria-label', title);
		}
		info.hidden = false;
	}

	// 更新を1つ取り込む。at は更新が届いた時刻
	function handleUpdate(update, at) {
		if (typeof update.servertime !== 'number') return;
		var ticks = update.servertime;
		var advancing;
		if (infoState && at - infoState.at >= 1000) {
			// 1秒以上たっても時刻が同じなら、時刻が進まないワールド（ネザー・エンドなど）
			advancing = ticks !== infoState.ticks;
			rememberAdvancing(me.world, advancing);
		} else if (infoState) {
			advancing = infoState.advancing;
		} else {
			// このワールドの最初の更新：前に確かめたことがあれば、その結果ですぐ出す
			advancing = me.world ? advancingMemo[me.world.name] === true : false;
		}
		infoState = {
			ticks: ticks,
			at: at,
			hasStorm: !!update.hasStorm,
			isThundering: !!update.isThundering,
			players: typeof update.currentcount === 'number' ? update.currentcount : null,
			advancing: advancing
		};
		renderInfo();
	}

	// 更新を頼んだときのワールド（js/inesaba.js が覚えている）。
	// ワールドを切り替える前に頼んだ分の結果は使わない
	function requestedWorld() {
		return window.inesabaUpdates ? window.inesabaUpdates.requestWorld : me.world;
	}

	$(me).bind('worldupdated', function (event, update) {
		if (requestedWorld() !== me.world) return;
		handleUpdate(update, Date.now());
	});

	// このファイルが読み込まれる前に届いていた更新を使う（最初の更新を取り逃さないように）
	var lastUpdate = window.inesabaUpdates && window.inesabaUpdates.last;
	if (lastUpdate && lastUpdate.world === me.world) {
		handleUpdate(lastUpdate.update, lastUpdate.at);
	}

	// ワールドを変えたら、時刻が進むかどうかを見直す
	$(me).bind('worldchanged', function () {
		infoState = null;
		renderInfo();
	});

	// 更新の間も時計を進める（ゲーム内の1分は現実の約0.8秒）。昼⇔夜でアイコンも変わる
	setInterval(function () {
		if (infoState && infoState.advancing) renderInfo();
	}, 500);
})();
