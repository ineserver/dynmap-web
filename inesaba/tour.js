/*
 * いねさばマップ：使い方の案内（新しくなったところを、画面の部品を照らして 1 つずつ紹介する）
 *
 * 初めて開いたときに 1 回だけ、自動で出す（見た版をブラウザに覚える。localStorage の inesaba.tour）。
 * 共有の URL（場所・座標つき）で開いたときと、ナビの間は出さない。次に普通に開いたときに出す。
 * もう一度見るとき … PC は左の列の「使い方」、スマホは検索窓を押した画面のいちばん下の「使い方」。?tour=1 でも始まる。
 *
 * 手順ごとに版（v）を付けている。あとで手順を足すときは TOUR_VERSION を 1 つ上げて、足した手順の v をその数にする。
 * 前の版を見た人には、足した手順だけが自動で出る（「使い方」から開いたときは全部）。
 *
 * 照らす部品は、手順ごとに「候補の並び」で書く。見えている最初の 1 つを照らす（PC の左の列とスマホの下のタブなど）。
 * 部品が hidden の手順は飛ばす（経路は経済ワールドだけ、など）。ゲームと連携している人には「ゲームと連携」を出さない。
 * 案内の間は画面全体を暗い幕でおおうので、照らしている部品も押せない（押すのは案内のカードのボタンだけ）。
 *
 * custom-search.js が読み込む。custom-search.js の窓口（window.inesabaSearch）と webmap.js の窓口（window.inesabaWebmap）を使う。
 *   window.inesabaTour.start()  … 案内を始める（webmap.js の左の列・custom-search.js の検索の画面の「使い方」）
 *   window.inesabaTour.active() … 案内を出しているか
 */
