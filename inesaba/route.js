/*
 * いねさばマップ：経路（電車の乗り換え案内）。Google マップの経路の画面と同じ形の、別の画面
 *
 * 開き方：左の縦の列・スマホの下のタブの「経路」（webmap.js）、場所の詳細の「経路」（その場所が目的地に入る）
 *   PC    … 検索・詳細のパネルの代わりに、経路のパネルを出す（上に出発地・目的地の入力。下にルートの候補）
 *   スマホ … 上に入力、地図の下にルートの候補のシート。候補を押すと、詳細（乗る路線・乗り換え・歩く距離）
 *   閉じると、開く前の画面（場所の詳細など）に戻る
 * 地図には、選んでいるルートを路線の色で太く、ほかの候補を灰色で引く（灰色を押すとそのルートを選ぶ）。ほかの路線は薄くする。
 * 歩く部分はブロック数だけ（時間は出さない）。電車より歩いた方が近いときは、歩くだけのルートを候補の先頭に出す。
 * 手段は電車だけ（道路のデータがないので、徒歩・車は出さない）。
 *
 * ナビ：出発地が「現在地」のときは、ルートに「開始」が出る。上に今やること（歩く向きと残りのブロック数／乗る路線・
 * あと何駅・次の駅）、下に目的地までの残りと「終了」。ゲームの中の位置（webmap.js がナビの間は 1 秒おきに聞く）で、駅や目的地に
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
    var SUGGEST_LIMIT = 8;      // 入力の候補をいくつ出すか

    var GL = {
        route: '<path d="M12 2.8l9.2 9.2-9.2 9.2L2.8 12z"/><path d="M9 15v-2.8A1.7 1.7 0 0 1 10.7 10.5H15"/><path d="M13 8.3l2.2 2.2-2.2 2.2"/>',
        train: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14"/><path d="M8.5 13.5h.01M15.5 13.5h.01"/><path d="M8 21l2-4M16 21l-2-4"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        back: '<path d="M20 12H5M11 5l-7 7 7 7"/>',
        swap: '<path d="M8 4v15M4.5 7.5L8 4l3.5 3.5"/><path d="M16 20V5M12.5 16.5L16 20l3.5-3.5"/>',
        nav: '<path d="M12 3l7 17-7-4-7 4z"/>',
        check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>'
    };
    var WALK_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="13" cy="4" r="2"/><path d="M10.2 8.6l-2.7 1.6-1 4 1.8.5.8-3.1 1.4-.8-1.4 6.2-2.4 4.1 1.7 1 2.6-4.5.7-2.9 2 2v5.2h2v-6l-2.3-2.4.6-2.7.8 1.4c.5.9 1.4 1.4 2.5 1.4H18v-2h-1.5c-.4 0-.7-.2-.9-.5l-1.6-2.8c-.5-.8-1.3-1.2-2.2-1.2-.6 0-1.1.2-1.6.5z"/></svg>';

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
        sheetFull: false      // スマホのシートを上まで広げているか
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
            '</div>';
        document.body.appendChild(panel);

        panel.querySelector('.rp-back').onclick = function (e) { e.stopPropagation(); close(); };
        panel.querySelector('.rp-close').onclick = function (e) { e.stopPropagation(); close(); };
        panel.querySelector('.rp-swap').onclick = function (e) {
            e.stopPropagation();
            var t = rs.from; rs.from = rs.to; rs.to = t;
            rs.view = 'list';
            update(true);
        };
        panel.querySelector('.rp-handle').onclick = function (e) {
            e.stopPropagation();
            setSheetFull(!rs.sheetFull);
        };
        panel.querySelectorAll('.rp-input').forEach(function (input) { bindInput(input); });
        // パネルの中のクリック・キーを、地図や検索（「外を押したら閉じる」・キー操作）に渡さない
        panel.addEventListener('click', function (e) { e.stopPropagation(); });
        panel.addEventListener('keydown', function (e) { e.stopPropagation(); });
    }

    function pointHtml(end) {
        var label = end === 'from' ? '出発地' : '目的地';
        return '<div class="rp-point">' +
            '<span class="rp-dot ' + end + '" aria-hidden="true"></span>' +
            '<div class="rp-input-wrap">' +
                '<input type="text" class="rp-input" data-end="' + end + '" autocomplete="off" enterkeyhint="search"' +
                ' placeholder="' + label + 'を選択（駅・場所）" aria-label="' + label + '">' +
                '<div class="rp-suggest" role="listbox" hidden></div>' +
            '</div></div>';
    }

    function setSheetFull(on) {
        rs.sheetFull = !!on;
        if (panel) panel.classList.toggle('sheet-full', rs.sheetFull);
        syncMapInsets();
    }

    // 入力・切りかえ・候補・地図をまとめて描き直す
    function update(fit) {
        if (!panel) return;
        computeOptions();
        panel.querySelectorAll('.rp-input').forEach(function (input) {
            var ep = rs[input.getAttribute('data-end')];
            if (document.activeElement !== input) input.value = ep ? ep.label : '';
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

    // 駅・出発地・目的地の行
    function nodeHtml(kind, name, key, label, badges, color) {
        var nameHtml = key ? '<button type="button" class="route-node-name" data-station="' + esc(key) + '" title="地図でこの駅を見る">' + esc(name) + '</button>'
            : '<span class="route-node-name">' + esc(name) + '</span>';
        return '<li class="route-node route-node-' + kind + '"' + (color ? ' style="--rail-color:' + color + '"' : '') + '>' +
            '<span class="route-rail" aria-hidden="true"></span>' + nameHtml +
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
            setSheetFull(false);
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
        if (isMobile()) setSheetFull(true);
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

    // ---- 出発地・目的地の入力と候補 ----
    function suggestions(q, exclude) {
        var rail = R();
        var nq = rail.norm(q);
        var out = [], seen = {};
        var cur = currentEndpoint();
        if (cur && (!nq || rail.norm('現在地').indexOf(nq) === 0)) out.push($.extend({ sub: 'ゲームの中のあなたの位置' }, cur));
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
                if (typeof m.x !== 'number' || (exclude && m === exclude.obj)) return;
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

    function bindInput(input) {
        var box = input.parentNode.querySelector('.rp-suggest');
        var end = input.getAttribute('data-end');
        var items = [];
        function show() {
            var ep = rs[end];
            var q = ep && input.value === ep.label ? '' : input.value;   // 選んだままなら、候補は全部から
            items = suggestions(q, rs[end === 'from' ? 'to' : 'from']);
            box.innerHTML = items.length ? items.map(function (s, i) {
                return '<button type="button" class="rp-suggest-item" data-i="' + i + '" role="option">' +
                    '<span class="rp-suggest-name">' + esc(s.label) + '</span>' +
                    '<span class="rp-suggest-sub">' + esc(s.sub) + '</span></button>';
            }).join('') : '<div class="rp-suggest-empty">見つかりませんでした</div>';
            box.hidden = false;
        }
        function hide() { box.hidden = true; }
        function choose(s) {
            if (!s) return;
            rs[end] = s;
            rs.view = 'list';
            hide();
            input.blur();
            update(true);
            // もう一方がまだなら、そちらを入力
            var other = end === 'from' ? 'to' : 'from';
            if (!rs[other]) {
                var oi = panel.querySelector('.rp-input[data-end="' + other + '"]');
                if (oi) oi.focus();
            }
        }
        input.addEventListener('focus', function () {
            document.body.classList.add('route-typing');
            input.select();
            show();
        });
        input.addEventListener('input', show);
        input.addEventListener('blur', function () {
            setTimeout(function () {
                hide();
                document.body.classList.remove('route-typing');
                var ep = rs[end];
                if (document.activeElement !== input) input.value = ep ? ep.label : '';
            }, 150);
        });
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault();
                choose(items[0]);
            } else if (e.key === 'Escape') {
                hide();
                input.blur();
            }
        });
        // 押した瞬間に選ぶ（blur で候補が消える前に）
        box.addEventListener('mousedown', function (e) {
            var b = e.target.closest('.rp-suggest-item');
            if (!b) return;
            e.preventDefault();
            choose(items[parseInt(b.getAttribute('data-i'), 10)]);
        });
    }

    // ---------------- 開く・閉じる ----------------
    function available() { return !!(R() && R().inRailWorld()); }

    function open(to, from) {
        if (!available()) return;
        if (!panel) buildPanel();
        rs.active = true;
        rs.to = to || null;
        rs.from = from || currentEndpoint();
        if (rs.from && rs.to && dist(rs.from, rs.to) < 2) rs.from = null;
        rs.view = 'list';
        rs.openedFrom = document.body.classList.contains('detail-active') && S().selectedItem ? S().selectedItem() : null;
        panel.hidden = false;
        document.body.classList.add('route-active');
        setSheetFull(false);
        update(true);
        // まだ選んでいない方を入力（Google マップと同じく、目的地から）
        var first = !rs.to ? 'to' : !rs.from ? 'from' : null;
        if (first) {
            var input = panel.querySelector('.rp-input[data-end="' + first + '"]');
            if (input) setTimeout(function () { input.focus(); }, 50);
        }
    }

    function close() {
        if (!rs.active) return;
        stopNav(true);
        rs.active = false;
        rs.options = [];
        if (panel) panel.hidden = true;
        document.body.classList.remove('route-active', 'route-typing');
        restoreMapInsets();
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
        return { id: 'route', label: '経路', svg: GL.route };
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
        if (!navEl) buildNav();
        navEl.hidden = false;
        document.body.classList.add('route-nav');
        restoreMapInsets();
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
            setSheetFull(false);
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
        }
        renderNav(pos);
    }

    // webmap.js が青い点を動かすたび（毎フレーム）：地図をついていかせ、歩く案内の矢印を回す
    function navFrame(vis) {
        if (!nav) return;
        nav.lastFrameAt = Date.now();
        if (nav.follow) followTo(vis);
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

    // ルート 1 本の線（[{ lls, kind: 'ride'|'walk', line }]）
    function routeShapes(r) {
        if (r.walkOnly) return [{ kind: 'walk', lls: [toLatLng(r.from), toLatLng(r.to)] }];
        var out = [];
        r.legs.forEach(function (leg) {
            if (leg.type === 'walk') {
                if (leg.from && leg.to && leg.dist >= 1) out.push({ kind: 'walk', lls: [toLatLng(leg.from), toLatLng(leg.to)] });
            } else {
                var lls = ridePoints(leg).map(toLatLng);
                if (lls.length > 1) out.push({ kind: 'ride', lls: lls, line: leg.line });
            }
        });
        return out;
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
        var show = !!(rs.active && rs.from && rs.to && available() && dist(rs.from, rs.to) >= 1);
        var routes = !show ? [] : nav ? [nav.route] : rs.options;
        var selected = nav ? 0 : rs.selected;
        if (R()) R().setDim(show && routes.length > 0);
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
                    L.polyline(s.lls, { pane: 'inesabaRoute', color: '#9aa0a6', weight: 4, opacity: 0.9, dashArray: '1 8', lineCap: 'round', interactive: false }).addTo(layer);
                    return;
                }
                L.polyline(s.lls, { pane: 'inesabaRoute', color: '#ffffff', weight: 9, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer);
                L.polyline(s.lls, { pane: 'inesabaRoute', color: '#9aa0a6', weight: 6, opacity: 1, lineCap: 'round', lineJoin: 'round' })
                    .on('click', function () { select(i); })
                    .addTo(layer);
            });
        });

        // 選んでいるルート：乗る区間は路線の色で太く、歩く区間は点線
        var sel = routes[selected];
        if (sel) {
            routeShapes(sel).forEach(function (s) {
                all = all.concat(s.lls);
                if (s.kind === 'walk') {
                    L.polyline(s.lls, { pane: 'inesabaRoute', color: '#5f6368', weight: 4, opacity: 1, dashArray: '1 8', lineCap: 'round', interactive: false }).addTo(layer);
                    return;
                }
                var w = rail.lineWidth(s.line) + 3;
                L.polyline(s.lls, { pane: 'inesabaRoute', color: '#ffffff', weight: w + 4, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer);
                L.polyline(s.lls, { pane: 'inesabaRoute', color: s.line.color, weight: w, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer);
            });
            if (!sel.walkOnly) {
                var idx = rail.transportIndex();
                sel.rides.forEach(function (leg) {
                    [leg.board, leg.alight].forEach(function (s) {
                        var st = idx[s.key];
                        if (st) L.circleMarker(toLatLng(st), { pane: 'inesabaRoute', radius: 5, color: '#202124', weight: 2, fillColor: '#ffffff', fillOpacity: 1, interactive: false }).addTo(layer);
                    });
                });
            }
        }
        // 出発地（白い丸）と目的地（赤い丸）
        if (!nav) L.circleMarker(toLatLng(rs.from), { pane: 'inesabaRoute', radius: 7, color: '#202124', weight: 3, fillColor: '#ffffff', fillOpacity: 1, interactive: false }).addTo(layer);
        L.circleMarker(toLatLng(rs.to), { pane: 'inesabaRoute', radius: 7, color: '#ffffff', weight: 2.5, fillColor: '#ea4335', fillOpacity: 1, interactive: false }).addTo(layer);
        layer.addTo(map);
        if (fit) fitTo(all);
    }

    // 地図のうち、経路のパネル（PC）・上の入力とシート（スマホ）に隠れていない部分（地図の左上からの px）
    function mapInsets() {
        var map = window.dynmap.map;
        var size = map.getSize();
        var r = { left: 0, top: 0, right: size.x, bottom: size.y };
        if (!panel || panel.hidden) return r;
        if (isMobile()) {
            r.top = panel.querySelector('.rp-head').getBoundingClientRect().bottom;
            r.bottom = panel.querySelector('.rp-body').getBoundingClientRect().top;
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

    // スマホ：右下のボタン（現在地など）をシートの上に出す（詳細のシートと同じ --sheet-visible を使う）
    var savedSheetVisible = null;
    function syncMapInsets() {
        if (!panel || panel.hidden || !isMobile()) return;
        var root = document.documentElement;
        if (savedSheetVisible === null) savedSheetVisible = root.style.getPropertyValue('--sheet-visible');
        // シートの高さが決まってから測る
        requestAnimationFrame(function () {
            var body = panel.querySelector('.rp-body');
            if (body && !rs.sheetFull) root.style.setProperty('--sheet-visible', Math.round(window.innerHeight - body.getBoundingClientRect().top) + 'px');
        });
    }

    function restoreMapInsets() {
        if (savedSheetVisible === null) return;
        var root = document.documentElement;
        if (savedSheetVisible) root.style.setProperty('--sheet-visible', savedSheetVisible);
        else root.style.removeProperty('--sheet-visible');
        savedSheetVisible = null;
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
        // Esc で閉じる（入力の中の Esc は、候補を閉じるだけ）
        document.addEventListener('keydown', function (e) {
            if (!rs.active || e.key !== 'Escape') return;
            var t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
            e.stopPropagation();
            close();
        }, true);
        window.addEventListener('resize', function () { if (rs.active) syncMapInsets(); });
    })(0);
})();
