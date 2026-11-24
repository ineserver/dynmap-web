/*
 * いねさばマップ：道路（高速道路・国道・地域道・生活道路）
 *
 * 地図の詳細「道路」（初めはオン。オン・オフはブラウザに覚えさせる）：道路の上に種類の色の線を引き、
 * 番号の札（国道は逆三角、地域道は六角形）と道路名を出す。経済ワールドだけ。
 * 地図の道路・札・名前は押せない（押しても何も開かず、下の場所のピンなどに届く）。
 * 道路の詳細（custom-search.js の詳細パネル）は、検索窓で道路を選んだときだけ開く（custom-search.js の performHybridSearch）。
 * 道路の定義は Web マップの API（/api/webmap/roads）。運営が Web マップの道路の編集画面（road-editor.js）で直す。
 * 経路検索には使わない（地図に出すだけ）。
 *
 * ほかのファイルへの窓口
 *   window.inesabaRoads          … 検索の項目・札・書き方・地図をその道路へ動かす・編集画面用（custom-search.js・road-editor.js）
 *   window.inesabaRoadFocus      … 詳細を開いている道路を目立たせる（custom-search.js の showDetailPanel・closeDetailPanel）
 *   window.inesabaRoadDetailHtml … 道路の詳細に入れる欄（運営の「道路を編集」）。window.inesabaRoadBind でボタンをつなぐ
 *   window.inesabaRoadEditOpen   … 道路の編集画面を開く（webmap.js のメニュー・管理画面、道路の詳細の「道路を編集」）
 *   window.inesabaLayerTiles     … 地図の詳細に「道路」のタイルを足す（custom-search.js）
 * 道路名などの文字は、innerHTML に入れる前に必ず esc() を通す。
 */
