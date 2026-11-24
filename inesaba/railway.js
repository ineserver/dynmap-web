/*
 * いねさばマップ：鉄道（駅に何線が走っているか・地図に引く路線）
 *
 * 路線の定義は Web マップの API（/api/webmap/railway。中身は api/data/webmap.sqlite）にあり、
 * 運営が Web マップの編集画面（railway-editor.js。アカウントのメニューの「路線を編集」・駅の詳細の「編集」）で直す。
 * 駅そのもの（名前・座標・写真）は、地図の「交通」の場所（Web マップの 駅・バス停・空港・港。Dynmap の駅マーカーも見る）で、
 * 路線の定義からは駅名で指す。
 *   ・駅の詳細 … 「路線」の欄。駅番号・停まる種別・方面を出し、押すと停車駅の一覧が開く（駅を押すとその駅へ）
 *   ・最寄り駅の行 … 駅名の下に、その駅の駅番号
 *   ・地図 … 地図の詳細「路線」（マップの種類の並び・シートのタイル。初めはオフ）。駅と駅を路線の色の線でつなぐ
 *            （同じ線路を走る路線は横に並べる）
 *
 * custom-search.js が読み込む。custom-search.js の窓口（window.inesabaSearch）と、次の差し込み口で画面に出す。
 *   window.inesabaRailStationHtml(item, point) … 交通の場所の詳細の「路線」の欄（HTML）
 *   window.inesabaRailBadgesHtml(name)         … 最寄り駅の行の駅番号（HTML）
 *   window.inesabaRailBind(panel)              … 詳細に入れた欄のボタンを動かす
 *   window.inesabaLayerTiles                   … 地図の詳細に「路線」のタイルを足す（custom-search.js）
 *   window.inesabaPinRank                      … 路線を出している間、空港・駅・バス停のピンを最重要にする（markers.js）
 *   window.inesabaRailFocus(item)              … 詳細を開いた駅（閉じたら null）。その駅を通る路線だけを地図に出す（custom-search.js）
 * 経路検索は route.js（このファイルが読み込む）。路線のデータや部品は window.inesabaRail で渡す。
 * 路線の定義の文字（駅名・路線名など）も、innerHTML に入れる前に必ず esc() を通す。
 */