(function () {
    'use strict';

    // 二重に読み込まれても、動くのは 1 回だけ
    if (window.inesabaTourLoaded) return;
    window.inesabaTourLoaded = true;

    var TOUR_VERSION = 1;
    var STORAGE_KEY = 'inesaba.tour';
    var LOGO_URL = 'https://img.1necat.net/%E6%96%B0%E3%83%AD%E3%82%B4.png';
    var HOLE_PAD = 6;       // 照らす穴を部品より広げる幅（px）
    var CARD_GAP = 14;      // 穴とカードのすき間（px）
    var EDGE = 12;          // カードと画面の端のすき間（px）
    var AUTO_TRY_MS = 2000; // 自動で出すとき、ほかの画面を開いている間は待って、この間隔で見直す
    var AUTO_GIVE_UP_MS = 60000;

    var S = null;   // custom-search.js の窓口
    var W = null;   // webmap.js の窓口

    function esc(s) { return S.escapeHtml(s); }
    function svg(paths) {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"' +
            ' stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
    }
    // 長押し（指で触る端末）か、右クリック（マウス）か
    function isTouch() {
        return !!(window.matchMedia && window.matchMedia('(hover: none), (pointer: coarse)').matches);
    }
    function linked() { return !!(W && W.linked && W.linked()); }

    // ---------------- 手順 ----------------
    // targets … 照らす部品。1 つの穴ごとに、候補のセレクタの並び（見えている最初の 1 つを照らす）
    // side    … カードを置く向きの順（穴の下・上・右・左。入らなければ次）
    // need    … 'any'（どれか 1 つ見えていれば出す。初めの値）／ 'none'（見えなくても出す。カードを真ん中に）
    var STEPS = [
        {
            id: 'search', v: 1,
            title: '検索とカテゴリ',
            text: 'よみ（ひらがな）でも探せます。カテゴリを押すと、その種類の場所が一覧で出ます。',
            targets: [['#custom-sidebar .search-container'], ['#category-chips']]
        },
        {
            id: 'detail', v: 1,
            title: '場所の詳細',
            text: 'ピンを押すと開きます。住所・最寄り駅・付近のスポットを見たり、経路を調べたり保存したりできます。',
            // 名前とボタンの列（スマホは、カードがシートの名前に重ならないよう、名前から照らす）
            targets: [['#detail-panel.active .detail-header'], ['#detail-panel.active .detail-buttons']],
            side: ['right', 'top', 'bottom'],
            need: 'none',
            enter: openSample,
            leave: closeSample
        },
        {
            id: 'route', v: 1,
            title: '経路',
            text: '電車の乗り換えを調べられます。出発地を「現在地」にすると、ナビも使えます。',
            targets: [['#wm-tabbar .wm-tab[data-id="route"]', '#wm-rail .wm-rail-item[data-id="route"]']],
            side: ['right', 'top', 'bottom']
        },
        {
            id: 'layers', v: 1,
            title: '地図の種類・路線・道路',
            text: '平面・俯瞰・資源ワールドの切り替えと、路線・道路の表示はここから。',
            targets: [['#unified-control-btn', '#map-toggle']],
            side: ['right', 'bottom', 'top']   // PC は左下のタイルの右、スマホは右上のボタンの下
        },
        {
            id: 'press', v: 1,
            title: function () { return isTouch() ? '長押しのメニュー' : '右クリックのメニュー'; },
            text: function () {
                return (isTouch() ? '地図を長押し' : '地図を右クリック') + 'すると、距離を測る・ピンを刺す・共有・場所の追加ができます。';
            },
            targets: [],
            pulse: true,
            side: ['bottom', 'top'],
            need: 'none'
        },
        {
            id: 'players', v: 1,
            title: 'プレイヤー',
            text: 'いまゲームに入っている人の一覧です。地図には顔のピンで出ます。',
            targets: [['#wm-tabbar .wm-tab[data-id="players"]', '#wm-rail .wm-rail-item[data-id="players"]']],
            side: ['right', 'top', 'bottom']
        },
        {
            id: 'status', v: 1,
            // 天気（ネザー・エンドでは出ない）と現在地のボタン
            title: function (shown) { return shown[0] ? '天気・時刻と現在地' : '現在地'; },
            text: function (shown) {
                return (shown[0] ? 'ゲームの天気・時刻・人数がわかります。' : '') +
                    '現在地のボタンを押すと、自分の位置に青い点が出ます。';
            },
            targets: [['#world-info'], ['#wm-locate']]
        },
        {
            id: 'link', v: 1,
            title: 'ゲームと連携',
            html: 'ゲームで <b>/webmap</b> と打ち、出たコードを入れると、保存・現在地・リアクション・場所の追加が使えます。',
            targets: [['#wm-account']],
            skip: linked,
            linkButton: true
        }
    ];

    // ---------------- 部品の位置 ----------------
    function visibleRect(el) {
        if (!el || el.hidden || el.closest('[hidden]')) return null;
        var r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return null;
        var cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null;
        // 画面からはみ出している分は切る（横に動かせるカテゴリのチップなど）
        var vw = window.innerWidth, vh = window.innerHeight;
        var left = Math.max(0, r.left), top = Math.max(0, r.top);
        var right = Math.min(vw, r.right), bottom = Math.min(vh, r.bottom);
        if (right - left < 2 || bottom - top < 2) return null;
        return { left: left, top: top, right: right, bottom: bottom, el: el };
    }

    // 候補の並びから、見えている最初の 1 つ
    function findTarget(selectors) {
        for (var i = 0; i < selectors.length; i++) {
            var r = visibleRect(document.querySelector(selectors[i]));
            if (r) return r;
        }
        return null;
    }

    // 穴の角の丸み：部品の角に合わせる（丸いボタンは丸く）
    function holeRadius(r) {
        var w = r.right - r.left, h = r.bottom - r.top;
        var br = getComputedStyle(r.el).borderTopLeftRadius || '';
        var max = Math.min(w, h) / 2 + HOLE_PAD;
        if (br.indexOf('%') >= 0) return parseFloat(br) >= 50 ? max : Math.min(max, 12 + HOLE_PAD);
        var px = parseFloat(br);
        if (!px) return 10;
        return Math.min(max, px + HOLE_PAD);
    }

    function stepShown(step) {
        return (step.targets || []).map(findTarget);
    }

    // 出せる手順か。部品があって hidden でなければ出す（経路は経済ワールドの外、天気はネザー・エンドで hidden になる）。
    // CSS で一時的に隠れている（詳細を閉じた直後のスマホの下のタブなど）かどうかでは決めない。
    // 出したときに見えていなければ、穴なしでカードを真ん中に出す
    function exists(sel) {
        var el = document.querySelector(sel);
        return !!(el && !el.closest('[hidden]'));
    }

    function stepAvailable(step) {
        if (step.skip && step.skip()) return false;
        if (step.need === 'none') return true;
        return (step.targets || []).some(function (group) { return group.some(exists); });
    }

    // ---------------- 手順 2：例として駅を 1 つ開く ----------------
    var sample = null;   // 開いている間だけ { view: 開く前の地図の位置 }

    // 地図の真ん中にいちばん近い駅（なければ、いちばん近い Web マップの場所）
    function pickSample() {
        var d = window.dynmap;
        var sets = window.dynmapmarkersets || {};
        if (!d || !d.map || !d.world) return null;
        var c = d.getProjection().fromLatLngToLocation(d.map.getCenter(), 64);
        var best = null, bestStation = null;
        Object.keys(sets).forEach(function (key) {
            if (key.indexOf('wm_') !== 0) return;
            var ms = sets[key].markers || {};
            Object.keys(ms).forEach(function (id) {
                var m = ms[id];
                var p = m.place;
                if (!p || (p.world && p.world !== d.world.name)) return;
                var dist = Math.hypot(m.x - c.x, m.z - c.z);
                var cand = { dist: dist, item: { obj: m, id: id, type: 'marker', label: m.label || p.name, desc: '', setName: sets[key].label || key, setKey: key, setId: key } };
                if (!best || dist < best.dist) best = cand;
                if (p.sub === 'station' && (!bestStation || dist < bestStation.dist)) bestStation = cand;
            });
        });
        var hit = bestStation || best;
        return hit ? hit.item : null;
    }

    function openSample() {
        var item = pickSample();
        if (!item) return;
        var d = window.dynmap;
        sample = { view: { center: d.map.getCenter(), zoom: d.map.getZoom() } };
        S.showDetailPanel(item);
        S.navigateToMarker(item);
    }

    function closeSample() {
        if (!sample) return;
        var view = sample.view;
        sample = null;
        S.clearSearchAndCloseDetail();
        var map = window.dynmap.map;
        // 駅へ寄せる拡大の途中（すぐ「次へ」を押したとき）は、Leaflet が新しい setView を捨てるので、拡大が終わってから戻す
        if (map._animatingZoom) {
            map.once('zoomend', function () {
                if (!sample) map.setView(view.center, view.zoom);   // その間に手順 2 へ戻っていたら、戻さない
            });
            return;
        }
        map.stop();
        map.setView(view.center, view.zoom);
    }

    // ---------------- 画面 ----------------
    var tour = null;   // 出している間だけ { steps, index, welcome, auto, root, card, ... }

    function build() {
        var root = document.createElement('div');
        root.id = 'wm-tour';
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-label', '使い方');
        root.innerHTML =
            '<svg class="wm-tour-shade" aria-hidden="true">' +
            '<defs><mask id="wm-tour-mask"><rect width="100%" height="100%" fill="#fff"/><g class="wm-tour-holes"></g></mask></defs>' +
            '<rect class="wm-tour-dim" width="100%" height="100%" mask="url(#wm-tour-mask)"/>' +
            '<g class="wm-tour-rings"></g></svg>' +
            '<div class="wm-tour-pulse" hidden></div>' +
            '<div class="wm-tour-card"></div>';
        document.body.appendChild(root);
        root.addEventListener('click', onClick);
        // 幕の上の操作は、下の地図に届けない（ホイール・指でなぞる）
        ['wheel', 'touchmove', 'contextmenu'].forEach(function (type) {
            root.addEventListener(type, function (e) { e.preventDefault(); e.stopPropagation(); }, { passive: false });
        });
        return root;
    }

    function dotsHtml() {
        if (tour.steps.length < 2) return '<div class="wm-tour-dots"></div>';
        return '<div class="wm-tour-dots" aria-label="' + (tour.index + 1) + ' / ' + tour.steps.length + '">' +
            tour.steps.map(function (s, i) { return '<span' + (i === tour.index ? ' class="on"' : '') + '></span>'; }).join('') +
            '</div>';
    }

    var CLOSE_ICON = '<path d="M6 6l12 12M18 6L6 18"/>';

    function renderCard() {
        var card = tour.card;
        // 中身を変えたときは、元の位置からすべらせずに置く（no-anim。layout() が置いたあとで外す）
        if (tour.welcome) {
            card.className = 'wm-tour-card welcome no-anim';
            card.innerHTML =
                '<img class="wm-tour-logo" src="' + LOGO_URL + '" alt="">' +
                '<h2 class="wm-tour-title">' + (tour.since ? 'Web マップに新しい機能が増えました' : 'Web マップが新しくなりました') + '</h2>' +
                '<p class="wm-tour-text">変わったところを順に紹介します。</p>' +
                '<div class="wm-tour-foot">' +
                '<button type="button" class="wm-btn" data-act="later">あとで</button>' +
                '<button type="button" class="wm-btn primary" data-act="next">見る</button></div>';
            focusPrimary();
            return;
        }
        var step = tour.steps[tour.index];
        var shown = stepShown(step);
        var last = tour.index === tour.steps.length - 1;
        var title = typeof step.title === 'function' ? step.title(shown) : step.title;
        var body = step.html || esc(typeof step.text === 'function' ? step.text(shown) : step.text);
        card.className = 'wm-tour-card no-anim';
        card.innerHTML =
            '<div class="wm-tour-head">' + dotsHtml() +
            '<button type="button" class="wm-tour-x" data-act="close" title="案内を閉じる" aria-label="案内を閉じる">' + svg(CLOSE_ICON) + '</button></div>' +
            '<h2 class="wm-tour-title">' + esc(title) + '</h2>' +
            '<p class="wm-tour-text">' + body + '</p>' +
            '<div class="wm-tour-foot">' +
            (tour.index > 0 ? '<button type="button" class="wm-tour-back" data-act="back">戻る</button>' : '') +
            (step.linkButton && last
                ? '<button type="button" class="wm-btn" data-act="close">終わる</button>' +
                  '<button type="button" class="wm-btn primary" data-act="link">連携する</button>'
                : '<button type="button" class="wm-btn primary" data-act="next">' + (last ? '終わる' : '次へ') + '</button>') +
            '</div>';
        focusPrimary();
    }

    function focusPrimary() {
        var b = tour.card.querySelector('.wm-btn.primary');
        if (b) b.focus({ preventScroll: true });
    }

    // 穴・カードの位置を、部品の今の位置に合わせる（部品が動いている間は毎コマ。詳細のシートが出てくるときなど）
    function layout() {
        if (!tour) return;
        var vw = window.innerWidth, vh = window.innerHeight;
        var holes = [];
        var pulse = null;
        if (!tour.welcome) {
            var step = tour.steps[tour.index];
            stepShown(step).forEach(function (r) {
                if (!r) return;
                holes.push({
                    x: r.left - HOLE_PAD, y: r.top - HOLE_PAD,
                    w: r.right - r.left + HOLE_PAD * 2, h: r.bottom - r.top + HOLE_PAD * 2,
                    r: holeRadius(r)
                });
            });
            holes = mergeHoles(holes);
            if (step.pulse) {
                var m = S.visibleMapRect ? S.visibleMapRect() : null;
                pulse = m ? { x: (m.left + m.right) / 2, y: (m.top + m.bottom) / 2 }
                    : { x: vw / 2, y: vh / 2 };
            }
        }
        var card = tour.card;
        var cw = card.offsetWidth, ch = card.offsetHeight;
        var sig = vw + 'x' + vh + '|' + cw + 'x' + ch + '|' + JSON.stringify(holes) + '|' + (pulse ? pulse.x + ',' + pulse.y : '');
        if (sig === tour.sig) return;
        tour.sig = sig;

        tour.holesEl.innerHTML = holes.map(function (h) {
            return '<rect x="' + h.x + '" y="' + h.y + '" width="' + h.w + '" height="' + h.h + '" rx="' + h.r + '" fill="#000"/>';
        }).join('');
        tour.ringsEl.innerHTML = holes.map(function (h) {
            return '<rect class="wm-tour-ring" x="' + h.x + '" y="' + h.y + '" width="' + h.w + '" height="' + h.h + '" rx="' + h.r + '"/>';
        }).join('');
        tour.pulseEl.hidden = !pulse;
        if (pulse) {
            tour.pulseEl.style.left = pulse.x + 'px';
            tour.pulseEl.style.top = pulse.y + 'px';
        }

        // カードを置く場所
        var box = null;   // 穴（と、長押しの印）をまとめた四角
        holes.forEach(function (h) {
            box = box ? {
                left: Math.min(box.left, h.x), top: Math.min(box.top, h.y),
                right: Math.max(box.right, h.x + h.w), bottom: Math.max(box.bottom, h.y + h.h)
            } : { left: h.x, top: h.y, right: h.x + h.w, bottom: h.y + h.h };
        });
        if (pulse) box = { left: pulse.x - 24, top: pulse.y - 24, right: pulse.x + 24, bottom: pulse.y + 24 };
        var pos = placeCard(box, cw, ch, vw, vh);
        card.style.left = Math.round(pos.left) + 'px';
        card.style.top = Math.round(pos.top) + 'px';
        if (card.classList.contains('no-anim')) {
            void card.offsetWidth;            // 置いてから、次からは動きをつける
            card.classList.remove('no-anim');
        }
    }

    function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

    // 重なる穴（となり合う部品を広げた分で重なったもの）は、1 つの四角にまとめる
    function mergeHoles(holes) {
        for (var i = 0; i < holes.length; i++) {
            for (var j = i + 1; j < holes.length; j++) {
                var a = holes[i], b = holes[j];
                if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) {
                    var x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
                    holes[i] = {
                        x: x, y: y,
                        w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y,
                        r: Math.min(a.r, b.r)
                    };
                    holes.splice(j, 1);
                    return mergeHoles(holes);
                }
            }
        }
        return holes;
    }

    function placeCard(box, cw, ch, vw, vh) {
        if (!box) return { left: (vw - cw) / 2, top: (vh - ch) / 2 };
        var step = tour.steps[tour.index];
        var order = (step && step.side) || ['bottom', 'top', 'right', 'left'];
        var cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2;
        var xCenter = clamp(cx - cw / 2, EDGE, vw - cw - EDGE);
        var yCenter = clamp(cy - ch / 2, EDGE, vh - ch - EDGE);
        for (var i = 0; i < order.length; i++) {
            var s = order[i];
            if (s === 'bottom' && box.bottom + CARD_GAP + ch <= vh - EDGE) return { left: xCenter, top: box.bottom + CARD_GAP };
            if (s === 'top' && box.top - CARD_GAP - ch >= EDGE) return { left: xCenter, top: box.top - CARD_GAP - ch };
            if (s === 'right' && box.right + CARD_GAP + cw <= vw - EDGE) return { left: box.right + CARD_GAP, top: yCenter };
            if (s === 'left' && box.left - CARD_GAP - cw >= EDGE) return { left: box.left - CARD_GAP - cw, top: yCenter };
        }
        // どこにも入らないときは、上と下の広い方の端に（穴に少し重なってもよい）
        var top = box.top > vh - box.bottom ? EDGE : vh - ch - EDGE;
        return { left: xCenter, top: top };
    }

    function frame() {
        if (!tour) return;
        layout();
        tour.raf = requestAnimationFrame(frame);
    }

    // ---------------- 進める・戻る ----------------
    function go(index) {
        var cur = tour.welcome ? null : tour.steps[tour.index];
        if (cur && cur.leave) cur.leave();
        tour.welcome = false;
        // 前の手順を片付けたあとで見え方が変わることがあるので、行き先で見えるかを見直す
        var dir = index >= tour.index ? 1 : -1;
        while (index >= 0 && index < tour.steps.length && !stepAvailable(tour.steps[index])) index += dir;
        if (index < 0) index = 0;
        if (index >= tour.steps.length) { finish(); return; }
        tour.index = index;
        var step = tour.steps[index];
        if (step.enter) step.enter();
        tour.sig = null;
        renderCard();
        layout();
    }

    function next() {
        if (tour.welcome) { go(0); return; }
        go(tour.index + 1);
    }

    function back() {
        if (tour.index > 0) go(tour.index - 1);
    }

    function onClick(e) {
        var b = e.target.closest('[data-act]');
        e.stopPropagation();
        if (!b) return;
        var act = b.getAttribute('data-act');
        if (act === 'next') next();
        else if (act === 'back') back();
        else if (act === 'later' || act === 'close') finish();
        else if (act === 'link') finish('link');
    }

    // 案内の間のキー：→ 次へ・← 戻る・Esc 閉じる。ほかのキー（検索窓へ飛ぶなど）は下に届けない（Tab はカードの中を動く）
    function onKey(e) {
        if (!tour) return;
        if (e.key === 'Tab') {
            var items = Array.prototype.slice.call(tour.card.querySelectorAll('button'));
            if (!items.length) return;
            var i = items.indexOf(document.activeElement);
            var n = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
            items[n].focus();
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
            // 押せる物にいるときは、その物を押す（ブラウザに任せる）
            if (document.activeElement && tour.card.contains(document.activeElement)) { e.stopPropagation(); return; }
        }
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); finish(); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); if (!tour.welcome) back(); }
    }

    function onResize() {
        if (!tour) return;
        tour.sig = null;
        layout();
    }

    // ---------------- 始める・終わる ----------------
    // 案内を始める前に、開いている画面を閉じて、地図だけにする
    function resetScreen() {
        var menu = document.getElementById('wm-account-menu');
        if (menu) menu.remove();
        if (W && W.closeModal) W.closeModal();
        if (W && W.closeAdmin) W.closeAdmin();
        if (window.inesabaRouteActive && window.inesabaRouteActive() && window.inesabaRouteClose) window.inesabaRouteClose();
        S.clearSearchAndCloseDetail();
        document.body.classList.remove('wm-panel-collapsed');
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    }

    function navigating() {
        return !!(window.inesabaRouteNavigating && window.inesabaRouteNavigating());
    }

    // opts.auto … 自動で出すとき（はじめの窓を出し、前の版を見た人には足した手順だけ）
    function start(opts) {
        opts = opts || {};
        if (tour || navigating()) return;
        resetScreen();
        var since = opts.auto ? (opts.since || 0) : 0;
        var steps = STEPS.filter(function (s) { return s.v > since; });
        tour = {
            steps: steps, index: 0, welcome: !!opts.auto, auto: !!opts.auto, since: since,
            sig: null, raf: 0
        };
        // 出せない手順を先に外しておく（点の数を合わせる）。途中で連携したときなどは go() でも見直す
        tour.steps = steps.filter(stepAvailable);
        if (!tour.steps.length) { tour = null; return; }
        tour.root = build();
        tour.card = tour.root.querySelector('.wm-tour-card');
        tour.holesEl = tour.root.querySelector('.wm-tour-holes');
        tour.ringsEl = tour.root.querySelector('.wm-tour-rings');
        tour.pulseEl = tour.root.querySelector('.wm-tour-pulse');
        document.body.classList.add('wm-touring');
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', onResize);
        if (tour.welcome) {
            renderCard();
            layout();
        } else {
            tour.index = -1;
            go(0);
            if (!tour) return;
        }
        tour.raf = requestAnimationFrame(frame);
    }

    function finish(reason) {
        if (!tour) return;
        var cur = tour.welcome ? null : tour.steps[tour.index];
        if (cur && cur.leave) cur.leave();
        var auto = tour.auto;
        cancelAnimationFrame(tour.raf);
        tour.root.remove();
        tour = null;
        document.body.classList.remove('wm-touring');
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onResize);
        saveSeen();
        if (reason === 'link' && W && W.openLinkDialog) {
            W.openLinkDialog();
        } else if (auto && window.showToast) {
            var rail = visibleRect(document.getElementById('wm-rail'));
            window.showToast(rail ? '左の列の「使い方」から、もう一度見られます' : '検索窓を押した画面の「使い方」から、もう一度見られます');
        }
    }

    // ---------------- 自動で出す ----------------
    // 見た版。ブラウザに覚えさせられないとき（null）は、毎回出てしまわないよう自動では出さない
    function readSeen() {
        try {
            var v = localStorage.getItem(STORAGE_KEY);
            return v ? (Number(v) || 0) : 0;
        } catch (e) {
            return null;
        }
    }

    function saveSeen() {
        try { localStorage.setItem(STORAGE_KEY, String(TOUR_VERSION)); } catch (e) { /* 覚えられなくても動く */ }
    }

    // ほかの画面を開いている・文字を打っている間は、出さずに待つ
    function busy() {
        var bc = document.body.classList;
        var results = document.getElementById('search-results');
        return navigating() || bc.contains('detail-active') || bc.contains('search-screen') || bc.contains('rail-editing') ||
            !!(results && results.classList.contains('active')) ||
            !!document.querySelector('.wm-modal-back, #wm-account-menu') ||
            !!(window.inesabaRouteActive && window.inesabaRouteActive()) ||
            document.activeElement === document.getElementById('search-input');
    }

    function autoStart() {
        var forced = /[?&]tour=1(&|$)/.test(location.search);
        var seen = readSeen();
        if (!forced) {
            if (seen === null || seen >= TOUR_VERSION) return;
            // 共有の URL（場所・座標つき）や管理画面の URL で開いたときは、それを見に来た人なので出さない
            if (/[?&](x|z|zoom|place|worldname|mapname|webmap)=/.test(location.search)) return;
        }
        var startedAt = Date.now();
        (function attempt() {
            if (tour) return;
            if (busy()) {
                if (Date.now() - startedAt < AUTO_GIVE_UP_MS) setTimeout(attempt, AUTO_TRY_MS);
                return;
            }
            start({ auto: true, since: forced ? 0 : seen });
        })();
    }

    // ---------------- 起動 ----------------
    // custom-search.js・webmap.js の準備と、ゲームと連携しているかがわかるのを待つ
    function ready(fn) {
        if (window.inesabaSearch && window.inesabaWebmap && window.dynmap && window.dynmap.map && window.dynmap.world &&
            (document.getElementById('wm-rail') || document.getElementById('wm-tabbar'))) {
            fn();
        } else {
            setTimeout(function () { ready(fn); }, 100);
        }
    }

    ready(function () {
        S = window.inesabaSearch;
        W = window.inesabaWebmap;
        window.inesabaTour = {
            start: function () { start(); },
            active: function () { return !!tour; }
        };
        // 左の列の「使い方」を出す（webmap.js）
        if (window.inesabaSyncPanelLayout) window.inesabaSyncPanelLayout();
        var loaded = W.meLoaded && W.meLoaded.then ? W.meLoaded : Promise.resolve();
        loaded.then(function () {
            // 場所のピン・左下の部品などが出そろうのを少し待つ
            setTimeout(autoStart, 800);
        });
    });
})();