(function () {
    'use strict';

    // 二重に読み込まれても、動くのは 1 回だけ
    if (window.inesabaRoadsLoaded) return;
    window.inesabaRoadsLoaded = true;

    var ROAD_WORLD = 'world';       // 道路を出すワールド（経済ワールド。路線と同じ）
    var POLL_MS = 60000;            // 道路の定義を読み直す間隔（ほかの運営が直したら、1 分ほどで地図に出る）
    var STORAGE_KEY = 'inesaba.roadOverlay';
    var LABEL_MARGIN = 6;           // 札・道路名どうしのすき間（px）
    var LABEL_STEP = 20;            // 札・道路名がほかと重なるとき、線に沿ってずらす幅（px）
    // 近づくと線をだんだん薄くして、ある近さからは出さない（札と道路名は出したまま。地図の道路そのものを見せる。Google マップと同じ）。
    // いちばん近い所から何段か（最大ズーム 6 の地図なら、ズーム 2 まではふつう → ズーム 3 で半分 → ズーム 4 から出さない）
    var LINES_FULL_FROM = 4;        // これより引いているときは、ふつうの濃さ
    var LINES_GONE_FROM = 2;        // これより近いときは、線を出さない（その間はだんだん薄く）
    var EDIT_LINE_OPACITY = 0.25;   // 編集画面を開いている間の線の濃さ
    var EDIT_HOT_OPACITY = 0.4;     // そのうち、直している道路の線の濃さ
    var FOCUS_DIM = 0.45;           // 道路を選んでいるとき、ほかの道路の濃さ（ふだんの何倍か）

    // 種類：線の中とふちの色、車線の数の初めの値（lanes）。order の小さい方から描く（高速道路をいちばん上に）
    // 色は Google マップの航空写真の道路に合わせる（国道はクリーム色、ほかの道は灰色。どれも細い濃いふち）。
    // 高速道路は緑。iOS のマップ（Apple マップ）の高速道路の札・IC の名前の緑（#00a765）を少し明るくした色に、濃い緑のふち。
    // Google マップの中央の明るい筋は、上下線が重なって見えているものなので引かない（上下線が分かれている道路は、区間を 2 本描く）
    // 生活道路は地域道と同じ灰色で、かなり引いたとき（いちばん近い所から 4.5 段より先）は出さない（Google マップの細い道と同じ）
    var KINDS = {
        expressway: { label: '高速道路', fill: '#40bd8b', casing: '#0b3d29', lanes: 4, order: 3 },
        national: { label: '国道', fill: '#e5d3a0', casing: '#353129', lanes: 4, order: 2 },
        regional: { label: '地域道', fill: '#908f8e', casing: '#4b4840', lanes: 2, order: 1 },
        local: { label: '生活道路', fill: '#908f8e', casing: '#4b4840', lanes: 1, order: 0, hideFrom: 4.5 }
    };
    var KIND_ORDER = ['expressway', 'national', 'regional', 'local'];   // 編集画面の種類の並び
    var LANE_CHOICES = [1, 2, 3, 4, 6, 8];               // 区間の車線の数（編集画面の選択肢）

    // 線の太さは、その区間の車道の本当の幅（ブロック）を、地図の縮尺で px にしたもの（近づくほど太い）。
    // 車道の幅は Trilogy の道路の断面と同じく、1 車線 4 ブロック・車線と車線の間の線 1 ブロック
    //   → 1 車線 4・2 車線 9・4 車線 19 ブロック（歩道は入れない。地図には線の両側に歩道がそのまま見える）
    // 上下線が分かれている道路は、上り・下りを 1 区間ずつ描き、それぞれ片側の車線の数にする（線が 2 本並ぶ）
    var LANE_BLOCKS = 4;        // 1 車線の幅（ブロック）
    var LANE_LINE_BLOCKS = 1;   // 車線と車線の間の線の幅（ブロック）
    var MIN_LINE_PX = 1.5;      // 引いたときに見えなくならないよう、線はこれより細くしない（px）
    function roadBlocks(lanes) {
        return lanes * LANE_BLOCKS + (lanes - 1) * LANE_LINE_BLOCKS;
    }
    function lineWidth(lanes, pxPerBlock) {
        return Math.max(MIN_LINE_PX, roadBlocks(lanes) * pxPerBlock);
    }
    // 今の近さで、1 ブロックが何 px か
    function pxPerBlock(map, proj) {
        var z = map.getZoom();
        var a = map.project(proj.fromLocationToLatLng({ x: 0, y: 64, z: 0 }), z);
        var b = map.project(proj.fromLocationToLatLng({ x: 100, y: 64, z: 0 }), z);
        return a.distanceTo(b) / 100;
    }
    function laneOf(v, kind) {
        var n = parseInt(v, 10);
        return n >= 1 && n <= 8 ? n : (KINDS[kind] || KINDS.regional).lanes;
    }
    var SHIELD_COLOR = '#3877c7';   // 番号の札の地の青（Google マップの国道の札と同じ）。縁と文字は白

    // 高速道路の IC・JCT・SA・PA（道路ごとの facilities）。地図には「白椿IC」のように、名前に種類の字を付けて出す
    var FACILITY = { ic: 'IC', sic: 'スマートIC', jct: 'JCT', sa: 'SA', pa: 'PA' };
    var FACILITY_ORDER = ['ic', 'sic', 'jct', 'sa', 'pa'];   // 編集画面の種類の並び
    var FACILITY_FROM = 3.5;   // IC などの名前は、いちばん近い所から 3 段引くまで（最大ズーム 6 の地図ならズーム 3 から）

    // 番号の札の形（道路標識、区画線及び道路標示に関する命令 別表第二 の図を写したもの。単位は図と同じ cm）
    //   国道：「国道番号（118―A）」。幅 45・辺 45 の、角の丸い逆三角形（おにぎり）。高さは約 43、いちばん広いのは上から約 11.5
    //   地域道：「都道府県道番号（118の2―A）」。左右がとがった六角形（幅約 47・高さ約 43、上下の辺は約 22）
    //   どちらも地は青、縁と文字は白。白い縁（図では 16mm）は、外の形から少し内側に引く（図と同じく外側に青が細く残る）
    //   図の「国道」「ROUTE」などの小さい字は、地図の札の大きさ（幅 22px）では 2〜3px になって読めないので入れず、番号だけにする
    var SHIELDS = {
        national: {
            w: 45, h: 43, cx: 22.5, cy: 19, numY: 19.2, inset: 0.92, maxW: 29,
            path: 'M12 0H33C39 0 45 6 45 11.5C45 17 37 29 33.5 35C30.5 40 26 43 22.5 43C19 43 14.5 40 11.5 35C8 29 0 17 0 11.5C0 6 6 0 12 0Z'
        },
        regional: {
            w: 47, h: 43, cx: 23.5, cy: 21.5, numY: 21.5, inset: 0.9, maxW: 31,
            path: 'M12.4 0H34.6L47 21.5L34.6 43H12.4L0 21.5Z'
        }
    };

    // 見た目（roads.css）・編集画面（road-editor.js）は、このファイルと同じ場所から毎回新しく読む
    var self = document.currentScript && document.currentScript.src;
    function sibling(name) {
        var bust = '?_=' + new Date().getTime();
        return self ? self.replace(/roads\.js(\?.*)?$/, name + bust) : 'inesaba/' + name + bust;
    }
    (function () {
        var css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = sibling('roads.css');
        document.head.appendChild(css);
    })();

    // ---------------- 小さな道具 ----------------
    function S() { return window.inesabaSearch; }
    function W() { return window.inesabaWebmap; }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function num(v) {
        var n = Number(v);
        return isFinite(n) ? n : null;
    }

    function inRoadWorld() {
        var d = window.dynmap;
        return !!(d && d.world && d.world.name === ROAD_WORLD);
    }

    function isAdmin() {
        var w = W();
        return !!(w && w.isAdmin && w.isAdmin());
    }

    // API の場所（webmap.js・railway.js と同じ決め方）
    var API = (function () {
        try {
            var o = localStorage.getItem('inesaba.webmapApi');
            if (o) return o.replace(/\/$/, '');
        } catch (e) { /* 使えないときは決まった API */ }
        var h = location.hostname;
        if (h === 'localhost' || h === '127.0.0.1') return 'http://' + h + ':4000/api/webmap';
        return 'https://api.1necat.net/api/webmap';
    })();

    // ---------------- 書き方 ----------------
    function kindOf(r) { return KINDS[r.kind] || KINDS.regional; }

    // 名前か番号がある道路だけ、押すと詳細が開き、検索にも出る（名前のない生活道路は、地図に線を出すだけ）
    function isNamed(r) { return !!(r.name || r.number); }

    // 「国道 12 号」「高速道路 E1」（番号のない道路は空）
    function numberText(r) {
        if (!r.number) return '';
        return r.kind === 'expressway' ? '高速道路 ' + r.number : kindOf(r).label + ' ' + r.number + ' 号';
    }

    // 詳細の見出し：道路名。名前のない道路は「国道 12 号」
    function titleOf(r) {
        return r.name || numberText(r) || kindOf(r).label;
    }

    // 詳細の見出しの下：名前があれば「国道 12 号」か「国道」、名前がなければ（見出しが番号なので）「道路」
    function subtitleOf(r) {
        if (!r.name) return '道路';
        return numberText(r) || kindOf(r).label;
    }

    // 「白椿IC」（名前の終わりにもう「IC」などが付いていれば、そのまま）
    function facilityText(f) {
        var suffix = FACILITY[f.type] || '';
        var name = String(f.name || '');
        return suffix && name.slice(-suffix.length).toUpperCase() === suffix.toUpperCase() ? name : name + suffix;
    }

    // 検索で引っかかる文字（「国道12号」「12号」「国道 12」「道路」、高速道路は「E1」「高速」と IC などの名前）。表記ゆれは custom-search.js が吸収する
    function searchTextOf(r) {
        var k = kindOf(r).label;
        if (r.kind === 'expressway') return [r.number, k, '高速', '道路'].concat((r.facilities || []).map(facilityText)).join(' ');
        return [r.number ? k + r.number + '号' : '', k, r.number ? r.number + '号' : '', '道路'].join(' ');
    }

    // 高速道路の番号の札（形は標識令 別表第二「高速道路番号（118の3）」）：緑の角の丸い四角に、内側の白い細い縁と白い字（「E1」「C4」など）。
    // 高さは決まっていて、幅は字の数で変わる（図の E1・E56 と同じ）。緑は iOS のマップ（Apple マップ）の高速道路の札と同じ色。
    // IC などの名前の札（roads.css の .road-fac）も同じ緑・同じ形（Apple マップと同じ）
    var EXPRESSWAY_GREEN = '#00a765';
    var EXP = { H: 30, fs: 21 };
    function expresswayGeom(n) {
        var est = 0;
        for (var i = 0; i < n.length; i++) {
            var ch = n.charAt(i);
            est += EXP.fs * (/[0-9]/.test(ch) ? 0.556 : /[A-Z]/.test(ch) ? 0.68 : 0.6);   // Arial の太字の字の幅のおおよそ
        }
        return { W: Math.max(EXP.H * 1.25, Math.min(est, 64) + 12), est: est };
    }
    // width … 国道の札と同じ大きさの感じに見える、もとの幅（px）。高速道路の札の高さはその 0.82 倍、幅は字の数で決まる
    function expresswaySize(r, width) {
        var g = expresswayGeom(String(r.number || ''));
        var h = Math.round(width * 0.82 * 10) / 10;
        return { w: Math.round(h * (g.W + 2) / (EXP.H + 2) * 10) / 10, h: h, g: g };
    }
    function expresswaySvg(r, width) {
        var n = String(r.number || '');
        var sz = expresswaySize(r, width), g = sz.g, W = g.W, H = EXP.H;
        var fit = g.est > W - 10 ? ' textLength="' + (W - 10).toFixed(1) + '" lengthAdjust="spacingAndGlyphs"' : '';
        return '<svg class="road-shield-svg" width="' + sz.w + '" height="' + sz.h + '" viewBox="-1 -1 ' + (W + 2).toFixed(1) + ' ' + (H + 2) + '" aria-hidden="true">' +
            '<rect x="0" y="0" width="' + W.toFixed(1) + '" height="' + H + '" rx="5" fill="' + EXPRESSWAY_GREEN + '"/>' +
            '<rect x="1.8" y="1.8" width="' + (W - 3.6).toFixed(1) + '" height="' + (H - 3.6) + '" rx="3.6" fill="none" stroke="#fff" stroke-width="1.5"/>' +
            '<text x="' + (W / 2).toFixed(1) + '" y="' + (H / 2 + EXP.fs * 0.358).toFixed(1) + '" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" ' +
                'font-weight="700" font-size="' + EXP.fs + '" fill="#fff"' + fit + '>' + esc(n) + '</text></svg>';
    }

    // 番号の札（SVG）。形は上の SHIELDS（標識令の図）。width … 幅の px（高さは形の縦横の比で決まる）
    // 数字の高さは図と同じ 14（Arial の数字の高さは字の大きさの約 0.716 倍なので、字の大きさは約 19.6）。
    // 数字は図の位置（真ん中が numY）に来るように、字の高さの半分だけ下げた所を文字の下の線にする（数字には下に伸びる部分がないため）。
    // 白い縁にかからない幅（maxW）を超える番号（3 けたなど）は、横だけ縮める（図の数字も幅の狭い字）
    function shieldSvg(r, width) {
        width = width || 30;
        if (r.kind === 'expressway') return expresswaySvg(r, width);
        var s = SHIELDS[r.kind] || SHIELDS.regional;
        var height = Math.round(width * s.h / s.w * 10) / 10;
        var n = String(r.number || '');
        var fs = 19.6;
        var est = n.length * fs * 0.556;   // 数字の幅のおおよそ（Arial の太字の数字は字の大きさの約 0.556 倍）
        var fit = est > s.maxW ? ' textLength="' + s.maxW + '" lengthAdjust="spacingAndGlyphs"' : '';
        var k = s.inset;
        var inner = 'translate(' + s.cx + ' ' + s.cy + ') scale(' + k + ') translate(' + (-s.cx) + ' ' + (-s.cy) + ')';
        return '<svg class="road-shield-svg" width="' + width + '" height="' + height + '" viewBox="-1 -1 ' + (s.w + 2) + ' ' + (s.h + 2) + '" aria-hidden="true">' +
            '<path d="' + s.path + '" fill="' + SHIELD_COLOR + '" stroke="' + SHIELD_COLOR + '" stroke-width="1.2" stroke-linejoin="round"/>' +
            '<path d="' + s.path + '" transform="' + inner + '" fill="none" stroke="#fff" stroke-width="' + (1.9 / k).toFixed(2) + '" stroke-linejoin="round"/>' +
            '<text x="' + s.cx + '" y="' + (s.numY + 7).toFixed(1) + '" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" ' +
                'font-weight="700" font-size="' + fs + '" fill="#fff"' + fit + '>' + esc(n) + '</text></svg>';
    }

    // 札の幅と高さ（px）。地図の札を置くとき・重なりを調べるときに使う
    var SHIELD_W = 22;   // 地図の札の幅（px。場所の名前（12px）より目立ちすぎない大きさ）
    function shieldSize(r) {
        if (r.kind === 'expressway') { var e = expresswaySize(r, SHIELD_W); return { w: e.w, h: e.h }; }
        var s = SHIELDS[r.kind] || SHIELDS.regional;
        return { w: SHIELD_W, h: Math.round(SHIELD_W * s.h / s.w * 10) / 10 };
    }

    // 番号のない道路の絵（検索の一覧の行）
    var ROAD_GLYPH = '<svg class="road-glyph" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3L4 21M16 3l4 18"/><path d="M12 4v3M12 10.5v3M12 17v3"/></svg>';

    // 検索の一覧の行のアイコン：番号があれば札、なければ道路の絵
    function iconHtml(r) {
        if (!r.number) return ROAD_GLYPH;
        return shieldSvg(r, r.kind === 'expressway' ? 26 : 30);   // 高速道路の札は横に長いので少し小さく
    }

    // ---------------- 定義（Web マップの API の /roads。運営が編集画面で直す）----------------
    // API から届く形（raw）：{ roads: [{ id, kind, number, name, kana, paths: [[[x, z], ...], ...], lanes, curves,
    //                                    facilities（高速道路だけ）: [{ type: 'ic' など, name, x, z }] }] }
    // 地図で使う形（data）：{ roads: [{ id, kind, number, name, kana, paths: [[{ x, z }...]], length（全部の区間の長さ）,
    //                                   longest（いちばん長い区間の番号）, mid（いちばん長い区間の真ん中の点）}], byId }
    var data = null;
    var loadState = 'idle';   // idle → loading → ready / error
    var live = null;          // API から読んだ定義 { version, updatedAt, updatedBy, data（raw）}
    var liveEtag = null;
    var preview = null;       // 編集画面で直している途中の定義（raw）。保存するまでは、地図にこちらを出す
    var liveListeners = [];

    // 点 p（{ x, z }）から、区間（[[{ x, z }...]]）の線の上でいちばん近い所 { x, z }。区間がなければ p のまま
    function nearestOnPaths(paths, p) {
        var best = { x: p.x, z: p.z }, bd = Infinity;
        paths.forEach(function (path) {
            for (var i = 1; i < path.length; i++) {
                var a = path[i - 1], b = path[i];
                var dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
                var t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2)) : 0;
                var x = a.x + dx * t, z = a.z + dz * t;
                var d2 = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
                if (d2 < bd) { bd = d2; best = { x: x, z: z }; }
            }
        });
        return best;
    }

    function pathLength(p) {
        var len = 0;
        for (var i = 1; i < p.length; i++) {
            var dx = p[i].x - p[i - 1].x, dz = p[i].z - p[i - 1].z;
            len += Math.sqrt(dx * dx + dz * dz);
        }
        return len;
    }

    // 線の上で、始まりから at ブロックの所の点
    function pointAt(p, at) {
        for (var i = 1; i < p.length; i++) {
            var dx = p[i].x - p[i - 1].x, dz = p[i].z - p[i - 1].z;
            var l = Math.sqrt(dx * dx + dz * dz);
            if (at <= l || i === p.length - 1) {
                var t = l > 0 ? Math.min(1, at / l) : 0;
                return { x: p[i - 1].x + dx * t, y: 64, z: p[i - 1].z + dz * t };
            }
            at -= l;
        }
        return { x: p[0].x, y: 64, z: p[0].z };
    }

    function buildData(raw) {
        var roads = [];
        var byId = {};
        ((raw && raw.roads) || []).forEach(function (r) {
            if (!r || !r.id) return;
            var kind = KINDS[r.kind] ? r.kind : 'regional';
            // 区間と車線の数（lanes は区間と同じ並び。ない区間は種類の初めの値）。点が 2 つ未満の区間は落とす。
            // 曲線の区間（curves）は、点をなめらかな曲線でつないだ細かい点にする（custom-search.js の smoothPath）。
            // 描く・札を置く・長さ・距離は、どれもこの細かい点で計算する
            var rawLanes = Array.isArray(r.lanes) ? r.lanes : [];
            var rawCurves = Array.isArray(r.curves) ? r.curves : [];
            var api = S();
            var pairs = (r.paths || []).map(function (p, i) {
                var pts = (p || []).map(function (q) {
                    var x = q ? num(q[0]) : null, z = q ? num(q[1]) : null;
                    return x === null || z === null ? null : { x: x, z: z, corner: q[2] === 1 };
                }).filter(Boolean);
                if (rawCurves[i] === true && pts.length >= 3 && api && api.smoothPath) pts = api.smoothPath(pts);
                return { pts: pts, lanes: laneOf(rawLanes[i], kind) };
            }).filter(function (x) { return x.pts.length >= 2; });
            if (!pairs.length) return;
            var paths = pairs.map(function (x) { return x.pts; });
            var lanes = pairs.map(function (x) { return x.lanes; });
            var lens = paths.map(pathLength);
            var longest = 0;
            lens.forEach(function (l, i) { if (l > lens[longest]) longest = i; });
            // IC・JCT・SA・PA（高速道路だけ）。名前は、置いた場所からいちばん近い線の上に出す
            // （あとで区間を描き直しても、線から外れないように。曲線の区間は曲線の上）
            var facilities = kind !== 'expressway' ? [] : (Array.isArray(r.facilities) ? r.facilities : []).map(function (f) {
                var fx = f ? num(f.x) : null, fz = f ? num(f.z) : null;
                if (!f || !FACILITY[f.type] || !f.name || fx === null || fz === null || f.x === null || f.z === null) return null;
                var on = nearestOnPaths(paths, { x: fx, z: fz });
                return { type: f.type, name: String(f.name), x: on.x, z: on.z };
            }).filter(Boolean);
            var road = {
                id: String(r.id),
                kind: kind,
                number: r.number == null || kind === 'local' ? '' : String(r.number),   // 生活道路に番号はない
                name: r.name == null ? '' : String(r.name),
                kana: r.kana == null ? '' : String(r.kana),
                paths: paths,
                lanes: lanes,
                facilities: facilities,
                length: lens.reduce(function (a, b) { return a + b; }, 0),
                longest: longest,
                mid: pointAt(paths[longest], lens[longest] / 2)
            };
            roads.push(road);
            byId[road.id] = road;
        });
        return { roads: roads, byId: byId };
    }

    // 定義が変わったとき（読み込んだ・ほかの運営が直した・編集画面で直している）：地図と、開いている道路の詳細を描き直す
    function applyData() {
        var raw = preview || (live && live.data);
        if (!raw) return;
        data = buildData(raw);
        loadState = 'ready';
        scheduleDraw();
        var api = S();
        var sel = api && api.selectedItem && api.selectedItem();
        if (sel && sel.obj && sel.obj.road) {
            var fresh = data.byId[sel.obj.road.id];
            if (fresh) {
                var item = roadItem(fresh);
                sel.obj = item.obj;
                sel.label = item.label;
                if (api.refreshDetail) api.refreshDetail();
            } else if (!preview && api.closeDetailPanel) {
                api.closeDetailPanel();
            }
        }
    }

    // API から読む（変わっていなければ 304 で、何もしない）
    function fetchLive() {
        var opt = { headers: {} };
        if (liveEtag) opt.headers['If-None-Match'] = liveEtag;
        return fetch(API + '/roads', opt).then(function (r) {
            if (r.status === 304) return null;
            if (!r.ok) throw new Error('roads ' + r.status);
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
            console.warn('[roads] 道路の定義を読めませんでした', e);
        });
    }

    // ---------------- 検索・詳細の項目 ----------------
    // custom-search.js の詳細・検索と同じ形（type: 'line'）。obj.road があれば道路
    //   obj.x / obj.z … いちばん長い区間（Dynmap のラインと同じ形）/ obj.paths … 全部の区間 / obj.length … 全部の長さ /
    //   obj.mid … 代表の点（custom-search.js の objectPoint が使う。いちばん長い区間の真ん中）
    var itemCache = {};
    function roadItem(r) {
        var c = itemCache[r.id];
        if (c && c.road === r) return c.item;
        var lp = r.paths[r.longest];
        var item = {
            obj: {
                label: esc(titleOf(r)), desc: '', searchText: searchTextOf(r), kana: r.kana,
                x: lp.map(function (p) { return p.x; }), z: lp.map(function (p) { return p.z; }), y: lp.map(function () { return 64; }),
                paths: r.paths, length: r.length, mid: r.mid, road: r
            },
            id: 'road:' + r.id, type: 'line', label: titleOf(r), desc: '',
            setName: '道路', setKey: 'wm_roads', setId: 'wm_roads'
        };
        itemCache[r.id] = { road: r, item: item };
        return item;
    }

    // 検索に足す項目（経済ワールドのときだけ）
    function searchItems() {
        if (!data || !inRoadWorld()) {
            if (!data) requestLoad();
            return [];
        }
        return data.roads.filter(isNamed).map(roadItem);
    }

    // 点から道路までのいちばん近い距離（ブロック。検索の一覧の距離）
    function distanceTo(r, p) {
        var on = nearestOnPaths(r.paths, p);
        var dx = on.x - p.x, dz = on.z - p.z;
        return Math.sqrt(dx * dx + dz * dz);
    }

    // 地図をその道路の全体が見える所へ（検索窓・左の列・パネル・シートに隠れないところ）
    function fitRoad(r) {
        var d = window.dynmap, api = S();
        if (!d || !d.map || !api) return;
        var map = d.map, proj = d.getProjection();
        var pts = [];
        r.paths.forEach(function (p) { p.forEach(function (q) { pts.push(proj.fromLocationToLatLng({ x: q.x, y: 64, z: q.z })); }); });
        var bounds = L.latLngBounds(pts);
        // 隠れる分（custom-search.js の visibleMapRect の外）と、まわりの余白 80px を引いた広さに入る近さ
        var size = map.getSize();
        var rect = (api.visibleMapRect && api.visibleMapRect()) || { left: 0, top: 0, right: size.x, bottom: size.y };
        var pad = L.point(size.x - (rect.right - rect.left) + 80, size.y - (rect.bottom - rect.top) + 80);
        // 近さは整数にそろえる（地図の絵がぼやけないように）
        var zoom = Math.floor(map.getBoundsZoom(bounds, false, pad));
        zoom = Math.max(map.getMinZoom(), Math.min(zoom, map.getMaxZoom() - 1));
        if (api.setViewInVisibleArea) api.setViewInVisibleArea(bounds.getCenter(), zoom);
        else map.setView(bounds.getCenter(), zoom);
    }


    // ---------------- 地図の道路（地図の詳細「道路」。初めはオン）----------------
    var visible = (function () {
        try { return localStorage.getItem(STORAGE_KEY) !== '0'; } catch (e) { return true; }
    })();
    var lineLayer = null;
    var labelLayer = null;
    var drawTimer = null;
    var labelTimer = null;
    var dimmed = false;   // 経路を出している間は薄くする（route.js）
    var focusId = null;   // 詳細を開いている道路（検索から開いたとき）
    var edit = null;      // 編集画面を開いている間 { id（直している道路）}

    window.inesabaLayerTiles = window.inesabaLayerTiles || [];
    window.inesabaLayerTiles.push({
        key: 'roads',
        label: '道路',
        order: 1,   // 「路線」の右（custom-search.js が order で並べる）
        // 奥へのびる道路（真ん中に破線）
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M8 3L4 21M16 3l4 18"/><path d="M12 4v3M12 10.5v3M12 17v3"/></svg>',
        isOn: function () { return visible; },
        setOn: function (on) {
            visible = !!on;
            try { localStorage.setItem(STORAGE_KEY, visible ? '1' : '0'); } catch (e) { /* 覚えられなくても表示は切り替える */ }
            if (visible) requestLoad();
            scheduleDraw();
        }
    });

    window.inesabaRoadFocus = function (item) {
        var id = item && item.obj && item.obj.road ? item.obj.road.id : null;
        if (id === focusId) return;
        focusId = id;
        if (id) requestLoad();
        scheduleDraw();
    };

    function scheduleDraw() {
        if (drawTimer) return;
        drawTimer = setTimeout(function () {
            drawTimer = null;
            draw();
        }, 30);
    }

    function scheduleLabels() {
        if (labelTimer) return;
        labelTimer = setTimeout(function () {
            labelTimer = null;
            drawLabels();
        }, 60);
    }

    function ensurePanes(map) {
        if (!map.getPane('inesabaRoad')) {
            // 線：Dynmap の領域（overlayPane = 400）より上、路線（450）より下
            map.createPane('inesabaRoad').style.zIndex = 440;
        }
        if (!map.getPane('inesabaRoadLabel')) {
            // 札と道路名：路線の線（450）より上、ピン（markerPane = 600）より下
            map.createPane('inesabaRoadLabel').style.zIndex = 455;
        }
    }

    // 今出す道路（「道路」がオフでも、選んでいる道路・直している道路は出す）。描く順（地域道 → 国道、選んでいる道路はいちばん上）
    function shownRoads() {
        if (!data || !inRoadWorld()) return [];
        var all = visible || !!edit;
        var hot = edit ? edit.id : focusId;
        var list = all ? data.roads.slice() : (hot && data.byId[hot] ? [data.byId[hot]] : []);
        // 生活道路は、かなり引いたときは出さない（選んでいる道路・編集画面を開いている間は出す）
        var map = window.dynmap && window.dynmap.map;
        var fromMax = map ? map.getMaxZoom() - map.getZoom() : 0;
        list = list.filter(function (r) {
            var hide = kindOf(r).hideFrom;
            return !hide || fromMax <= hide || r.id === hot || !!edit;
        });
        list.sort(function (a, b) {
            return (a.id === hot) - (b.id === hot) || kindOf(a).order - kindOf(b).order;
        });
        return list;
    }

    function hotId() { return edit ? edit.id : focusId; }

    function draw() {
        var d = window.dynmap;
        if (!d || !d.map || !window.L) return;
        var map = d.map;
        ensurePanes(map);
        if (lineLayer) { map.removeLayer(lineLayer); lineLayer = null; }
        var list = shownRoads();
        var proj = d.getProjection();
        var fromMax = map.getMaxZoom() - map.getZoom();
        var ppb = pxPerBlock(map, proj);   // 1 ブロックが何 px か（線の太さを本当の道幅にする）
        var hot = hotId();
        // 近づくと線をだんだん薄くして、LINES_GONE_FROM より近いときは出さない（札と道路名は出したまま）。
        // 選んでいる道路だけは、どれかわかるように出す（線を出さない近さでは薄く）。編集画面を開いている間はいつもふつうの濃さ
        var fade = edit ? 1 : Math.max(0, Math.min(1, (fromMax - LINES_GONE_FROM) / (LINES_FULL_FROM - LINES_GONE_FROM)));
        var closeUp = fade <= 0.001;
        var lines = closeUp ? list.filter(function (r) { return r.id === hot; }) : list;
        if (!lines.length) { drawLabels(); return; }
        var opacity = closeUp ? 0.35 : 0.95 * fade;   // 近いときの選んでいる道路は、本当の道幅で太いので薄く
        if (dimmed && !edit) opacity *= 0.4;
        // 編集画面を開いている間は薄く（本当の道幅の線で、地図の道路が隠れて点を置く所がわからなくならないように）。
        // 直している道路は少しだけ濃く、太くはしない（区間を直しているときは、編集画面が細い線と点を上に出す）
        if (edit) opacity = EDIT_LINE_OPACITY;
        lineLayer = L.layerGroup();

        function latlngsOf(p) {
            return p.map(function (q) { return proj.fromLocationToLatLng({ x: q.x, y: 64, z: q.z }); });
        }
        // 種類ごとに、ふち → 中の順（同じ種類の道路の交差点がつながって見えるように）
        var groups = [];
        lines.forEach(function (r) {
            var key = (r.id === hot ? 'hot:' : '') + r.kind;
            var g = groups.filter(function (x) { return x.key === key; })[0];
            if (!g) { g = { key: key, roads: [] }; groups.push(g); }
            g.roads.push(r);
        });
        groups.forEach(function (g) {
            ['casing', 'fill'].forEach(function (part) {
                g.roads.forEach(function (r) {
                    var k = kindOf(r);
                    var isHot = r.id === hot;
                    var op = edit ? (isHot ? EDIT_HOT_OPACITY : opacity)
                        : hot && !isHot ? opacity * FOCUS_DIM : (isHot && !closeUp ? Math.max(opacity, 0.85) : opacity);
                    r.paths.forEach(function (p, i) {
                        var w = lineWidth(r.lanes[i], ppb) + (isHot && !edit ? 3 : 0);
                        var casing = part === 'casing';
                        var color = casing ? k.casing : k.fill, weight = casing ? w + 2 : w;
                        L.polyline(latlngsOf(p), {
                            pane: 'inesabaRoad', interactive: false, lineCap: 'round', lineJoin: 'round',
                            color: color, weight: weight, opacity: op
                        }).addTo(lineLayer);
                    });
                });
            });
        });
        // 線は押せない（道路には詳細を出さない。押すと下の地図・場所のピンに届く）
        lineLayer.addTo(map);
        drawLabels();
    }

    // ---- 札と道路名（Google マップと同じく、置く場所を地図に貼りつける。地図を動かしてもラベルは動かない）----
    //   1. ズームごとに、道路の区間に沿って、ほぼ同じ間隔（labelSpacing。画面の大きさから決める）で置き場所を作る。
    //      区間の長さを等分するので、短い区間にも真ん中に 1 つはできる。道路名は、札から間隔の 1/4 先
    //   2. 地図全体で、いつも同じ順番に置いていく：IC など（場所が決まっている）→ 札 → 道路名。
    //      それぞれ、選んでいる道路 → 高速道路 → 国道 → 地域道 → 生活道路（同じ種類は番号順）。
    //      ほかのラベルと重なれば、線に沿って少しずらし（間隔の 1/4 まで）、それでも重なれば出さない。
    //      同じ道路の同じラベルが間隔の 3/4 より近いとき（上下線が分かれている道路の、並んだ 2 本の区間など）も出さない
    //   3. 地図を動かしたときは、置いておいた中で見えている所にあるものだけを出す。
    //      置き直すのは、ズーム・道路・選んでいる道路・画面の大きさが変わったときだけ
    //   画面の上の検索窓・左のパネル・下のシートに隠れる所のラベルは、隠れたまま（Google マップと同じ）
    var placement = null;   // { key, data, labels: [{ kind: 'fac' | 'shield' | 'name', road, pt（地図の px）, box, ... }] }
    var labelShown = [];    // placement.labels と同じ並びの、地図に出している印（出していなければ null）

    // 置き場所の間隔（px）：画面の長い方の 3/4（360〜900px）。ふだんは 1 画面に 1 つの道路につき 1 つくらい
    function labelSpacing(map) {
        var s = map.getSize();
        return Math.round(Math.max(360, Math.min(900, Math.max(s.x, s.y) * 0.75)));
    }

    function placeLabels(map, proj, list, zoom, fromMax, spacing) {
        var hot = hotId();
        var labels = [];
        function hits(box) {
            for (var i = 0; i < labels.length; i++) {
                var b = labels[i].box;
                if (box[0] < b[2] + LABEL_MARGIN && box[2] > b[0] - LABEL_MARGIN && box[1] < b[3] + LABEL_MARGIN && box[3] > b[1] - LABEL_MARGIN) return true;
            }
            return false;
        }
        // 同じ道路の同じラベルが、間隔の 3/4 より近くにあるか（短い支線・ループの区間にまで出して、1 画面に 2 つにならないように）
        function nearSame(r, kind, pt) {
            for (var i = 0; i < labels.length; i++) {
                var l = labels[i];
                if (l.road === r && l.kind === kind && l.pt.distanceTo(pt) < spacing * 0.75) return true;
            }
            return false;
        }
        // 区間を地図の px（このズーム）にしたもの（道路ごとに 1 回だけ計算する）
        var pxCache = {};
        function pxPaths(r) {
            if (!pxCache[r.id]) {
                pxCache[r.id] = r.paths.map(function (p) {
                    var px = p.map(function (q) { return map.project(proj.fromLocationToLatLng({ x: q.x, y: 64, z: q.z }), zoom); });
                    var len = 0;
                    for (var i = 1; i < px.length; i++) len += px[i - 1].distanceTo(px[i]);
                    return { px: px, len: len };
                });
            }
            return pxCache[r.id];
        }
        // 区間の始まりから at px の所（その線分の始まり A・向き ux, uy・線分の中の位置 t・線分の長さ len も）
        function along(path, at) {
            var px = path.px;
            for (var i = 1; i < px.length; i++) {
                var A = px[i - 1], B = px[i], len = A.distanceTo(B);
                if (at <= len || i === px.length - 1) {
                    var t = Math.max(0, Math.min(len, at));
                    var ux = len > 0 ? (B.x - A.x) / len : 1, uy = len > 0 ? (B.y - A.y) / len : 0;
                    return { pt: L.point(A.x + ux * t, A.y + uy * t), A: A, ux: ux, uy: uy, t: t, len: len };
                }
                at -= len;
            }
            return null;
        }
        // ずらし方：0, +20, -20, +40, -40 … max まで（px。いつも同じ順に試す）
        function shifts(max) {
            var out = [0];
            for (var s = LABEL_STEP; s <= max; s += LABEL_STEP) out.push(s, -s);
            return out;
        }
        // 区間ごとの置き場所（区間の始まりからの px）：長さを等分した区間の、それぞれの中の frac の所
        function anchors(path, frac) {
            var n = Math.max(1, Math.floor(path.len / spacing)), gap = path.len / n, out = [];
            for (var k = 0; k < n; k++) out.push({ at: (k + frac) * gap, gap: gap });
            return out;
        }

        var order = list.slice().sort(function (a, b) {
            return (b.id === hot) - (a.id === hot) || kindOf(b).order - kindOf(a).order ||
                (parseInt(a.number, 10) || 9999) - (parseInt(b.number, 10) || 9999) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        });

        // 1. IC・JCT・SA・PA の名前（高速道路だけ。いちばん近い所から 3 段引くまで）。場所が決まっていてずらせないので、いちばん先に置く
        if (fromMax <= FACILITY_FROM) {
            order.forEach(function (r) {
                r.facilities.forEach(function (f, i) {
                    if (edit && edit.id === r.id && edit.fac === i) return;   // 編集画面で動かしている IC などは、編集画面が出す
                    var pt = map.project(proj.fromLocationToLatLng({ x: f.x, y: 64, z: f.z }), zoom);
                    var text = facilityText(f);
                    var w = facilityWidth(text), h = FAC_H;
                    var box = [pt.x - w / 2, pt.y - h / 2, pt.x + w / 2, pt.y + h / 2];
                    if (hits(box)) return;
                    labels.push({ kind: 'fac', road: r, pt: pt, box: box, fac: f, text: text });
                });
            });
        }

        // 2. 番号の札：高速道路・国道はいちばん近い所から 4 段引くまで（最大ズーム 6 の地図ならズーム 2 から）、地域道は 3 段引くまで（ズーム 3 から）
        order.forEach(function (r) {
            if (!r.number || fromMax > (r.kind === 'national' || r.kind === 'expressway' ? 4.5 : 3.5)) return;
            var sz = shieldSize(r);
            pxPaths(r).forEach(function (path) {
                if (path.len < 1) return;
                anchors(path, 0.5).forEach(function (a) {
                    var sh = shifts(a.gap / 4);
                    for (var j = 0; j < sh.length; j++) {
                        var at = a.at + sh[j];
                        if (at < 0 || at > path.len) continue;
                        var pt = along(path, at).pt;
                        if (nearSame(r, 'shield', pt)) return;
                        var box = [pt.x - sz.w / 2, pt.y - sz.h / 2, pt.x + sz.w / 2, pt.y + sz.h / 2];
                        if (hits(box)) continue;
                        labels.push({ kind: 'shield', road: r, pt: pt, box: box, w: sz.w, h: sz.h });
                        return;
                    }
                });
            });
        });

        // 3. 道路名（いちばん近い所から 2 段まで）：線の向きに傾け、さかさまにしない。名前が入るまっすぐな線分の上だけ
        order.forEach(function (r) {
            if (!r.name || fromMax > 2.5) return;
            var tw = textWidth(r.name) + 10, h = 14;
            pxPaths(r).forEach(function (path) {
                if (path.len < tw + 8) return;
                anchors(path, 0.75).forEach(function (a) {
                    var sh = shifts(a.gap / 4);
                    for (var j = 0; j < sh.length; j++) {
                        var at = a.at + sh[j];
                        if (at < 0 || at > path.len) continue;
                        var c = along(path, at);
                        if (c.len < tw + 8) continue;
                        // 名前が線分からはみ出さないように、線分の中へ寄せる
                        var tt = Math.max(tw / 2 + 4, Math.min(c.len - tw / 2 - 4, c.t));
                        var pt = L.point(c.A.x + c.ux * tt, c.A.y + c.uy * tt);
                        if (nearSame(r, 'name', pt)) return;
                        // 真上・真下に向かう線は、どちらの向きでも下から上へ読む向き（-90°）にそろえる
                        var deg = Math.atan2(c.uy, c.ux) * 180 / Math.PI;
                        if (deg > 89.5) deg -= 180;
                        else if (deg < -90.5) deg += 180;
                        var rad = deg * Math.PI / 180;
                        var hx = Math.abs(Math.cos(rad)) * tw / 2 + Math.abs(Math.sin(rad)) * h / 2;
                        var hy = Math.abs(Math.sin(rad)) * tw / 2 + Math.abs(Math.cos(rad)) * h / 2;
                        var box = [pt.x - hx, pt.y - hy, pt.x + hx, pt.y + hy];
                        if (hits(box)) continue;
                        labels.push({ kind: 'name', road: r, pt: pt, box: box, deg: deg });
                        return;
                    }
                });
            });
        });
        return labels;
    }

    function clearLabels() {
        if (labelLayer) labelLayer.clearLayers();
        labelShown = [];
    }

    function labelMarker(l, map, zoom) {
        var r = l.road, ll = map.unproject(l.pt, zoom), m;
        // 札・名前も押せない（道路には詳細を出さない。押すと下の地図・場所のピンに届く）
        var opt = { pane: 'inesabaRoadLabel', keyboard: false, interactive: false };
        if (l.kind === 'fac') {
            opt.icon = L.divIcon({ className: 'road-fac-icon', iconSize: [0, 0], iconAnchor: [0, 0], html: facilityHtml(l.fac) });
            opt.title = l.text + '（' + titleOf(r) + '）';
        } else if (l.kind === 'shield') {
            opt.icon = L.divIcon({ className: 'road-shield-icon', html: shieldSvg(r, l.w), iconSize: [l.w, l.h], iconAnchor: [l.w / 2, l.h / 2] });
            opt.title = numberText(r) + (r.name ? ' ' + r.name : '');
        } else {
            opt.icon = L.divIcon({
                className: 'road-name-icon', iconSize: [0, 0], iconAnchor: [0, 0],
                html: '<span class="road-name" style="transform:translate(-50%,-50%) rotate(' + l.deg.toFixed(1) + 'deg)">' + esc(r.name) + '</span>'
            });
        }
        m = L.marker(ll, opt);
        return m;
    }

    function drawLabels() {
        var d = window.dynmap;
        if (!d || !d.map || !window.L) return;
        var map = d.map;
        ensurePanes(map);
        if (!labelLayer) labelLayer = L.layerGroup().addTo(map);
        var list = shownRoads();
        var zoom = map.getZoom();
        var fromMax = map.getMaxZoom() - zoom;
        // 出さないとき：道路がない・経路を出している・かなり引いた（いちばん近い所から 5.5 段より先）
        if (!list.length || (dimmed && !edit) || fromMax > 5.5) { placement = null; clearLabels(); return; }

        var spacing = labelSpacing(map);
        var key = [zoom, hotId() || '', edit ? edit.id + ':' + edit.fac : '', spacing, list.map(function (r) { return r.id; }).join(',')].join('|');
        if (!placement || placement.key !== key || placement.data !== data) {
            clearLabels();
            placement = { key: key, data: data, labels: placeLabels(map, d.getProjection(), list, zoom, fromMax, spacing) };
        }
        // 見えている所（地図を少し動かしても出ているよう、まわりに 300px 広げる）にあるものだけ出す。外へ出たものは消す
        var pb = map.getPixelBounds(), pad = 300;
        placement.labels.forEach(function (l, i) {
            var b = l.box;
            var inView = !(b[2] < pb.min.x - pad || b[0] > pb.max.x + pad || b[3] < pb.min.y - pad || b[1] > pb.max.y + pad);
            if (inView && !labelShown[i]) labelShown[i] = labelMarker(l, map, zoom).addTo(labelLayer);
            else if (!inView && labelShown[i]) { labelLayer.removeLayer(labelShown[i]); labelShown[i] = null; }
        });
    }

    // IC などの名前の札（roads.css の .road-fac。緑の角の丸い四角に、内側の白い細い縁と白い字）
    function facilityHtml(f) {
        return '<span class="road-fac">' + esc(facilityText(f)) + '</span>';
    }
    // 札の幅と高さ（px のおおよそ。重なりを調べる）：11px の太字で、かな・漢字は 11px、英字の大文字は 7.5px、ほかは 6.5px。
    // 左右のすき間 5px ずつ・白い縁・外の緑の細いふちで 14px 足す。高さは 14 + 2 + 2 + 2
    var FAC_H = 20;
    function facilityWidth(text) {
        var w = 0;
        for (var i = 0; i < text.length; i++) {
            var c = text.charAt(i);
            w += text.charCodeAt(i) > 0xff ? 11 : /[A-Z]/.test(c) ? 7.5 : 6.5;
        }
        return w + 14;
    }

    // 道路名の幅（px のおおよそ。11px の字で、かな・漢字は 11.5px、英数字は 6.5px）
    function textWidth(s) {
        var w = 0;
        for (var i = 0; i < s.length; i++) w += s.charCodeAt(i) > 0xff ? 11.5 : 6.5;
        return w;
    }

    // ---------------- 道路の詳細に入れる欄 ----------------
    // 運営だけ：「道路を編集」（その道路を編集画面で開く）
    window.inesabaRoadDetailHtml = function (item) {
        var r = item && item.obj && item.obj.road;
        if (!r || !isAdmin() || edit) return '';
        return '<div class="road-admin"><button type="button" class="road-edit-btn" data-road="' + esc(r.id) + '">道路を編集</button></div>';
    };

    window.inesabaRoadBind = function (panel) {
        if (!panel) return;
        panel.querySelectorAll('.road-edit-btn').forEach(function (b) {
            b.onclick = function () { window.inesabaRoadEditOpen({ id: this.getAttribute('data-road') }); };
        });
    };

    // ---------------- ほかのファイル（custom-search.js・road-editor.js）への窓口 ----------------
    window.inesabaRoads = {
        data: function () { return data; },          // 読み終わるまでは null
        KINDS: KINDS,
        KIND_ORDER: KIND_ORDER,
        LANE_CHOICES: LANE_CHOICES,
        laneOf: laneOf,
        isNamed: isNamed,
        esc: esc,
        inRoadWorld: inRoadWorld,
        items: searchItems,
        roadItem: roadItem,
        distanceTo: distanceTo,
        nearestOnPaths: nearestOnPaths,
        fitRoad: fitRoad,
        numberText: numberText,
        titleOf: titleOf,
        subtitleOf: subtitleOf,
        shieldSvg: shieldSvg,
        iconHtml: iconHtml,
        FACILITY: FACILITY,
        FACILITY_ORDER: FACILITY_ORDER,
        facilityText: facilityText,
        facilityHtml: facilityHtml,
        setDim: function (on) {
            on = !!on;
            if (on === dimmed) return;
            dimmed = on;
            scheduleDraw();
        },
        // ---- 編集画面（road-editor.js）用 ----
        api: API,
        live: function () { return live; },                    // API から読んだ定義（{ version, updatedAt, updatedBy, data }）
        reload: function () { liveEtag = null; return fetchLive(); },
        setLive: setLive,                                      // 保存したときの返事をすぐ地図に出す
        onLive: function (fn) { liveListeners.push(fn); },
        setPreview: function (raw) { preview = raw || null; applyData(); },
        setEdit: function (opts) { edit = opts || null; scheduleDraw(); }   // { id（直している道路）, fac（動かしている IC などの番号）}
    };

    // 道路の編集画面を開く（運営だけ）。opts.id … はじめに開く道路
    window.inesabaRoadEditOpen = function (opts) {
        if (!isAdmin()) return;
        if (!inRoadWorld()) {
            var w = W();
            if (w && w.toast) w.toast('道路は経済ワールドの地図で編集できます', true);
            return;
        }
        if (window.inesabaRoadEditor) { window.inesabaRoadEditor.open(opts || {}); return; }
        var s = document.createElement('script');
        s.src = sibling('road-editor.js');
        s.onload = function () { if (window.inesabaRoadEditor) window.inesabaRoadEditor.open(opts || {}); };
        document.head.appendChild(s);
    };

    // ---------------- はじめ ----------------
    function init() {
        var d = window.dynmap;
        d.map.on('zoomend', scheduleDraw);
        d.map.on('moveend', scheduleLabels);
        // マップの種類・ワールドが変わったときに引き直す
        $(d).bind('mapchanged worldchanged', scheduleDraw);
        if (visible) requestLoad();
        // ほかの運営が直したら、1 分ほどで地図に出す（変わっていなければ 304 で軽い）
        setInterval(function () {
            if (!document.hidden && loadState === 'ready') fetchLive().catch(function () { /* 次の回に */ });
        }, POLL_MS);
    }

    (function waitForDynmap(tries) {
        if (window.dynmap && window.dynmap.map && window.L && window.$ && window.inesabaSearch) {
            init();
        } else if (tries < 200) {
            setTimeout(function () { waitForDynmap(tries + 1); }, 100);
        }
    })(0);
})();
