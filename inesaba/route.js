/*
 * いねさばマップ：経路検索（電車の乗り換え案内）
 *
 * 場所の詳細の「経路」から使う（経済ワールドだけ）。押した場所を到着地にして、詳細のいちばん上に
 * 出発地の入力と結果を出す（⇅ で出発地と到着地を入れかえる）。出発地は 駅・場所・現在地（ゲームに入っているとき）。
 *   ・結果 … 歩く → 乗る路線（種別・方面・何駅）→ 乗り換え → … → 歩く。歩く部分はブロック数だけ（時間は出さない）
 *   ・地図 … 乗る区間を路線の色で太く、歩く区間を点線で引く。ほかの路線は薄くする
 *
 * いちばんよい経路は、「歩く距離」「乗る距離」「乗る回数・乗り換えの回数」に重みを付けた合計が
 * いちばん小さいもの（下の *_COST。画面には出さない）。電車より歩いた方が近いときは、歩くだけを出す。
 * 同じ名前の路線どうしの乗り継ぎは、直通として乗り換えに数えない。
 *
 * railway.js が読み込む。railway.js の窓口（window.inesabaRail）と custom-search.js の窓口（window.inesabaSearch）を使い、
 * 次の差し込み口で詳細に出す。
 *   window.inesabaRouteButton(item)      … 詳細の「経路」ボタン
 *   window.inesabaRouteOpen(item, point) … 「経路」を押したとき
 *   window.inesabaRouteHtml(item, point) … 詳細のいちばん上の経路の欄（HTML）
 *   window.inesabaRouteBind(panel)       … 経路の欄のボタン・入力を動かす（railway.js の inesabaRailBind から呼ぶ）
 * 場所の名前（プレイヤーが書いた文字）・駅名などは、innerHTML に入れる前に必ず esc() を通す。
 */
