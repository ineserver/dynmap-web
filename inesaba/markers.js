/*
 * いねさばマップのマーカー表示
 *
 * Dynmap 標準の js/markers.js をもとに、いねさば用の見た目
 * （ピン形のマーカー、広告の2行ラベル、市町村・字の点線とラベル、
 *   クリックで左の詳細パネルを開く）に変えたもの。
 * js/inesaba-markers.js から読み込まれ、window.InesabaMarkers として起動される。
 *
 * Dynmap 本体の markers.js が大きく変わった場合（新しいマーカーの種類が増えた等）は、
 * 本体の変更をこのファイルにも取り込む。
 */

var dynmapmarkersets = {};

window.InesabaMarkers = function (dynmap, configuration) {
	var me = this;

	function removeAllMarkers() {
		$.each(dynmapmarkersets, function (setname, set) {
			$.each(set.markers, function (mname, marker) {
				deleteMarker(set, marker);
			});
			set.markers = {};
			$.each(set.areas, function (aname, area) {
				deleteMarker(set, area);
			});
			set.areas = {};
			$.each(set.lines, function (lname, line) {
				deleteMarker(set, line);
			});
			set.lines = {};
			$.each(set.circles, function (cname, circle) {
				deleteMarker(set, circle);
			});
			set.circles = {};
		});
	}

	// ■ Web マップの「場所」（webmap.js が API から読む）を、Dynmap のマーカーと同じピンで出す
	//   externalSets … セット ID → { label, color, glyph, priority, minzoom, markers: { ID: { label, x, y, z, icon, desc, world, ... } } }
	//                   label は HTML として出るので、webmap.js がエスケープしてから渡す
	//   hiddenLegacy … 'セットID/マーカーID' → true（場所に写したので、Dynmap のマーカーは出さない）
	var externalSets = {};
	var hiddenLegacy = {};
	var currentWorld = dynmap.world ? dynmap.world.name : null;

	function isHiddenLegacy(setId, id) {
		return hiddenLegacy[setId + '/' + id] === true;
	}

	// 外部のセットを作り直す（今のワールドのマーカーだけ出す）
	function applyExternalSets() {
		$.each(dynmapmarkersets, function (setId, set) {
			if (!set.external) return;
			$.each(set.markers, function (id, m) { deleteMarker(set, m); });
			dynmap.removeFromLayerSelector(set.layergroup);
			dynmap.map.removeLayer(set.layergroup);
			delete dynmapmarkersets[setId];
		});
		// 場所に写したマーカーは消す
		$.each(hiddenLegacy, function (key) {
			var i = key.indexOf('/');
			var set = dynmapmarkersets[key.slice(0, i)];
			var id = key.slice(i + 1);
			if (set && set.markers && set.markers[id]) {
				deleteMarker(set, set.markers[id]);
				delete set.markers[id];
			}
		});
		$.each(externalSets, function (setId, def) {
			PIN_SET_STYLES[setId] = { color: def.color || PIN_DEFAULT_STYLE.color, glyph: def.glyph || 'dot' };
			if (def.priority) SET_PRIORITY[setId] = def.priority;
			if (def.square) SQUARE_MARKER_SETS[setId] = true;
			var ms = {
				id: setId, label: def.label, hide: false, layerprio: def.layerprio || 0,
				minzoom: def.minzoom == null ? -1 : def.minzoom, maxzoom: -1, showlabels: true,
				markers: {}, areas: {}, lines: {}, circles: {}, external: true
			};
			createMarkerSet(ms);
			dynmapmarkersets[setId] = ms;
			$.each(def.markers || {}, function (id, m) {
				if (m.world && m.world !== currentWorld) return;
				ms.markers[id] = $.extend({ dim: '16x16', minzoom: -1, maxzoom: -1, markup: false }, m, { id: id });
				createMarker(ms, ms.markers[id]);
			});
		});
		$(dynmap).trigger('markersupdated', [dynmapmarkersets]);
	}

	// マーカーを全部作り直す（保存した場所が変わって、ピン⇔丸いアイコンが入れかわるとき。webmap.js から呼ぶ）
	window.inesabaRedrawMarkers = function () {
		$.each(dynmapmarkersets, function (setId, set) {
			$.each(set.markers || {}, function (id, m) {
				if (m.our_layer) createMarker(set, m, m.timestamp);
			});
		});
		scheduleRelayout();
	};

	// webmap.js から呼ぶ。glyphs は絵柄の追加（名前 → 24×24 の線画）
	window.inesabaSetExternalMarkers = function (sets, hidden, glyphs) {
		externalSets = sets || {};
		hiddenLegacy = hidden || {};
		if (glyphs) $.extend(PIN_GLYPHS, glyphs);
		applyExternalSets();
	};

	function loadmarkers(world) {
		removeAllMarkers();
		currentWorld = world;
		var url = concatURL(dynmap.options.url.markers, '_markers_/marker_' + world + '.json');

		$.getJSON(url, function (data) {
			var ts = data.timestamp;
			$.each(data.sets, function (name, markerset) {
				if (markerset.showlabels == undefined) markerset.showlabels = configuration.showlabel;
				var ms = dynmapmarkersets[name];
				if (!ms) {
					ms = {
						id: name, label: markerset.label, hide: markerset.hide, layerprio: markerset.layerprio, minzoom: markerset.minzoom || -1, maxzoom: markerset.maxzoom || -1,
						showlabels: markerset.showlabels, markers: {}, areas: {}, lines: {}, circles: {}
					};
					createMarkerSet(ms, ts);
				}
				else {
					if (ms.label != markerset.label) {
						ms.label = markerset.label;
						dynmap.addToLayerSelector(ms.layergroup, ms.label, ms.layerprio || 0);
					}
					ms.markers = {};
					ms.areas = {};
					ms.lines = {};
					ms.circles = {};
					ms.hide = markerset.hide;
					ms.showlabels = markerset.showlabels;
					ms.timestamp = ts;
				}
				dynmapmarkersets[name] = ms;
				$.each(markerset.markers, function (mname, marker) {
					if (isHiddenLegacy(name, mname)) return;   // 場所に写したもの
					ms.markers[mname] = {
						id: mname,
						label: marker.label, markup: marker.markup, x: marker.x, y: marker.y, z: marker.z,
						icon: marker.icon, desc: marker.desc, dim: marker.dim, minzoom: marker.minzoom || -1, maxzoom: marker.maxzoom || -1
					};
					createMarker(ms, ms.markers[mname], ts);
				});
				$.each(markerset.areas, function (aname, area) {
					ms.areas[aname] = {
						label: area.label, markup: area.markup, desc: area.desc, x: area.x, z: area.z,
						ytop: area.ytop, ybottom: area.ybottom, color: area.color, weight: area.weight, opacity: area.opacity,
						fillcolor: area.fillcolor, fillopacity: area.fillopacity, minzoom: area.minzoom || -1, maxzoom: area.maxzoom || -1
					};
					createArea(ms, ms.areas[aname], ts);
				});
				$.each(markerset.lines, function (lname, line) {
					ms.lines[lname] = {
						label: line.label, markup: line.markup, desc: line.desc, x: line.x, y: line.y, z: line.z,
						color: line.color, weight: line.weight, opacity: line.opacity, minzoom: line.minzoom || -1, maxzoom: line.maxzoom || -1
					};
					createLine(ms, ms.lines[lname], ts);
				});
				$.each(markerset.circles, function (cname, circle) {
					ms.circles[cname] = {
						label: circle.label, markup: circle.markup, desc: circle.desc, x: circle.x, y: circle.y, z: circle.z,
						xr: circle.xr, zr: circle.zr, color: circle.color, weight: circle.weight, opacity: circle.opacity,
						fillcolor: circle.fillcolor, fillopacity: circle.fillopacity, minzoom: circle.minzoom || -1, maxzoom: circle.maxzoom || -1
					};
					createCircle(ms, ms.circles[cname], ts);
				});
			});

			// Web マップの場所も、このワールドの分を出し直す（markersupdated もここで出る）
			applyExternalSets();

			// マップのズームイベントを設定してcitiesラベルの表示を更新
			if (!dynmap._citiesZoomListenerAdded) {
				dynmap._citiesZoomListenerAdded = true;
				dynmap.map.on('zoomend', function () {
					var zoom = dynmap.map.getZoom();
					if (dynmapmarkersets.cities && dynmapmarkersets.cities.areas) {
						$.each(dynmapmarkersets.cities.areas, function (aname, area) {
							updateMarker(dynmapmarkersets.cities, area, zoom);
						});
					}
				});
			}
		});
	}

	function getPosition(marker) {
		return dynmap.getProjection().fromLocationToLatLng({ x: marker.x, y: marker.y, z: marker.z });
	}

	// 電車の線画（24×24）。上のカテゴリのボタン（custom-search.js の CATEGORIES）・ピンと同じ形
	var STATION_GLYPH = '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14M8.5 13.5h.01M15.5 13.5h.01M8 21l2-4M16 21l-2-4"/>';

	// SVGアイコン生成関数
	// iconName：Web マップの場所は 'g:絵柄の名前'（webmap.js が付ける）
	function createSVGIcon(setId, size, iconName) {
		size = size || 16;
		var svg = '';

		// Web マップの場所（wm_ で始まるセット）：カテゴリの色の丸に、白い絵柄（iconName があればそれ）
		var ext = PIN_SET_STYLES[setId];
		if (setId && setId.indexOf('wm_') === 0 && ext && !SQUARE_MARKER_SETS[setId]) {
			var glyph = PIN_GLYPHS[glyphNameOf(iconName) || ext.glyph] || PIN_GLYPHS.dot;
			svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 16 16">' +
				'<circle cx="8" cy="8" r="7.2" fill="' + ext.color + '" stroke="#FFFFFF" stroke-width="1.2"/>' +
				'<g transform="translate(3 3) scale(0.4167)" fill="none" stroke="#FFFFFF" style="color:#fff" stroke-width="2.4"' +
				' stroke-linecap="round" stroke-linejoin="round">' + glyph + '</g></svg>';
			return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
		}

		// カテゴリ別のSVGアイコン
		if (setId === 'station' || SQUARE_MARKER_SETS[setId]) {
			// 駅 - 黒い角丸四角に、上のカテゴリのボタン（駅）・ピンと同じ電車の線画を白で
			svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 16 16">' +
				'<rect x="1" y="1" width="14" height="14" rx="3" fill="#000000" stroke="#FFFFFF" stroke-width="1.5"/>' +
				'<g transform="translate(2 2) scale(0.5)" fill="none" stroke="#FFFFFF" style="color:#fff" stroke-width="2.4"' +
				' stroke-linecap="round" stroke-linejoin="round">' + (PIN_GLYPHS[glyphNameOf(iconName)] || STATION_GLYPH) + '</g>' +
				'</svg>';
		} else if (setId === 'public') {
			// 公共施設 - 白縁+灰色円+白丸
			svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 16 16">' +
				'<circle cx="8" cy="8" r="7" fill="#808080" stroke="#FFFFFF" stroke-width="2"/>' +
				'<circle cx="8" cy="8" r="3" fill="#FFFFFF"/>' +
				'</svg>';
		} else if (setId === 'residential') {
			// 住宅街 - 白縁+茶色の円+白丸
			svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 16 16">' +
				'<circle cx="8" cy="8" r="7" fill="#8D6E63" stroke="#FFFFFF" stroke-width="2"/>' +
				'<circle cx="8" cy="8" r="3" fill="#FFFFFF"/>' +
				'</svg>';
		} else if (setId === 'commercial') {
			// 商業施設 - 白縁+青い円+白丸（小売の色）
			svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 16 16">' +
				'<circle cx="8" cy="8" r="7" fill="#1A73E8" stroke="#FFFFFF" stroke-width="2"/>' +
				'<circle cx="8" cy="8" r="3" fill="#FFFFFF"/>' +
				'</svg>';
		} else if (setId === 'ads') {
			// 広告 - 白縁+青い四角+白丸(大きめ)（小売の色）
			svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 16 16">' +
				'<rect x="2" y="2" width="12" height="12" rx="2" fill="#1A73E8" stroke="#FFFFFF" stroke-width="2"/>' +
				'<circle cx="8" cy="8" r="3" fill="#FFFFFF"/>' +
				'</svg>';
		} else {
			// デフォルトのマーカーアイコン - 白縁+赤い円+白丸
			svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 16 16">' +
				'<circle cx="8" cy="8" r="7" fill="#E74C3C" stroke="#FFFFFF" stroke-width="2"/>' +
				'<circle cx="8" cy="8" r="3" fill="#FFFFFF"/>' +
				'</svg>';
		}

		// SVGをBase64エンコード
		return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
	}


	// グローバルに公開（検索結果の一覧・詳細パネルのアイコンで使う）
	window.createMarkerSVGIcon = createSVGIcon;
	// ピンの SVG（プレイヤーのピンなど、webmap.js でも同じ形を使う）。関数の宣言は下にあるが、巻き上げで使える
	window.inesabaPinSvg = function (glyphName) { return pinSvg(glyphName); };

	// ■ 地図上のマーカーのピン（白いしずく形の中に色の丸と白い絵柄）
	// 形は Fable がデザインしたもの（角の丸みが 50%/50%/50%/10% の正方形を -45° 回したしずく形）。
	// CSS で白いしずくと色の丸を別々の要素にすると、画面の画素に合わせるときに別々に動き、
	// 色の丸が右や下に最大 1 画素ほどずれて見える。そこで 1 枚の SVG にまとめて描く。
	// 色はマーカーセット（カテゴリ）で、絵柄はマーカーに設定された Dynmap のアイコン名で決める。
	// アイコン名が default などで対応表にないときは、カテゴリの絵柄にする。
	var PIN_BASE = 24;          // SVG の座標の大きさ（実際の大きさは CSS の --pin-s）
	var PIN_RIM = 2;            // 白いふちの太さ
	var PIN_GLYPH_RATIO = 0.76; // 絵柄の大きさ（色の丸の直径に対する割合）
	var PIN_TIP = 0.6657;       // 丸の中心から先端まで（大きさに対する割合。先端の丸み 10% ぶん引いた値）
	var PIN_SET_STYLES = {
		// 色は custom-search.js のカテゴリと同じ（小売は青・公共はグレー・住宅は茶色・交通は黒）
		station: { color: '#202124', glyph: 'train' },
		ads: { color: '#1a73e8', glyph: 'bag' },
		commercial: { color: '#1a73e8', glyph: 'bag' },
		public: { color: '#7b7f85', glyph: 'facility' },
		residential: { color: '#8d6e63', glyph: 'house' }
	};
	var PIN_DEFAULT_STYLE = { color: '#e74c3c', glyph: 'dot' };
	// Dynmap のアイコン名 → 絵柄
	var PIN_ICON_GLYPHS = {
		station: 'train', bank: 'facility', bookshelf: 'book', cart: 'cart', truck: 'truck',
		house: 'house', bighouse: 'house', building: 'office', world: 'globe'
	};
	// 絵柄（24×24 の線画。白い線で描く）
	var PIN_GLYPHS = {
		train: STATION_GLYPH,
		bag: '<path d="M5.5 8h13l-1 12.5h-11z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
		facility: '<path d="M3 9.5L12 4l9 5.5"/><path d="M5.5 10v8M10 10v8M14 10v8M18.5 10v8M3 20.5h18"/>',
		office: '<rect x="6" y="3" width="12" height="18" rx="1"/><path d="M10 7h.01M14 7h.01M10 11h.01M14 11h.01M10 15h.01M14 15h.01M11 21v-3h2v3"/>',
		house: '<path d="M3.5 11L12 4l8.5 7"/><path d="M6 9v11h12V9"/><path d="M10 20v-5h4v5"/>',
		book: '<path d="M3 5h6a3 3 0 0 1 3 3v12a2.5 2.5 0 0 0-2.5-2.5H3z"/><path d="M21 5h-6a3 3 0 0 0-3 3v12a2.5 2.5 0 0 1 2.5-2.5H21z"/>',
		cart: '<path d="M3 4h2.5l2.2 10.5h10.3L20 7H7"/><circle cx="9.5" cy="19" r="1.5"/><circle cx="16.5" cy="19" r="1.5"/>',
		truck: '<path d="M2 6h11v10H2z"/><path d="M13 9h4.5l3.5 3.5V16h-8"/><circle cx="6" cy="17.5" r="1.8"/><circle cx="16.5" cy="17.5" r="1.8"/>',
		globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>',
		dot: '<circle cx="12" cy="12" r="4" fill="currentColor"/>'
	};

	// 'g:名前' の形なら、その絵柄の名前（Web マップの場所）
	function glyphNameOf(iconName) {
		if (iconName && iconName.indexOf('g:') === 0 && PIN_GLYPHS[iconName.slice(2)]) return iconName.slice(2);
		return null;
	}

	function pinStyleFor(setId, iconName) {
		var base = PIN_SET_STYLES[setId] || PIN_DEFAULT_STYLE;
		var glyph = glyphNameOf(iconName) || (iconName && PIN_ICON_GLYPHS[iconName]) || base.glyph;
		return { color: base.color, glyph: glyph };
	}

	// カテゴリの絞り込みに当てはまるか（セットで決まるもの、または「保存済み」のように webmap.js が決めるもの）
	function isFilterHit(setId, marker) {
		if (window.inesabaFilterSets && window.inesabaFilterSets.indexOf(setId) >= 0) return true;
		return !!(window.inesabaFilterMatch && window.inesabaFilterMatch(setId, marker));
	}
	window.inesabaIsFilterHit = isFilterHit;

	// ピンの SVG。丸の中心が (h, h)、先端が下の真ん中 (h, 高さ) に来る
	function pinSvg(glyphName) {
		var s = PIN_BASE, h = s / 2, r = s * 0.1, height = +(h + s * PIN_TIP).toFixed(3);
		// 回す前の正方形：左下の角だけ丸みが小さい（ここが先端になる）
		var drop = 'M' + h + ' 0A' + h + ' ' + h + ' 0 0 1 ' + s + ' ' + h + 'A' + h + ' ' + h + ' 0 0 1 ' + h + ' ' + s +
			'L' + r + ' ' + s + 'A' + r + ' ' + r + ' 0 0 1 0 ' + (s - r) + 'L0 ' + h + 'A' + h + ' ' + h + ' 0 0 1 ' + h + ' 0Z';
		var g = (s - PIN_RIM * 2) * PIN_GLYPH_RATIO, gx = +(h - g / 2).toFixed(3);
		return '<svg class="map-pin" viewBox="0 0 ' + s + ' ' + height + '" aria-hidden="true">' +
			'<path d="' + drop + '" fill="#fff" transform="rotate(-45 ' + h + ' ' + h + ')"/>' +
			'<circle class="map-pin__dot" cx="' + h + '" cy="' + h + '" r="' + (h - PIN_RIM) + '"/>' +
			'<g transform="translate(' + gx + ' ' + gx + ') scale(' + +(g / 24).toFixed(4) + ')" fill="none" stroke="#fff" style="color:#fff"' +
			' stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' + PIN_GLYPHS[glyphName] + '</g></svg>';
	}

	// 今までどおりの四角いアイコンで出すマーカーセット（カテゴリで絞り込んだときだけピンになる）
	var SQUARE_MARKER_SETS = { station: true };
	var CIRCLE_SIZE = 20;   // 丸いアイコン（ホーム・保存した場所）の大きさ
	var CIRCLE_LABEL_MIN_ZOOM = 4;   // 丸いアイコンの名前は、これより引いているときは出さない（アイコンだけ）

	// 丸いアイコン（白い縁の中に色の丸と白い絵柄）。Google マップのホーム・保存した場所と同じ形
	function circleIcon(color, glyphName, size) {
		var glyph = PIN_GLYPHS[glyphName] || PIN_GLYPHS.dot;
		var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 24 24">' +
			'<circle cx="12" cy="12" r="11.5" fill="#FFFFFF"/>' +
			'<circle cx="12" cy="12" r="9.5" fill="' + color + '"/>' +
			'<g transform="translate(4.2 4.2) scale(0.65)" fill="none" stroke="#FFFFFF" style="color:#fff" stroke-width="2.6"' +
			' stroke-linecap="round" stroke-linejoin="round">' + glyph + '</g></svg>';
		return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
	}

	// マーカーの見た目（ピン。駅は四角いアイコン、ホーム・保存した場所は丸いアイコンも）を作る。
	// marker の div（.mapMarker）には色を --pin-color で渡す
	function createPinElement(markerDiv, set, marker) {
		var style = pinStyleFor(set.id, marker.icon);
		// 丸いアイコンにするか（webmap.js が決める。{ color, glyph } か null）
		var circle = window.inesabaCircleStyle ? window.inesabaCircleStyle(set, marker) : null;
		// 作った直後は隠しておき、relayoutMarkers が置き場所を決めてから出す
		// （Dynmap はズームのたびにマーカーを作り直すので、決める前の全部が一瞬見えてしまう）
		markerDiv.classList.add('has-pin', 'layout-pending');
		markerDiv.setAttribute('data-set', set.id);
		markerDiv.style.setProperty('--pin-color', style.color);

		var frag = document.createDocumentFragment();
		var holder = document.createElement('div');
		holder.innerHTML = pinSvg(style.glyph);
		frag.appendChild(holder.firstChild);

		// 四角・丸のアイコンは、ふだんはピンの代わりに出す（カテゴリで絞り込んで当てはまったときはピン）
		if (SQUARE_MARKER_SETS[set.id] || circle) {
			markerDiv.classList.add('square-marker');
			if (circle) markerDiv.classList.add('circle-marker');
			var square = document.createElement('img');
			square.className = 'marker-square';
			square.alt = '';
			square.src = circle ? circleIcon(circle.color, circle.glyph, CIRCLE_SIZE) : createSVGIcon(set.id, 16, marker.icon);
			frag.appendChild(square);
		}

		// カテゴリで絞り込み中・選んだ場所の印（custom-search.js が決める）。
		// マーカーは地図を動かすと作り直されるので、作るたびに付け直す
		if (isFilterHit(set.id, marker)) {
			markerDiv.classList.add('filter-hit');
		}
		if (window.inesabaSelectedMarker === marker) {
			markerDiv.classList.add('is-selected');
		}
		// 保存した場所のしるしなど（webmap.js）
		if (window.inesabaDecorateMarker) window.inesabaDecorateMarker(markerDiv, set, marker);
		return frag;
	}

	// ■ マーカーの出し方（Google マップ風）
	// 優先度の高いものから順に置き、すでに置いたものと重なるかを見る。
	//   0. 住宅街 … 最重要。どんなときも必ず出し、名前も隠さない（右がふさがっていれば左）
	//   1. 選んだ場所（大きな赤いピン）… 必ず出す。名前も動かさない
	//   2. カテゴリの絞り込みで当てはまるもの … ピンは必ず出す
	//   （ここで、はっきり見えている市町村の名前を置く）
	//   3. スポーン地点 → 4. 駅 → 5. 広告 → 6. お店 → 7. 施設
	//   最後に、最小ズームより引いているもの（同じカテゴリの順で）
	// 1 つのマーカーは、ピン → 名前を右 → だめなら左 → だめなら名前だけ隠す、の順に試す。
	// ほかのピンと重なるピンは、ピンごと隠す。最小ズームより引いているものは、名前まで出せるときだけ出す。
	// 同じカテゴリの中は登録順（地図を動かすたびに出る名前が入れ替わらないように）
	var MARKER_EXTRA_ZOOM = 2;  // 最小ズームより何段階引いたところまで、空いていれば出すか
	var LAYOUT_PAD = 4;         // ピン・名前のまわりにとる余白
	// 画面の外も、上下左右に画面 1 枚ぶんまでは置き場所を決めておく（地図を動かして入ってきたときにすぐ出るように）
	var SET_PRIORITY = { markers: 3, station: 4, ads: 5, commercial: 6, public: 7 };
	var TOP_PRIORITY_SET = 'residential';  // 最重要のマーカーセット（何よりも先に置き、隠さない）
	var SELECTED_PIN = { w: 28, h: 37 };  // 選んだ場所の赤いピンの大きさ（custom-search.js と同じ）

	// 路線を出している間の、空港 1・駅 2・バス停 3（それ以外・路線を出していないときは 0）。railway.js が決める
	function pinRank(set, marker) {
		return window.inesabaPinRank ? (window.inesabaPinRank(set.id, marker) || 0) : 0;
	}

	// 路線の表示を切りかえたとき（railway.js から）：出す・出さない、重なり順、置き場所をやり直す
	window.inesabaRefreshPinRanks = function () {
		if (!dynmap.map) return;
		var zoom = dynmap.map.getZoom();
		$.each(dynmapmarkersets, function (setname, set) {
			$.each(set.markers || {}, function (mname, marker) {
				updateMarker(set, marker, zoom, true);
			});
		});
		scheduleRelayout();
	};

	function overlaps(a, list) {
		for (var i = 0; i < list.length; i++) {
			var b = list[i];
			if (a.l < b.r + LAYOUT_PAD && a.r + LAYOUT_PAD > b.l && a.t < b.b + LAYOUT_PAD && a.b + LAYOUT_PAD > b.t) return true;
		}
		return false;
	}

	function relayoutMarkers() {
		var map = dynmap.map;
		if (!map) return;
		var size = map.getSize();
		var margin = Math.max(size.x, size.y);
		var mapRect = map.getContainer().getBoundingClientRect();
		var filterSets = window.inesabaFilterSets;
		var selected = window.inesabaSelectedMarker;
		var items = [];
		var cityRects = [];
		var order = 0;

		$.each(dynmapmarkersets, function (setId, set) {
			if (!set.layergroup || !map.hasLayer(set.layergroup)) return;

			// 市町村の大きな名前（ズームアウトしてはっきり見えている間だけ、重なりの判定に入れる）
			if (set.id === 'cities') {
				$.each(set.areas || {}, function (id, area) {
					var lm = area.label_marker;
					var el = lm && set.layergroup.hasLayer(lm) && lm.getElement ? lm.getElement() : null;
					if (!el || parseFloat(el.style.opacity || '1') < 0.5) return;
					var span = el.querySelector('.markerName-show');
					if (!span) return;
					var r = span.getBoundingClientRect();
					cityRects.push({ l: r.left - mapRect.left, t: r.top - mapRect.top, r: r.right - mapRect.left, b: r.bottom - mapRect.top });
				});
			}

			$.each(set.markers || {}, function (id, marker) {
				var layer = marker.our_layer;
				if (!layer || !set.layergroup.hasLayer(layer)) return;
				var el = layer.getElement ? layer.getElement() : null;
				if (!el) return;
				order++;
				var pt = map.latLngToContainerPoint(layer.getLatLng());
				// 遠くのものは触らない（まだ置き場所を決めていないものは、隠れたまま）
				if (pt.x < -margin || pt.y < -margin || pt.x > size.x + margin || pt.y > size.y + margin) return;
				el.classList.remove('label-left', 'label-hidden', 'declutter-hidden', 'layout-pending');
				var isSelected = marker === selected;
				var isHit = isFilterHit(set.id, marker);
				var rank = pinRank(set, marker);
				var isTop = !!rank || set.id === TOP_PRIORITY_SET || marker.top === true;   // Web マップの住宅街も最重要
				var prio = SET_PRIORITY[set.id] || 9;
				if (rank) prio = rank - 10;   // 路線を出している間は、空港 → 駅 → バス停 を住宅街より先に置く
				else if (isTop) prio = 0;
				else if (isSelected) prio = 1;
				else if (isHit) prio = 2;
				else if (marker._belowMin) prio += 10;
				items.push({ el: el, pt: pt, prio: prio, order: order, isSelected: isSelected, isHit: isHit, isTop: isTop, isRank: !!rank, belowMin: prio > 10 });
			});
		});

		// 大きさはクラスを外した状態で、まとめて測る
		items.forEach(function (it) {
			var label = it.el.querySelector('.markerName_ads_container') || it.el.querySelector('.markerName-show');
			it.labelW = label ? label.offsetWidth : 0;
			it.labelH = label ? label.offsetHeight : 0;
			it.square = it.el.classList.contains('square-marker') && !((filterSets || window.inesabaFilterMatch) && it.isHit && !it.el.classList.contains('circle-marker'));
			it.half = it.el.classList.contains('circle-marker') ? CIRCLE_SIZE / 2 : 8;   // 四角は 16px、丸は CIRCLE_SIZE
			// ホーム・保存した場所（丸いアイコン）は、引いているときは名前を出さない（選んでいるときは出す）
			if (it.el.classList.contains('circle-marker') && !it.isSelected && map.getZoom() < CIRCLE_LABEL_MIN_ZOOM) {
				it.labelW = 0;
				it.noLabel = true;
			}
			it.s = parseFloat(getComputedStyle(it.el).getPropertyValue('--pin-s')) || 22;
		});
		items.sort(function (a, b) { return a.prio - b.prio || a.order - b.order; });

		var placed = [];
		var citiesAdded = false;
		items.forEach(function (it) {
			if (!citiesAdded && it.prio > 2) {
				placed = placed.concat(cityRects);
				citiesAdded = true;
			}
			var x = it.pt.x, y = it.pt.y, pin, labelOffset, labelCy;
			if (it.isSelected) {
				pin = { l: x - SELECTED_PIN.w / 2, r: x + SELECTED_PIN.w / 2, t: y - SELECTED_PIN.h, b: y };
			} else if (it.square) {
				pin = { l: x - it.half, r: x + it.half, t: y - it.half, b: y + it.half };
			} else {
				pin = { l: x - it.s / 2, r: x + it.s / 2, t: y - it.s * 1.1657, b: y };
			}
			// 名前の位置（dynmap_style.css と同じ）：四角は 8px 横・高さは場所と同じ、ピンは丸の横・丸の中心の高さ
			if (it.square) {
				labelOffset = it.half; labelCy = y;
			} else {
				labelOffset = it.s / 2; labelCy = y - it.s * 0.6657;
			}
			if (!it.isTop && !it.isSelected && !it.isHit && overlaps(pin, placed)) {
				it.el.classList.add('declutter-hidden');
				return;
			}
			if (!it.labelW) {
				if (it.noLabel) it.el.classList.add('label-hidden');
				placed.push(pin);
				return;
			}
			var right = { l: x + labelOffset, r: x + labelOffset + it.labelW, t: labelCy - it.labelH / 2, b: labelCy + it.labelH / 2 };
			var left = { l: x - labelOffset - it.labelW, r: x - labelOffset, t: right.t, b: right.b };
			if (it.isSelected || !overlaps(right, placed)) {
				placed.push(pin, right);
			} else if (!overlaps(left, placed)) {
				it.el.classList.add('label-left');
				placed.push(pin, left);
			} else if (it.isRank) {
				// 路線を出している間の空港・駅・バス停は、ピンは必ず出す。名前は左右どちらもふさがっていたら隠す（駅名どうしが重ならないように）
				it.el.classList.add('label-hidden');
				placed.push(pin);
			} else if (it.isTop) {
				// 最重要のマーカーは、左右どちらもふさがっていても名前を隠さない（右に出す）
				placed.push(pin, right);
			} else if (it.belowMin) {
				it.el.classList.add('declutter-hidden');
			} else {
				it.el.classList.add('label-hidden');
				placed.push(pin);
			}
		});
	}

	// 地図を動かし終わったとき・マーカーが増減したときなどに置き直す。
	// ズームでマーカーが一斉に作り直されるときも 1 回にまとめ、画面に描かれる前（今の処理が終わった直後）に行う
	var relayoutQueued = false;
	function scheduleRelayout() {
		if (relayoutQueued) return;
		relayoutQueued = true;
		Promise.resolve().then(function () {
			relayoutQueued = false;
			relayoutMarkers();
		});
	}
	window.inesabaRelayoutMarkers = scheduleRelayout;
	dynmap.map.on('moveend zoomend resize layeradd layerremove', scheduleRelayout);
	$(dynmap).bind('markersupdated mapchanged', scheduleRelayout);

	// 広告のdescから情報を抽出するヘルパー関数
	function parseAdDescription(desc) {
		if (!desc) return null;

		var result = {
			shopName: '',
			shopDescription: '',
			shopOwner: '',
			shopPr: ''
		};

		// DOMParser で解析する（画像の読み込みやイベント属性が動かない、切り離された文書になる）
		// ※ 戻り値は textContent（ただの文字列）なので、HTML に差し込むときは必ずエスケープすること
		var tempDiv = new DOMParser().parseFromString('<!DOCTYPE html><body>' + desc + '</body>', 'text/html').body;

		// クラス名がある場合はクラス名で検索
		var nameEl = tempDiv.querySelector('.shop-name');
		var descEl = tempDiv.querySelector('.shop-description');
		var ownerEl = tempDiv.querySelector('.shop-owner');
		var prEl = tempDiv.querySelector('.shop-pr');

		if (nameEl || descEl || ownerEl || prEl) {
			// クラス名がある場合
			if (nameEl) result.shopName = nameEl.textContent.trim();
			if (descEl) result.shopDescription = descEl.textContent.trim();
			if (ownerEl) result.shopOwner = ownerEl.textContent.trim();
			if (prEl) result.shopPr = prEl.textContent.trim();
		} else {
			// クラス名がない場合は、div要素の順序でパース
			var children = [];
			var rootDiv = tempDiv.querySelector('div');
			if (rootDiv && rootDiv.querySelectorAll(':scope > div').length > 0) {
				children = rootDiv.querySelectorAll(':scope > div');
			} else {
				children = tempDiv.querySelectorAll(':scope > div');
			}

			if (children.length >= 4) {
				result.shopName = children[0].textContent.trim();
				result.shopDescription = children[1].textContent.trim();
				result.shopOwner = children[2].textContent.trim();
				result.shopPr = children[3].textContent.trim();
			} else if (children.length === 3) {
				// commercial対応: 店舗名, 説明, オーナー
				result.shopName = children[0].textContent.trim();
				result.shopDescription = children[1].textContent.trim();
				result.shopOwner = children[2].textContent.trim();
			} else if (children.length >= 2) {
				// 最低限: 店舗名, PR (または最後の要素)
				result.shopName = children[0].textContent.trim();
				result.shopPr = children[children.length - 1].textContent.trim();
			}
		}

		// 少なくとも店舗名かPR文か説明があれば有効とみなす
		if (result.shopName || result.shopPr || result.shopDescription) {
			return result;
		}

		return null;
	}

	// グローバルに公開（custom-search.jsから利用）
	window.parseAdDescription = parseAdDescription;

	function createMarker(set, marker, ts) {

		if (marker.our_layer) {
			set.layergroup.removeLayer(marker.our_layer);
			delete marker.our_layer;
			marker.our_layer = null;
		}

		var markerPosition = getPosition(marker);
		marker.our_layer = new L.CustomMarker(markerPosition, {
			elementCreator: function () {
				var div = document.createElement('div');

				var markerPosition = getPosition(marker);
				marker.our_layer.setLatLng(markerPosition);

				// すべてのマーカーをピンで表示する（ピンの先がマーカーの場所を指す）
				var isAd = set.id === 'ads';
				$(div)
					.addClass('Marker')
					.addClass('mapMarker')
					.append(createPinElement(div, set, marker));

				// 広告マーカーの場合は店舗名とPR文を2行で表示
				if (isAd && marker.desc) {
					var adInfo = parseAdDescription(marker.desc);
					if (adInfo) {
						// ラベルコンテナを作成
						var labelContainer = $('<div/>')
							.addClass('markerName-show markerName_ads_container');

						// 店舗名を表示（上の行）
						if (adInfo.shopName) {
							labelContainer.append($('<span/>')
								.addClass('markerName_ads_name')
								.text(adInfo.shopName));
						}

						// PR文を表示（下の行）
						if (adInfo.shopPr) {
							labelContainer.append($('<span/>')
								.addClass('markerName_ads_pr')
								.text(adInfo.shopPr));
						}

						$(div).append(labelContainer);
					} else if (marker.label != "") {
						// パースできなかった場合はラベルを表示
						$(div).append($('<span/>')
							.addClass(set.showlabels ? 'markerName-show' : 'markerName')
							.addClass('markerName_' + set.id)
							.addClass('markerName' + marker.dim)
							.append(marker.label));
					}
				} else if (marker.label != "") {
					$(div).append($('<span/>')
						.addClass(set.showlabels ? 'markerName-show' : 'markerName')
						.addClass('markerName_' + set.id)
						.addClass('markerName' + marker.dim)
						.append(marker.label));
				}

				// DOMレベルでもクリックイベントを設定
				$(div).css('cursor', 'pointer').on('click', function (e) {
					e.stopPropagation();
					e.preventDefault();
					var showFunc = window.showMarkerDetailInSidebar;
					if (showFunc) {
						showFunc({
							obj: marker,
							type: 'marker',
							label: marker.label || '名称なし',
							desc: (marker.desc || '').replace(/<[^>]*>?/gm, ''),
							setName: set.label || set.id,
							setId: set.id,
							setKey: set.id
						});
					}
					return false;
				});

				return div;
			}
		});
		marker.timestamp = ts;

		// Leafletレベルのクリックイベントも設定
		if (marker.our_layer) {
			marker.our_layer.on('click', function (e) {
				if (window.showMarkerDetailInSidebar) {
					window.showMarkerDetailInSidebar({
						obj: marker,
						type: 'marker',
						label: marker.label || '名称なし',
						desc: (marker.desc || '').replace(/<[^>]*>?/gm, ''),
						setName: set.label || set.id,
						setId: set.id,
						setKey: set.id
					});
				}
				if (e && e.originalEvent) {
					e.originalEvent.stopPropagation();
					e.originalEvent.preventDefault();
				}
				return false;
			});
		}

		updateMarker(set, marker, dynmap.map.getZoom(), true);
	}

	// isPoint：点のマーカー（ピン）のとき true。エリア・ライン・サークルは false
	function updateMarker(set, marker, mapzoom, isPoint) {
		if (set && marker && marker.our_layer) {
			// marker specific zoom supercedes set specific zoom
			var minzoom = (marker.minzoom >= 0) ? marker.minzoom : set.minzoom;
			var maxzoom = (marker.maxzoom >= 0) ? marker.maxzoom : set.maxzoom;
			if (maxzoom < 0) maxzoom = 100;
			// 路線を出している間の空港・駅・バス停（railway.js の inesabaPinRank が 1・2・3 を返す）は、
			// 引いていても出し、ほかのピンより上に重ねる（空港 → 駅 → バス停。選んだ場所の赤いピン・現在地・プレイヤーよりは下）
			var rank = isPoint ? pinRank(set, marker) : 0;
			if (rank) { minzoom = -1; maxzoom = 100; }
			if (isPoint && marker.our_layer.setZIndexOffset) marker.our_layer.setZIndexOffset(rank ? 13000 - rank * 1000 : 0);
			// 点のマーカーは、最小ズームより MARKER_EXTRA_ZOOM 段階引いていても地図には載せておく。
			// 実際に出すかどうかは relayoutMarkers が「周りが空いていて、名前まで出せるか」で決める
			var lowest = minzoom;
			if (isPoint && minzoom >= 0) lowest = minzoom - MARKER_EXTRA_ZOOM;
			marker._belowMin = !!isPoint && minzoom >= 0 && mapzoom < minzoom;
			set.layergroup.removeLayer(marker.our_layer);
			if ((mapzoom >= lowest) && (mapzoom <= maxzoom)) {
				set.layergroup.addLayer(marker.our_layer);
			}

			// マーカーの見た目（ピン）は createMarker で作るので、ここでは描き直さない
		}

		// citiesエリアのラベルマーカーの透明度をズームレベルに応じて調整
		if (set && set.id === 'cities' && marker && marker.label_marker) {
			// ズームレベル0～2: 完全に表示 (opacity: 1.0)
			// ズームレベル3～5: 徐々に透明化
			// ズームレベル7: 完全に透明 (opacity: 0)
			var opacity = 1.0;
			if (mapzoom >= 5) {
				opacity = 0;
			} else if (mapzoom >= 1) {
				// ズームレベル2～6で線形に減少
				opacity = 1.0 - ((mapzoom - 1) / 5);
			}

			var labelElement = marker.label_marker.getElement();
			if (labelElement) {
				labelElement.style.opacity = opacity;
			}
		}
	}

	function deleteMarker(set, marker) {
		if (marker && marker.our_layer) {
			set.layergroup.removeLayer(marker.our_layer);
			delete marker.our_layer;
		}
		// citiesエリアのラベルマーカーも削除
		if (marker && marker.label_marker) {
			set.layergroup.removeLayer(marker.label_marker);
			delete marker.label_marker;
		}
	}

	function createMarkerSet(set, ts) {
		set.layergroup = new L.LayerGroup();
		set.timestamp = ts;
		if (!set.hide)
			dynmap.map.addLayer(set.layergroup);
		//		dynmap.layercontrol.addOverlay(set.layergroup, set.label);
		dynmap.addToLayerSelector(set.layergroup, set.label, set.layerprio || 0);

	}

	function createArea(set, area, ts) {
		var style = { color: area.color, opacity: area.opacity, weight: area.weight, fillOpacity: area.fillopacity, fillColor: area.fillcolor, smoothFactor: 0.0 };

		// citiesエリアの場合は白点線スタイルを適用
		if (set.id === 'cities') {
			style.color = '#FFFFFF';
			style.opacity = 0.5;
			style.weight = 2;
			style.dashArray = '5, 10'; // 点線パターン
		}

		// 字(aza)エリアの場合はグレーの点線スタイルを適用
		if (set.id === 'aza') {
			style.color = '#808080';
			style.opacity = 0.8;
			style.weight = 2;
			style.dashArray = '5, 10'; // 点線パターン
		}

		if (area.our_layer) {
			set.layergroup.removeLayer(area.our_layer);
			delete area.our_layer;
			area.our_layer = null;
		}

		if (area.x.length == 2) {	/* Only 2 points */
			if (area.ytop == area.ybottom) {
				area.our_layer = create2DBoxLayer(area.x[0], area.x[1], area.ytop, area.ybottom, area.z[0], area.z[1], style);
			}
			else {
				area.our_layer = create3DBoxLayer(area.x[0], area.x[1], area.ytop, area.ybottom, area.z[0], area.z[1], style);
			}
		}
		else {
			if (area.ytop == area.ybottom) {
				area.our_layer = create2DOutlineLayer(area.x, area.ytop, area.ybottom, area.z, style);
			}
			else {
				area.our_layer = create3DOutlineLayer(area.x, area.ytop, area.ybottom, area.z, style);
			}
		}
		area.timestamp = ts;

		// citiesエリアまたはazaエリアの場合、中心にラベルを表示
		if ((set.id === 'cities' || set.id === 'aza') && area.label && area.x && area.z) {
			// エリアの中心座標を計算
			var centerX = 0, centerZ = 0;
			for (var i = 0; i < area.x.length; i++) {
				centerX += area.x[i];
				centerZ += area.z[i];
			}
			centerX /= area.x.length;
			centerZ /= area.z.length;
			var centerY = area.ytop || 64;

			// 中心座標からLeaflet座標に変換
			var proj = dynmap.getProjection();
			var centerLatLng = proj.fromLocationToLatLng({ x: centerX, y: centerY, z: centerZ });

			// ラベル用のマーカーを作成
			area.label_marker = new L.CustomMarker(centerLatLng, {
				elementCreator: function () {
					var div = document.createElement('div');
					div.className = 'Marker mapMarker';
					div.style.zIndex = (set.id === 'aza') ? '9000' : '10000';

					var label = document.createElement('span');
					label.className = 'markerName-show areaName_' + set.id;
					label.textContent = area.label;
					label.style.fontWeight = 'bold';
					label.style.whiteSpace = 'nowrap';
					label.style.pointerEvents = 'none';

					// カテゴリ別にスタイルを設定
					if (set.id === 'aza') {
						label.style.fontSize = '18px';
						label.style.color = '#808080';
						label.style.textShadow = '-1px -1px 0 #FFF, 1px -1px 0 #FFF, -1px 1px 0 #FFF, 1px 1px 0 #FFF, 0 -1px 0 #FFF, 0 1px 0 #FFF, -1px 0 0 #FFF, 1px 0 0 #FFF';
						label.style.opacity = '0.6';
					} else {
						label.style.fontSize = '24px';
						label.style.color = '#FFFFFF';
						label.style.textShadow = '-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 -2px 0 #000, 0 2px 0 #000, -2px 0 0 #000, 2px 0 0 #000';
					}

					div.appendChild(label);
					return div;
				}
			});
			set.layergroup.addLayer(area.label_marker);
		}

		// クリックイベントを設定して、左側のパネルに詳細を表示
		if (area.our_layer) {
			area.our_layer.on('click', function (e) {
				// citiesとazaエリアの詳細は表示しない
				if (set.id !== 'cities' && set.id !== 'aza') {
					if (window.showMarkerDetailInSidebar) {
						window.showMarkerDetailInSidebar({
							obj: area,
							type: 'area',
							label: area.label || '名称なし',
							desc: (area.desc || '').replace(/<[^>]*>?/gm, ''),
							setName: set.label || set.id,
							setId: set.id,
							setKey: set.id
						});
					}
				}
				if (e && e.originalEvent) {
					e.originalEvent.stopPropagation();
					e.originalEvent.preventDefault();
				}
				return false;
			});
		}

		updateMarker(set, area, dynmap.map.getZoom());
	}

	function createLine(set, line, ts) {
		var style = { color: line.color, opacity: line.opacity, weight: line.weight, smoothFactor: 0.0 };

		if (line.our_layer) {
			set.layergroup.removeLayer(line.our_layer);
			delete line.our_layer;
			line.our_layer = null;
		}

		var llist = [];
		var i;
		for (i = 0; i < line.x.length; i++) {
			llist[i] = latlng(line.x[i], line.y[i], line.z[i]);
		}
		line.our_layer = new L.Polyline(llist, style);
		line.timestamp = ts;

		// クリックイベントを設定して、左側のパネルに詳細を表示
		if (line.our_layer) {
			line.our_layer.on('click', function (e) {
				if (window.showMarkerDetailInSidebar) {
					window.showMarkerDetailInSidebar({
						obj: line,
						type: 'line',
						label: line.label || '名称なし',
						desc: (line.desc || '').replace(/<[^>]*>?/gm, ''),
						setName: set.label || set.id,
						setId: set.id,
						setKey: set.id
					});
				}
				if (e && e.originalEvent) {
					e.originalEvent.stopPropagation();
					e.originalEvent.preventDefault();
				}
				return false;
			});
		}

		updateMarker(set, line, dynmap.map.getZoom());
	}

	function createCircle(set, circle, ts) {
		var style = { color: circle.color, opacity: circle.opacity, weight: circle.weight, fillOpacity: circle.fillopacity, fillColor: circle.fillcolor };

		if (circle.our_layer) {
			set.layergroup.removeLayer(circle.our_layer);
			delete circle.our_layer;
			circle.our_layer = null;
		}
		var x = [];
		var z = [];
		var i;
		for (i = 0; i < 360; i++) {
			var rad = i * Math.PI / 180.0;
			x[i] = circle.xr * Math.sin(rad) + circle.x;
			z[i] = circle.zr * Math.cos(rad) + circle.z;
		}
		circle.our_layer = create2DOutlineLayer(x, circle.y, circle.y, z, style);
		circle.timestamp = ts;

		// クリックイベントを設定して、左側のパネルに詳細を表示
		if (circle.our_layer) {
			circle.our_layer.on('click', function (e) {
				if (window.showMarkerDetailInSidebar) {
					window.showMarkerDetailInSidebar({
						obj: circle,
						type: 'circle',
						label: circle.label || '名称なし',
						desc: (circle.desc || '').replace(/<[^>]*>?/gm, ''),
						setName: set.label || set.id,
						setId: set.id,
						setKey: set.id
					});
				}
				if (e && e.originalEvent) {
					e.originalEvent.stopPropagation();
					e.originalEvent.preventDefault();
				}
				return false;
			});
		}

		updateMarker(set, circle, dynmap.map.getZoom());
	}

	// Helper functions
	latlng = function (x, y, z) {
		return dynmap.getProjection().fromLocationToLatLng(new Location(undefined, x, y, z));
	}

	function create3DBoxLayer(maxx, minx, maxy, miny, maxz, minz, style) {
		return new L.Polygon([
			[
				latlng(minx, miny, minz),
				latlng(maxx, miny, minz),
				latlng(maxx, miny, maxz),
				latlng(minx, miny, maxz)
			], [
				latlng(minx, maxy, minz),
				latlng(maxx, maxy, minz),
				latlng(maxx, maxy, maxz),
				latlng(minx, maxy, maxz)
			], [
				latlng(minx, miny, minz),
				latlng(minx, maxy, minz),
				latlng(maxx, maxy, minz),
				latlng(maxx, miny, minz)
			], [
				latlng(maxx, miny, minz),
				latlng(maxx, maxy, minz),
				latlng(maxx, maxy, maxz),
				latlng(maxx, miny, maxz)
			], [
				latlng(minx, miny, maxz),
				latlng(minx, maxy, maxz),
				latlng(maxx, maxy, maxz),
				latlng(maxx, miny, maxz)
			], [
				latlng(minx, miny, minz),
				latlng(minx, maxy, minz),
				latlng(minx, maxy, maxz),
				latlng(minx, miny, maxz)
			]], style);
	}

	function create2DBoxLayer(maxx, minx, maxy, miny, maxz, minz, style) {
		if (style.fillOpacity <= 0.0)
			return new L.Polyline([
				latlng(minx, miny, minz),
				latlng(maxx, miny, minz),
				latlng(maxx, miny, maxz),
				latlng(minx, miny, maxz),
				latlng(minx, miny, minz)
			], style);
		else
			return new L.Polygon([
				latlng(minx, miny, minz),
				latlng(maxx, miny, minz),
				latlng(maxx, miny, maxz),
				latlng(minx, miny, maxz)
			], style);
	}

	function create3DOutlineLayer(xarray, maxy, miny, zarray, style) {
		var toplist = [];
		var botlist = [];
		var i;
		var polylist = [];
		for (i = 0; i < xarray.length; i++) {
			toplist[i] = latlng(xarray[i], maxy, zarray[i]);
			botlist[i] = latlng(xarray[i], miny, zarray[i]);
		}
		for (i = 0; i < xarray.length; i++) {
			var sidelist = [];
			sidelist[0] = toplist[i];
			sidelist[1] = botlist[i];
			sidelist[2] = botlist[(i + 1) % xarray.length];
			sidelist[3] = toplist[(i + 1) % xarray.length];
			polylist[i] = sidelist;
		}
		polylist[xarray.length] = botlist;
		polylist[xarray.length + 1] = toplist;

		return new L.Polygon(polylist, style);
	}

	function create2DOutlineLayer(xarray, maxy, miny, zarray, style) {
		var llist = [];
		var i;
		for (i = 0; i < xarray.length; i++) {
			llist[i] = latlng(xarray[i], miny, zarray[i]);
		}
		if (style.fillOpacity <= 0.0) {
			llist.push(llist[0]);
			return new L.Polyline(llist, style);
		}
		else
			return new L.Polygon(llist, style);
	}

	$(dynmap).bind('component.markers', function (event, msg) {
		if (msg.msg == 'markerupdated') {
			var set = dynmapmarkersets[msg.set];
			if (!set) return;
			if (isHiddenLegacy(msg.set, msg.id)) return;   // 場所に写したもの
			deleteMarker(set, set.markers[msg.id]);

			var marker = { id: msg.id, x: msg.x, y: msg.y, z: msg.z, icon: msg.icon, label: msg.label, markup: msg.markup, desc: msg.desc, dim: msg.dim || '16x16', minzoom: msg.minzoom || -1, maxzoom: msg.maxzoom };
			set.markers[msg.id] = marker;
			createMarker(set, marker, msg.timestamp);
		}
		else if (msg.msg == 'markerdeleted') {
			var set = dynmapmarkersets[msg.set];
			if (!set) return;
			deleteMarker(set, set.markers[msg.id]);
			delete set.markers[msg.id];
		}
		else if (msg.msg == 'setupdated') {
			if (msg.showlabels == undefined) msg.showlabels = configuration.showlabel;
			if (!dynmapmarkersets[msg.id]) {
				dynmapmarkersets[msg.id] = {
					id: msg.id, label: msg.label, layerprio: msg.layerprio, minzoom: msg.minzoom, maxzoom: msg.maxzoom,
					showlabels: msg.showlabels, markers: {}
				};
				createMarkerSet(dynmapmarkersets[msg.id]);
			}
			else {
				if ((dynmapmarkersets[msg.id].label != msg.label) || (dynmapmarkersets[msg.id].layerprio != msg.layerprio) ||
					(dynmapmarkersets[msg.id].showlabels != msg.showlabels)) {
					dynmapmarkersets[msg.id].label = msg.label;
					dynmapmarkersets[msg.id].layerprio = msg.layerprio;
					dynmapmarkersets[msg.id].showlabels = msg.showlabels;
					//dynmap.layercontrol.removeLayer(dynmapmarkersets[msg.id].layergroup);
					//dynmap.layercontrol.addOverlay(dynmapmarkersets[msg.id].layergroup, dynmapmarkersets[msg.id].label);
					dynmap.addToLayerSelector(dynmapmarkersets[msg.id].layergroup, dynmapmarkersets[msg.id].label,
						dynmapmarkersets[msg.id].layerprio || 0);
				}
				if (dynmapmarkersets[msg.id].minzoom != msg.minzoom) {
					dynmapmarkersets[msg.id].minzoom = msg.minzoom;
				}
				if (dynmapmarkersets[msg.id].maxzoom != msg.maxzoom) {
					dynmapmarkersets[msg.id].maxzoom = msg.maxzoom;
				}
			}
		}
		else if (msg.msg == 'setdeleted') {
			if (dynmapmarkersets[msg.id]) {
				dynmap.removeFromLayerSelector(dynmapmarkersets[msg.id].layergroup);
				delete dynmapmarkersets[msg.id].layergroup;
				delete dynmapmarkersets[msg.id];
			}
		}
		else if (msg.msg == 'areaupdated') {
			var set = dynmapmarkersets[msg.set];
			if (!set) return;
			deleteMarker(set, set.areas[msg.id]);

			var area = {
				x: msg.x, ytop: msg.ytop, ybottom: msg.ybottom, z: msg.z, label: msg.label, markup: msg.markup, desc: msg.desc,
				color: msg.color, weight: msg.weight, opacity: msg.opacity, fillcolor: msg.fillcolor, fillopacity: msg.fillopacity, minzoom: msg.minzoom || -1, maxzoom: msg.maxzoom || -1
			};
			set.areas[msg.id] = area;
			createArea(set, area, msg.timestamp);
		}
		else if (msg.msg == 'areadeleted') {
			var set = dynmapmarkersets[msg.set];
			if (!set) return;
			deleteMarker(set, set.areas[msg.id]);
			delete set.areas[msg.id];
		}
		else if (msg.msg == 'lineupdated') {
			var set = dynmapmarkersets[msg.set];
			if (!set) return;
			deleteMarker(set, set.lines[msg.id]);

			var line = {
				x: msg.x, y: msg.y, z: msg.z, label: msg.label, markup: msg.markup, desc: msg.desc,
				color: msg.color, weight: msg.weight, opacity: msg.opacity, minzoom: msg.minzoom || -1, maxzoom: msg.maxzoom || -1
			};
			set.lines[msg.id] = line;
			createLine(set, line, msg.timestamp);
		}
		else if (msg.msg == 'linedeleted') {
			var set = dynmapmarkersets[msg.set];
			if (!set) return;
			deleteMarker(set, set.lines[msg.id]);
			delete set.lines[msg.id];
		}
		else if (msg.msg == 'circleupdated') {
			var set = dynmapmarkersets[msg.set];
			if (!set) return;
			deleteMarker(set, set.circles[msg.id]);

			var circle = {
				x: msg.x, y: msg.y, z: msg.z, xr: msg.xr, zr: msg.zr, label: msg.label, markup: msg.markup, desc: msg.desc,
				color: msg.color, weight: msg.weight, opacity: msg.opacity, fillcolor: msg.fillcolor, fillopacity: msg.fillopacity, minzoom: msg.minzoom || -1, maxzoom: msg.maxzoom || -1
			};
			set.circles[msg.id] = circle;
			createCircle(set, circle, msg.timestamp);
		}
		else if (msg.msg == 'circledeleted') {
			var set = dynmapmarkersets[msg.set];
			if (!set) return;
			deleteMarker(set, set.circles[msg.id]);
			delete set.circles[msg.id];
		}

		$(dynmap).trigger('markersupdated', [dynmapmarkersets]);
	});

	// Remove markers on start of map change
	$(dynmap).bind('mapchanging', function (event) {
		$.each(dynmapmarkersets, function (setname, set) {
			$.each(set.markers, function (mname, marker) {
				deleteMarker(set, marker);
			});
			$.each(set.areas, function (aname, area) {
				deleteMarker(set, area);
			});
			$.each(set.lines, function (lname, line) {
				deleteMarker(set, line);
			});
			$.each(set.circles, function (cname, circle) {
				deleteMarker(set, circle);
			});
		});
	});
	// Recreate markers after map change
	$(dynmap).bind('mapchanged', function (event) {
		var zoom = dynmap.map.getZoom();
		$.each(dynmapmarkersets, function (setname, set) {
			$.each(set.markers, function (mname, marker) {
				createMarker(set, marker, marker.timestamp);
			});
			$.each(set.areas, function (aname, area) {
				createArea(set, area, area.timestamp);
			});
			$.each(set.lines, function (lname, line) {
				createLine(set, line, line.timestamp);
			});
			$.each(set.circles, function (cname, circle) {
				createCircle(set, circle, circle.timestamp);
			});
		});
	});
	$(dynmap).bind('zoomchanged', function (event) {
		var zoom = dynmap.map.getZoom();
		$.each(dynmapmarkersets, function (setname, set) {
			$.each(set.markers, function (mname, marker) {
				updateMarker(set, marker, zoom, true);
			});
			$.each(set.areas, function (aname, area) {
				updateMarker(set, area, zoom);
			});
			$.each(set.lines, function (lname, line) {
				updateMarker(set, line, zoom);
			});
			$.each(set.circles, function (cname, circle) {
				updateMarker(set, circle, zoom);
			});
		});
	});

	// Load markers for new world
	$(dynmap).bind('worldchanged', function (event) {
		loadmarkers(this.world.name);
	});

	loadmarkers(dynmap.world.name);
};
