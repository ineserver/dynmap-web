/*
 * いねさばマップ：経路（電車の乗り換え案内）。Google マップの経路の画面と同じ形の、別の画面
 *
 * 開き方：左の縦の列・スマホの下のタブの「経路」（webmap.js）、場所の詳細の「経路」（その場所が目的地に入る）
 *   PC    … 検索・詳細のパネルの代わりに、経路のパネルを出す（上に出発地・目的地の入力。下にルートの候補）
 *   スマホ … 上に入力、地図の下にルートの候補のシート。候補を押すと、詳細（乗る路線・乗り換え・歩く距離）
 *   閉じると、開く前の画面（場所の詳細など）に戻る
 * 出発地・目的地の欄を押すと、場所を選ぶ画面（PC はパネル全体、スマホは画面全体。Google マップと同じ形）：
 *   何も打っていないとき … 現在地・地図上で選択・ホームと保存済み・カテゴリ（押すとそのカテゴリの場所を近い順に）
 *   文字を打ったとき     … 駅・場所を名前で探す。駅には止まる路線の札を出す
 *   「地図上で選択」は、画面の真ん中のピンに地図を合わせて「決定」
 * 地図には、選んでいるルートを路線の色で太く、ほかの候補を灰色で引く（灰色を押すとそのルートを選ぶ）。ほかの路線は薄くする。
 * 歩く部分はブロック数だけ（時間は出さない）。電車より歩いた方が近いときは、歩くだけのルートを候補の先頭に出す。
 * 手段は電車だけ（徒歩・車は出さない。道路（roads.js）は地図に出すだけで、経路には使わない）。
 *
 * ナビ：出発地が「現在地」のときは、ルートに「開始」が出る。上に今やること（歩く向きと残りのブロック数／乗る路線・
 * あと何駅・次の駅）、下に目的地までの残りと「終了」。ゲームの中の位置（webmap.js がゲームに入っている間は 1 秒おきに聞く）で、駅や目的地に
 * 近づいたら次の案内へ進み、ルートから大きく外れたら今いる場所から探し直す。地図はプレイヤーについていく。
 * 向きは、プレイヤーが向いている方向から見た向き（右前・左 など）。スマホの画面は、ナビの間は消えないようにする。
 *
 * ルートの選び方は、「歩く距離」「乗る距離」「乗る回数・乗り換えの回数」に重みを付けた合計が小さい順（下の *_COST。
 * 画面には出さない）。いちばんよいものに加えて、乗り換えの少ないもの・使う路線を変えたものを候補に出す。
 * 同じ名前の路線どうしの乗り継ぎは、直通として乗り換えに数えない。
 *
 * railway.js が読み込む。railway.js の窓口（window.inesabaRail）と custom-search.js の窓口（window.inesabaSearch）を使う。
 *   window.inesabaRouteButton(item)      … 場所の詳細の「経路」ボタン（custom-search.js）
 *   window.inesabaRouteOpen(item, point) … その「経路」を押したとき
 *   window.inesabaRouteHtml(item)        … 詳細を開いたことの知らせ（経路を出している間に別の場所を開いたら、経路を閉じる）
 *   window.inesabaRouteToggle() / inesabaRouteClose() / inesabaRouteActive() / inesabaRouteAvailable() … 列・タブ（webmap.js）
 * 場所の名前（プレイヤーが書いた文字）・駅名などは、innerHTML に入れる前に必ず esc() を通す。
 */
