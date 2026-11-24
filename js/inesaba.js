/*
 * いねさばマップ カスタムUI の読み込み口（Dynmap クライアントコンポーネント）
 *
 * Dynmap は configuration.txt の components に書かれた type ごとに
 * js/<type>.js を読み込む。このファイルは type: inesaba で読み込まれる。
 * Dynmap の jar には入っていないファイルなので、Dynmap を更新しても上書きされない。
 *
 * ここでやること
 *   1. Dynmap 標準の UI が一瞬見えないよう、最低限の非表示 CSS をすぐ入れる
 *   2. 標準の standalone.css / dynmap_style.css を止め、inesaba/ の CSS に差し替える
 *   3. ファビコンなど index.html 側の見た目を差し替える
 *   4. 地図の更新（天気・時刻など）を預かっておく（後から読み込む UI スクリプトが最初の更新を取り逃さないように）
 *   5. inesaba/ の UI スクリプトを読み込む
 *
 * Dynmap 本体のファイル（index.html, js/map.js, css/ など）には手を入れない。
 * マーカー表示は js/inesaba-markers.js（type: inesaba-markers）が担当する。
 */
componentconstructors['inesaba'] = function (dynmap, configuration) {
	// ---- 0. 切り替え前の index.html がブラウザに残っているとき ----
	// 2026-11-24 までの index.html は、いねさばの UI（ルートの custom-search.js）を直接読み込んでいた。
	// Dynmap の index.html にはキャッシュの期限が付かないので、ブラウザは古いものを何日も使い続けることがあり、
	// そのままだと古い UI と新しい UI が二重に出る。そのときは index.html を取り直して、1 回だけ読み込み直す。
	// （このファイルは Dynmap が毎回 ?_=乱数 を付けて読むので、古い index.html からでも新しいものが届く）
	if (document.querySelector('script[src="custom-search.js"]')) {
		var RELOAD_KEY = 'inesaba.oldIndexReload';
		var tried = false;
		try {
			tried = sessionStorage.getItem(RELOAD_KEY) === '1';
			sessionStorage.setItem(RELOAD_KEY, '1');
		} catch (e) { /* 覚えられないときも 1 回は試す */ }
		if (!tried && window.fetch) {
			fetch(location.pathname + location.search, { cache: 'reload', credentials: 'same-origin' })
				.catch(function () {})
				.then(function () { location.reload(); });
			return;   // 新しい UI は、読み込み直したページで出す
		}
	}

	var BASE = 'inesaba/';
	// 毎回最新を読む（以前の dynmaputils.js のキャッシュ回避と同じ挙動）
	var BUST = '?_=' + new Date().getTime();

	var ICON_URL = 'https://img.1necat.net/%E6%96%B0%E3%83%AD%E3%82%B4.png';

	// ---- 1. 標準 UI のちらつき防止（inesaba/standalone.css が読み込まれるまでのつなぎ）----
	var early = document.createElement('style');
	early.id = 'inesaba-early-style';
	early.textContent =
		'.sidebar,.dynmap .sidebar,.panel,.playerlist,.worldlist,.maplist,.hitbar,.pinbar,' +
		'.listsection,.compass,.largeclock,.leaflet-control-layers,.coord-control,.dynmap-link' +
		'{display:none!important;visibility:hidden!important;opacity:0!important;}' +
		// ズームボタン等は CSS で位置を変えるので、差し替えが終わるまで隠しておく
		'.leaflet-control-container{visibility:hidden!important;}';
	document.head.appendChild(early);

	// ---- 2. CSS の差し替え ----
	function findStockStylesheets() {
		var result = [];
		var links = document.querySelectorAll('link[rel="stylesheet"]');
		for (var i = 0; i < links.length; i++) {
			var href = links[i].getAttribute('href') || '';
			if (/(^|\/)css\/(standalone|dynmap_style)\.css(\?|$)/.test(href)) {
				result.push(links[i]);
			}
		}
		return result;
	}

	function addStylesheet(href, onload) {
		var link = document.createElement('link');
		link.rel = 'stylesheet';
		link.type = 'text/css';
		link.href = href;
		link.onload = onload;
		link.onerror = onload;
		document.head.appendChild(link);
		return link;
	}

	var cssFiles = ['standalone.css', 'dynmap_style.css'];
	var cssRemaining = cssFiles.length;
	function onCssLoaded() {
		cssRemaining--;
		if (cssRemaining > 0) return;
		// 新しい CSS が揃ってから標準 CSS を止める（何も当たらない瞬間を作らない）
		var stock = findStockStylesheets();
		for (var i = 0; i < stock.length; i++) {
			stock[i].disabled = true;
		}
		if (early.parentNode) early.parentNode.removeChild(early);
		// 表示領域が変わるので Leaflet にサイズを測り直させる
		if (dynmap.map && dynmap.map.invalidateSize) dynmap.map.invalidateSize();
	}
	for (var c = 0; c < cssFiles.length; c++) {
		addStylesheet(BASE + cssFiles[c] + BUST, onCssLoaded);
	}

	// ---- 3. index.html 側の見た目（アイコン・ビューポート）----
	function setMeta(name, content) {
		var el = document.querySelector('meta[name="' + name + '"]');
		if (!el) {
			el = document.createElement('meta');
			el.setAttribute('name', name);
			document.head.appendChild(el);
		}
		el.setAttribute('content', content);
	}

	var iconLinks = document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]');
	for (var j = 0; j < iconLinks.length; j++) {
		iconLinks[j].setAttribute('href', ICON_URL);
	}
	var unused = document.querySelectorAll('link[rel="manifest"], link[rel="mask-icon"], meta[name="msapplication-config"]');
	for (var k = 0; k < unused.length; k++) {
		unused[k].parentNode.removeChild(unused[k]);
	}
	setMeta('msapplication-TileImage', ICON_URL);
	setMeta('msapplication-TileColor', '#000000');
	setMeta('theme-color', '#000000');
	setMeta('description', document.title || 'いねさば平面/俯瞰マップ');
	setMeta('apple-mobile-web-app-status-bar-style', 'default');
	var viewport = document.querySelector('meta[name="viewport"]');
	if (viewport && viewport.getAttribute('content').indexOf('viewport-fit') < 0) {
		viewport.setAttribute('content', viewport.getAttribute('content') + ', viewport-fit=cover');
	}

	// ---- 4. 地図の更新を預かっておく ----
	// Dynmap は数秒ごとにサーバーから更新（天気・時刻など）を受け取る。最初の更新は、下で読み込む
	// inesaba/map-tweaks.js（右下の天気）の準備より先に届くことがあるので、ここで受け取っておき、
	// map-tweaks.js が読み込まれたときに使えるようにする。
	//   requestWorld … いま頼んでいる更新のワールド（ワールドを切り替える前に頼んだ分の結果を見分けるため）
	//   last         … 最後に届いた更新 { update, world（頼んだときのワールド）, at（届いた時刻）}
	var updates = window.inesabaUpdates = { requestWorld: null, last: null };
	$(dynmap).bind('worldupdating', function () {
		updates.requestWorld = dynmap.world;
	});
	$(dynmap).bind('worldupdated', function (event, update) {
		updates.last = { update: update, world: updates.requestWorld, at: Date.now() };
	});
	$(dynmap).bind('worldchanged', function () {
		updates.requestWorld = null;
	});

	// ---- 5. UI スクリプト ----
	// お互いの関数はクリック時に呼ぶだけなので、並べて読み込んでよい（表示が早くなる）
	window.inesabaDynmap = dynmap;
	// webmap.js（ゲームとの連携・保存・現在地・場所の登録）は custom-search.js が読み込む
	// （このファイルは Cloudflare やブラウザに数時間キャッシュされるので、ここに足しても届くのが遅い）
	var scripts = ['map-tweaks.js', 'custom-search.js'];
	for (var s = 0; s < scripts.length; s++) {
		loadjs(BASE + scripts[s] + BUST, function () {});
	}
};