(function () {
    'use strict';

    if (window.inesabaRouteLoaded) return;
    window.inesabaRouteLoaded = true;

    // 経路の良し悪しの重み（歩く 1 ブロック = 1）
    var WALK_COST = 1;          // 歩く 1 ブロック
    var RIDE_COST = 0.2;        // 乗る 1 ブロック（歩くより 5 倍速いつもり）
    var BOARD_COST = 60;        // 乗るたび（駅で待つ・乗り降り）
    var TRANSFER_COST = 150;    // 別の路線への乗り換え
    var HOP_DEFAULT = 300;      // 地図に場所がない駅との間の距離（わからないので、このくらいとみなす）
    var NEAR_STATIONS = 4;      // 出発地・到着地から近い駅を、いくつ乗り降りの候補にするか
    var NEAR_RADIUS = 300;      // これより近い駅は、数に関係なく候補にする
    var SUGGEST_LIMIT = 8;      // 出発地の候補をいくつ出すか

    var ROUTE_ICON = '<path d="M12 2.8l9.2 9.2-9.2 9.2L2.8 12z"/><path d="M9 15v-2.8A1.7 1.7 0 0 1 10.7 10.5H15"/><path d="M13 8.3l2.2 2.2-2.2 2.2"/>';
    var CLOSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    var SWAP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4v15M4.5 7.5L8 4l3.5 3.5"/><path d="M16 20V5M12.5 16.5L16 20l3.5-3.5"/></svg>';
    var WALK_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="13" cy="4" r="2"/><path d="M10.2 8.6l-2.7 1.6-1 4 1.8.5.8-3.1 1.4-.8-1.4 6.2-2.4 4.1 1.7 1 2.6-4.5.7-2.9 2 2v5.2h2v-6l-2.3-2.4.6-2.7.8 1.4c.5.9 1.4 1.4 2.5 1.4H18v-2h-1.5c-.4 0-.7-.2-.9-.5l-1.6-2.8c-.5-.8-1.3-1.2-2.2-1.2-.6 0-1.1.2-1.6.5z"/></svg>';

    function R() { return window.inesabaRail; }
    function S() { return window.inesabaSearch; }
    function esc(s) { return R().esc(s); }
    function blocks(d) { return S().formatNumber(Math.round(d)) + ' ブロック'; }

    function dist(a, b) {
        var dx = a.x - b.x, dz = a.z - b.z;
        return Math.sqrt(dx * dx + dz * dz);
    }

    function isMobile() { return S().isMobileSheet && S().isMobileSheet(); }

    // ---------------- 状態 ----------------
    // route = {
    //   target: 「経路」を押した場所（端点）, other: 入力で選んだ端点（まだなら null）,
    //   thisIsOrigin: true なら押した場所が出発地, result: findRoute の結果
    // }
    // 端点 = { label, x, y, z, key（交通の場所なら照合用の駅名）, kind: 'place' | 'current', obj }
    var route = null;

    function endpointFromItem(item, point) {
        var place = item.obj && item.obj.place;
        var transport = place ? place.category === 'transport' : item.setKey === 'station';
        var label = R().plain(item.label) || '名称なし';
        return {
            label: label, x: point.x, y: point.y, z: point.z, kind: 'place', obj: item.obj,
            key: transport ? R().norm(place ? place.name : label) : null
        };
    }

    function matches(item) {
        if (!route || !item) return false;
        if (route.target.obj && route.target.obj === item.obj) return true;
        var p = S().objectPoint(item.obj, item.type);
        return !!p && R().plain(item.label) === route.target.label && dist(p, route.target) < 1;
    }

    function ends() {
        return route.thisIsOrigin ? { from: route.target, to: route.other } : { from: route.other, to: route.target };
    }

    // ---------------- 経路を探す ----------------
    // 駅（路線の 1 つの停車）を点に、乗る・乗り換える・歩く を線にして、重みの合計がいちばん小さい道を探す
    function findRoute(from, to) {
        var rail = R(), data = rail.data(), idx = rail.transportIndex();
        var nodes = [], at = {};
        data.lines.forEach(function (l, li) {
            l.stops.forEach(function (s, si) {
                var n = { id: nodes.length, li: li, si: si, key: s.key, st: idx[s.key] || null };
                nodes.push(n);
                at[li + ':' + si] = n;
            });
        });
        var START = nodes.length, END = START + 1, N = END + 1;
        var adj = [];
        for (var i = 0; i < N; i++) adj.push([]);
        function edge(a, b, cost, kind) { adj[a].push({ to: b, cost: cost, kind: kind }); }

        // 乗る（隣の駅へ。どちら向きにも）
        data.lines.forEach(function (l, li) {
            var n = l.stops.length;
            for (var k = 0; k < (l.loop ? n : n - 1); k++) {
                var a = at[li + ':' + k], b = at[li + ':' + ((k + 1) % n)];
                var c = hopLength(a, b) * RIDE_COST;
                edge(a.id, b.id, c, 'ride');
                edge(b.id, a.id, c, 'ride');
            }
        });
        // 乗り換え（同じ駅で別の路線へ。同じ名前の路線は直通）
        nodes.forEach(function (a) {
            nodes.forEach(function (b) {
                if (a.li === b.li || a.key !== b.key) return;
                edge(a.id, b.id, data.lines[a.li].name === data.lines[b.li].name ? 0 : TRANSFER_COST, 'transfer');
            });
        });
        // 歩いて乗る・降りて歩く・歩くだけ
        candidates(from, idx).forEach(function (c) {
            nodes.forEach(function (n) { if (n.key === c.key) edge(START, n.id, c.dist * WALK_COST + BOARD_COST, 'walk'); });
        });
        candidates(to, idx).forEach(function (c) {
            nodes.forEach(function (n) { if (n.key === c.key) edge(n.id, END, c.dist * WALK_COST, 'walk'); });
        });
        edge(START, END, dist(from, to) * WALK_COST, 'walk');

        // ダイクストラ法（点は数十なので、素直に一番小さいものを探す）
        var best = [], prev = [], done = [];
        for (var j = 0; j < N; j++) { best.push(Infinity); prev.push(null); done.push(false); }
        best[START] = 0;
        for (;;) {
            var u = -1;
            for (var q = 0; q < N; q++) if (!done[q] && best[q] < Infinity && (u < 0 || best[q] < best[u])) u = q;
            if (u < 0 || u === END) break;
            done[u] = true;
            adj[u].forEach(function (e) {
                if (best[u] + e.cost < best[e.to]) {
                    best[e.to] = best[u] + e.cost;
                    prev[e.to] = { from: u, kind: e.kind };
                }
            });
        }
        if (best[END] === Infinity) return null;

        var path = [];
        for (var v = END; v !== START; v = prev[v].from) path.unshift({ node: v, kind: prev[v].kind });
        if (path.length === 1) return { walkOnly: true, walk: dist(from, to), from: from, to: to };
        return buildLegs(path, nodes, from, to, data);
    }

    // 隣の駅との間の長さ（経由点を含む）。地図に場所がない駅との間は HOP_DEFAULT
    function hopLength(a, b) {
        if (!a.st || !b.st) return HOP_DEFAULT;
        var pts = [a.st].concat(R().trackPoints(a.key, b.key)).concat([b.st]);
        var len = 0;
        for (var i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
        return len;
    }

    // 端点から乗り降りする駅の候補：近い順に NEAR_STATIONS 個と、NEAR_RADIUS 以内のすべて。端点が駅ならその駅も
    function candidates(p, idx) {
        var onLine = {};
        R().data().lines.forEach(function (l) { l.stops.forEach(function (s) { onLine[s.key] = true; }); });
        var list = [];
        Object.keys(idx).forEach(function (key) {
            if (!onLine[key]) return;
            list.push({ key: key, dist: key === p.key ? 0 : dist(p, idx[key]) });
        });
        list.sort(function (a, b) { return a.dist - b.dist; });
        return list.filter(function (c, i) { return i < NEAR_STATIONS || c.dist <= NEAR_RADIUS; });
    }

    // 探した道を、画面に出す区間（歩く・乗る）に分ける
    function buildLegs(path, nodes, from, to, data) {
        var legs = [];
        var first = nodes[path[0].node];
        legs.push({ type: 'walk', from: from, to: first.st, dist: first.key === from.key ? 0 : dist(from, first.st) });
        var ride = null;
        var transfers = 0;
        for (var i = 1; i < path.length; i++) {
            var step = path[i];
            if (step.kind === 'ride') {
                var n = nodes[step.node];
                if (!ride) {
                    var p = nodes[path[i - 1].node];
                    ride = { type: 'ride', li: n.li, line: data.lines[n.li], sis: [p.si] };
                    legs.push(ride);
                }
                ride.sis.push(n.si);
            } else if (step.kind === 'transfer') {
                var a = nodes[path[i - 1].node], b = nodes[step.node];
                var through = data.lines[a.li].name === data.lines[b.li].name;
                if (!through) transfers++;
                if (ride) ride.next = through ? 'through' : 'transfer';
                ride = null;
            } else if (step.kind === 'walk') {
                var last = nodes[path[i - 1].node];
                legs.push({ type: 'walk', from: last.st, to: to, dist: last.key === to.key ? 0 : dist(last.st, to) });
            }
        }
        var rides = legs.filter(function (l) { return l.type === 'ride'; });
        rides.forEach(describeRide);
        var walk = 0;
        legs.forEach(function (l) { if (l.type === 'walk') walk += l.dist; });
        return { walkOnly: false, legs: legs, rides: rides, transfers: transfers, walk: walk, from: from, to: to };
    }

    // 乗る区間の、方面・種別・何駅・途中の駅
    function describeRide(r) {
        var l = r.line, n = l.stops.length;
        var a = r.sis[0], b = r.sis[1];
        var forward = l.loop ? b === (a + 1) % n : b > a;
        if (l.loop) r.direction = l.stops[b].name + ' 方面';
        else r.direction = (forward ? l.stops[n - 1].name : l.stops[0].name) + ' 方面';
        r.board = l.stops[a];
        r.alight = l.stops[r.sis[r.sis.length - 1]];
        var passed = r.sis.slice(1).map(function (si) { return l.stops[si]; });   // 乗った駅の次から降りる駅まで
        // 乗る駅と降りる駅の両方に停まる種別のうち、停まる駅がいちばん少ないもの（特急など）を勧める
        var options = l.services.filter(function (sv) {
            return (sv.all || sv.keys[r.board.key]) && (sv.all || sv.keys[r.alight.key]);
        }).map(function (sv) {
            var stops = passed.filter(function (s) { return sv.all || sv.keys[s.key]; });
            return { service: sv, stops: stops };
        });
        options.sort(function (x, y) { return x.stops.length - y.stops.length; });
        r.option = options[0] || null;
        r.others = options.slice(1).filter(function (o) { return o.stops.length !== options[0].stops.length; });
        var stops = r.option ? r.option.stops : passed;
        r.count = stops.length;
        r.between = stops.slice(0, -1);
    }

    function compute() {
        route.result = null;
        if (!route.other || !R() || !R().data()) return;
        var e = ends();
        route.result = findRoute(e.from, e.to);
    }

    // ---------------- 画面 ----------------
    function inputRowHtml(role, ep) {
        return '<div class="route-input-wrap">' +
            '<input type="text" class="route-input" autocomplete="off" enterkeyhint="search"' +
            ' placeholder="' + (role === 'from' ? '出発地' : '到着地') + '（駅・場所）を検索"' +
            ' aria-label="' + (role === 'from' ? '出発地' : '到着地') + '" value="' + esc(ep ? ep.label : '') + '">' +
            '<div class="route-suggest" role="listbox" hidden></div></div>';
    }

    function fixedRowHtml(ep) {
        return '<div class="route-fixed"><span class="route-fixed-name">' + esc(ep.label) + '</span>' +
            '<span class="route-fixed-note">この場所</span></div>';
    }

    function boxHtml() {
        var fromRow = route.thisIsOrigin ? fixedRowHtml(route.target) : inputRowHtml('from', route.other);
        var toRow = route.thisIsOrigin ? inputRowHtml('to', route.other) : fixedRowHtml(route.target);
        return '<div class="route-box">' +
            '<div class="route-head"><span class="route-title">経路</span>' +
                '<button type="button" class="route-close" title="経路を閉じる" aria-label="経路を閉じる">' + CLOSE_ICON + '</button></div>' +
            '<div class="route-fields">' +
                '<div class="route-points">' +
                    '<div class="route-point"><span class="route-point-dot from" aria-hidden="true"></span>' + fromRow + '</div>' +
                    '<div class="route-point"><span class="route-point-dot to" aria-hidden="true"></span>' + toRow + '</div>' +
                '</div>' +
                '<button type="button" class="route-swap" title="出発地と到着地を入れかえる" aria-label="出発地と到着地を入れかえる">' + SWAP_ICON + '</button>' +
            '</div>' +
            '<div class="route-result">' + resultHtml() + '</div>' +
        '</div>';
    }

    function resultHtml() {
        if (!route.other) {
            return '<div class="route-hint">' + (route.thisIsOrigin ? '到着地' : '出発地') + 'を選ぶと、乗る路線と乗り換えを出します</div>';
        }
        if (!R().data()) return '<div class="route-hint">路線を読み込んでいます…</div>';
        var r = route.result;
        if (!r) return '<div class="route-hint">電車での行き方が見つかりませんでした</div>';
        if (r.walkOnly) {
            return '<div class="route-summary"><span class="route-walk-badge">' + WALK_ICON + '</span>' +
                '<span class="route-summary-text">歩いて ' + blocks(r.walk) + '</span></div>' +
                '<div class="route-hint">電車に乗るより、歩いた方が近い道のりです</div>';
        }
        var rail = R();
        var summary = '<div class="route-summary"><span class="route-summary-lines">' +
            r.rides.map(function (ride) { return rail.stopBadges(ride.line, rideStop(ride, 'board'), true); }).join('<span class="route-summary-sep">›</span>') +
            '</span><span class="route-summary-text">' +
            (r.transfers ? '乗り換え ' + r.transfers + ' 回' : '乗り換えなし') +
            (r.walk >= 1 ? ' · 歩く ' + blocks(r.walk) : '') + '</span></div>';

        var items = [];
        // 出発地・到着地が駅そのもののとき（歩く距離が 0）は、駅の行が出発・到着を兼ねる
        var firstWalk = r.legs[0], lastWalk = r.legs[r.legs.length - 1];
        if (firstWalk.dist >= 1) items.push(nodeHtml('start', r.from.label, null, null));
        r.legs.forEach(function (leg, i) {
            if (leg.type === 'walk') {
                if (leg.dist >= 1) items.push('<li class="route-walk"><span class="route-rail" aria-hidden="true"></span>' +
                    '<span class="route-walk-text">' + WALK_ICON + '歩く · ' + blocks(leg.dist) + '</span></li>');
                return;
            }
            // 乗る駅（最初の乗車か、乗り換え・直通の駅）
            var prevRide = null;
            for (var k = i - 1; k >= 0; k--) if (r.legs[k].type === 'ride') { prevRide = r.legs[k]; break; }
            var label = prevRide ? (prevRide.next === 'through' ? '直通' : '乗り換え') : (firstWalk.dist < 1 ? '出発' : '');
            items.push(nodeHtml(prevRide ? 'transfer' : 'board', leg.board.name, leg.board.key, label,
                (prevRide ? rail.stopBadges(prevRide.line, rideStop(prevRide, 'alight'), true) : '') + rail.stopBadges(leg.line, rideStop(leg, 'board'), true),
                leg.line.color));
            items.push(rideHtml(leg, i));
            var nextRide = null;
            for (var m = i + 1; m < r.legs.length; m++) if (r.legs[m].type === 'ride') { nextRide = r.legs[m]; break; }
            if (!nextRide) items.push(nodeHtml('alight', leg.alight.name, leg.alight.key, lastWalk.dist < 1 ? '到着' : '', rail.stopBadges(leg.line, rideStop(leg, 'alight'), true), leg.line.color));
        });
        if (lastWalk.type === 'walk' && lastWalk.dist >= 1) items.push(nodeHtml('end', r.to.label, null, null));
        return summary + '<ol class="route-legs">' + items.join('') + '</ol>';
    }

    // 乗る区間で使う駅番号だけ（白椿の CW01・CE01 のうち、西へ乗るなら CW01）。隣の駅と同じ記号の番号を選ぶ
    function rideStop(ride, which) {
        var l = ride.line;
        var s = which === 'board' ? ride.board : ride.alight;
        var other = l.stops[which === 'board' ? ride.sis[1] : ride.sis[ride.sis.length - 2]];
        if (s.numbers.length < 2 || !other) return s;
        var syms = other.numbers.map(function (n) { return n.sym; });
        var nums = s.numbers.filter(function (n) { return syms.indexOf(n.sym) >= 0; });
        return nums.length ? { name: s.name, key: s.key, numbers: nums } : s;
    }

    // 駅・出発地・到着地の行
    function nodeHtml(kind, name, key, label, badges, color) {
        var btn = key ? '<button type="button" class="route-node-name" data-station="' + esc(key) + '" title="地図でこの駅を見る">' + esc(name) + '</button>'
            : '<span class="route-node-name">' + (kind === 'start' ? '出発 ' : kind === 'end' ? '到着 ' : '') + esc(name) + '</span>';
        return '<li class="route-node route-node-' + kind + '"' + (color ? ' style="--rail-color:' + color + '"' : '') + '>' +
            '<span class="route-rail" aria-hidden="true"></span>' +
            btn + (badges ? '<span class="route-node-badges">' + badges + '</span>' : '') +
            (label ? '<span class="route-node-label">' + esc(label) + '</span>' : '') + '</li>';
    }

    // 乗る区間：路線名・種別・方面・何駅（ほかの種別なら何駅）・途中の駅
    function rideHtml(r, i) {
        var rail = R();
        var chips = r.option ? rail.serviceChips([r.option.service]) : '';
        var others = r.others.map(function (o) { return o.service.name + 'なら ' + o.stops.length + ' 駅'; });
        var between = r.between.length
            ? '<button type="button" class="route-between-toggle" aria-expanded="false">途中の駅 ' + r.between.length + '</button>' +
              '<ol class="route-between" hidden>' + r.between.map(function (s) {
                  return '<li><button type="button" class="route-between-name" data-station="' + esc(s.key) + '">' + esc(s.name) + '</button></li>';
              }).join('') + '</ol>'
            : '';
        return '<li class="route-ride" style="--rail-color:' + r.line.color + '" data-leg="' + i + '">' +
            '<span class="route-rail" aria-hidden="true"></span>' +
            '<div class="route-ride-body">' +
                '<div class="route-ride-head"><span class="route-ride-name">' + esc(r.line.name) + '</span>' + chips + '</div>' +
                '<div class="route-ride-sub">' + esc(r.direction) + ' · ' + r.count + ' 駅' +
                    (others.length ? '<span class="route-ride-others">（' + esc(others.join('・')) + '）</span>' : '') + '</div>' +
                between +
            '</div></li>';
    }

    // ---- 差し込み口 ----
    window.inesabaRouteButton = function (item) {
        if (!R() || !R().inRailWorld() || !item || item.setKey === 'player') return null;
        if (!S().objectPoint(item.obj, item.type)) return null;
        return { id: 'route', label: '経路', svg: ROUTE_ICON, active: matches(item) };
    };

    window.inesabaRouteHtml = function (item) {
        if (!route) return '';
        if (!matches(item) || !R().inRailWorld()) {
            clearRoute(false);
            return '';
        }
        return boxHtml();
    };

    window.inesabaRouteOpen = function (item, point) {
        if (matches(item)) {
            clearRoute(true);   // もう一度押したら閉じる
            return;
        }
        route = { target: endpointFromItem(item, point), other: null, thisIsOrigin: false, result: null };
        var cur = window.inesabaCurrentLocation && window.inesabaCurrentLocation();
        if (cur && dist(cur, route.target) > 2) route.other = { label: '現在地', x: cur.x, y: cur.y, z: cur.z, key: null, kind: 'current' };
        compute();
        S().refreshDetail();
        if (isMobile() && S().setSheetState) S().setSheetState('full');
        var panel = document.getElementById('detail-panel');
        var box = panel && panel.querySelector('.route-box');
        if (box) {
            panel.scrollTop = Math.max(0, box.offsetTop - (isMobile() ? 72 : 88));
            if (!route.other) {
                var input = box.querySelector('.route-input');
                if (input) input.focus({ preventScroll: true });
            }
        }
        drawRoute(true);
    };

    window.inesabaRouteBind = function (panel) {
        var box = panel.querySelector('.route-box');
        if (!box || !route) return;
        box.querySelector('.route-close').onclick = function (e) {
            e.stopPropagation();
            clearRoute(true);
        };
        box.querySelector('.route-swap').onclick = function (e) {
            e.stopPropagation();
            route.thisIsOrigin = !route.thisIsOrigin;
            compute();
            rerender();
            drawRoute(true);
        };
        box.querySelectorAll('.route-between-toggle').forEach(function (btn) {
            btn.onclick = function (e) {
                e.stopPropagation();
                var list = this.nextElementSibling;
                list.hidden = !list.hidden;
                this.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
                this.classList.toggle('open', !list.hidden);
            };
        });
        box.querySelectorAll('[data-station]').forEach(function (btn) {
            btn.onclick = function (e) {
                e.stopPropagation();
                panTo(R().transportIndex()[this.getAttribute('data-station')]);
            };
        });
        var input = box.querySelector('.route-input');
        if (input) bindInput(input, box.querySelector('.route-suggest'));
    };

    function rerender() {
        var panel = document.getElementById('detail-panel');
        var box = panel && panel.querySelector('.route-box');
        if (!box) return;
        var tmp = document.createElement('div');
        tmp.innerHTML = boxHtml();
        box.parentNode.replaceChild(tmp.firstChild, box);
        window.inesabaRouteBind(panel);
    }

    function clearRoute(refresh) {
        if (!route) return;
        route = null;
        drawRoute(false);
        if (refresh) S().refreshDetail();
    }

    function panTo(st) {
        var d = window.dynmap;
        if (!st || !d || !d.map) return;
        var ll = d.getProjection().fromLocationToLatLng({ x: st.x, y: st.y, z: st.z });
        S().setViewInVisibleArea(ll, Math.max(d.map.getZoom(), 4));
    }

    // ---- 出発地（到着地）の入力と候補 ----
    function suggestions(q) {
        var rail = R();
        var nq = rail.norm(q);
        var out = [], seen = {};
        var cur = window.inesabaCurrentLocation && window.inesabaCurrentLocation();
        if (cur && (!nq || rail.norm('現在地').indexOf(nq) === 0)) {
            out.push({ label: '現在地', sub: 'ゲームの中のあなたの位置', x: cur.x, y: cur.y, z: cur.z, key: null, kind: 'current' });
        }
        var d = window.dynmap;
        var center = d.getProjection().fromLatLngToLocation(d.map.getCenter(), 64);   // 何も打っていないときは、地図の真ん中から近い駅
        var list = [];
        var sets = window.dynmapmarkersets || {};
        Object.keys(sets).forEach(function (setKey) {
            if (setKey === 'worldguard.markerset' || setKey === 'cities' || setKey === 'aza') return;
            var set = sets[setKey];
            if (!set || !set.markers) return;
            Object.keys(set.markers).forEach(function (id) {
                var m = set.markers[id];
                if (typeof m.x !== 'number' || m === route.target.obj) return;
                var label = rail.plain(m.label);
                if (!label) return;
                var transport = m.place ? m.place.category === 'transport' : setKey === 'station';
                var nl = rail.norm(label);
                if (nq ? nl.indexOf(nq) < 0 : !transport) return;   // 何も打っていないときは駅だけ
                var dup = label + '|' + Math.round(m.x) + '|' + Math.round(m.z);
                if (seen[dup]) return;
                seen[dup] = true;
                list.push({
                    label: label, sub: rail.plain(set.label || setKey), x: m.x, y: typeof m.y === 'number' ? m.y : 64, z: m.z,
                    key: transport ? rail.norm(m.place ? m.place.name : label) : null, kind: 'place', obj: m,
                    rank: !nq ? 0 : nl === nq ? 0 : nl.indexOf(nq) === 0 ? 1 : 2, transport: transport ? 0 : 1, d: dist(m, center)
                });
            });
        });
        // 名前がぴったり → 頭が合う → 途中に含む の順。同じなら駅を先に、そのあとは地図の真ん中から近い順
        list.sort(function (a, b) { return a.rank - b.rank || a.transport - b.transport || a.d - b.d; });
        return out.concat(list).slice(0, SUGGEST_LIMIT);
    }

    function bindInput(input, box) {
        var items = [];
        function show() {
            var q = input.value;
            if (route.other && q === route.other.label) q = '';   // 選んだままなら、候補は全部から
            items = suggestions(q);
            box.innerHTML = items.length ? items.map(function (s, i) {
                return '<button type="button" class="route-suggest-item" data-i="' + i + '" role="option">' +
                    '<span class="route-suggest-name">' + esc(s.label) + '</span>' +
                    '<span class="route-suggest-sub">' + esc(s.sub) + '</span></button>';
            }).join('') : '<div class="route-suggest-empty">見つかりませんでした</div>';
            box.hidden = false;
        }
        function hide() { box.hidden = true; }
        function choose(s) {
            if (!s) return;
            route.other = s;
            compute();
            rerender();
            drawRoute(true);
        }
        input.addEventListener('focus', show);
        input.addEventListener('input', show);
        input.addEventListener('blur', function () { setTimeout(hide, 150); });
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault();
                choose(items[0]);
            } else if (e.key === 'Escape') {
                hide();
                input.blur();
            }
            e.stopPropagation();   // 地図のキー操作（custom-search.js）に渡さない
        });
        // 押した瞬間に選ぶ（blur で候補が消える前に）
        box.addEventListener('mousedown', function (e) {
            var b = e.target.closest('.route-suggest-item');
            if (!b) return;
            e.preventDefault();
            choose(items[parseInt(b.getAttribute('data-i'), 10)]);
        });
        box.addEventListener('click', function (e) { e.stopPropagation(); });
    }

    // ---------------- 地図に経路を引く ----------------
    var layer = null;

    function toLatLng(p) {
        return window.dynmap.getProjection().fromLocationToLatLng({ x: p.x, y: typeof p.y === 'number' ? p.y : 64, z: p.z });
    }

    // 乗る区間の点（駅と経由点）
    function ridePoints(r) {
        var rail = R(), idx = rail.transportIndex(), pts = [];
        for (var i = 0; i < r.sis.length; i++) {
            var key = r.line.stops[r.sis[i]].key, st = idx[key];
            if (!st) continue;
            if (i > 0) {
                var pk = r.line.stops[r.sis[i - 1]].key;
                if (idx[pk]) rail.trackPoints(pk, key).forEach(function (v) { pts.push({ x: v.x, z: v.z, y: st.y }); });
            }
            pts.push(st);
        }
        return pts;
    }

    function drawRoute(fit) {
        var d = window.dynmap;
        if (!d || !d.map || !window.L) return;
        var map = d.map;
        if (!map.getPane('inesabaRoute')) {
            var pane = map.createPane('inesabaRoute');
            pane.style.zIndex = 470;   // 路線（450）より上、ピン（600）より下
        }
        if (layer) {
            map.removeLayer(layer);
            layer = null;
        }
        var r = route && route.result;
        var show = !!(r && R() && R().inRailWorld());
        if (R()) R().setDim(show && !r.walkOnly);
        if (!show) return;
        layer = L.layerGroup();
        var all = [];
        var rail = R();
        function walkLine(a, b) {
            if (!a || !b || dist(a, b) < 1) return;
            var lls = [toLatLng(a), toLatLng(b)];
            all = all.concat(lls);
            L.polyline(lls, { pane: 'inesabaRoute', color: '#5f6368', weight: 4, opacity: 0.9, dashArray: '1 8', lineCap: 'round', interactive: false }).addTo(layer);
        }
        if (r.walkOnly) {
            walkLine(r.from, r.to);
        } else {
            r.legs.forEach(function (leg) {
                if (leg.type === 'walk') { walkLine(leg.from, leg.to); return; }
                var lls = ridePoints(leg).map(toLatLng);
                if (lls.length < 2) return;
                all = all.concat(lls);
                var w = rail.lineWidth(leg.line) + 3;
                L.polyline(lls, { pane: 'inesabaRoute', color: '#ffffff', weight: w + 4, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer);
                L.polyline(lls, { pane: 'inesabaRoute', color: leg.line.color, weight: w, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer);
            });
            // 乗る駅・降りる駅・乗り換えの駅
            var idx = rail.transportIndex();
            r.rides.forEach(function (leg) {
                [leg.board, leg.alight].forEach(function (s) {
                    var st = idx[s.key];
                    if (st) L.circleMarker(toLatLng(st), { pane: 'inesabaRoute', radius: 5, color: '#202124', weight: 2, fillColor: '#ffffff', fillOpacity: 1, interactive: false }).addTo(layer);
                });
            });
        }
        // 出発地（白い丸）と到着地（赤い丸）
        L.circleMarker(toLatLng(r.from), { pane: 'inesabaRoute', radius: 7, color: '#202124', weight: 3, fillColor: '#ffffff', fillOpacity: 1, interactive: false }).addTo(layer);
        L.circleMarker(toLatLng(r.to), { pane: 'inesabaRoute', radius: 7, color: '#ffffff', weight: 2.5, fillColor: '#ea4335', fillOpacity: 1, interactive: false }).addTo(layer);
        all.push(toLatLng(r.from), toLatLng(r.to));
        layer.addTo(map);
        if (fit) fitTo(all);
    }

    // 経路全体が、パネル（PC）・シート（スマホ）に隠れない部分に収まるように
    function fitTo(lls) {
        var map = window.dynmap.map;
        if (!lls.length) return;
        var size = map.getSize();
        var v = S().visibleMapRect ? S().visibleMapRect() : { left: 0, top: 0, right: size.x, bottom: size.y };
        var pad = 48;
        map.fitBounds(L.latLngBounds(lls), {
            paddingTopLeft: [v.left + pad, v.top + pad],
            paddingBottomRight: [size.x - v.right + pad, size.y - v.bottom + pad],
            maxZoom: 4
        });
    }

    // ---------------- はじめ ----------------
    (function init(tries) {
        var d = window.dynmap;
        if (!(d && d.map && window.L && window.$ && window.inesabaSearch && window.inesabaRail)) {
            if (tries < 200) setTimeout(function () { init(tries + 1); }, 100);
            return;
        }
        d.map.on('zoomend', function () { if (route && route.result) drawRoute(false); });
        $(d).bind('mapchanged', function () { if (route && route.result) drawRoute(false); });
        $(d).bind('worldchanged', function () { clearRoute(false); });
        // 詳細を閉じたら、経路もやめる
        if (window.MutationObserver) {
            new MutationObserver(function () {
                if (route && !document.body.classList.contains('detail-active')) clearRoute(false);
            }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        }
    })(0);
})();