(function () {
    'use strict';

    if (window.inesabaRouteLoaded) return;
    window.inesabaRouteLoaded = true;

    // ルートの良し悪しの重み（歩く 1 ブロック = 1）
    var WALK_COST = 1;          // 歩く 1 ブロック
    var RIDE_COST = 0.2;        // 乗る 1 ブロック（歩くより 5 倍速いつもり）
    var BOARD_COST = 60;        // 乗るたび（駅で待つ・乗り降り）
    var TRANSFER_COST = 150;    // 別の路線への乗り換え
    var HOP_DEFAULT = 300;      // 地図に場所がない駅との間の距離（わからないので、このくらいとみなす）
    var NEAR_STATIONS = 4;      // 出発地・目的地から近い駅を、いくつ乗り降りの候補にするか
    var NEAR_RADIUS = 300;      // これより近い駅は、数に関係なく候補にする
    var MAX_OPTIONS = 3;        // ルートの候補をいくつまで出すか
    var OPTION_SLACK = 2.2;     // いちばんよいものの重みの何倍までを候補にするか
    var PICK_LIMIT = 30;        // 場所を選ぶ画面：文字を打ったときに出す数
    var PICK_SNAP = 16;         // 地図上で選択：ピンからこれより近い場所は、その場所を選んだことにする
    var PICK_NEAR = 100;        // 地図上で選択：これより近い場所があれば「〇〇 付近」と呼ぶ
    var PICK_SKIP_SETS = ['worldguard.markerset', 'cities', 'aza'];   // 経路の端点にしないセット（土地の保護・市・字）

    var GL = {
        route: '<path d="M12 2.8l9.2 9.2-9.2 9.2L2.8 12z"/><path d="M9 15v-2.8A1.7 1.7 0 0 1 10.7 10.5H15"/><path d="M13 8.3l2.2 2.2-2.2 2.2"/>',
        train: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14"/><path d="M8.5 13.5h.01M15.5 13.5h.01"/><path d="M8 21l2-4M16 21l-2-4"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        back: '<path d="M20 12H5M11 5l-7 7 7 7"/>',
        swap: '<path d="M8 4v15M4.5 7.5L8 4l3.5 3.5"/><path d="M16 20V5M12.5 16.5L16 20l3.5-3.5"/>',
        nav: '<path d="M12 3l7 17-7-4-7 4z"/>',
        check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
        pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
        home: '<path d="M4 11l8-7 8 7"/><path d="M6.5 9.5V20h11V9.5"/>',
        bookmark: '<path d="M7 4h10v16l-5-3.6L7 20z"/>',
        clear: '<circle cx="12" cy="12" r="9"/><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"/>'
    };
    // 地図上で選択：画面の真ん中に立てるピン（先が選ぶ地点）
    var PICK_PIN_SVG = '<svg viewBox="0 0 30 44" aria-hidden="true"><path d="M15 1C7.3 1 1 7.2 1 14.9 1 25.3 15 43 15 43s14-17.7 14-28.1C29 7.2 22.7 1 15 1z" fill="#ea4335" stroke="#b31412" stroke-width="1.5"/><circle cx="15" cy="15" r="5" fill="#a50e0e"/></svg>';
    var WALK_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="13" cy="4" r="2"/><path d="M10.2 8.6l-2.7 1.6-1 4 1.8.5.8-3.1 1.4-.8-1.4 6.2-2.4 4.1 1.7 1 2.6-4.5.7-2.9 2 2v5.2h2v-6l-2.3-2.4.6-2.7.8 1.4c.5.9 1.4 1.4 2.5 1.4H18v-2h-1.5c-.4 0-.7-.2-.9-.5l-1.6-2.8c-.5-.8-1.3-1.2-2.2-1.2-.6 0-1.1.2-1.6.5z"/></svg>';
    var WALK_COLOR = '#1a73e8';   // 歩く区間の点の色（地図・詳細の縦の並びで同じ。railway.css の .route-walk も）

    function svg(name) {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + GL[name] + '</svg>';
    }

    function R() { return window.inesabaRail; }
    function S() { return window.inesabaSearch; }
    function esc(s) { return R().esc(s); }
    function blocks(d) { return S().formatNumber(Math.round(d)) + ' ブロック'; }
    function dist(a, b) {
        var dx = a.x - b.x, dz = a.z - b.z;
        return Math.sqrt(dx * dx + dz * dz);
    }
    function isMobile() { return !!(S().isMobileSheet && S().isMobileSheet()); }

    // ---------------- 状態 ----------------
    // 端点 = { label, x, y, z, key（交通の場所なら照合用の駅名）, kind: 'place' | 'current', obj }
    var rs = {
        active: false,
        from: null,
        to: null,
        options: [],          // ルートの候補（findRoute の結果）
        selected: 0,
        view: 'list',         // 'list' | 'detail'
        openedFrom: null,     // 開いたときの詳細の場所（別の場所を開いたら閉じる）
        sheet: 'mid'          // スマホのシートの高さ（'min' | 'mid' | 'full'）
    };

    function endpointFromItem(item, point) {
        var place = item.obj && item.obj.place;
        var transport = place ? place.category === 'transport' : item.setKey === 'station';
        var label = R().plain(item.label) || '名称なし';
        return {
            label: label, x: point.x, y: point.y, z: point.z, kind: 'place', obj: item.obj,
            key: transport ? R().norm(place ? place.name : label) : null
        };
    }

    function currentEndpoint() {
        var cur = window.inesabaCurrentLocation && window.inesabaCurrentLocation();
        return cur ? { label: '現在地', x: cur.x, y: cur.y, z: cur.z, yaw: cur.yaw, key: null, kind: 'current' } : null;
    }

    // ---------------- ルートを探す ----------------
    // 駅（路線の 1 つの停車）を点に、乗る・乗り換える・歩く を線にして、重みの合計がいちばん小さい道を探す
    //   opt.transfer … 乗り換えの重み（乗り換えの少ないルートを探すときに大きくする）
    //   opt.ban      … 使わない路線の番号
    //   opt.noWalk   … 歩くだけのルートを考えない
    function findRoute(from, to, opt) {
        opt = opt || {};
        var rail = R(), data = rail.data(), idx = rail.transportIndex();
        var transferCost = opt.transfer == null ? TRANSFER_COST : opt.transfer;
        var nodes = [], at = {};
        data.lines.forEach(function (l, li) {
            l.stops.forEach(function (s, si) {
                var n = { id: nodes.length, li: li, si: si, key: s.key, st: idx[s.key] || null };
                nodes.push(n);
                at[li + ':' + si] = n;
            });
        });
        // 点は 2 組：乗ったあとの点（0 〜 M-1）と、乗った直後でまだ動いていない点（M 〜 2M-1。歩いてきて乗るときだけ通る）。
        // 降りて歩く線は乗ったあとの点からしか出ないので、「駅まで歩いて、乗らずにそのまま歩く」道はできない
        var M = nodes.length;
        var START = 2 * M, END = START + 1, N = END + 1;
        var adj = [];
        for (var i = 0; i < N; i++) adj.push([]);
        function edge(a, b, cost, kind) { adj[a].push({ to: b, cost: cost, kind: kind }); }

        // 乗る（隣の駅へ。どちら向きにも）
        data.lines.forEach(function (l, li) {
            if (li === opt.ban) return;
            var n = l.stops.length;
            for (var k = 0; k < (l.loop ? n : n - 1); k++) {
                var a = at[li + ':' + k], b = at[li + ':' + ((k + 1) % n)];
                var c = hopLength(a, b) * RIDE_COST;
                edge(a.id, b.id, c, 'ride');
                edge(b.id, a.id, c, 'ride');
                edge(M + a.id, b.id, c, 'ride');
                edge(M + b.id, a.id, c, 'ride');
            }
        });
        // 乗り換え（同じ駅で別の路線へ。同じ名前の路線は直通）
        nodes.forEach(function (a) {
            nodes.forEach(function (b) {
                if (a.li === b.li || a.key !== b.key || a.li === opt.ban || b.li === opt.ban) return;
                edge(a.id, b.id, data.lines[a.li].name === data.lines[b.li].name ? 0 : transferCost, 'transfer');
            });
        });
        // 歩いて乗る・降りて歩く・歩くだけ
        candidates(from, idx).forEach(function (c) {
            nodes.forEach(function (n) { if (n.key === c.key && n.li !== opt.ban) edge(START, M + n.id, c.dist * WALK_COST + BOARD_COST, 'walk'); });
        });
        candidates(to, idx).forEach(function (c) {
            nodes.forEach(function (n) { if (n.key === c.key && n.li !== opt.ban) edge(n.id, END, c.dist * WALK_COST, 'walk'); });
        });
        if (!opt.noWalk) edge(START, END, dist(from, to) * WALK_COST, 'walk');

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
        for (var v = END; v !== START; v = prev[v].from) path.unshift({ node: v >= M && v < 2 * M ? v - M : v, kind: prev[v].kind });
        if (path.length === 1) return { walkOnly: true, walk: dist(from, to), from: from, to: to, cost: dist(from, to) * WALK_COST, sig: 'walk' };
        var r = buildLegs(path, nodes, from, to, data);
        // 駅まで歩いて、乗らずにそのまま歩くだけの道（歩くだけを考えないときに出てくる）は、ルートにしない
        if (!r.rides.length) return opt.noWalk ? null : { walkOnly: true, walk: dist(from, to), from: from, to: to, cost: dist(from, to) * WALK_COST, sig: 'walk' };
        // 重みは、乗り換えの重みを変えて探したときも同じ物差しで比べられるよう、ふつうの重みで数え直す
        r.cost = r.walk * WALK_COST + r.rides.length * BOARD_COST + r.transfers * TRANSFER_COST +
            r.rides.reduce(function (sum, ride) { return sum + ride.length * RIDE_COST; }, 0);
        return r;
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
                var n = nodes[step.node], p = nodes[path[i - 1].node];
                if (!ride) {
                    ride = { type: 'ride', li: n.li, line: data.lines[n.li], sis: [p.si], length: 0 };
                    legs.push(ride);
                }
                ride.sis.push(n.si);
                ride.length += hopLength(p, n);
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
        return {
            walkOnly: false, legs: legs, rides: rides, transfers: transfers, walk: walk, from: from, to: to,
            stations: rides.reduce(function (sum, r) { return sum + r.count; }, 0),
            sig: rides.map(function (r) { return r.li + ':' + r.board.key + '>' + r.alight.key; }).join('|')
        };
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
            return { service: sv, stops: passed.filter(function (s) { return sv.all || sv.keys[s.key]; }) };
        });
        options.sort(function (x, y) { return x.stops.length - y.stops.length; });
        r.option = options[0] || null;
        r.others = options.slice(1).filter(function (o) { return o.stops.length !== options[0].stops.length; });
        var stops = r.option ? r.option.stops : passed;
        r.count = stops.length;
        r.between = stops.slice(0, -1);
    }

    // ルートの候補：いちばんよいもの・乗り換えの少ないもの・使う路線を変えたもの（同じものは 1 つに）
    function computeOptions() {
        rs.options = [];
        rs.selected = 0;
        if (!rs.from || !rs.to || !R().data() || dist(rs.from, rs.to) < 1) return;
        var list = [];
        function add(r) {
            if (!r) return;
            for (var i = 0; i < list.length; i++) if (list[i].sig === r.sig) return;
            list.push(r);
        }
        var best = findRoute(rs.from, rs.to);
        add(best);
        if (!best) return;
        if (best.walkOnly) {
            add(findRoute(rs.from, rs.to, { noWalk: true }));   // 歩いた方が近くても、電車での行き方も出す
        } else {
            add(findRoute(rs.from, rs.to, { transfer: TRANSFER_COST * 4 }));
            best.rides.forEach(function (r) { add(findRoute(rs.from, rs.to, { ban: r.li })); });
        }
        list = list.filter(function (r) { return best.walkOnly || r === best || r.cost <= best.cost * OPTION_SLACK; });
        list.sort(function (a, b) { return a.cost - b.cost; });
        rs.options = list.slice(0, MAX_OPTIONS);
    }

    // ---------------- 画面（パネル）----------------
    var panel = null;

    function buildPanel() {
        panel = document.createElement('div');
        panel.id = 'route-panel';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', '経路');
        panel.hidden = true;
        panel.innerHTML =
            '<div class="rp-head">' +
                '<button type="button" class="rp-icon-btn rp-back" title="経路を閉じる" aria-label="経路を閉じる">' + svg('back') + '</button>' +
                '<div class="rp-title">' + svg('train') + '経路</div>' +
                '<button type="button" class="rp-icon-btn rp-close" title="経路を閉じる" aria-label="経路を閉じる">' + svg('close') + '</button>' +
                '<div class="rp-fields">' +
                    '<div class="rp-points">' + pointHtml('from') + pointHtml('to') + '</div>' +
                    '<button type="button" class="rp-icon-btn rp-swap" title="出発地と目的地を入れかえる" aria-label="出発地と目的地を入れかえる">' + svg('swap') + '</button>' +
                '</div>' +
            '</div>' +
            '<div class="rp-body">' +
                '<button type="button" class="rp-handle" aria-label="ルートの一覧を広げる"><span></span></button>' +
                '<div class="rp-content"></div>' +
            '</div>' +
            // 出発地・目的地を選ぶ画面（欄を押すと、パネルの上に重ねて出す）
            '<div class="rp-pick" hidden>' +
                '<div class="rp-pick-head">' +
                    '<button type="button" class="rp-icon-btn rp-pick-back" title="戻る" aria-label="戻る">' + svg('back') + '</button>' +
                    '<input type="text" class="rp-pick-input" autocomplete="off" enterkeyhint="search">' +
                    '<button type="button" class="rp-icon-btn rp-pick-clear" title="消す" aria-label="消す" hidden>' + svg('clear') + '</button>' +
                '</div>' +
                '<div class="rp-pick-list"></div>' +
            '</div>';
        document.body.appendChild(panel);

        // 閉じるボタン。スマホは、経路の下に残っている場所の詳細・検索窓の文字もいっしょに消して、地図だけに戻す
        // （戻った先で、もう一度検索窓の ✕ を押さないと地図に戻れなかった）。PC は場所の詳細に戻る
        function closeByUser(e) {
            e.stopPropagation();
            var mobile = isMobile();
            close();
            if (mobile && S().clearSearchAndCloseDetail) S().clearSearchAndCloseDetail();
        }
        panel.querySelector('.rp-back').onclick = closeByUser;
        panel.querySelector('.rp-close').onclick = closeByUser;
        panel.querySelector('.rp-swap').onclick = function (e) {
            e.stopPropagation();
            var t = rs.from; rs.from = rs.to; rs.to = t;
            rs.view = 'list';
            update(true);
        };
        // スマホのシート：つまみを押すと 最小 → 中 → 全 → 中。指で上下に動かしても変えられる（詳細のシートと同じ仕組み）
        panel.querySelector('.rp-handle').onclick = function (e) {
            e.stopPropagation();
            setSheet(rs.sheet === 'mid' ? 'full' : 'mid');
        };
        if (S().makeSheetDraggable) {
            S().makeSheetDraggable(panel.querySelector('.rp-body'), {
                enabled: function () { return rs.active && !nav && !pk && !mp && isMobile(); },
                state: function () { return rs.sheet; },
                offsets: function () {
                    var full = sheetVisible('full');
                    return { full: 0, mid: full - sheetVisible('mid'), min: full - sheetVisible('min') };
                },
                set: setSheet,
                scroller: panel.querySelector('.rp-content')
            });
        }
        panel.querySelectorAll('.rp-input').forEach(function (b) {
            b.onclick = function (e) {
                e.stopPropagation();
                openPick(b.getAttribute('data-end'));
            };
        });
        bindPick();
        // パネルの中のクリック・キーを、地図や検索（「外を押したら閉じる」・キー操作）に渡さない
        panel.addEventListener('click', function (e) { e.stopPropagation(); });
        panel.addEventListener('keydown', function (e) { e.stopPropagation(); });
    }

    // 出発地・目的地の欄（押すと、場所を選ぶ画面を出す）
    function endName(end) { return end === 'from' ? '出発地' : '目的地'; }

    function pointHtml(end) {
        return '<div class="rp-point">' +
            '<span class="rp-dot ' + end + '" aria-hidden="true"></span>' +
            '<button type="button" class="rp-input" data-end="' + end + '"></button>' +
            '</div>';
    }

    // ---- スマホのシートの高さ ----
    //   全   'full' … 画面の 76%（CSS の .rp-body の高さ）。一覧・詳細をスクロールできる
    //   中   'mid'  … 画面の 42%（開いたとき）
    //   最小 'min'  … つまみと、1 件目の頭まで（地図を広く見たいとき）
    // シートは全の高さのまま、下へずらして（translateY）高さを変える
    var SHEET_MID_RATIO = 0.42;
    var SHEET_MIN_PX = 120;

    // その高さのときに見えている、シートの高さ（px）
    function sheetVisible(state) {
        var body = panel && panel.querySelector('.rp-body');
        var full = body && body.offsetHeight ? body.offsetHeight : Math.round(window.innerHeight * 0.76);
        if (state === 'full') return full;
        if (state === 'min') return Math.min(full, SHEET_MIN_PX);
        var h = panel && panel.clientHeight ? panel.clientHeight : window.innerHeight;
        return Math.min(full, Math.round(h * SHEET_MID_RATIO));
    }

    function setSheet(state) {
        rs.sheet = state;
        var body = panel && panel.querySelector('.rp-body');
        if (!body) return;
        body.style.transform = isMobile() ? 'translateY(' + (sheetVisible('full') - sheetVisible(state)) + 'px)' : '';
    }

    // 入力・切りかえ・候補・地図をまとめて描き直す
    function update(fit) {
        if (!panel) return;
        computeOptions();
        panel.querySelectorAll('.rp-input').forEach(function (b) {
            var end = b.getAttribute('data-end'), ep = rs[end];
            b.textContent = ep ? ep.label : endName(end) + 'を選択';
            b.classList.toggle('empty', !ep);
            b.setAttribute('aria-label', endName(end) + (ep ? '：' + ep.label : ''));
        });
        renderContent();
        drawRoute(fit);
    }

    function renderContent() {
        var box = panel.querySelector('.rp-content');
        if (!(rs.view === 'detail' && rs.options[rs.selected])) rs.view = 'list';
        panel.classList.toggle('view-detail', rs.view === 'detail');
        box.innerHTML = rs.view === 'detail' ? detailHtml(rs.options[rs.selected]) : listHtml();
        bindContent(box);
    }

    function hint(text) { return '<div class="rp-hint">' + esc(text) + '</div>'; }

    function listHtml() {
        if (!rs.from || !rs.to) return hint('出発地と目的地を選ぶと、ルートを出します');
        if (dist(rs.from, rs.to) < 1) return hint('出発地と目的地が同じ場所です');
        if (!R().data()) return hint('路線を読み込んでいます…');
        if (!rs.options.length) return hint('電車での行き方が見つかりませんでした');
        return '<div class="rp-options">' + rs.options.map(optionHtml).join('') + '</div>';
    }

    // 路線の名前のチップ（路線の色。記号があれば頭に）
    function chipHtml(ride) {
        var s = rideStop(ride, 'board');
        var sym = s.numbers.length ? s.numbers[0].sym : '';
        return '<span class="rp-chip" style="--c:' + ride.line.color + '">' +
            (sym ? '<span class="rp-chip-sym">' + esc(sym) + '</span>' : '') +
            '<span class="rp-chip-name">' + esc(ride.line.name) + '</span></span>';
    }

    function chipsHtml(r) {
        if (r.walkOnly) return '<span class="rp-chip-walk">' + WALK_SVG + '歩く</span>';
        var parts = [];
        r.legs.forEach(function (leg, i) {
            if (leg.type === 'ride') parts.push(chipHtml(leg));
            else if (leg.dist >= 1 && i > 0 && i < r.legs.length - 1) parts.push('<span class="rp-chip-walk">' + WALK_SVG + '</span>');
        });
        return parts.join('<span class="rp-chip-sep">›</span>');
    }

    function optionSub(r) {
        if (r.walkOnly) return '電車に乗るより近い道のり';
        var bits = [r.rides[0].board.name + ' 駅から'];
        bits.push(r.transfers ? '乗り換え ' + r.transfers + ' 回' : '乗り換えなし');
        if (r.walk >= 1) bits.push('歩く ' + blocks(r.walk));
        return bits.join(' · ');
    }

    function optionHtml(r, i) {
        return '<div class="rp-option' + (i === rs.selected ? ' selected' : '') + '" data-i="' + i + '" role="button" tabindex="0">' +
            '<span class="rp-option-icon">' + (r.walkOnly ? WALK_SVG : svg('train')) + '</span>' +
            '<span class="rp-option-main">' +
                '<span class="rp-option-lines">' + chipsHtml(r) + '</span>' +
                '<span class="rp-option-sub">' + esc(optionSub(r)) + '</span>' +
                '<span class="rp-option-actions">' +
                    (canNav() ? '<button type="button" class="rp-option-start" data-i="' + i + '">' + svg('nav') + '開始</button>' : '') +
                    (r.walkOnly ? '' : '<button type="button" class="rp-option-detail" data-i="' + i + '">詳細</button>') +
                '</span>' +
            '</span>' +
            '<span class="rp-option-right">' + (r.walkOnly ? blocks(r.walk) : r.stations + ' 駅') + '</span>' +
        '</div>';
    }

    // ---- 詳細（乗る路線・乗り換え・歩く距離の縦の並び）----
    function detailHtml(r) {
        var rail = R();
        var head = '<div class="rp-detail-head">' +
            '<button type="button" class="rp-icon-btn rp-detail-back" title="ルートの一覧に戻る" aria-label="ルートの一覧に戻る">' + svg('back') + '</button>' +
            '<div class="rp-detail-ends"><div><span>出発地:</span> ' + esc(r.from.label) + '</div><div><span>目的地:</span> ' + esc(r.to.label) + '</div></div></div>';
        var summary = '<div class="rp-detail-summary"><div class="rp-option-lines">' + chipsHtml(r) + '</div>' +
            '<div class="rp-option-sub">' + esc(r.walkOnly ? '歩いて ' + blocks(r.walk) : optionSub(r) + ' · 全 ' + r.stations + ' 駅') + '</div>' +
            (canNav() ? '<div class="rp-option-actions"><button type="button" class="rp-option-start" data-i="' + rs.selected + '">' + svg('nav') + '開始</button></div>' : '') +
            '</div>';
        if (r.walkOnly) {
            return head + summary + '<ol class="route-legs">' + nodeHtml('start', r.from.label) +
                '<li class="route-walk"><span class="route-rail" aria-hidden="true"></span><span class="route-walk-text">' + WALK_SVG + '歩く · ' + blocks(r.walk) + '</span></li>' +
                nodeHtml('end', r.to.label) + '</ol>';
        }
        var items = [];
        var firstWalk = r.legs[0], lastWalk = r.legs[r.legs.length - 1];
        if (firstWalk.dist >= 1) items.push(nodeHtml('start', r.from.label));
        r.legs.forEach(function (leg, i) {
            if (leg.type === 'walk') {
                if (leg.dist >= 1) items.push('<li class="route-walk"><span class="route-rail" aria-hidden="true"></span>' +
                    '<span class="route-walk-text">' + WALK_SVG + '歩く · ' + blocks(leg.dist) + '</span></li>');
                return;
            }
            var prevRide = null, nextRide = null, k;
            for (k = i - 1; k >= 0; k--) if (r.legs[k].type === 'ride') { prevRide = r.legs[k]; break; }
            for (k = i + 1; k < r.legs.length; k++) if (r.legs[k].type === 'ride') { nextRide = r.legs[k]; break; }
            var label = prevRide ? (prevRide.next === 'through' ? '直通' : '乗り換え') : (firstWalk.dist < 1 ? '出発' : '');
            items.push(nodeHtml(prevRide ? 'transfer' : 'board', leg.board.name, leg.board.key, label,
                (prevRide ? rail.stopBadges(prevRide.line, rideStop(prevRide, 'alight'), true) : '') + rail.stopBadges(leg.line, rideStop(leg, 'board'), true),
                leg.line.color));
            items.push(rideHtml(leg));
            if (!nextRide) items.push(nodeHtml('alight', leg.alight.name, leg.alight.key, lastWalk.dist < 1 ? '到着' : '',
                rail.stopBadges(leg.line, rideStop(leg, 'alight'), true), leg.line.color));
        });
        if (lastWalk.type === 'walk' && lastWalk.dist >= 1) items.push(nodeHtml('end', r.to.label));
        return head + summary + '<ol class="route-legs">' + items.join('') + '</ol>';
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

    // 駅・出発地・目的地の行。駅は、名前の上にふりがなの行（その駅の場所の「よみ」。railway.css の .route-node-kana）
    function nodeHtml(kind, name, key, label, badges, color) {
        var kana = key ? R().stationKana(key) : '';
        var nameHtml = key ? '<button type="button" class="route-node-name" data-station="' + esc(key) + '" title="地図でこの駅を見る">' + esc(name) + '</button>'
            : '<span class="route-node-name">' + esc(name) + '</span>';
        return '<li class="route-node route-node-' + kind + (kana ? ' has-kana' : '') + '"' + (color ? ' style="--rail-color:' + color + '"' : '') + '>' +
            '<span class="route-rail" aria-hidden="true"></span>' +
            (kana ? '<span class="route-node-kana">' + esc(kana) + '</span>' : '') + nameHtml +
            (badges ? '<span class="route-node-badges">' + badges + '</span>' : '') +
            (label ? '<span class="route-node-label">' + esc(label) + '</span>' : '') + '</li>';
    }

    // 乗る区間：路線名・種別・方面・何駅（ほかの種別なら何駅）・途中の駅
    function rideHtml(r) {
        var chips = r.option ? R().serviceChips([r.option.service]) : '';
        var others = r.others.map(function (o) { return o.service.name + 'なら ' + o.stops.length + ' 駅'; });
        var between = r.between.length
            ? '<button type="button" class="route-between-toggle" aria-expanded="false">' + r.count + ' 駅乗車（途中の駅 ' + r.between.length + '）</button>' +
              '<ol class="route-between" hidden>' + r.between.map(function (s) {
                  return '<li><button type="button" class="route-between-name" data-station="' + esc(s.key) + '">' + esc(s.name) + '</button></li>';
              }).join('') + '</ol>'
            : '<div class="route-ride-count">' + r.count + ' 駅乗車</div>';
        return '<li class="route-ride" style="--rail-color:' + r.line.color + '">' +
            '<span class="route-rail" aria-hidden="true"></span>' +
            '<div class="route-ride-body">' +
                '<div class="route-ride-head">' + chipHtml(r) + chips + '<span class="route-ride-dir">' + esc(r.direction) + '</span></div>' +
                (others.length ? '<div class="route-ride-sub">' + esc(others.join('・')) + '</div>' : '') +
                between +
            '</div></li>';
    }

    function bindContent(box) {
        box.querySelectorAll('.rp-option[data-i]').forEach(function (el) {
            el.onclick = function (e) {
                e.stopPropagation();
                var i = parseInt(this.getAttribute('data-i'), 10);
                // スマホは押したら詳細へ（Google マップと同じ）。PC は選ぶだけで、選んでいるものをもう一度押すか「詳細」で詳細へ
                if (isMobile() || i === rs.selected) openDetail(i);
                else select(i);
            };
        });
        box.querySelectorAll('.rp-option-start').forEach(function (b) {
            b.onclick = function (e) {
                e.stopPropagation();
                startNav(parseInt(this.getAttribute('data-i'), 10));
            };
        });
        box.querySelectorAll('.rp-option-detail').forEach(function (b) {
            b.onclick = function (e) {
                e.stopPropagation();
                openDetail(parseInt(this.getAttribute('data-i'), 10));
            };
        });
        var back = box.querySelector('.rp-detail-back');
        if (back) back.onclick = function (e) {
            e.stopPropagation();
            rs.view = 'list';
            setSheet('mid');
            renderContent();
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
    }

    function select(i) {
        if (!rs.options[i]) return;
        rs.selected = i;
        renderContent();
        drawRoute(false);
    }

    function openDetail(i) {
        if (!rs.options[i] || rs.options[i].walkOnly) {
            if (rs.options[i]) select(i);
            return;
        }
        rs.selected = i;
        rs.view = 'detail';
        if (isMobile()) setSheet('full');
        renderContent();
        drawRoute(false);
        panel.querySelector('.rp-content').scrollTop = 0;
    }

    // 見えている部分の真ん中へ
    function panTo(st) {
        var d = window.dynmap;
        if (!st || !d || !d.map) return;
        var zoom = Math.max(d.map.getZoom(), 4);
        var ll = d.getProjection().fromLocationToLatLng({ x: st.x, y: st.y, z: st.z });
        var ins = mapInsets(), size = d.map.getSize();
        var shift = L.point((ins.left - (size.x - ins.right)) / 2, (ins.top - (size.y - ins.bottom)) / 2);
        d.map.setView(d.map.unproject(d.map.project(ll, zoom).subtract(shift), zoom), zoom);
    }

    // ---------------- 出発地・目的地を選ぶ画面 ----------------
    // pk = { end: 'from'|'to', cat（開いているカテゴリの key。'saved' は保存済み）, catLabel,
    //        items（押せる行。data-i の番号で引く）, active（↑↓で選んでいる行の番号）}
    var pk = null;

    function pickEls() {
        var box = panel.querySelector('.rp-pick');
        return { box: box, input: box.querySelector('.rp-pick-input'), list: box.querySelector('.rp-pick-list'), clear: box.querySelector('.rp-pick-clear') };
    }

    function otherEnd() { return pk ? rs[pk.end === 'from' ? 'to' : 'from'] : null; }

    function openPick(end) {
        if (!panel || nav) return;
        stopMapPick();
        pk = { end: end, cat: null, catLabel: '', items: [], active: -1 };
        var el = pickEls();
        el.box.hidden = false;
        document.body.classList.add('route-picking');
        el.input.value = '';
        el.input.placeholder = endName(end) + 'を選択';
        el.input.setAttribute('aria-label', endName(end));
        renderPick();
        // スマホは、キーボードでカテゴリが隠れないよう、欄を押したときに出す
        if (!isMobile()) setTimeout(function () { if (pk) el.input.focus(); }, 30);
    }

    function closePick() {
        if (!pk) return;
        pk = null;
        var el = pickEls();
        el.input.blur();
        el.box.hidden = true;
        document.body.classList.remove('route-picking');
    }

    // ← と Esc：カテゴリ・打った文字があれば最初の画面に戻す。なければ閉じる
    function pickBack() {
        var el = pickEls();
        if (pk.cat || el.input.value) {
            pk.cat = null;
            el.input.value = '';
            renderPick();
        } else {
            closePick();
        }
    }

    function bindPick() {
        var el = pickEls();
        el.box.querySelector('.rp-pick-back').onclick = function (e) {
            e.stopPropagation();
            if (pk) pickBack();
        };
        el.clear.onclick = function (e) {
            e.stopPropagation();
            if (!pk) return;
            pk.cat = null;
            el.input.value = '';
            renderPick();
            el.input.focus();
        };
        el.input.addEventListener('input', function () {
            if (!pk) return;
            if (pk.cat && el.input.value !== pk.catLabel) pk.cat = null;   // カテゴリの名前を書きかえたら、文字で探す
            renderPick();
        });
        el.input.addEventListener('keydown', function (e) {
            if (!pk || e.isComposing) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                movePickActive(e.key === 'ArrowDown' ? 1 : -1);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                var b = el.list.querySelectorAll('.rp-pick-item')[pk.active] || (el.input.value ? el.list.querySelector('.rp-pick-row') : null);
                if (b) pickItem(pk.items[+b.getAttribute('data-i')]);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                pickBack();
            }
        });
        el.list.addEventListener('click', function (e) {
            var b = e.target.closest('.rp-pick-item');
            if (b && pk) pickItem(pk.items[+b.getAttribute('data-i')]);
        });
    }

    function movePickActive(step) {
        var rows = pickEls().list.querySelectorAll('.rp-pick-item');
        if (!rows.length) return;
        if (rows[pk.active]) rows[pk.active].classList.remove('active');
        pk.active = pk.active < 0 ? (step > 0 ? 0 : rows.length - 1) : (pk.active + step + rows.length) % rows.length;
        rows[pk.active].classList.add('active');
        rows[pk.active].scrollIntoView({ block: 'nearest' });
    }

    function pickItem(it) {
        if (!it || !pk) return;
        if (it.cat) {
            pk.cat = it.cat;
            pk.catLabel = it.label;
            pickEls().input.value = it.label;
            renderPick();
        } else if (it.map) {
            var end = pk.end;
            closePick();
            startMapPick(end);
        } else if (it.ep) {
            setEndpoint(pk.end, it.ep);
        }
    }

    // 出発地・目的地を決める。もう一方がまだなら、続けてそちらを選ぶ
    function setEndpoint(end, ep) {
        closePick();
        rs[end] = ep;
        rs.view = 'list';
        update(true);
        var other = end === 'from' ? 'to' : 'from';
        if (!rs[other]) openPick(other);
    }

    function renderPick() {
        var el = pickEls();
        var q = el.input.value.trim();
        pk.items = [];
        pk.active = -1;
        el.clear.hidden = !el.input.value;
        var html;
        if (pk.cat) html = rowsHtml(categoryPlaces(pk.cat), pk.cat === 'saved' ? '保存した場所はありません' : 'この地図にはありません');
        else if (q) html = rowsHtml(searchPlaces(q), '見つかりませんでした');
        else html = pickHomeHtml();
        el.list.innerHTML = html;
        el.list.scrollTop = 0;
    }

    function addItem(it) {
        pk.items.push(it);
        return pk.items.length - 1;
    }

    function glyphHtml(name, cls) {
        return '<span class="rp-pick-glyph' + (cls ? ' ' + cls : '') + '">' + svg(name) + '</span>';
    }

    function actionRow(it, icon, label) {
        return '<button type="button" class="rp-pick-item rp-pick-row" data-i="' + addItem(it) + '">' +
            '<span class="rp-pick-icon">' + icon + '</span>' +
            '<span class="rp-pick-text"><span class="rp-pick-name">' + esc(label) + '</span></span></button>';
    }

    // 何も打っていないとき：現在地・地図上で選択 → ホームと保存済み → カテゴリ
    function pickHomeHtml() {
        var html = '';
        var cur = currentEndpoint(), other = otherEnd();
        if (cur && !(other && other.kind === 'current')) html += actionRow({ ep: cur }, glyphHtml('nav', 'cur'), '現在地');
        html += actionRow({ map: true }, glyphHtml('pin'), '地図上で選択');
        // ホームは 1 つずつ、保存した場所は「保存済み」にまとめる（押すと一覧）
        var saved = savedPlaces();
        var homes = saved.filter(function (ep) { return ep.home; });
        var saves = saved.length - homes.length;
        if (homes.length || saves) {
            html += '<div class="rp-pick-gap"></div><div class="rp-pick-short">' +
                homes.map(function (ep) {
                    return '<button type="button" class="rp-pick-item rp-pick-chip" data-i="' + addItem({ ep: ep }) + '">' +
                        '<span class="rp-pick-chip-icon">' + svg('home') + '</span><span>' + esc(ep.label) + '</span></button>';
                }).join('') +
                (saves ? '<button type="button" class="rp-pick-item rp-pick-chip" data-i="' + addItem({ cat: 'saved', label: '保存済み' }) + '">' +
                    '<span class="rp-pick-chip-icon saved">' + svg('bookmark') + '</span>' +
                    '<span>保存済み<small>' + saves + ' か所</small></span></button>' : '') +
                '</div>';
        }
        // カテゴリ：この地図に場所があるものだけ。経路では駅をよく選ぶので、交通を先頭に
        var cats = S().CATEGORIES.filter(function (c) {
            return !c.hidden && c.sets && c.sets.length && categoryPlaces(c.key).length > 0;
        });
        cats.sort(function (a, b) { return (b.key === 'transport') - (a.key === 'transport'); });
        if (cats.length) {
            html += '<div class="rp-pick-gap"></div><div class="rp-pick-cats">' +
                cats.map(function (c) {
                    return '<button type="button" class="rp-pick-item rp-pick-cat" data-i="' + addItem({ cat: c.key, label: c.label }) + '">' +
                        '<span class="rp-pick-cat-icon" style="background:' + c.color + '">' +
                        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + c.icon + '</svg>' +
                        '</span><span>' + esc(c.label) + '</span></button>';
                }).join('') +
                '</div>';
        }
        return html;
    }

    // 場所の行：左にアイコン、名前、その下に現在地からのブロック数（わかるときだけ）と、止まる路線の札（駅）かカテゴリ
    function rowsHtml(list, empty) {
        if (!list.length) return '<div class="rp-pick-empty">' + esc(empty) + '</div>';
        var cur = currentEndpoint();
        return list.map(function (ep) {
            var icon, sub = '';
            if (ep.kind === 'current') {
                icon = glyphHtml('nav', 'cur');
            } else {
                icon = placeIconHtml(ep);
                var chips = R().lineChipsHtml(ep.key);
                var cat = chips ? '' : S().categoryLabelOf({ obj: ep.obj, setName: ep.setName });
                var d = cur ? '<span title="現在地から">' + blocks(dist(cur, ep)) + '</span>' : '';
                sub = d + (d && cat ? '<span>·</span>' : '') + (cat ? '<span>' + esc(cat) + '</span>' : '') + (chips || '');
            }
            return '<button type="button" class="rp-pick-item rp-pick-row" data-i="' + addItem({ ep: ep }) + '">' +
                '<span class="rp-pick-icon">' + icon + '</span>' +
                '<span class="rp-pick-text"><span class="rp-pick-name">' + esc(ep.label) + '</span>' +
                (sub ? '<span class="rp-pick-sub">' + sub + '</span>' : '') + '</span></button>';
        }).join('');
    }

    // 地図のピンと同じアイコン（検索の一覧と同じ）。領域・円は、ピンの線画
    function placeIconHtml(ep) {
        if (ep.type === 'marker' && window.createMarkerSVGIcon) {
            return '<img src="' + window.createMarkerSVGIcon(ep.setKey, 32, ep.obj.icon) + '" width="32" height="32" alt="">';
        }
        return glyphHtml('pin');
    }

    // ---- 場所を集める ----
    // 地図の場所を、経路の端点の形にする
    function placeEndpoint(obj, type, setKey, setName) {
        var p = S().objectPoint(obj, type);
        if (!p || isNaN(p.x) || isNaN(p.z)) return null;
        var rail = R();
        var label = rail.plain(obj.label) || '名称なし';
        return {
            label: label, x: p.x, y: typeof p.y === 'number' ? p.y : 64, z: p.z, kind: 'place', obj: obj, type: type,
            setKey: setKey, setName: setName, key: rail.stationKey(obj, setKey)
        };
    }

    // 今のワールドの場所を 1 つずつ（マーカー・領域・円。線は除く。同じ名前・同じ位置のものは 1 回。exclude … もう一方の端点）
    function eachPlace(fn, exclude) {
        var sets = window.dynmapmarkersets || {};
        var seen = {};
        Object.keys(sets).forEach(function (setKey) {
            if (PICK_SKIP_SETS.indexOf(setKey) >= 0 || /protection|領域保護/i.test(setKey)) return;
            var set = sets[setKey];
            if (!set) return;
            var setName = R().plain(set.label || setKey);
            [['markers', 'marker'], ['areas', 'area'], ['circles', 'circle']].forEach(function (t) {
                var coll = set[t[0]];
                if (!coll) return;
                Object.keys(coll).forEach(function (id) {
                    var obj = coll[id];
                    if (!obj || (exclude && exclude.obj === obj)) return;
                    var ep = placeEndpoint(obj, t[1], setKey, setName);
                    if (!ep) return;
                    var dup = ep.label + '|' + Math.round(ep.x) + '|' + Math.round(ep.z);
                    if (seen[dup]) return;
                    seen[dup] = true;
                    fn(ep);
                });
            });
        });
    }

    // 近さを測る基準：ゲームに入っているときは現在地、ほかは地図の真ん中
    function pickBase() {
        var cur = currentEndpoint();
        if (cur) return cur;
        var d = window.dynmap;
        return d.getProjection().fromLatLngToLocation(d.map.getCenter(), 64);
    }

    // カテゴリの場所（近い順）。'saved' は保存済み（webmap.js の一覧の順：ホーム → 保存した場所の新しい順）
    function categoryPlaces(key) {
        if (key === 'saved') return savedPlaces();
        var cat = S().getCategory(key);
        if (!cat || !cat.sets) return [];
        var base = pickBase(), list = [];
        eachPlace(function (ep) {
            if (cat.sets.indexOf(ep.setKey) < 0) return;
            ep.d = dist(ep, base);
            list.push(ep);
        }, otherEnd());
        list.sort(function (a, b) { return a.d - b.d; });
        return list;
    }

    // 保存済み（今のワールドのものだけ。ゲームのホームには home の印）
    function savedPlaces() {
        var cat = S().getCategory('saved');
        if (!cat || !cat.items) return [];
        var here = window.dynmap.world && window.dynmap.world.name;
        var other = otherEnd(), out = [];
        cat.items().forEach(function (item) {
            if ((item.world && item.world !== here) || (other && other.obj === item.obj)) return;
            var ep = placeEndpoint(item.obj, item.type, item.setKey, item.setName);
            if (!ep) return;
            ep.home = item.setName === 'ホーム';
            out.push(ep);
        });
        return out;
    }

    // 文字で探す：名前（か よみ）がぴったり → 頭が合う → 途中に含む → 小カテゴリの名前など（searchText）で合う。
    // 同じなら駅を先に、そのあとは近い順。変換する前のかなでも、よみで引っかかる（ローマ字の打ちかけの英字は落とす）
    function searchPlaces(q) {
        var rail = R();
        var api = S();
        var nq = rail.norm(api && api.dropRomajiTail ? api.dropRomajiTail(q) : q);
        if (!nq) return [];
        var out = [];
        var cur = currentEndpoint();
        if (cur && rail.norm('現在地').indexOf(nq) === 0) out.push(cur);
        var base = pickBase(), list = [];
        function rankOf(text) {
            if (!text) return -1;
            var n = rail.norm(text), at = n.indexOf(nq);
            return n === nq ? 0 : at === 0 ? 1 : at > 0 ? 2 : -1;
        }
        eachPlace(function (ep) {
            var rank = [rankOf(ep.label), rankOf(ep.obj.kana)].filter(function (r) { return r >= 0; }).sort()[0];
            if (rank === undefined) rank = ep.obj.searchText && rail.norm(ep.obj.searchText).indexOf(nq) >= 0 ? 3 : -1;
            if (rank < 0) return;
            ep.rank = rank;
            ep.d = dist(ep, base);
            list.push(ep);
        }, otherEnd());
        list.sort(function (a, b) { return a.rank - b.rank || (a.key ? 0 : 1) - (b.key ? 0 : 1) || a.d - b.d; });
        return out.concat(list).slice(0, PICK_LIMIT);
    }

    // ---------------- 地図上で選択 ----------------
    // 地図の見えている部分の真ん中にピンを立てる。地図を動かして（PC は地図を押しても）ピンを合わせ、「決定」で選ぶ。
    // ピンのすぐ近く（PICK_SNAP）に場所があれば、その場所を選んだことにする
    var mp = null;      // { end, point（今ピンが指している端点）}
    var mpEl = null;
    var mpFrame = 0;

    function buildMapPick() {
        mpEl = document.createElement('div');
        mpEl.id = 'route-mappick';
        mpEl.hidden = true;
        mpEl.innerHTML =
            '<div class="rmp-pin">' + PICK_PIN_SVG + '</div>' +
            '<div class="rmp-card">' +
                '<button type="button" class="rp-icon-btn rmp-back" title="戻る" aria-label="戻る">' + svg('back') + '</button>' +
                '<div class="rmp-text"><div class="rmp-name"></div><div class="rmp-sub"></div></div>' +
                '<button type="button" class="rmp-ok">決定</button>' +
            '</div>';
        document.body.appendChild(mpEl);
        mpEl.querySelector('.rmp-back').onclick = function (e) {
            e.stopPropagation();
            mapPickBack();
        };
        mpEl.querySelector('.rmp-ok').onclick = function (e) {
            e.stopPropagation();
            if (!mp) return;
            updateMapPick();
            var end = mp.end, ep = mp.point;
            stopMapPick();
            setEndpoint(end, ep);
        };
        mpEl.querySelector('.rmp-card').addEventListener('click', function (e) { e.stopPropagation(); });
    }

    function startMapPick(end) {
        if (!mpEl) buildMapPick();
        mp = { end: end, point: null };
        mpEl.hidden = false;
        document.body.classList.add('route-mappick');
        layoutMapPick();
        // もう決まっている場所があれば、そこから
        var ep = rs[end];
        if (ep) {
            var map = window.dynmap.map;
            map.panBy(map.latLngToContainerPoint(toLatLng(ep)).subtract(pickPoint()), { animate: false });
        }
        updateMapPick();
    }

    function stopMapPick() {
        if (!mp) return;
        mp = null;
        if (mpFrame) cancelAnimationFrame(mpFrame);
        mpFrame = 0;
        mpEl.hidden = true;
        document.body.classList.remove('route-mappick');
    }

    // ← と Esc：場所を選ぶ画面に戻る
    function mapPickBack() {
        var end = mp && mp.end;
        stopMapPick();
        if (end) openPick(end);
    }

    // 経路のパネル（PC）の右の端。たたんでいるときは 0
    function panelRight() {
        return panel && !panel.hidden && panel.offsetWidth ? panel.getBoundingClientRect().right : 0;
    }

    // ピンの先が指す点（地図の左上からの px）：パネル（PC）・下の帯（スマホ）に隠れていない部分の真ん中
    function pickPoint() {
        var rect = window.dynmap.map.getContainer().getBoundingClientRect();
        var left = rect.left, bottom = rect.bottom;
        if (isMobile()) bottom = Math.min(bottom, mpEl.querySelector('.rmp-card').getBoundingClientRect().top);
        else left = Math.max(left, panelRight());
        return L.point(Math.round((left + rect.right) / 2 - rect.left), Math.round((rect.top + bottom) / 2 - rect.top));
    }

    // ピンと帯を置く（PC の帯は、パネルに隠れていない部分の下の真ん中）
    function layoutMapPick() {
        if (!mp) return;
        var rect = window.dynmap.map.getContainer().getBoundingClientRect();
        var card = mpEl.querySelector('.rmp-card');
        card.style.left = isMobile() ? '' : Math.round((Math.max(rect.left, panelRight()) + rect.right) / 2) + 'px';
        var p = pickPoint();
        var pin = mpEl.querySelector('.rmp-pin');
        pin.style.left = (rect.left + p.x) + 'px';
        pin.style.top = (rect.top + p.y) + 'px';
    }

    function updateMapPick() {
        mpFrame = 0;
        if (!mp) return;
        var d = window.dynmap;
        var loc = d.getProjection().fromLatLngToLocation(d.map.containerPointToLatLng(pickPoint()), 64);
        var near = null;
        eachPlace(function (ep) {
            ep.d = dist(ep, loc);
            if (ep.d <= PICK_NEAR && (!near || ep.d < near.d)) near = ep;
        });
        var ep = near && near.d <= PICK_SNAP ? near :
            { label: near ? near.label + ' 付近' : '地図上の地点', x: loc.x, y: 64, z: loc.z, kind: 'point', key: null };
        mp.point = ep;
        mpEl.querySelector('.rmp-name').textContent = ep.label;
        mpEl.querySelector('.rmp-sub').textContent = 'X ' + Math.round(ep.x) + ' / Z ' + Math.round(ep.z);
    }

    function queueMapPick() {
        if (mp && !mpFrame) mpFrame = requestAnimationFrame(updateMapPick);
    }

    // ---------------- 開く・閉じる ----------------
    function available() { return !!(R() && R().inRailWorld()); }

    function open(to, from) {
        if (!available()) return;
        if (!panel) buildPanel();
        closePick();
        stopMapPick();
        rs.active = true;
        rs.to = to || null;
        rs.from = from || currentEndpoint();
        if (rs.from && rs.to && dist(rs.from, rs.to) < 2) rs.from = null;
        rs.view = 'list';
        rs.openedFrom = document.body.classList.contains('detail-active') && S().selectedItem ? S().selectedItem() : null;
        panel.hidden = false;
        document.body.classList.add('route-active');
        setSheet('mid');
        update(true);
        // まだ選んでいない方を選ぶ画面を出す（Google マップと同じく、目的地から）
        var first = !rs.to ? 'to' : !rs.from ? 'from' : null;
        if (first) openPick(first);
    }

    function close() {
        if (!rs.active) return;
        closePick();
        stopMapPick();
        stopNav(true);
        rs.active = false;
        rs.options = [];
        if (panel) panel.hidden = true;
        document.body.classList.remove('route-active');
        drawRoute(false);
    }

    window.inesabaRouteAvailable = available;
    window.inesabaRouteActive = function () { return rs.active; };
    window.inesabaRouteClose = close;
    window.inesabaRouteToggle = function () {
        if (rs.active) close();
        else open(null, null);
    };

    window.inesabaRouteButton = function (item) {
        if (!available() || !item || item.setKey === 'player') return null;
        if (!S().objectPoint(item.obj, item.type)) return null;
        // primary … 色の付いたボタン（Google マップと同じく、いちばん左の「経路」だけ）
        return { id: 'route', label: '経路', svg: GL.route, primary: true };
    };

    window.inesabaRouteOpen = function (item, point) {
        open(endpointFromItem(item, point), null);
    };

    // 経路を出している間に、別の場所の詳細を開いたら（地図のピンを押したなど）、経路を閉じてその詳細を見せる
    window.inesabaRouteHtml = function (item) {
        var o = rs.openedFrom;
        if (rs.active && item && !(o && (o === item || o.obj === item.obj))) setTimeout(close, 0);
        return '';
    };

    // ---------------- ナビ ----------------
    var NAV_TICK_MS = 500;          // 位置を見に行く間隔（位置そのものは webmap.js が 1 秒おきに聞く）
    var ARRIVE_STATION = 24;        // 駅にこれだけ近づいたら、その駅に着いたとみなす（ブロック）
    var ARRIVE_DEST = 12;           // 目的地にこれだけ近づいたら、着いたとみなす
    var BOARD_NEAR = 40;            // 乗る駅のこれだけ近くにいる間は「〇〇に乗る」と出す
    var ON_LINE = 16;               // 線路からこれだけ以内なら、その電車に乗っているとみなす（画面を裏にしていた間に乗ったときなど）
    var OFF_ROUTE = 150;            // ルートからこれだけ外れたら、探し直す
    var REROUTE_GAP_MS = 15000;     // 探し直しは、これより短い間隔ではしない
    var NAV_ZOOM = 4;               // ナビを始めたときの地図の寄り

    // nav = { route, steps, step, follow, timer, rerouteAt, notice, noticeUntil, wakeLock }
    // steps = [{ type: 'walk', target, name, final } | { type: 'ride', ride, transfer } | { type: 'arrive' }]
    var nav = null;
    var navEl = null;

    function canNav() {
        return !!(rs.from && rs.from.kind === 'current' && currentEndpoint());
    }

    window.inesabaRouteNavigating = function () { return !!nav; };

    function navSteps(r) {
        var steps = [];
        if (r.walkOnly) {
            steps.push({ type: 'walk', target: r.to, name: r.to.label, final: true });
        } else {
            var seenRide = false;
            r.legs.forEach(function (leg, i) {
                if (leg.type === 'walk') {
                    if (leg.dist < 1) return;
                    var final = i === r.legs.length - 1;
                    var nextRide = null;
                    for (var k = i + 1; k < r.legs.length; k++) if (r.legs[k].type === 'ride') { nextRide = r.legs[k]; break; }
                    steps.push({ type: 'walk', target: final ? r.to : leg.to, name: final || !nextRide ? r.to.label : nextRide.board.name + '駅', final: final });
                } else {
                    steps.push({ type: 'ride', ride: leg, transfer: seenRide });
                    seenRide = true;
                }
            });
        }
        steps.push({ type: 'arrive' });
        return steps;
    }

    function stationPoint(key) { return R().transportIndex()[key] || null; }

    // その案内を終えたとみなす地点と半径（歩く → 行き先、乗る → 降りる駅）
    function stepAnchor(st) {
        if (st.type === 'walk') return { p: st.target, r: st.final ? ARRIVE_DEST : ARRIVE_STATION };
        if (st.type === 'ride') {
            var p = stationPoint(st.ride.alight.key);
            return p ? { p: p, r: ARRIVE_STATION } : null;
        }
        return null;
    }

    // 点と線分の距離
    function segDist(p, a, b) {
        var vx = b.x - a.x, vz = b.z - a.z, len2 = vx * vx + vz * vz;
        var t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / len2)) : 0;
        var x = a.x + vx * t, z = a.z + vz * t;
        return Math.sqrt((p.x - x) * (p.x - x) + (p.z - z) * (p.z - z));
    }

    // 乗っている区間のどこにいるか：k … いちばん近い駅間の、手前の駅（ride.sis の何番目）。off … 線路からの距離
    function rideProgress(pos, ride) {
        var rail = R(), idx = rail.transportIndex();
        var best = { k: 0, off: Infinity };
        for (var k = 0; k < ride.sis.length - 1; k++) {
            var ak = ride.line.stops[ride.sis[k]].key, bk = ride.line.stops[ride.sis[k + 1]].key;
            if (!idx[ak] || !idx[bk]) continue;
            var pts = [idx[ak]].concat(rail.trackPoints(ak, bk)).concat([idx[bk]]);
            for (var i = 1; i < pts.length; i++) {
                var dd = segDist(pos, pts[i - 1], pts[i]);
                if (dd < best.off) best = { k: k, off: dd };
            }
        }
        // まだ着いていない、停まる駅（勧めた種別の停車駅）
        var stops = ride.option ? ride.option.stops : ride.sis.slice(1).map(function (si) { return ride.line.stops[si]; });
        var ahead = ride.sis.slice(best.k + 1).map(function (si) { return ride.line.stops[si].key; });
        best.remaining = stops.filter(function (s) { return ahead.indexOf(s.key) >= 0; });
        return best;
    }

    // プレイヤーの向きから見た、行き先の向き（yaw：0 が南・90 が西。右回りに増える）
    function relativeDir(pos, target) {
        if (typeof pos.yaw !== 'number') return null;
        var dx = target.x - pos.x, dz = target.z - pos.z;
        if (Math.abs(dx) < 0.5 && Math.abs(dz) < 0.5) return null;
        var targetYaw = Math.atan2(-dx, dz) * 180 / Math.PI;
        var rel = ((targetYaw - pos.yaw) % 360 + 540) % 360 - 180;   // -180 〜 180。正なら右
        var a = Math.abs(rel), side = rel > 0 ? '右' : '左';
        var text = a < 22.5 ? 'まっすぐ' : a < 67.5 ? side + '前' : a < 112.5 ? side : a < 157.5 ? side + '後ろ' : '後ろ';
        return { deg: rel, text: text };
    }

    function startNav(i) {
        var r = rs.options[i];
        if (!r || !canNav()) return;
        rs.selected = i;
        nav = { route: r, steps: navSteps(r), step: 0, follow: true, rerouteAt: 0, notice: '', noticeUntil: 0, wakeLock: null };
        nav.track = navTrack(r, nav.steps);   // 通り過ぎた所を灰色にするための、ルートの道のり
        nav.passed = 0;
        if (!navEl) buildNav();
        navEl.hidden = false;
        document.body.classList.add('route-nav');
        // スマホの画面を消さない（できるブラウザだけ）
        try {
            if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { if (nav) nav.wakeLock = l; else l.release(); }, function () {});
        } catch (e) { /* 消えても、ナビは画面を戻すと続く */ }
        drawRoute(false);
        var d = window.dynmap;
        if (d && d.map && d.map.getZoom() < NAV_ZOOM) d.map.setZoom(NAV_ZOOM, { animate: false });
        navTick();
        nav.timer = setInterval(navTick, NAV_TICK_MS);
    }

    function stopNav(silent) {
        if (!nav) return;
        clearInterval(nav.timer);
        try { if (nav.wakeLock) nav.wakeLock.release(); } catch (e) { /* もう解けている */ }
        nav = null;
        if (navEl) navEl.hidden = true;
        document.body.classList.remove('route-nav');
        if (!silent && rs.active) {
            setSheet('mid');
            drawRoute(true);
        }
    }

    function buildNav() {
        navEl = document.createElement('div');
        navEl.id = 'route-nav';
        navEl.hidden = true;
        navEl.innerHTML =
            '<div class="rn-card" role="status" aria-live="polite"></div>' +
            '<div class="rn-bar">' +
                '<button type="button" class="rn-recenter" hidden>' + svg('nav') + '現在地に戻る</button>' +
                '<div class="rn-remain"></div>' +
                '<button type="button" class="rn-exit">終了</button>' +
            '</div>';
        document.body.appendChild(navEl);
        navEl.querySelector('.rn-exit').onclick = function (e) {
            e.stopPropagation();
            stopNav(false);
        };
        navEl.querySelector('.rn-recenter').onclick = function (e) {
            e.stopPropagation();
            if (!nav) return;
            nav.follow = true;
            navTick();
        };
        navEl.addEventListener('click', function (e) { e.stopPropagation(); });
    }

    function navTick() {
        if (!nav) return;
        var pos = currentEndpoint();
        if (pos) {
            // 先の案内の地点にもう着いていたら、そこまで進める（乗り過ごし・先回りも拾う）
            for (var j = nav.steps.length - 2; j >= nav.step; j--) {
                var an = stepAnchor(nav.steps[j]);
                if (an && dist(pos, an.p) <= an.r) { nav.step = j + 1; break; }
            }
            // 先の電車にもう乗っていたら（画面を裏にしていた間に乗った・歩く案内を飛ばした）、その乗る案内へ進める。
            // 今の案内が乗る区間で、その線路の上にいるときは進めない（同じ線路を走る路線を取り違えないように）
            var cur = nav.steps[nav.step];
            if (!(cur.type === 'ride' && rideProgress(pos, cur.ride).off <= ON_LINE)) {
                for (var q = nav.steps.length - 1; q > nav.step; q--) {
                    var later = nav.steps[q];
                    if (later.type !== 'ride') continue;
                    var lp = rideProgress(pos, later.ride), lb = stationPoint(later.ride.board.key);
                    if (lp.off <= ON_LINE && !(lb && dist(pos, lb) <= BOARD_NEAR)) { nav.step = q; break; }
                }
            }
            var st = nav.steps[nav.step];
            if (st.type === 'walk') {
                // いちばん近づいたときより OFF_ROUTE 以上遠ざかったら、反対へ歩いているとみなして探し直す
                var d0 = dist(pos, st.target);
                st.minDist = st.minDist == null ? d0 : Math.min(st.minDist, d0);
                if (d0 > st.minDist + OFF_ROUTE) reroute();
            } else if (st.type === 'ride') {
                var board = stationPoint(st.ride.board.key);
                var prog = rideProgress(pos, st.ride);
                if (prog.off > OFF_ROUTE && !(board && dist(pos, board) <= BOARD_NEAR)) reroute();
            }
            // 地図を合わせるのは、ふだんは webmap.js の滑らかな位置（inesaba:location）で。届いていないときだけここで
            if (nav.follow && Date.now() - (nav.lastFrameAt || 0) > 1500) followTo(pos);
            // 通り過ぎた所（案内が次へ進んだときも、ここで灰色を進める）。青い点と同じ滑らかな位置で
            updatePassed((window.inesabaShownLocation && window.inesabaShownLocation()) || pos);
        }
        renderNav(pos);
    }

    // webmap.js が青い点を動かすたび（毎フレーム）：地図をついていかせ、歩く案内の矢印を回す
    function navFrame(vis) {
        if (!nav) return;
        nav.lastFrameAt = Date.now();
        if (nav.follow) followTo(vis);
        updatePassed(vis);   // 灰色の端を、青い点についていかせる
        var st = nav.steps[nav.step];
        var arrow = navEl.querySelector('.rn-arrow');
        if (st.type === 'walk' && arrow) {
            var dir = relativeDir(vis, st.target);
            if (dir) arrow.style.transform = 'rotate(' + dir.deg.toFixed(1) + 'deg)';
        }
    }

    function reroute() {
        var now = Date.now();
        if (now - nav.rerouteAt < REROUTE_GAP_MS) return;
        nav.rerouteAt = now;
        var from = currentEndpoint();
        var r = from && R().data() ? findRoute(from, rs.to) : null;
        if (!r) return;
        nav.route = r;
        nav.steps = navSteps(r);
        nav.step = 0;
        nav.track = navTrack(r, nav.steps);   // 新しいルートは今の位置から始まるので、灰色は消える
        nav.passed = 0;
        nav.passedDrawn = false;
        nav.notice = 'ルートを探し直しました';
        nav.noticeUntil = now + 6000;
        drawRoute(false);
    }

    // 地図をプレイヤーに合わせる（上の案内と下の帯に隠れない、真ん中あたりへ）
    function followTo(pos) {
        var d = window.dynmap, map = d.map;
        var zoom = map.getZoom();
        var ll = toLatLng(pos);
        var size = map.getSize();
        var card = navEl.querySelector('.rn-card').getBoundingClientRect();
        var bar = navEl.querySelector('.rn-bar').getBoundingClientRect();
        var top = Math.min(card.bottom, size.y / 2), bottom = Math.max(bar.top, size.y / 2);
        var rail = document.getElementById('wm-rail');
        var left = rail && rail.offsetParent !== null && !isMobile() ? rail.getBoundingClientRect().right : 0;
        var shift = L.point((left - 0) / 2, (top - (size.y - bottom)) / 2);
        map.setView(map.unproject(map.project(ll, zoom).subtract(shift), zoom), zoom, { animate: false });
    }

    // 最後に歩く距離（降りてから目的地まで）
    function lastWalk(r) {
        if (r.walkOnly) return r.walk;
        var leg = r.legs[r.legs.length - 1];
        return leg.type === 'walk' ? leg.dist : 0;
    }

    function arrowSvg(deg) {
        return '<svg class="rn-arrow" viewBox="0 0 24 24" style="transform:rotate(' + Math.round(deg) + 'deg)" aria-hidden="true">' +
            '<path d="M12 2.5l7.5 18-7.5-4.2-7.5 4.2z" fill="currentColor"/></svg>';
    }

    function renderNav(pos) {
        var card = navEl.querySelector('.rn-card');
        var st = nav.steps[nav.step];
        // 見せる向き・距離は、地図の青い点と同じ滑らかな位置で（案内を進める判断は、届いた位置 pos で）
        var vis = pos ? (window.inesabaShownLocation && window.inesabaShownLocation()) || pos : null;
        var icon = '', title = '', sub = '';
        if (!pos) {
            icon = svg('nav');
            title = 'ゲームの中の現在地がわかりません';
            sub = 'ゲームに入って同じワールドにいると、続きから案内します';
        } else if (st.type === 'walk') {
            var dir = relativeDir(vis, st.target);
            icon = dir ? arrowSvg(dir.deg) : WALK_SVG;
            title = esc(st.name) + ' まで歩く';   // 目的地はプレイヤーが書いた場所の名前のことがある
            sub = esc((dir ? dir.text + ' · ' : '') + blocks(dist(vis, st.target)));
        } else if (st.type === 'ride') {
            var ride = st.ride;
            var board = stationPoint(ride.board.key);
            var prog = rideProgress(pos, ride);
            icon = chipHtml(ride);
            if (prog.k === 0 && board && dist(pos, board) <= BOARD_NEAR) {
                // 乗る駅にいる間：どの路線のどちら向きに乗るか
                title = esc(ride.line.name + ' ' + ride.direction) + 'に' + (st.transfer ? '乗り換え' : '乗る');
                sub = (ride.option ? R().serviceChips([ride.option.service]) : '') +
                    '<span>' + esc(ride.alight.name + ' で降りる（' + ride.count + ' 駅）') + '</span>';
            } else {
                var left = prog.remaining.length;
                title = esc(ride.alight.name) + ' で降りる';
                sub = esc(left <= 1 ? '次の駅で降ります' : 'あと ' + left + ' 駅 · 次は ' + prog.remaining[0].name);
            }
        } else {
            icon = svg('check');
            title = '到着しました';
            sub = esc(rs.to.label);
        }
        // 次の案内
        var next = nav.steps[nav.step + 1];
        var nextText = '';
        if (nav.notice && Date.now() < nav.noticeUntil) nextText = nav.notice;
        else if (pos && next && st.type !== 'arrive') {
            nextText = next.type === 'walk' ? '次：' + next.name + ' まで歩く'
                : next.type === 'ride' ? '次：' + next.ride.board.name + ' で ' + next.ride.line.name + 'に' + (next.transfer ? '乗り換え' : '乗る')
                : '次：到着';
        }
        card.innerHTML = '<div class="rn-main"><div class="rn-icon">' + icon + '</div>' +
            '<div class="rn-text"><div class="rn-title">' + title + '</div><div class="rn-sub">' + sub + '</div></div></div>' +
            (nextText ? '<div class="rn-next">' + esc(nextText) + '</div>' : '');
        card.classList.toggle('arrived', st.type === 'arrive');

        // 下の帯：目的地までの残り
        var stations = 0, finalWalk = 0;
        for (var i = nav.step; i < nav.steps.length; i++) {
            var s = nav.steps[i];
            if (s.type === 'ride') stations += i === nav.step && pos ? rideProgress(pos, s.ride).remaining.length : s.ride.count;
            if (s.type === 'walk' && s.final) finalWalk = i === nav.step && pos ? dist(pos, s.target) : lastWalk(nav.route);
        }
        var bits = [];
        if (stations) bits.push('あと ' + stations + ' 駅');
        if (finalWalk >= 1) bits.push((stations ? '降りて ' : 'あと ') + blocks(finalWalk));
        navEl.querySelector('.rn-remain').innerHTML = '<span class="rn-dest">' + esc(rs.to.label) + '</span>' +
            (st.type === 'arrive' ? '' : '<span class="rn-left">' + esc(bits.join(' · ')) + '</span>');
        navEl.querySelector('.rn-recenter').hidden = nav.follow || !pos;
    }

    // ---------------- 地図に引く ----------------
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

    // ルート 1 本を、通る順の区間に分ける（[{ pts（ゲームの座標）, kind: 'ride'|'walk', line }]）
    function routeParts(r) {
        if (r.walkOnly) return [{ kind: 'walk', pts: [r.from, r.to] }];
        var out = [];
        r.legs.forEach(function (leg) {
            if (leg.type === 'walk') {
                if (leg.from && leg.to && leg.dist >= 1) out.push({ kind: 'walk', pts: [leg.from, leg.to] });
            } else {
                var pts = ridePoints(leg);
                if (pts.length > 1) out.push({ kind: 'ride', pts: pts, line: leg.line });
            }
        });
        return out;
    }

    // ルート 1 本の線（[{ lls, kind, line }]）
    function routeShapes(r) {
        return routeParts(r).map(function (p) { return { kind: p.kind, lls: p.pts.map(toLatLng), line: p.line }; });
    }

    // 歩く区間：白いふちの付いた丸い点を並べる（Google マップと同じ）。
    // 以前の灰色の細かい点は、地図の地面の色に溶けてほとんど見えなかった
    function walkDots(group, lls, color, size) {
        var dash = '0 ' + (size + 6);   // 長さ 0 の線 + 丸い端 = 丸い点
        L.polyline(lls, { pane: 'inesabaRoute', color: '#ffffff', weight: size + 4, opacity: 1, dashArray: dash, lineCap: 'round', interactive: false }).addTo(group);
        L.polyline(lls, { pane: 'inesabaRoute', color: color, weight: size, opacity: 1, dashArray: dash, lineCap: 'round', interactive: false }).addTo(group);
    }

    // 乗る区間：白いふちの付いた太い線
    function rideLine(group, lls, color, width) {
        L.polyline(lls, { pane: 'inesabaRoute', color: '#ffffff', weight: width + 4, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group);
        L.polyline(lls, { pane: 'inesabaRoute', color: color, weight: width, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group);
    }

    var passedGroup = null;   // ナビの間：通り過ぎた所の灰色の線（drawRoute が作る）
    var routeMarks = [];      // 駅・目的地の丸（灰色の線より上に出し直す）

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
        passedGroup = null;
        routeMarks = [];
        var show = !!(rs.active && rs.from && rs.to && available() && dist(rs.from, rs.to) >= 1);
        var routes = !show ? [] : nav ? [nav.route] : rs.options;
        var selected = nav ? 0 : rs.selected;
        if (R()) R().setDim(show && routes.length > 0);
        if (window.inesabaRoads) window.inesabaRoads.setDim(show && routes.length > 0);   // 地図の道路も薄く（roads.js）
        if (!show) return;
        layer = L.layerGroup();
        var all = [toLatLng(rs.from), toLatLng(rs.to)];
        var rail = R();

        // ほかの候補：灰色（押すとそのルートを選ぶ）
        routes.forEach(function (r, i) {
            if (i === selected) return;
            routeShapes(r).forEach(function (s) {
                all = all.concat(s.lls);
                if (s.kind === 'walk') {
                    walkDots(layer, s.lls, '#9aa0a6', 6);
                    return;
                }
                L.polyline(s.lls, { pane: 'inesabaRoute', color: '#ffffff', weight: 9, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer);
                L.polyline(s.lls, { pane: 'inesabaRoute', color: '#9aa0a6', weight: 6, opacity: 1, lineCap: 'round', lineJoin: 'round' })
                    .on('click', function () { select(i); })
                    .addTo(layer);
            });
        });

        // 選んでいるルート：乗る区間は路線の色で太く、歩く区間は青い点
        var sel = routes[selected];
        if (sel) {
            routeShapes(sel).forEach(function (s) {
                all = all.concat(s.lls);
                if (s.kind === 'walk') walkDots(layer, s.lls, WALK_COLOR, 7);
                else rideLine(layer, s.lls, s.line.color, rail.lineWidth(s.line) + 3);
            });
            // ナビの間：通り過ぎた所を、上から灰色で塗る（drawPassed）
            if (nav) passedGroup = L.layerGroup().addTo(layer);
            if (!sel.walkOnly) {
                var idx = rail.transportIndex();
                sel.rides.forEach(function (leg) {
                    [leg.board, leg.alight].forEach(function (s) {
                        var st = idx[s.key];
                        if (st) routeMarks.push(L.circleMarker(toLatLng(st), { pane: 'inesabaRoute', radius: 5, color: '#202124', weight: 2, fillColor: '#ffffff', fillOpacity: 1, interactive: false }).addTo(layer));
                    });
                });
            }
        }
        // 出発地（白い丸）と目的地（赤い丸）
        if (!nav) routeMarks.push(L.circleMarker(toLatLng(rs.from), { pane: 'inesabaRoute', radius: 7, color: '#202124', weight: 3, fillColor: '#ffffff', fillOpacity: 1, interactive: false }).addTo(layer));
        routeMarks.push(L.circleMarker(toLatLng(rs.to), { pane: 'inesabaRoute', radius: 7, color: '#ffffff', weight: 2.5, fillColor: '#ea4335', fillOpacity: 1, interactive: false }).addTo(layer));
        layer.addTo(map);
        if (passedGroup) drawPassed();
        if (fit) fitTo(all);
    }

    // ---- ナビ：通り過ぎた所を灰色にする（Google マップと同じ）----
    // ルートを、通る順に並べた区間（点と、始まりからの道のり）にしておき、今の位置にいちばん近いルート上の点までを灰色にする。
    // 戻ることはない（一度灰色になった所は灰色のまま）。案内が次へ進んだら、その案内の区間の始まりまでは灰色にする
    var PASSED_COLOR = '#9aa0a6';
    var PASSED_LOOKAHEAD = 300;   // 今の灰色の端から、ルートの先をどこまで探すか（ブロック。折り返すルートで先へ飛ばないように）
    var PASSED_NEAR = 80;         // ルートからこれより離れているときは進めない（歩く区間は直線で引いているので広め）

    function navTrack(r, steps) {
        var parts = routeParts(r), total = 0, k = 0, stepStart = {};
        parts.forEach(function (p) {
            p.cum = [total];
            for (var i = 1; i < p.pts.length; i++) {
                var dx = p.pts[i].x - p.pts[i - 1].x, dz = p.pts[i].z - p.pts[i - 1].z;
                total += Math.sqrt(dx * dx + dz * dz);
                p.cum.push(total);
            }
            // 同じ種類（歩く・乗る）の案内に、順に当てる
            while (k < steps.length && steps[k].type !== p.kind) k++;
            if (k < steps.length) {
                if (stepStart[k] == null) stepStart[k] = p.cum[0];
                k++;
            }
        });
        stepStart[steps.length - 1] = total;   // 到着
        return { parts: parts, total: total, stepStart: stepStart };
    }

    // 青い点が動くたび（navFrame）と、案内を見直すたび（navTick）に呼ぶ
    function updatePassed(pos) {
        if (!nav || !nav.track || !pos) return;
        var tr = nav.track;
        var from = nav.passed || 0;
        var ss = tr.stepStart[nav.step];
        if (ss != null && ss > from) from = ss;
        var best = null;
        tr.parts.forEach(function (p) {
            for (var i = 1; i < p.pts.length; i++) {
                var c0 = p.cum[i - 1], c1 = p.cum[i];
                if (c1 < from || c0 > from + PASSED_LOOKAHEAD) continue;
                var a = p.pts[i - 1], b = p.pts[i];
                var vx = b.x - a.x, vz = b.z - a.z, len2 = vx * vx + vz * vz;
                var t = len2 ? Math.max(0, Math.min(1, ((pos.x - a.x) * vx + (pos.z - a.z) * vz) / len2)) : 0;
                var ex = pos.x - (a.x + vx * t), ez = pos.z - (a.z + vz * t);
                var d = Math.sqrt(ex * ex + ez * ez);
                if (!best || d < best.d) best = { d: d, s: c0 + (c1 - c0) * t };
            }
        });
        if (best && best.d <= PASSED_NEAR && best.s > from) from = best.s;
        if (nav.passedDrawn && from - (nav.passed || 0) < 0.5) return;   // ほとんど変わらないときは描き直さない
        nav.passed = from;
        drawPassed();
    }

    function drawPassed() {
        if (!passedGroup || !nav || !nav.track) return;
        passedGroup.clearLayers();
        nav.passedDrawn = true;
        var s = nav.passed || 0, rail = R();
        nav.track.parts.forEach(function (p) {
            if (p.cum[0] >= s) return;
            // この区間のうち、通り過ぎた所（始まりから s まで）。歩く区間の点は、始まりが同じなので下の青い点にぴったり重なる
            var pts = [p.pts[0]];
            for (var i = 1; i < p.pts.length; i++) {
                if (p.cum[i] <= s) { pts.push(p.pts[i]); continue; }
                var t = (s - p.cum[i - 1]) / (p.cum[i] - p.cum[i - 1]);
                var a = p.pts[i - 1], b = p.pts[i];
                pts.push({ x: a.x + (b.x - a.x) * t, y: b.y, z: a.z + (b.z - a.z) * t });
                break;
            }
            var lls = pts.map(toLatLng);
            if (p.kind === 'walk') walkDots(passedGroup, lls, PASSED_COLOR, 7);
            else rideLine(passedGroup, lls, PASSED_COLOR, rail.lineWidth(p.line) + 3);
        });
        routeMarks.forEach(function (m) { m.bringToFront(); });
    }

    // 地図のうち、経路のパネル（PC）・上の入力とシート（スマホ）に隠れていない部分（地図の左上からの px）
    function mapInsets() {
        var map = window.dynmap.map;
        var size = map.getSize();
        var r = { left: 0, top: 0, right: size.x, bottom: size.y };
        if (!panel || panel.hidden) return r;
        if (isMobile()) {
            r.top = panel.querySelector('.rp-head').getBoundingClientRect().bottom;
            // シートは高さを変えるときに動く（0.25 秒）ので、今の位置ではなく、止まる位置で測る
            r.bottom = panel.getBoundingClientRect().bottom - sheetVisible(rs.sheet);
        } else {
            r.left = panel.getBoundingClientRect().right;
        }
        if (r.right - r.left < 80 || r.bottom - r.top < 80) return { left: 0, top: 0, right: size.x, bottom: size.y };
        return r;
    }

    function fitTo(lls) {
        var map = window.dynmap.map;
        if (!lls.length) return;
        var size = map.getSize();
        var v = mapInsets();
        var pad = 40;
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
        d.map.on('zoomend', function () { if (rs.active) drawRoute(false); });
        document.addEventListener('inesaba:location', function (e) { if (nav) navFrame(e.detail); });
        // ナビの間に地図を手で動かしたら、ついていくのをやめる（「現在地に戻る」で戻す）
        d.map.on('dragstart', function () {
            if (!nav) return;
            nav.follow = false;
            navEl.querySelector('.rn-recenter').hidden = false;
        });
        // 画面を戻したら、もう一度「画面を消さない」を頼む（裏に回ると解けるため）
        document.addEventListener('visibilitychange', function () {
            if (!nav || document.hidden || !navigator.wakeLock) return;
            try { navigator.wakeLock.request('screen').then(function (l) { if (nav) nav.wakeLock = l; else l.release(); }, function () {}); } catch (e) { /* できないブラウザ */ }
        });
        $(d).bind('mapchanged', function () { if (rs.active) drawRoute(false); });
        // 経済ワールドでだけ「経路」を出す（列・タブは body の class が変わると描き直される）
        function syncWorld() {
            document.body.classList.toggle('route-available', available());
            if (!available()) close();
        }
        $(d).bind('worldchanged', syncWorld);
        syncWorld();
        // Esc：地図上で選択・場所を選ぶ画面なら一つ戻る。ほかは経路を閉じる（場所を選ぶ画面の入力の中の Esc は、入力が受け取る）
        document.addEventListener('keydown', function (e) {
            if (!rs.active || e.key !== 'Escape') return;
            var t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
            e.stopPropagation();
            if (mp) mapPickBack();
            else if (pk) pickBack();
            else close();
        }, true);
        // 地図上で選択：地図を動かしたら、ピンの指す場所を出し直す。PC は地図を押すと、そこへピンを動かす
        d.map.on('move', queueMapPick);
        $(d).bind('mapchanged', queueMapPick);
        d.map.on('click', function (e) {
            if (mp) d.map.panBy(e.containerPoint.subtract(pickPoint()));
        });
        window.addEventListener('resize', function () {
            if (!rs.active) return;
            setSheet(rs.sheet);
            layoutMapPick();
            queueMapPick();
        });
    })(0);
})();