(function () {
    'use strict';

    // 二重に読み込まれても、動くのは 1 回だけ
    if (window.inesabaRailwayLoaded) return;
    window.inesabaRailwayLoaded = true;

    var RAIL_WORLD = 'world';       // 路線を出すワールド（経済ワールド）
    var POLL_MS = 60000;            // 路線の定義を読み直す間隔（ほかの運営が直したら、1 分ほどで地図に出る）
    var LINE_WIDTH = 6;             // 線の太さ（路線の width。なければこれ）
    var LINE_SCALE = 0.75;          // width に掛けて、地図の線の太さ（px）にする
    var LINE_GAP = 1.5;             // 同じ線路を走る路線を横に並べるときの、線と線のすき間（px）
    var CASING = 3;                 // 線のふちの白（px。線の太さに足す）
    var STORAGE_KEY = 'inesaba.railOverlay';
    var DEFAULT_SERVICE_COLOR = '#5f6368';

    // 見た目（railway.css）・経路（route.js）・編集画面（railway-editor.js）は、このファイルと同じ場所から毎回新しく読む
    var self = document.currentScript && document.currentScript.src;
    function sibling(name) {
        var bust = '?_=' + new Date().getTime();
        return self ? self.replace(/railway\.js(\?.*)?$/, name + bust) : 'inesaba/' + name + bust;
    }
    (function () {
        var css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = sibling('railway.css');
        document.head.appendChild(css);
    })();

    // ---------------- 小さな道具 ----------------
    function S() { return window.inesabaSearch; }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // Dynmap・Web マップのラベル（HTML のことがある）をただの文字にする
    function plain(s) {
        var api = S();
        return api && api.htmlToText ? api.htmlToText(s) : String(s == null ? '' : s);
    }

    // 駅名の照合用（全角/半角・カタカナ/ひらがな・空白・中黒・末尾の「駅」の違いを無視）
    function norm(s) {
        s = plain(s);
        if (s.normalize) s = s.normalize('NFKC');
        s = s.toLowerCase().replace(/[ァ-ヶ]/g, function (ch) {
            return String.fromCharCode(ch.charCodeAt(0) - 0x60);
        });
        return s.replace(/[\s・･·]/g, '').replace(/駅$/, '');
    }

    // style 属性に入れる色（#rgb / #rrggbb / #rrggbbaa だけ通す）
    function safeColor(c, fallback) {
        c = String(c == null ? '' : c).trim();
        return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c) ? c : fallback;
    }

    function num(v) {
        var n = Number(v);
        return v !== null && v !== '' && isFinite(n) ? n : null;
    }

    function inRailWorld() {
        var d = window.dynmap;
        return !!(d && d.world && d.world.name === RAIL_WORLD);
    }

    // ---------------- 定義（Web マップの API の /railway。運営が編集画面で直す）----------------
    // API から届く形（raw）：
    //   { services: [{ name, color }],
    //     lines: [{ name, color, circle, width, loop, stops: [{ name, numbers: ['CW01'] }], services: [{ name, all, stops: [駅名] }] }],
    //     codes: { 駅名: 'SRT' }, tracks: [{ a, b, points: [[x, z]] }] }
    // 地図で使う形（data）：
    //   lines: [{ name, color, circle, width, loop,
    //             stops: [{ name, key（照合用の駅名）, numbers: [{ text: 'CW03', sym: 'CW', num: '03' }] }],
    //             services: [{ name, color, all, keys: { 照合用の駅名: true } }] }],
    //   codes:  { 照合用の駅名: 駅コード },
    //   tracks: { '照合用の駅名A\n照合用の駅名B': [{ x, z }...] }   A→B の向きの経由点
    var data = null;
    var loadState = 'idle';   // idle → loading → ready / error
    var live = null;          // API から読んだ定義 { version, updatedAt, updatedBy, data（raw）}
    var liveEtag = null;
    var preview = null;       // 編集画面で直している途中の定義（raw）。保存するまでは、地図にこちらを出す
    var liveListeners = [];

    // API の場所（webmap.js と同じ決め方）
    var API = (function () {
        try {
            var o = localStorage.getItem('inesaba.webmapApi');
            if (o) return o.replace(/\/$/, '');
        } catch (e) { /* 使えないときは決まった API */ }
        var h = location.hostname;
        if (h === 'localhost' || h === '127.0.0.1') return 'http://' + h + ':4000/api/webmap';
        return 'https://api.1necat.net/api/webmap';
    })();

    // 駅番号 'CW03' → 記号 'CW' と番号 '03'
    function parseNumber(v) {
        var text = String(v == null ? '' : v).trim();
        if (!text) return null;
        var m = text.match(/^(.*?)\s*(\d+)$/);
        return { text: text, sym: m ? m[1] : text, num: m ? m[2] : '' };
    }

    function buildData(raw) {
        raw = raw || {};
        var colors = {};
        (raw.services || []).forEach(function (s) { if (s && s.name) colors[s.name] = s.color; });
        var lines = [];
        // 名前や駅のない路線も飛ばさない（編集画面の路線の番号と、地図の路線の番号をそろえるため）
        (raw.lines || []).forEach(function (l) {
            l = l || {};
            var stops = (l.stops || []).map(function (s) {
                var name = s && s.name != null ? String(s.name).trim() : '';
                if (!name) return null;
                return { name: name, key: norm(name), numbers: (s.numbers || []).map(parseNumber).filter(Boolean) };
            }).filter(Boolean);
            var services = (l.services || []).filter(function (sv) { return sv && sv.name; }).map(function (sv) {
                var keys = {};
                if (!sv.all) (sv.stops || []).forEach(function (n) { keys[norm(n)] = true; });
                return { name: String(sv.name), color: safeColor(colors[sv.name], DEFAULT_SERVICE_COLOR), all: !!sv.all, keys: keys };
            });
            lines.push({
                name: l.name ? String(l.name) : '（名前なし）',
                color: safeColor(l.color, '#888888'),
                circle: !!l.circle,
                width: num(l.width) || LINE_WIDTH,
                loop: !!l.loop && stops.length > 2,
                stops: stops,
                services: services
            });
        });

        var codes = {};
        var rc = raw.codes || {};
        Object.keys(rc).forEach(function (name) { if (rc[name]) codes[norm(name)] = String(rc[name]); });

        var tracks = {};
        (raw.tracks || []).forEach(function (t) {
            if (!t || !t.a || !t.b || !Array.isArray(t.points)) return;
            var pts = [];
            t.points.forEach(function (p) {
                var x = p ? num(p[0]) : null, z = p ? num(p[1]) : null;
                if (x !== null && z !== null) pts.push({ x: x, z: z, corner: p[2] === 1 });
            });
            if (pts.length) tracks[norm(t.a) + '\n' + norm(t.b)] = { pts: pts, curve: t.curve === true };
        });

        return { lines: lines, codes: codes, tracks: tracks };
    }

    // 定義が変わったとき（読み込んだ・ほかの運営が直した・編集画面で直している）：地図・ピン・開いている詳細を描き直す
    function applyData() {
        var raw = preview || (live && live.data);
        if (!raw) return;
        data = buildData(raw);
        loadState = 'ready';
        scheduleDraw();
        if (window.inesabaRefreshPinRanks && (edit || (focusKey && !visible))) window.inesabaRefreshPinRanks();
        var api = S();
        if (api && api.selectedItem && api.selectedItem() && api.refreshDetail) api.refreshDetail();
    }

    // API から読む（変わっていなければ 304 で、何もしない）
    function fetchLive() {
        var opt = { headers: {} };
        if (liveEtag) opt.headers['If-None-Match'] = liveEtag;
        return fetch(API + '/railway', opt).then(function (r) {
            if (r.status === 304) return null;
            if (!r.ok) throw new Error('railway ' + r.status);
            liveEtag = r.headers.get('ETag');
            return r.json();
        }).then(function (j) {
            if (!j) return live;
            setLive(j);
            return live;
        });
    }

    function setLive(j) {
        live = { version: j.version, updatedAt: j.updatedAt, updatedBy: j.updatedBy, data: j.data };
        applyData();
        liveListeners.forEach(function (fn) { try { fn(live); } catch (e) { console.error(e); } });
    }

    var lastFail = 0;
    function requestLoad() {
        if (loadState !== 'idle' || Date.now() - lastFail < 30000) return;
        loadState = 'loading';
        fetchLive().catch(function (e) {
            loadState = 'idle';   // 次に要るときにもう一度（30 秒はあける）
            lastFail = Date.now();
            console.warn('[railway] 路線の定義を読めませんでした', e);
        });
    }

    function isAdmin() {
        var w = window.inesabaWebmap;
        return !!(w && w.isAdmin && w.isAdmin());
    }

    // ---------------- 地図の駅 ----------------
    // 交通の場所（Web マップの 駅・バス停・空港・港）と、Dynmap の駅マーカー
    function isTransportMarker(setKey, m) {
        if (m && m.place) return m.place.category === 'transport';
        return setKey === 'station';
    }

    // 照合用の駅名 → { x, y, z, item（詳細を開ける形）}。今のワールドの分だけ（マーカーはワールドごとに読み直される）
    function transportIndex() {
        var idx = {};
        var sets = window.dynmapmarkersets || {};
        for (var setKey in sets) {
            var set = sets[setKey];
            if (!set || !set.markers) continue;
            for (var id in set.markers) {
                var m = set.markers[id];
                if (!isTransportMarker(setKey, m) || typeof m.x !== 'number') continue;
                var key = norm(m.place ? m.place.name : m.label);
                if (idx[key]) continue;
                idx[key] = {
                    x: m.x, y: typeof m.y === 'number' ? m.y : 64, z: m.z,
                    item: {
                        obj: m, id: id, type: 'marker', label: plain(m.label) || '名称なし', desc: '',
                        setName: set.label || setKey, setKey: setKey, setId: setKey
                    }
                };
            }
        }
        return idx;
    }

    // その駅を通る路線（stop … その駅の行。同じ路線に 2 回出る駅は最初の行）
    function linesAt(key) {
        var out = [];
        data.lines.forEach(function (l) {
            for (var i = 0; i < l.stops.length; i++) {
                if (l.stops[i].key === key) {
                    out.push({ line: l, stop: l.stops[i], index: i });
                    return;
                }
            }
        });
        return out;
    }

    function servicesAt(line, key) {
        return line.services.filter(function (sv) { return sv.all || sv.keys[key]; });
    }

    // ---------------- 画面の部品 ----------------
    var CHEVRON = '<svg class="rail-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

    // 駅番号（路線の色のふち・上に記号・下に番号）。番号のない駅・路線（BRT など）は、路線の色の印だけ
    function badgeHtml(line, number, small) {
        var cls = 'rail-badge' + (line.circle ? ' rail-badge-circle' : '') + (small ? ' rail-badge-sm' : '');
        var label = line.name + (number ? ' ' + number.text : '');
        var attrs = ' style="--rail-color:' + line.color + '" title="' + esc(label) + '" aria-label="' + esc(label) + '"';
        if (!number) return '<span class="' + cls + ' rail-badge-plain"' + attrs + '></span>';
        return '<span class="' + cls + '"' + attrs + '>' +
            '<span class="rail-badge-sym">' + esc(number.sym) + '</span>' +
            (number.num ? '<span class="rail-badge-num">' + esc(number.num) + '</span>' : '') +
            '</span>';
    }

    function stopBadges(line, stop, small) {
        if (!stop.numbers.length) return badgeHtml(line, null, small);
        return stop.numbers.map(function (n) { return badgeHtml(line, n, small); }).join('');
    }

    function serviceChips(list) {
        return list.map(function (sv) {
            return '<span class="rail-service" style="--svc-color:' + sv.color + '">' + esc(sv.name) + '</span>';
        }).join('');
    }

    // 方面（終点の駅名）。環状線は「環状運転」
    function directionText(line, idx) {
        if (line.loop) return '環状運転';
        var names = [];
        if (idx > 0) names.push(line.stops[0].name);
        if (idx < line.stops.length - 1) names.push(line.stops[line.stops.length - 1].name);
        return names.length ? names.join('・') + ' 方面' : '';
    }

    // 停車駅の一覧（縦の線に駅を並べる。今の駅は太字。特急など一部の駅だけに停まる種別は、停まる駅に印）。
    // 地図にまだ場所がない駅は、押せない薄い字
    function stopsHtml(line, currentKey, idx) {
        var partial = line.services.length > 1 ? line.services.filter(function (sv) { return !sv.all; }) : [];
        var items = line.stops.map(function (s) {
            var cur = s.key === currentKey;
            var onMap = !!idx[s.key];
            var chips = serviceChips(partial.filter(function (sv) { return sv.keys[s.key]; }));
            var nums = s.numbers.map(function (n) { return n.text; }).join('・');
            return '<li class="rail-stop' + (cur ? ' current' : '') + (onMap ? '' : ' missing') + '">' +
                '<button type="button" class="rail-stop-btn" data-station="' + esc(s.key) + '"' +
                    (cur ? ' aria-current="true"' : '') + (onMap ? '' : ' disabled title="地図にまだ場所がありません"') + '>' +
                    '<span class="rail-stop-dot" aria-hidden="true"></span>' +
                    '<span class="rail-stop-name">' + esc(s.name) + '</span>' +
                    chips +
                    (nums ? '<span class="rail-stop-num">' + esc(nums) + '</span>' : '') +
                '</button></li>';
        });
        if (line.loop) {
            items.push('<li class="rail-stop rail-stop-note"><span class="rail-stop-dot" aria-hidden="true"></span>' +
                '<span class="rail-stop-name">' + esc(line.stops[0].name) + ' に戻ります</span></li>');
        }
        return '<ol class="rail-stop-list" style="--rail-color:' + line.color + '">' + items.join('') + '</ol>';
    }

    function itemKey(item) {
        var place = item && item.obj && item.obj.place;
        return norm(place ? place.name : item.label);
    }

    // ---- 交通の場所の詳細の「路線」の欄 ----
    window.inesabaRailStationHtml = function (item) {
        if (!inRailWorld()) return '';
        if (!data) {
            requestLoad();   // 読み終わったら refreshDetail で描き直す
            return '';
        }
        var key = itemKey(item);
        var at = linesAt(key);
        if (!at.length) return '';
        var idx = transportIndex();
        var code = data.codes[key];
        var html = '<div class="rail-section"><div class="rail-title">路線' +
            (code ? '<span class="rail-code" title="駅コード">' + esc(code) + '</span>' : '') +
            // 運営だけ：この駅の路線を編集画面で開く
            (isAdmin() && !edit ? '<button type="button" class="rail-edit-btn" data-line="' + data.lines.indexOf(at[0].line) + '"' +
                ' title="路線を編集（運営だけ）">編集</button>' : '') +
            '</div>';
        at.forEach(function (a) {
            var l = a.line;
            var dir = directionText(l, a.index);
            html += '<div class="rail-line">' +
                '<button type="button" class="rail-line-head" aria-expanded="false" title="停車駅を見る">' +
                    '<span class="rail-line-badges">' + stopBadges(l, a.stop) + '</span>' +
                    '<span class="rail-line-text">' +
                        '<span class="rail-line-name">' + esc(l.name) + '</span>' +
                        '<span class="rail-line-sub">' + serviceChips(servicesAt(l, key)) +
                            (dir ? '<span class="rail-line-dir">' + esc(dir) + '</span>' : '') + '</span>' +
                    '</span>' +
                    CHEVRON +
                '</button>' +
                '<div class="rail-stops" hidden>' + stopsHtml(l, key, idx) + '</div>' +
            '</div>';
        });
        return html + '</div>';
    };

    // ---- 最寄り駅の行の駅番号 ----
    window.inesabaRailBadgesHtml = function (name) {
        if (!data || !inRailWorld()) {
            if (!data) requestLoad();
            return '';
        }
        var at = linesAt(norm(name));
        if (!at.length) return '';
        return '<span class="rail-badges">' + at.map(function (a) { return stopBadges(a.line, a.stop, true); }).join('') + '</span>';
    };

    // ---- 詳細に入れた欄のボタン ----
    window.inesabaRailBind = function (panel) {
        panel.querySelectorAll('.rail-line-head').forEach(function (btn) {
            btn.onclick = function (e) {
                e.stopPropagation();
                var stops = this.parentNode.querySelector('.rail-stops');
                if (!stops) return;
                stops.hidden = !stops.hidden;
                this.classList.toggle('open', !stops.hidden);
                this.setAttribute('aria-expanded', stops.hidden ? 'false' : 'true');
            };
        });
        panel.querySelectorAll('.rail-edit-btn').forEach(function (btn) {
            btn.onclick = function (e) {
                e.stopPropagation();
                window.inesabaRailEditOpen({ line: Number(this.getAttribute('data-line')) });
            };
        });
        panel.querySelectorAll('.rail-stop-btn[data-station]').forEach(function (btn) {
            btn.onclick = function (e) {
                e.stopPropagation();
                if (this.disabled || this.getAttribute('aria-current')) return;
                openStation(this.getAttribute('data-station'));
            };
        });
    };

    // 一覧の駅を押したとき：その駅の詳細を開いて、地図をそこへ
    function openStation(key) {
        var hit = transportIndex()[key];
        var api = S();
        if (!hit || !api) return;
        api.showDetailPanel(hit.item);
        api.navigateToMarker(hit.item);
    }

    // ---------------- 地図の路線（地図の詳細「路線」。初めはオフ。オン・オフはブラウザに覚えさせる）----------------
    var visible = (function () {
        try { return localStorage.getItem(STORAGE_KEY) === '1'; } catch (e) { return false; }
    })();
    var layer = null;
    var drawTimer = null;
    var dimmed = false;   // 経路を出している間は、路線を薄くする（route.js）

    window.inesabaLayerTiles = window.inesabaLayerTiles || [];
    window.inesabaLayerTiles.push({
        key: 'railway',
        label: '路線',
        // 線路の上の電車（Google マップの「交通機関」にあたる）
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<rect x="6" y="3" width="12" height="13" rx="3"/><path d="M6 10h12"/><path d="M9.5 13.2h.01M14.5 13.2h.01"/><path d="M9 16l-2 3M15 16l2 3M5 21h14"/></svg>',
        isOn: function () { return visible; },
        setOn: function (on) {
            visible = !!on;
            try { localStorage.setItem(STORAGE_KEY, visible ? '1' : '0'); } catch (e) { /* 覚えられなくても表示は切り替える */ }
            scheduleDraw();
            if (window.inesabaRefreshPinRanks) window.inesabaRefreshPinRanks();
        }
    });

    // 路線を出している間は、空港・駅・バス停のピンを最重要にする（markers.js）。順番は 空港 1 → 駅 2 → バス停 3。
    // 隠さない・名前も出す・引いても出す・ほかのピンより上に重ねる。ピンの見た目はそのまま
    // 「路線」がオフでも、駅を選んで（詳細を開いて）いる間は、その駅を通る路線の駅のピンを同じように最重要にする
    var PIN_RANK = { airport: 1, station: 2, bus: 3 };
    window.inesabaPinRank = function (setId, marker) {
        if (!marker || !inRailWorld()) return 0;
        var sub = marker.place ? (marker.place.category === 'transport' ? marker.place.sub : null) : (setId === 'station' ? 'station' : null);
        if (!sub) return 0;
        if (visible || edit) return PIN_RANK[sub] || 0;
        var f = getFocus();
        if (!f) return 0;
        return f.stops[norm(marker.place ? marker.place.name : plain(marker.label))] ? (PIN_RANK[sub] || 2) : 0;
    };

    // ---- 選んでいる駅（詳細を開いている駅）----
    // その駅を通る路線だけを地図に出す。「路線」がオンのときは全部出して、ほかの路線を薄くする
    var FOCUS_DIM = 0.35;   // 「路線」がオンのとき、選んだ駅を通らない路線の濃さ（ふだんの何倍か）
    var focusKey = null;
    var focusCache = null;
    //   { lines: { 路線の番号: true }, stops: { 駅: true } }。路線の通らない駅・場所なら null
    function getFocus() {
        if (!focusKey || !data || !inRailWorld()) return null;
        if (!focusCache || focusCache.key !== focusKey || focusCache.data !== data) {
            var lines = {}, stops = {}, any = false;
            linesAt(focusKey).forEach(function (a) {
                any = true;
                lines[data.lines.indexOf(a.line)] = true;
                a.line.stops.forEach(function (st) { stops[st.key] = true; });
            });
            focusCache = { key: focusKey, data: data, f: any ? { lines: lines, stops: stops } : null };
        }
        return focusCache.f;
    }
    window.inesabaRailFocus = function (item) {
        // 編集画面を開いている間は、地図で押した場所を編集画面に渡す（駅なら路線に足す。詳細は開かない）
        if (edit) {
            if (edit.onPick) edit.onPick(item);
            return;
        }
        var key = item ? itemKey(item) : null;
        if (key === focusKey) return;
        focusKey = key;
        scheduleDraw();
        // 「路線」がオンのときは、ピンはもう全部最重要なので置き直さなくてよい
        if (!visible && window.inesabaRefreshPinRanks) window.inesabaRefreshPinRanks();
    };

    // ---- 編集画面（railway-editor.js）を開いている間 ----
    // 「路線」がオフでも全部の路線を出し、駅のピンを最重要にする。edit.line（直している路線の番号）があれば、ほかを薄くする
    var edit = null;   // null か { line: 番号 | null }
    function editFocus() {
        if (!edit || edit.line == null || !data || !data.lines[edit.line]) return null;
        var lines = {}, stops = {};
        lines[edit.line] = true;
        data.lines[edit.line].stops.forEach(function (st) { stops[st.key] = true; });
        return { lines: lines, stops: stops };
    }

    function scheduleDraw() {
        if (drawTimer) return;
        drawTimer = setTimeout(function () {
            drawTimer = null;
            draw();
        }, 30);
    }

    // 2 つの駅の間の経由点（A→B の向き。B→A で書いてあれば逆にする。両端の駅は入れない）。
    // 曲線の通り道は、駅と点をなめらかな曲線でつないだ細かい点（custom-search.js の smoothPath）
    var stationIdxCache = null;
    function stationIdx() {
        // 1 回の描画の間は同じものを使う（描画のたびに地図の駅を数え直さない）
        if (!stationIdxCache) {
            stationIdxCache = transportIndex();
            setTimeout(function () { stationIdxCache = null; }, 0);
        }
        return stationIdxCache;
    }
    function trackPoints(a, b) {
        var t = data.tracks[a + '\n' + b], rev = false;
        if (!t) { t = data.tracks[b + '\n' + a]; rev = true; }
        if (!t) return [];
        var pts = rev ? t.pts.slice().reverse() : t.pts;
        var api = S();
        if (!t.curve || !api || !api.smoothPath) return pts;
        var idx = stationIdx(), A = idx[a], B = idx[b];
        if (!A || !B) return pts;
        var dense = api.smoothPath([{ x: A.x, z: A.z }].concat(pts, [{ x: B.x, z: B.z }]));
        return dense.slice(1, -1);
    }

    // 路線ごとの折れ線（ゲーム内座標。駅と経由点）。地図に場所がない駅のところで切れる
    //   runs = [{ line, li（路線の番号）, pts: [{ x, y, z, key（駅のときだけ）}] }]
    function buildRuns(idx) {
        var runs = [];
        data.lines.forEach(function (l, li) {
            var pts = [];
            var prevKey = null;
            function flush() {
                if (pts.length > 1) runs.push({ line: l, li: li, pts: pts });
                pts = [];
                prevKey = null;
            }
            function add(pt) {
                var last = pts[pts.length - 1];
                if (last && Math.abs(last.x - pt.x) < 0.5 && Math.abs(last.z - pt.z) < 0.5) {
                    if (pt.key) last.key = pt.key;
                    return;
                }
                pts.push(pt);
            }
            var keys = l.stops.map(function (s) { return s.key; });
            if (l.loop) keys.push(keys[0]);
            keys.forEach(function (key) {
                var st = idx[key];
                if (!st) { flush(); return; }
                if (prevKey && prevKey !== key) {
                    var my = (idx[prevKey].y + st.y) / 2;
                    trackPoints(prevKey, key).forEach(function (v) { add({ x: v.x, z: v.z, y: my }); });
                }
                add({ x: st.x, z: st.z, y: st.y, key: key });
                prevKey = key;
            });
            flush();
        });
        return runs;
    }

    // 2 本の線分（ゲーム内座標）が、同じ線路の上で重なっているか
    var OVERLAP_ANGLE = 0.05;   // これより小さい角度（ラジアン、約 3°）なら平行
    var OVERLAP_DIST = 6;       // 平行で、これ以内（ブロック）なら同じ線路
    var OVERLAP_MIN = 24;       // これ以上（ブロック）重なっていれば並べる（駅で接しているだけのものは並べない）
    function piecesOverlap(a0, a1, b0, b1) {
        var ux = a1.x - a0.x, uz = a1.z - a0.z, la = Math.sqrt(ux * ux + uz * uz);
        var vx = b1.x - b0.x, vz = b1.z - b0.z, lb = Math.sqrt(vx * vx + vz * vz);
        if (la < 1 || lb < 1) return false;
        ux /= la; uz /= la;
        if (Math.abs(ux * vz - uz * vx) / lb > OVERLAP_ANGLE) return false;
        if (Math.abs((b0.x - a0.x) * uz - (b0.z - a0.z) * ux) > OVERLAP_DIST) return false;
        var t0 = (b0.x - a0.x) * ux + (b0.z - a0.z) * uz, t1 = (b1.x - a0.x) * ux + (b1.z - a0.z) * uz;
        return Math.min(la, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)) > OVERLAP_MIN;
    }

    // 線分ごとの横のずらし（px）。同じ線路の上を走る路線は、路線の定義の順に左から並べる。
    // 左右は線分の向きによらず「西→東（同じなら北→南）に見て」で決めるので、駅ごとに入れかわらない
    function pieceOffsets(runs) {
        var pieces = [];
        runs.forEach(function (r) {
            r.offsets = [];
            for (var i = 1; i < r.pts.length; i++) pieces.push({ run: r, i: i - 1, a: r.pts[i - 1], b: r.pts[i] });
        });
        pieces.forEach(function (p) {
            var lis = [p.run.li];
            var widest = lineWidth(p.run.line);
            pieces.forEach(function (q) {
                if (lis.indexOf(q.run.li) >= 0 || !piecesOverlap(p.a, p.b, q.a, q.b)) return;
                lis.push(q.run.li);
                widest = Math.max(widest, lineWidth(q.run.line));
            });
            lis.sort(function (x, y) { return x - y; });
            var canonical = p.b.x > p.a.x || (p.b.x === p.a.x && p.b.z > p.a.z);
            var off = (lis.indexOf(p.run.li) - (lis.length - 1) / 2) * (widest + LINE_GAP);
            p.run.offsets[p.i] = canonical ? off : -off;
        });
    }

    // 線分ごとに横へずらした折れ線（px）。角は、ずらした 2 本の線の交わるところでつなぐ
    function offsetPath(px, offs) {
        var segs = [];
        for (var i = 0; i < px.length - 1; i++) {
            var a = px[i], b = px[i + 1];
            var dx = b.x - a.x, dy = b.y - a.y, len = Math.sqrt(dx * dx + dy * dy);
            if (len < 0.01) continue;
            dx /= len; dy /= len;
            var o = offs[i] || 0;
            segs.push({ a: L.point(a.x - dy * o, a.y + dx * o), b: L.point(b.x - dy * o, b.y + dx * o), dx: dx, dy: dy, at: b });
        }
        if (!segs.length) return [];
        var out = [segs[0].a];
        for (var k = 1; k < segs.length; k++) {
            var s1 = segs[k - 1], s2 = segs[k];
            var cross = s1.dx * s2.dy - s1.dy * s2.dx;
            var joint = null;
            if (Math.abs(cross) > 1e-3) {
                var t = ((s2.a.x - s1.a.x) * s2.dy - (s2.a.y - s1.a.y) * s2.dx) / cross;
                joint = L.point(s1.a.x + s1.dx * t, s1.a.y + s1.dy * t);
                if (joint.distanceTo(s1.at) > 24) joint = null;   // 鋭い角でとがりすぎるときは、つながずに折る
            }
            if (joint) {
                out.push(joint);
            } else {
                out.push(s1.b);
                if (s1.b.distanceTo(s2.a) > 0.5) out.push(s2.a);
            }
        }
        out.push(segs[segs.length - 1].b);
        return out;
    }

    function lineWidth(l) { return Math.max(2, l.width * LINE_SCALE); }

    function draw() {
        var d = window.dynmap;
        if (!d || !d.map || !window.L) return;
        var map = d.map;
        if (!map.getPane('inesabaRail')) {
            // Dynmap の領域（overlayPane = 400）より上、ピン（markerPane = 600）より下
            var pane = map.createPane('inesabaRail');
            pane.style.zIndex = 450;
        }
        if (layer) {
            map.removeLayer(layer);
            layer = null;
        }
        // 経路を出している間（dimmed）は、選んでいる駅のことは考えない。編集画面を開いている間は、直している路線
        var focus = edit ? editFocus() : dimmed ? null : getFocus();
        var all = visible || !!edit;
        if (!data || !inRailWorld() || (!all && !focus)) return;

        var proj = d.getProjection();
        var zoom = map.getZoom();
        // 近づくと地図の線路そのものが見える（線は駅と経由点を結んだだけなので、ずれが目立つ）ので、薄くする
        var fromMax = map.getMaxZoom() - zoom;
        var opacity = fromMax < 0.5 ? 0.3 : fromMax < 1.5 ? 0.5 : fromMax < 2.5 ? 0.75 : 0.92;
        if (dimmed && !edit) opacity *= 0.4;
        layer = L.layerGroup();

        function toPx(p) {
            return map.project(proj.fromLocationToLatLng({ x: p.x, y: p.y, z: p.z }), zoom);
        }

        var idx = transportIndex();
        var runs = buildRuns(idx);
        // 「路線」がオフで駅を選んでいるときは、その駅を通る路線だけ（並べるのもその中だけ）
        if (!all) runs = runs.filter(function (r) { return focus.lines[r.li]; });
        pieceOffsets(runs);
        function runOpacity(r) { return focus && !focus.lines[r.li] ? opacity * FOCUS_DIM : opacity; }
        runs.forEach(function (r) {
            r.latlngs = offsetPath(r.pts.map(toPx), r.offsets).map(function (pt) { return map.unproject(pt, zoom); });
        });

        // 白いふち → 色の線（薄くした路線を先に。その中では太い路線を先に描いて、細い地下鉄などが上に来るように）
        var order = runs.filter(function (r) { return r.latlngs.length > 1; });
        function inFocus(r) { return !focus || focus.lines[r.li] ? 1 : 0; }
        order.sort(function (p, q) { return inFocus(p) - inFocus(q) || lineWidth(q.line) - lineWidth(p.line) || p.li - q.li; });
        order.forEach(function (r) {
            L.polyline(r.latlngs, {
                pane: 'inesabaRail', color: '#ffffff', weight: lineWidth(r.line) + CASING, opacity: runOpacity(r) * 0.9,
                lineCap: 'round', lineJoin: 'round', interactive: false
            }).addTo(layer);
        });
        order.forEach(function (r) {
            L.polyline(r.latlngs, {
                pane: 'inesabaRail', color: r.line.color, weight: lineWidth(r.line), opacity: runOpacity(r),
                lineCap: 'round', lineJoin: 'round'
            }).bindTooltip(esc(r.line.name), { sticky: true, className: 'rail-tooltip', direction: 'top' })
                .addTo(layer);
        });

        // 駅の白い丸（線の上。ピンの下）
        var done = {};
        runs.forEach(function (r) {
            r.pts.forEach(function (p) {
                if (!p.key || done[p.key]) return;
                done[p.key] = true;
                var op = focus && !focus.stops[p.key] ? opacity * FOCUS_DIM : opacity;
                L.circleMarker(proj.fromLocationToLatLng({ x: p.x, y: p.y, z: p.z }), {
                    pane: 'inesabaRail', radius: 3.5, color: '#3c4043', weight: 1.5, opacity: op,
                    fillColor: '#ffffff', fillOpacity: op, interactive: false
                }).addTo(layer);
            });
        });

        layer.addTo(map);
    }

    // 地図の場所が駅なら、路線のデータで使う駅の名前（正規化したもの）。駅でなければ null
    function stationKey(obj, setKey) {
        if (!obj) return null;
        var transport = obj.place ? obj.place.category === 'transport' : setKey === 'station';
        return transport ? norm(obj.place ? obj.place.name : plain(obj.label)) : null;
    }

    // その駅に止まる路線の札（同じ名前の路線は 1 つ）。経路の場所の一覧と、スマホの検索の一覧で使う
    function lineChipsHtml(key) {
        if (!data || !key) return '';
        var seen = {}, out = [];
        data.lines.forEach(function (l) {
            if (seen[l.name]) return;
            for (var i = 0; i < l.stops.length; i++) {
                var s = l.stops[i];
                if (s.key !== key) continue;
                seen[l.name] = true;
                var sym = s.numbers.length ? s.numbers[0].sym : '';
                out.push('<span class="rp-chip" style="--c:' + l.color + '">' +
                    (sym ? '<span class="rp-chip-sym">' + esc(sym) + '</span>' : '') +
                    '<span class="rp-chip-name">' + esc(l.name) + '</span></span>');
                break;
            }
        });
        return out.join('');
    }

    // 駅のふりがな：場所の「よみ」。名前がかな（と空白・中黒・長音）だけなら要らないので空
    function furigana(name, kana) {
        kana = String(kana == null ? '' : kana).trim();
        if (!kana) return '';
        return /[^ぁ-ゖゝゞァ-ヾ\s･·]/.test(plain(name)) ? kana : '';
    }

    // 照合用の駅名 → ふりがな（地図にある交通の場所の よみ）。経路の詳細の駅名の上に出す
    function stationKana(key) {
        var t = key ? transportIndex()[key] : null;
        var place = t && t.item.obj.place;
        return place ? furigana(place.name, place.kana) : '';
    }

    // ----------------ほかのファイル（route.js・custom-search.js）への窓口 ----------------
    window.inesabaRail = {
        data: function () { return data; },          // 読み終わるまでは null
        esc: esc,
        plain: plain,
        norm: norm,
        stationKey: stationKey,
        lineChipsHtml: lineChipsHtml,
        furigana: furigana,
        stationKana: stationKana,
        inRailWorld: inRailWorld,
        transportIndex: transportIndex,
        trackPoints: function (a, b) { return data ? trackPoints(a, b) : []; },
        stopBadges: stopBadges,
        serviceChips: serviceChips,
        lineWidth: lineWidth,
        setDim: function (on) {
            on = !!on;
            if (on === dimmed) return;
            dimmed = on;
            scheduleDraw();
        },
        // ---- 編集画面（railway-editor.js）用 ----
        api: API,
        live: function () { return live; },                    // API から読んだ定義（{ version, updatedAt, updatedBy, data }）
        reload: function () { liveEtag = null; return fetchLive(); },
        setLive: setLive,                                      // 保存したときの返事をすぐ地図に出す
        onLive: function (fn) { liveListeners.push(fn); },
        setPreview: function (raw) { preview = raw || null; applyData(); },
        setEdit: function (opts) {
            var was = !!edit;
            edit = opts || null;
            scheduleDraw();
            if (was !== !!edit && window.inesabaRefreshPinRanks) window.inesabaRefreshPinRanks();
        }
    };

    // 編集画面を開く（運営だけ）。opts.line … はじめに開く路線の番号
    window.inesabaRailEditOpen = function (opts) {
        if (!isAdmin()) return;
        if (!inRailWorld()) {
            var w = window.inesabaWebmap;
            if (w && w.toast) w.toast('路線は経済ワールドの地図で編集できます', true);
            return;
        }
        if (window.inesabaRailEditor) { window.inesabaRailEditor.open(opts || {}); return; }
        var s = document.createElement('script');
        s.src = sibling('railway-editor.js');
        s.onload = function () { if (window.inesabaRailEditor) window.inesabaRailEditor.open(opts || {}); };
        document.head.appendChild(s);
    };

    // ---------------- はじめ ----------------
    function init() {
        var d = window.dynmap;
        d.map.on('zoomend', scheduleDraw);
        // マップの種類・ワールドが変わったとき、地図の場所（駅）が読み直されたときに引き直す
        $(d).bind('mapchanged worldchanged markersupdated', scheduleDraw);
        requestLoad();
        // ほかの運営が直したら、1 分ほどで地図に出す（変わっていなければ 304 で軽い）
        setInterval(function () {
            if (!document.hidden && loadState === 'ready') fetchLive().catch(function () { /* 次の回に */ });
        }, POLL_MS);
        // 前回「路線」をオンにしていたら、ピンの重なり順もはじめから合わせる
        if (visible && window.inesabaRefreshPinRanks) window.inesabaRefreshPinRanks();
        // 経路検索（route.js）
        var s = document.createElement('script');
        s.src = sibling('route.js');
        document.head.appendChild(s);
    }

    (function waitForDynmap(tries) {
        if (window.dynmap && window.dynmap.map && window.L && window.$ && window.inesabaSearch) {
            init();
        } else if (tries < 200) {
            setTimeout(function () { waitForDynmap(tries + 1); }, 100);
        }
    })(0);
})();
