/*
 * いねさばマップ：地図本体への追加（以前は js/map.js に直接書いていたもの）
 *   - ズーム操作の細かさ（ホイール・ピンチ）
 *   - 左下の縮尺バー
 *   - 右クリックメニュー（ピンを刺す・共有する・座標をコピー）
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
	map.options.zoomDelta = 0.2;
	map.options.wheelPxPerZoomLevel = 80;
	map.options.wheelDebounceTime = 40;

	// ---- 縮尺バー（左下）----
	var scaleDiv = document.createElement('div');
	scaleDiv.id = 'scale-bar';
	scaleDiv.style.cssText = 'position: fixed; bottom: 10px; left: 10px; padding: 4px 8px; font-size: 11px; z-index: 9999; font-family: Arial, sans-serif; color: #fff; text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000;';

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
		if (niceDistance >= 1000) {
			scaleText.textContent = (niceDistance / 1000) + ' km';
		} else {
			scaleText.textContent = niceDistance + ' ブロック';
		}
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
			'<div id="menu-share" style="' + menuItemStyle + '" ' + menuItemHover + '>' + svgShare + '共有する</div>' +
			'<div id="menu-copy" style="' + menuItemStyle + 'border-bottom: none;" ' + menuItemHover + '>' + svgCopy + '座標をコピー</div>';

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
	});

	// メニュー外のクリック・地図の移動で閉じる
	document.addEventListener('click', function (e) {
		if (!coordPopup.contains(e.target)) {
			coordPopup.style.display = 'none';
		}
	});
	map.on('movestart', function () {
		coordPopup.style.display = 'none';
	});
})();
