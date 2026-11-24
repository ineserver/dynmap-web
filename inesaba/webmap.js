/*
 * いねさばマップ：ゲームとの連携・保存・現在地・場所の登録
 *
 * Web マップ用 API（api.1necat.net の /api/webmap。中身は C:\MinecraftServer\api\webmap.js）を使う。
 *   ・検索窓の右はしのアカウントボタン … 連携（ゲームで /webmap → 6 文字のコード）・メニュー
 *   ・保存 … 詳細の「保存」。カテゴリの先頭に「保存済み」。保存した場所のピンにしるし。ゲームのホームは自分にだけ出す
 *   ・現在地 … 右下のボタン。ゲームに入っている間だけ、自分の位置に青い点。2 回押すと地図がついていく
 *   ・場所 … API の「場所」を地図に出す（markers.js の inesabaSetExternalMarkers）。
 *            場所を追加・情報の修正を提案・なくなったことを報告・オーナーとして登録・非公開にする
 *   ・管理画面（運営だけ）… 申請を承認・却下する（左のパネル。スマホは下のシート）
 *
 * js/inesaba.js から読み込まれる。custom-search.js の窓口（window.inesabaSearch）を使う。
 * プレイヤーが書いた文字（場所の名前・説明・名前・理由など）は、innerHTML に入れる前に必ず esc() を通す。
 */
(function () {
    'use strict';

    // 二重に読み込まれても、動くのは 1 回だけ
    if (window.inesabaWebmapLoaded) return;
    window.inesabaWebmapLoaded = true;

    // ---------------- API ----------------
    // 本番は api.1necat.net。localhost で開いたときは、同じ PC の API（4000 番）を使う。
    // 試すときは localStorage の inesaba.webmapApi に別の API を書いておける（例: http://localhost:4100/api/webmap）
    var API = (function () {
        try {
            var o = localStorage.getItem('inesaba.webmapApi');
            if (o) return o.replace(/\/$/, '');
        } catch (e) { /* 使えないときは決まった API */ }
        var h = location.hostname;
        if (h === 'localhost' || h === '127.0.0.1') return 'http://' + h + ':4000/api/webmap';
        return 'https://api.1necat.net/api/webmap';
    })();

    function api(method, path, body) {
        var opt = { method: method, credentials: 'include', headers: {} };
        if (body !== undefined) {
            opt.headers['Content-Type'] = 'application/json';
            opt.body = JSON.stringify(body);
        }
        return fetch(API + path, opt).then(function (r) {
            if (r.status === 304) return null;
            return r.json().catch(function () { return {}; }).then(function (j) {
                if (!r.ok) {
                    var e = new Error((j && j.error) || ('サーバーとうまく通信できませんでした（' + r.status + '）'));
                    e.status = r.status;
                    throw e;
                }
                return j;
            });
        }, function () {
            throw new Error('Web マップのサーバーにつながりませんでした');
        });
    }

    // ---------------- 状態 ----------------
    var S = null;              // custom-search.js の窓口
    var d = null;              // dynmap
    var me = { linked: false, homes: [], saves: [], pending: 0 };
    var savedRefs = {};        // 保存した場所の ref → 保存のデータ
    var places = [];           // 地図に出ている場所（API）
    var placesById = {};
    var placesEtag = null;
    var position = null;       // ゲームに入っているときの自分の位置 { world, x, y, z, yaw }
    var locateState = 'off';   // 現在地ボタン：off / centered（真ん中に出した）/ follow（ついていく）
    var externalSignature = '';

    // 現在地を聞く間隔。位置はゲームのプラグイン（WebMapLink）が 1 秒おきに API へ送っている
    var POS_POLL_MS = 1000;           // ゲームに入っているとき
    var POS_POLL_OFFLINE_MS = 5000;   // ゲームに入っていないとき（入ったかどうかを見るだけ）
    var ME_POLL_MS = 120000;       // 保存・ホームなどを読み直す間隔
    var PLACES_POLL_MS = 60000;    // 場所を読み直す間隔

    function esc(s) { return S.escapeHtml(s); }
    function toast(msg, isError) { if (window.showToast) window.showToast(msg, isError); }
    function showError(e) { toast(e && e.message ? e.message : 'うまくいきませんでした', true); }
    function svg(paths, cls) {
        return '<svg class="' + (cls || 'wm-icon') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
            ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
    }
    var ICON = {
        person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
        add: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
        edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
        image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>',
        flag: '<path d="M6 21V4M6 4h11l-2.5 3.5L17 11H6"/>',
        key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
        hide: '<path d="M3 3l18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-2.7 3.4M6.6 6.6C4.2 8.2 3 12 3 12s4 6 9 6a9 9 0 0 0 4.4-1.2"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
        list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
        shield: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
        logout: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
        crosshair: '<circle cx="12" cy="12" r="8"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>',
        follow: '<path d="M12 3l7 18-7-4-7 4z"/>',
        help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 4.8 1c0 1.7-2.3 2-2.3 3.5"/><path d="M12 17h.01"/>',
        heart: '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>',
        armor: '<path d="M8 3.5h2.5L12 5l1.5-1.5H16l4 3-2 3.5-2-1V20H8V9l-2 1-2-3.5z"/>',
        // 経路（Google マップの経路のしるし：ひし形に右折の矢印）。route.js のボタンと同じ絵
        route: '<path d="M12 2.8l9.2 9.2-9.2 9.2L2.8 12z"/><path d="M9 15v-2.8A1.7 1.7 0 0 1 10.7 10.5H15"/><path d="M13 8.3l2.2 2.2-2.2 2.2"/>',
        road: '<path d="M8 3L4 21M16 3l4 18"/><path d="M12 4v3M12 10.5v3M12 17v3"/>',
        players: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2A6.5 6.5 0 0 1 21.5 20"/>'
    };

    // ---------------- 起動 ----------------
    // custom-search.js（窓口と検索窓）と markers.js（場所を出す入口）の準備を待つ
    function ready(fn) {
        if (window.inesabaSearch && window.dynmap && window.dynmap.map && window.dynmap.world &&
            document.querySelector('#custom-sidebar .search-container') && window.inesabaSetExternalMarkers) {
            fn();
        } else {
            setTimeout(function () { ready(fn); }, 100);
        }
    }

    function init() {
        S = window.inesabaSearch;
        d = window.dynmap;
        // ほかのファイル（railway.js・railway-editor.js・tour.js）への窓口
        window.inesabaWebmap = {
            addPlaceAt: addPlaceAt,
            isAdmin: function () { return !!(me.linked && me.isAdmin); },
            linked: function () { return !!me.linked; },
            openLinkDialog: function (reason) { openLinkDialog(reason); },
            api: api,
            openModal: openModal,
            closeModal: closeModal,
            closeAdmin: function () { closeAdmin(); },
            toast: toast,
            meLoaded: null   // 連携しているかがわかったら終わる Promise（下の loadMe）
        };

        setupSavedCategory();
        setupAccountButton();
        setupRail();
        setupTabBar();
        setupLocateButton();
        setupPlayerPins();
        watchDetailClose();
        installHooks();
        setupModalKeys();

        loadPlaces();
        window.inesabaWebmap.meLoaded = loadMe().then(function () {
            if (getParam('webmap') === 'admin') {
                if (me.linked && me.isAdmin) openAdmin();
                else if (!me.linked) openLinkDialog('管理画面を開くには、ゲームとの連携が必要です');
                else toast('管理画面は運営だけが使えます', true);
            }
        });

        setInterval(function () { if (!document.hidden) loadPlaces(); }, PLACES_POLL_MS);
        setInterval(function () { if (!document.hidden && me.linked) loadMe(); }, ME_POLL_MS);
        positionLoop();

        // ワールド・地図を変えたら、青い点を置き直す（場所のピンは markers.js が出し直す）
        $(d).bind('mapchanged worldchanged', function () { updateDot(); });
        d.map.on('zoomend', function () { updateDot(); });
        // 地図を指で動かしたら、現在地についていくのをやめる
        d.map.on('dragstart', function () { if (locateState !== 'off') setLocateState('off'); });
    }

    function getParam(name) {
        var m = new RegExp('[?&]' + name + '=([^&#]*)').exec(location.search);
        return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
    }

    // ============================================================
    //  ログイン（ゲームとの連携）
    // ============================================================
    function loadMe() {
        return api('GET', '/me').then(setMe, function () { /* API が止まっているときは、連携していない扱い */ });
    }

    function setMe(m) {
        if (!m || !m.linked) {
            m = { linked: false, homes: [], saves: [], pending: 0 };
            // ログアウトしたら、現在地も消す
            position = null;
            if (locateState !== 'off') setLocateState('off');
        }
        me = m;
        savedRefs = {};
        (me.saves || []).forEach(function (s) { savedRefs[s.ref] = s; });
        renderAccountButton();
        applyExternalSets();
        redrawIfSavedChanged();
        S.refreshCategories();
        updateDot();
        refreshPlayerPins();   // 本人のピンは出さない
        if (me.guide && me.guide.levelUp) showLevelUp(me.guide);
        refreshAdminBadge();   // 左の縦の列の「管理画面」の札
        // 開いている詳細を描き直す（運営かどうかで「この場所の情報」のボタンが変わる。URL で開いたときは先に描かれている）
        if (S.selectedItem()) S.refreshDetail();
    }

    function setupAccountButton() {
        var bar = document.querySelector('#custom-sidebar .search-container');
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'wm-account';
        btn.className = 'wm-account';
        bar.appendChild(btn);
        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (me.linked) toggleAccountMenu();
            else openLinkDialog();
        });
        renderAccountButton();
        if (window.matchMedia) {
            var mq = window.matchMedia('(max-width: 768px)');
            if (mq.addEventListener) mq.addEventListener('change', renderAccountButton);
        }
    }

    function faceUrl(name) {
        var base = (d.options && d.options.url && d.options.url.markers) || 'tiles/';
        return window.concatURL ? window.concatURL(base, 'faces/32x32/' + encodeURIComponent(name) + '.png')
            : base + 'faces/32x32/' + encodeURIComponent(name) + '.png';
    }

    function avatarHtml(name, size) {
        var initial = esc(String(name || '?').charAt(0).toUpperCase());
        return '<span class="wm-avatar" style="width:' + size + 'px;height:' + size + 'px">' +
            '<span class="wm-avatar-initial">' + initial + '</span>' +
            '<img src="' + esc(faceUrl(name)) + '" alt="" onerror="this.remove()"></span>';
    }

    // ---- いねさばガイドの輪とバッジ ----
    // 輪：田んぼの色を、レベルごとに 1 色ずつ足していく（なめらかにつなぐ）。Lv1 は 1 色、Lv10 は 10 色
    // バッジ：Lv5 から、右下に稲穂（色はそのレベルの色）
    var GUIDE_COLORS = ['#b8a88f', '#c9dba8', '#7fb35a', '#4fa3bf', '#5b8064', '#4f8a5c', '#93a84e', '#c3b04f', '#d9a23b', '#c08a2e'];
    var GUIDE_RING_LEVEL = 2;    // 輪は Lv2 から（最初の投稿が承認されてから）
    var GUIDE_BADGE_LEVEL = 5;
    var EAR_GLYPH = '<path d="M12 22V9"/><path d="M12 9c-2-1-3-3-3-5 2 0 3 2 3 5zM12 13c-2-1-3.5-2.5-3.5-4.5 2 .3 3.5 2 3.5 4.5zM12 13c2-1 3.5-2.5 3.5-4.5-2 .3-3.5 2-3.5 4.5zM12 17c-2-1-3.5-2.5-3.5-4.5 2 .3 3.5 2 3.5 4.5zM12 17c2-1 3.5-2.5 3.5-4.5-2 .3-3.5 2-3.5 4.5z"/>';

    function guideRingBg(level) {
        var c = GUIDE_COLORS.slice(0, Math.max(1, Math.min(10, level)));
        return c.length === 1 ? c[0] : 'conic-gradient(' + c.concat([c[0]]).join(',') + ')';
    }

    // 輪つきの顔。Lv1 まで（連携していないときの 0 も）は輪なし
    function ringedAvatarHtml(name, size, level) {
        if (!level || level < GUIDE_RING_LEVEL) return avatarHtml(name, size);
        var ring = Math.max(2, Math.round(size * 0.075));
        var gap = 2;   // 輪と顔（スキン）のあいだ（透明）。どの大きさでも 2px
        var inner = size - (ring + gap) * 2;
        // 輪は ::before に描いて、内側をくり抜く（輪と顔のあいだは透明で、後ろの地図などが見える）
        var html = '<span class="wm-ring" style="width:' + size + 'px;height:' + size + 'px;padding:' + (ring + gap) + 'px;' +
            '--ring-w:' + ring + 'px;--ring-bg:' + guideRingBg(level) + '">' + avatarHtml(name, inner);
        if (level >= GUIDE_BADGE_LEVEL) {
            var b = Math.max(14, Math.round(size * 0.42));
            html += '<span class="wm-ring-badge" style="width:' + b + 'px;height:' + b + 'px;background:' + GUIDE_COLORS[level - 1] + '" title="いねさばガイド Lv' + level + '">' +
                '<svg viewBox="0 0 24 24" width="' + Math.round(b * 0.62) + '" height="' + Math.round(b * 0.62) + '" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + EAR_GLYPH + '</svg></span>';
        }
        return html + '</span>';
    }

    function guideLevel() { return me.linked && me.guide ? me.guide.level : 0; }

    // 次のレベルまでの棒（0〜100）
    function guideProgress(g) {
        if (!g.next) return 100;
        return Math.max(0, Math.min(100, Math.round((g.points - g.levelPoints) / (g.next.points - g.levelPoints) * 100)));
    }

    function renderAccountButton() {
        var btn = document.getElementById('wm-account');
        if (!btn) return;
        if (me.linked) {
            var small = window.matchMedia && window.matchMedia('(max-width: 768px)').matches;
            btn.innerHTML = ringedAvatarHtml(me.name, small ? 34 : 44, guideLevel());
            btn.classList.toggle('ringed', guideLevel() >= GUIDE_RING_LEVEL);
            btn.title = me.name + '（ゲームと連携中）';
            btn.setAttribute('aria-label', 'アカウント');
            btn.classList.add('linked');
        } else {
            btn.innerHTML = svg(ICON.person);
            btn.title = 'ゲームと連携する';
            btn.setAttribute('aria-label', 'ゲームと連携する');
            btn.classList.remove('linked', 'ringed');
        }
    }

    // 連携の窓。reason は「保存するには〜」のような、開いたわけ
    function openLinkDialog(reason) {
        openModal({
            title: 'ゲームと連携',
            html: (reason ? '<p class="wm-reason">' + esc(reason) + '</p>' : '') +
                '<ol class="wm-steps">' +
                '<li>ゲームに入って、チャットで <b>/webmap</b> と打つ</li>' +
                '<li>出てきた 6 文字のコード（5 分間有効）を、下に入れる</li></ol>' +
                '<form class="wm-link-form" autocomplete="off">' +
                '<input type="text" class="wm-code" maxlength="7" placeholder="例: AB2C3D" autocapitalize="characters" spellcheck="false" aria-label="コード">' +
                '<button type="submit" class="wm-btn primary">連携する</button>' +
                '</form><p class="wm-error" hidden></p>' +
                '<p class="wm-note">連携すると、場所の保存・現在地・場所の登録が使えます。パスワードやメールアドレスは使いません。' +
                'ログインは 30 日間続きます。すべての端末からログアウトするときは、ゲームで /webmap logout と打ってください。</p>',
            onMount: function (body, close) {
                var input = body.querySelector('.wm-code');
                var err = body.querySelector('.wm-error');
                var form = body.querySelector('form');
                setTimeout(function () { input.focus(); }, 50);
                input.addEventListener('input', function () { this.value = this.value.toUpperCase(); });
                form.addEventListener('submit', function (e) {
                    e.preventDefault();
                    var code = input.value.trim();
                    if (!code) return;
                    form.querySelector('button').disabled = true;
                    api('POST', '/link', { code: code }).then(function (m) {
                        close();
                        setMe(m);
                        toast(me.name + ' さんとして連携しました');
                        if (getParam('webmap') === 'admin' && me.isAdmin) openAdmin();
                    }, function (e2) {
                        err.textContent = e2.message;
                        err.hidden = false;
                        form.querySelector('button').disabled = false;
                    });
                });
            }
        });
    }

    // ============================================================
    //  左の縦の列（PC だけ。Google マップと同じ。スマホでは CSS で隠す）
    //  上：いねさばのアイコン（ホームページへ）・保存済み（ゲームのホームも入る）・プレイヤー・経路（route.js）
    //  下：場所を追加・管理画面（運営だけ。承認待ちの件数の札つき）・使い方（案内。tour.js）
    // ============================================================
    var HOME_PAGE_URL = 'https://www.1necat.net';
    var TOGGLE_ICON = { collapse: '<path d="M15 5l-7 7 7 7"/>', expand: '<path d="M9 5l7 7-7 7"/>' };
    var LOGO_URL = 'https://img.1necat.net/%E6%96%B0%E3%83%AD%E3%82%B4.png';
    var adminPending = 0;

    function railItem(id, icon, label) {
        return '<button type="button" class="wm-rail-item" data-id="' + id + '">' +
            '<span class="wm-rail-icon">' + svg(icon) + '<span class="wm-rail-badge" hidden></span></span>' +
            '<span class="wm-rail-label">' + esc(label) + '</span></button>';
    }

    function setupRail() {
        var rail = document.createElement('nav');
        rail.id = 'wm-rail';
        rail.setAttribute('aria-label', 'メニュー');
        rail.innerHTML =
            '<a class="wm-rail-logo" href="' + HOME_PAGE_URL + '" target="_blank" rel="noopener" title="いねさば（ホームページ）">' +
            '<img src="' + LOGO_URL + '" alt="いねさば"></a>' +
            railItem('saved', S.GLYPHS.bookmark, '保存済み') +
            railItem('players', ICON.players, 'プレイヤー') +
            railItem('route', ICON.route, '経路') +
            '<div class="wm-rail-spacer"></div>' +
            railItem('add', ICON.add, '場所を追加') +
            railItem('admin', ICON.shield, '管理画面') +
            railItem('help', ICON.help, '使い方');
        document.body.appendChild(rail);
        document.body.classList.add('wm-rail');   // 列があるときだけ、CSS が左の部品をずらす
        // パネルの右の縁のつまみ（Google マップと同じ）。押すとパネルをたたむ／広げる
        var toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.id = 'wm-panel-toggle';
        toggle.innerHTML = svg(TOGGLE_ICON.collapse);
        toggle.addEventListener('click', function (e) {
            e.stopPropagation();
            document.body.classList.toggle('wm-panel-collapsed');
            updateRail();
        });
        document.body.appendChild(toggle);
        rail.addEventListener('click', function (e) {
            var b = e.target.closest('.wm-rail-item');
            if (!b || b.disabled) return;
            e.stopPropagation();
            onRail(b.getAttribute('data-id'));
        });
        // パネルの開け閉め・カテゴリの切りかえで、ボタンの見た目を直す
        if (window.MutationObserver) {
            new MutationObserver(updateRail).observe(document.body, { attributes: true, attributeFilter: ['class'] });
            var results = document.getElementById('search-results');
            if (results) new MutationObserver(updateRail).observe(results, { attributes: true, attributeFilter: ['class'] });
        }
        updateRail();
        // 詳細を開いたとき、絵を描く前にパネルの形（広げた白い箱）をすぐ決められるように（custom-search.js が呼ぶ）
        window.inesabaSyncPanelLayout = updateRail;
    }

    // 経路（route.js）を出しているか・出せるか（経済ワールドだけ）
    function routeOn() { return !!(window.inesabaRouteActive && window.inesabaRouteActive()); }
    function routeAvailable() { return !!(window.inesabaRouteAvailable && window.inesabaRouteAvailable()); }

    function panelOpen() {
        var results = document.getElementById('search-results');
        // ナビの間は、経路のパネルも、その下に残っている場所の詳細・一覧も隠すので、パネルは開いていない扱い
        // （場所の詳細から経路を開いたときに、ナビの間も左に空の枠が残っていた）
        if (window.inesabaRouteNavigating && window.inesabaRouteNavigating()) return false;
        // 路線・道路の編集画面（railway-editor.js・road-editor.js）・管理画面も、ほかのパネルと同じく薄い緑の上の白い箱
        if (window.inesabaRailEditor && window.inesabaRailEditor.active()) return true;
        if (window.inesabaRoadEditor && window.inesabaRoadEditor.active()) return true;
        if (adminState.open) return true;
        return routeOn() || document.body.classList.contains('detail-active') || !!(results && results.classList.contains('active'));
    }

    function updateRail() {
        // 管理画面を開いている間に、場所の詳細・経路・路線の編集を開いたら、管理画面は閉じる（そちらを出す）
        var bc = document.body.classList;
        if (adminState.open && (bc.contains('detail-active') || bc.contains('rail-editing') || routeOn())) closeAdmin();
        var rail = document.getElementById('wm-rail');
        if (!rail) return;
        var collapsed = document.body.classList.contains('wm-panel-collapsed');
        // たたんだまま中身がなくなったら（× で閉じたなど）、たたんだ印も外す
        if (collapsed && !panelOpen()) { document.body.classList.remove('wm-panel-collapsed'); collapsed = false; }
        // 薄い緑の列を広げて、白い箱（詳細・一覧）を乗せる（CSS の body.wm-panel-open）。たたんでいる間は広げない
        document.body.classList.toggle('wm-panel-open', !collapsed && panelOpen());
        var toggle = document.getElementById('wm-panel-toggle');
        if (toggle) {
            toggle.innerHTML = svg(collapsed ? TOGGLE_ICON.expand : TOGGLE_ICON.collapse);
            toggle.title = collapsed ? 'サイドパネルを開く' : 'サイドパネルを折りたたむ';
            toggle.setAttribute('aria-label', toggle.title);
        }
        var active = S.activeCategory && S.activeCategory();
        rail.querySelector('[data-id="saved"]').classList.toggle('active', active === 'saved' && !routeOn());
        rail.querySelector('[data-id="players"]').classList.toggle('active', active === 'players' && !routeOn());
        var routeItem = rail.querySelector('[data-id="route"]');
        routeItem.hidden = !routeAvailable();
        routeItem.classList.toggle('active', routeOn());
        var admin = rail.querySelector('[data-id="admin"]');
        admin.hidden = !(me.linked && me.isAdmin);
        admin.classList.toggle('active', adminState.open);
        // 管理画面のパネルの「承認待ち」の件数
        var apCount = adminPanel && adminPanel.querySelector('.wm-ap-count');
        if (apCount) {
            apCount.hidden = !adminPending;
            apCount.textContent = adminPending > 99 ? '99+' : String(adminPending);
        }
        var badge = admin.querySelector('.wm-rail-badge');
        badge.hidden = !adminPending;
        badge.textContent = adminPending > 99 ? '99+' : String(adminPending);
        // 使い方（tour.js の案内）は、tour.js が読み込まれてから出す（読み込んだときに tour.js がこの関数を呼ぶ）
        rail.querySelector('[data-id="help"]').hidden = !window.inesabaTour;
        updateTabBar();
    }

    function onRail(id) {
        // 使い方：案内が、開いている画面（管理画面・経路・詳細など）を閉じてから始める
        if (id === 'help') {
            if (window.inesabaTour) window.inesabaTour.start();
            return;
        }
        // 管理画面は、もう一度押すと閉じる。ほかのボタンを押したら閉じる
        if (id === 'admin' && adminState.open) { closeAdmin(); return; }
        if (id !== 'admin') closeAdmin();
        // 経路は route.js が開け閉めする。ほかのボタンを押したら、経路は閉じる
        if (id === 'route') {
            if (window.inesabaRouteToggle) window.inesabaRouteToggle();
            updateRail();
            return;
        }
        if (routeOn() && window.inesabaRouteClose) window.inesabaRouteClose();
        if (id === 'saved') {
            if (!me.linked) { openLinkDialog('保存済みを見るには、ゲームとの連携が必要です'); return; }
            if (S.activeCategory() === id) { S.chooseCategory(null); return; }
            if (!me.saves.length && !me.homes.length) { toast('まだ保存した場所はありません。場所の詳細の「保存」で保存できます（ゲームのホームもここに出ます）'); return; }
            S.chooseCategory(id);
        } else if (id === 'players') {
            // 連携していなくても見られる（Dynmap の地図にもともと出ている人だけ）
            if (S.activeCategory() === id) { S.chooseCategory(null); return; }
            if (!onlinePlayers().length) { toast('いま地図に出ているプレイヤーはいません'); return; }
            S.chooseCategory(id);
        } else if (id === 'add') {
            var c = d.getProjection().fromLatLngToLocation(d.map.getCenter(), 64);
            addPlaceAt({ x: c.x, z: c.z });
        } else if (id === 'admin') {
            openAdmin();
        }
        updateRail();
    }

    // ============================================================
    //  下のタブ（スマホだけ。Google マップのアプリと同じ。PC では CSS で隠す）
    //  経路・保存済み・プレイヤー・場所を追加。中身は左の縦の列と同じ（onRail）。
    //  開いているタブをもう一度押すと閉じて、地図だけに戻る（「探索」のタブは置かない）
    //  詳細のシート・検索の一覧（タブから開いたものを除く）・文字を打っている間などは CSS で隠す
    // ============================================================
    var TABS = [
        { id: 'route', icon: ICON.route, label: '経路' },
        { id: 'saved', icon: null, label: '保存済み' },
        { id: 'players', icon: ICON.players, label: 'プレイヤー' },
        { id: 'add', icon: ICON.add, label: '場所を追加' }
    ];

    function setupTabBar() {
        TABS[1].icon = S.GLYPHS.bookmark;   // S（custom-search.js）は起動のときに入る
        var bar = document.createElement('nav');
        bar.id = 'wm-tabbar';
        bar.setAttribute('aria-label', 'メニュー');
        bar.innerHTML = TABS.map(function (t) {
            return '<button type="button" class="wm-tab" data-id="' + t.id + '">' +
                '<span class="wm-tab-pill">' + svg(t.icon) + '</span>' +
                '<span class="wm-tab-label">' + esc(t.label) + '</span></button>';
        }).join('');
        document.body.appendChild(bar);
        bar.addEventListener('click', function (e) {
            var b = e.target.closest('.wm-tab');
            if (!b) return;
            e.stopPropagation();
            onRail(b.getAttribute('data-id'));
        });
        // 検索窓に文字を打っている間は隠す（キーボードの上に出てこないように）
        var input = document.getElementById('search-input');
        if (input) {
            input.addEventListener('focus', function () { document.body.classList.add('wm-typing'); });
            input.addEventListener('blur', function () { document.body.classList.remove('wm-typing'); });
        }
        updateTabBar();
    }

    function updateTabBar() {
        var bar = document.getElementById('wm-tabbar');
        if (!bar) return;
        var active = S.activeCategory && S.activeCategory();
        var cat = active && S.getCategory(active);
        var on = routeOn() ? 'route' : cat && cat.tab ? active : null;   // 地図だけのときは、どれも選ばない
        bar.querySelectorAll('.wm-tab').forEach(function (b) {
            var id = b.getAttribute('data-id');
            if (id === 'route') b.hidden = !routeAvailable();
            b.classList.toggle('active', id === on);
            if (id === on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
        });
    }

    // 管理画面の札（承認待ちの件数）。運営のときだけ聞く
    function refreshAdminBadge() {
        if (!me.linked || !me.isAdmin) { adminPending = 0; updateRail(); return; }
        api('GET', '/admin/proposals').then(function (r) {
            adminPending = (r.proposals || []).length;
            updateRail();
        }, function () { /* 数がわからなくても、ボタンは使える */ });
    }

    // ---- アカウントのメニュー ----
    function toggleAccountMenu() {
        var old = document.getElementById('wm-account-menu');
        if (old) { old.remove(); return; }
        var menu = document.createElement('div');
        menu.id = 'wm-account-menu';
        menu.className = 'wm-menu';
        var items = [
            { id: 'guide', icon: EAR_GLYPH, label: 'いねさばガイド' },
            { id: 'saved', icon: S.GLYPHS.bookmark, label: '保存済み' },
            { id: 'add', icon: ICON.add, label: '場所を追加' },
            { id: 'mine', icon: ICON.list, label: '自分の申請' + (me.pending ? '（承認待ち ' + me.pending + ' 件）' : '') },
            { id: 'hidden', icon: ICON.hide, label: '非公開にした場所' }
        ];
        if (me.isAdmin) items.push({ id: 'admin', icon: ICON.shield, label: '管理画面' });
        if (me.isAdmin && window.inesabaRailEditOpen) items.push({ id: 'railedit', icon: ICON.route, label: '路線を編集' });
        if (me.isAdmin && window.inesabaRoadEditOpen) items.push({ id: 'roadedit', icon: ICON.road, label: '道路を編集' });
        items.push({ id: 'logout', icon: ICON.logout, label: 'ログアウト' });
        var g = me.guide;
        menu.innerHTML = '<div class="wm-menu-head">' + ringedAvatarHtml(me.name, 48, guideLevel()) +
            '<div class="wm-menu-head-text"><div class="wm-menu-name">' + esc(me.name) + '</div><div class="wm-menu-sub">ゲームと連携中' + (me.isAdmin ? ' · 運営' : '') + '</div>' +
            (g ? '<div class="wm-menu-guide">いねさばガイド Lv' + g.level + ' · ' + g.points + ' pt</div>' +
                '<div class="wm-guide-bar"><span style="width:' + guideProgress(g) + '%"></span></div>' +
                '<div class="wm-menu-sub">' + (g.next ? '次の Lv' + g.next.level + ' まで ' + (g.next.points - g.points) + ' pt' : '最高のレベルです') + '</div>' : '') +
            '</div></div>' +
            items.map(function (it) {
                return '<button type="button" class="wm-menu-item" data-id="' + it.id + '">' + svg(it.icon) + '<span>' + esc(it.label) + '</span></button>';
            }).join('');
        document.body.appendChild(menu);
        var btn = document.getElementById('wm-account').getBoundingClientRect();
        menu.style.top = Math.round(btn.bottom + 8) + 'px';
        menu.style.left = Math.round(Math.min(window.innerWidth - menu.offsetWidth - 8, Math.max(8, btn.right - menu.offsetWidth))) + 'px';
        menu.addEventListener('click', function (e) {
            var b = e.target.closest('.wm-menu-item');
            if (!b) return;
            menu.remove();
            var id = b.getAttribute('data-id');
            if (id === 'guide') openGuide();
            else if (id === 'saved') onRail(id);
            else if (id === 'add') {
                var c = d.getProjection().fromLatLngToLocation(d.map.getCenter(), 64);
                addPlaceAt({ x: c.x, z: c.z });
            }
            else if (id === 'mine') openMyProposals();
            else if (id === 'hidden') openHiddenPlaces();
            else if (id === 'admin') openAdmin();
            else if (id === 'railedit') window.inesabaRailEditOpen();
            else if (id === 'roadedit') window.inesabaRoadEditOpen();
            else if (id === 'logout') {
                api('POST', '/logout', {}).then(function () { setMe(null); toast('ログアウトしました'); }, showError);
            }
        });
        setTimeout(function () {
            document.addEventListener('click', function off(e) {
                if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('click', off); }
            });
        }, 0);
    }

    // ============================================================
    //  場所（API）を地図に出す
    // ============================================================
    function loadPlaces() {
        var opt = { credentials: 'include', headers: {} };
        if (placesEtag) opt.headers['If-None-Match'] = placesEtag;
        return fetch(API + '/places', opt).then(function (r) {
            if (r.status === 304) return null;
            if (!r.ok) throw new Error('places ' + r.status);
            placesEtag = r.headers.get('ETag');
            return r.json();
        }).then(function (j) {
            if (!j) return;
            places = j.places || [];
            placesById = {};
            places.forEach(function (p) {
                placesById[p.id] = p;
                p.imageUrl = p.image ? API + '/images/' + encodeURIComponent(p.image) : null;
            });
            applyExternalSets();
            S.openPlaceFromUrl();
            // 開いている詳細が場所なら、新しい中身で描き直す
            var sel = S.selectedItem();
            if (sel && sel.obj && sel.obj.place) {
                var fresh = findPlaceMarker(sel.obj.place.id);
                if (fresh) { sel.obj = fresh.obj; sel.label = fresh.obj.label; sel.setKey = sel.setId = fresh.setKey; sel.setName = fresh.setName; S.refreshDetail(); }
                else if (!placesById[sel.obj.place.id]) S.closeDetailPanel();
            }
        }).catch(function () { /* 読めないときは、今までの Dynmap のマーカーのまま */ });
    }

    // 場所・ホーム・保存したピンを、markers.js に渡す（中身が変わったときだけ）
    function applyExternalSets() {
        var sets = {}, hidden = {};
        S.CATEGORIES.forEach(function (c) {
            if (!c.subs) return;   // 「保存済み」
            sets['wm_' + c.key] = {
                label: c.label, color: c.color, glyph: c.glyph,
                priority: c.key === 'transport' ? 4 : 6, square: c.key === 'transport',
                minzoom: (c.key === 'transport' || c.key === 'housing') ? -1 : 2,
                markers: {}
            };
        });
        places.forEach(function (p) {
            var c = S.getCategory(p.category), sub = S.getSubcategory(p.category, p.sub);
            var set = sets['wm_' + p.category];
            if (!c || !set) return;
            set.markers['p' + p.id] = {
                label: esc(p.name), x: p.x, y: p.y == null ? 64 : p.y, z: p.z, world: p.world,
                icon: 'g:' + (sub ? sub.glyph : c.glyph), desc: esc(p.description || ''),
                place: p, top: p.category === 'housing' && p.sub === 'residential',
                kana: p.kana || '',   // よみ（custom-search.js・route.js の検索、駅のふりがな）
                searchText: (sub ? sub.label : '') + ' ' + c.label + (p.owner ? ' ' + p.owner : '')
            };
            if (p.legacyKey) hidden[p.legacyKey] = true;
        });
        // 自分のホーム（自分にだけ見える）
        if (me.linked && me.homes && me.homes.length) {
            sets.wm_home = { label: 'ホーム', color: HOME_COLOR, glyph: 'house', priority: 2, minzoom: -1, markers: {} };
            me.homes.forEach(function (h) {
                sets.wm_home.markers['h' + h.slot] = {
                    label: esc('ホーム' + h.slot), x: h.x, y: h.y, z: h.z, world: h.world, icon: 'g:house', desc: '',
                    home: h, searchText: 'ホーム 自宅 家'
                };
            });
        }
        // 保存したピン（地図に置いたピンを保存したもの）
        var pins = (me.saves || []).filter(function (s) { return s.ref.indexOf('pin:') === 0; });
        if (me.linked && pins.length) {
            sets.wm_pins = { label: '保存したピン', color: SAVED_COLOR, glyph: 'flagFill', priority: 3, minzoom: -1, markers: {} };
            pins.forEach(function (s) {
                sets.wm_pins.markers['s' + s.id] = {
                    label: esc(s.name), x: s.x, y: s.y == null ? 64 : s.y, z: s.z, world: s.world, icon: 'g:flagFill', desc: '',
                    save: s, searchText: '保存 ピン'
                };
            });
        }
        var sig = JSON.stringify([places.map(function (p) { return [p.id, p.updatedAt]; }), me.linked && me.homes, pins.map(function (s) { return [s.id, s.name]; })]);
        if (sig === externalSignature) return;
        externalSignature = sig;
        window.inesabaSetExternalMarkers(sets, hidden, S.GLYPHS);
    }

    function findPlaceMarker(placeId) {
        var sets = window.dynmapmarkersets || {};
        for (var k in sets) {
            if (k.indexOf('wm_') !== 0) continue;
            var m = sets[k].markers && sets[k].markers['p' + placeId];
            if (m) return { obj: m, setKey: k, setName: sets[k].label };
        }
        return null;
    }

    // ============================================================
    //  保存
    // ============================================================
    var TYPE_COLLECTIONS = { marker: 'markers', area: 'areas', line: 'lines', circle: 'circles' };

    function objectId(setKey, type, obj) {
        if (obj && obj.id) return obj.id;
        var sets = window.dynmapmarkersets || {};
        var coll = sets[setKey] && sets[setKey][TYPE_COLLECTIONS[type]];
        for (var id in coll || {}) if (coll[id] === obj) return id;
        return null;
    }

    // その場所を保存するときの印（ref）。保存できないものは null
    function savedRefFor(item) {
        var o = item.obj || {};
        if (o.place) return 'place:' + o.place.id;
        if (o.home) return null;
        if (o.save) return o.save.ref;
        var key = item.setKey || item.setId;
        if (key === 'pin') return 'pin:' + d.world.name + ':' + Math.round(o.x) + ':' + Math.round(o.z);
        if (!key || key === 'cities' || key === 'aza') return null;
        var id = item.id || objectId(key, item.type, o);
        if (!id) return null;
        return 'marker:' + item.type + ':' + key + '/' + id;
    }

    function markerRef(setKey, marker) {
        if (!marker) return null;
        if (marker.place) return 'place:' + marker.place.id;
        if (marker.save) return marker.save.ref;
        if (!marker.id) return null;
        return 'marker:marker:' + setKey + '/' + marker.id;
    }

    function isMarkerSaved(setKey, marker) {
        var ref = markerRef(setKey, marker);
        return !!(ref && savedRefs[ref]);
    }

    function saveName(item, point) {
        var key = item.setKey || item.setId;
        if (key === 'pin') return 'X ' + Math.round(point.x) + ', Z ' + Math.round(point.z) + ' 付近';
        return S.htmlToText(item.label || '') || '名称なし';
    }

    function toggleSave(item) {
        if (!me.linked) { openLinkDialog('保存するには、ゲームとの連携が必要です'); return; }
        var ref = savedRefFor(item);
        if (!ref) return;
        var existing = savedRefs[ref];
        var p = S.objectPoint(item.obj, item.type);
        var world = item.obj && (item.obj.world || (item.obj.save && item.obj.save.world)) || d.world.name;
        var req = existing
            ? api('DELETE', '/saves/' + existing.id)
            : api('POST', '/saves', { ref: ref, name: saveName(item, p), world: world, x: p.x, y: p.y, z: p.z });
        req.then(function (m) {
            setMe(m);
            toast(existing ? '保存を外しました' : '保存しました');
            S.refreshDetail();
        }, showError);
    }

    // ホームは青い丸に家、保存した場所（保存したピンも）は緑の丸に旗（Google マップと同じ。白い縁つき）。
    // markers.js がピンを作るたびに呼ぶ。ほかは null（ふつうのピン）
    var HOME_COLOR = '#1a73e8';
    var SAVED_COLOR = '#188038';
    window.inesabaCircleStyle = function (set, marker) {
        if (set.id === 'wm_home') return { color: HOME_COLOR, glyph: 'house' };
        if (set.id === 'wm_pins' || isMarkerSaved(set.id, marker)) return { color: SAVED_COLOR, glyph: 'flagFill' };
        return null;
    };

    window.inesabaDecorateMarker = function (div, set, marker) {
        div.classList.toggle('is-top', marker.top === true);   // Web マップの住宅街（最重要）
    };

    // 保存した場所が変わったら、ピン⇔丸いアイコンを入れかえるためにマーカーを作り直す
    var savedSignature = '';
    function redrawIfSavedChanged() {
        var sig = Object.keys(savedRefs).sort().join('|');
        if (sig === savedSignature) return;
        savedSignature = sig;
        if (window.inesabaRedrawMarkers) window.inesabaRedrawMarkers();
    }

    // 「保存済み」の一覧（チップには出さず、左の縦の列・下のタブ・アカウントのメニューから開く）。
    // ゲームのホームも、いちばん上に並べる（Google マップの「自宅」が保存済みの中にあるのと同じ。
    // 左の列に「ホーム」を置くと、最初の画面に戻るボタンに見えてしまうため）
    function setupSavedCategory() {
        S.CATEGORIES.unshift({
            key: 'saved', label: '保存済み', icon: S.GLYPHS.flagFill, sets: [], hidden: true, tab: true,
            count: function () { return me.linked ? me.homes.length + me.saves.length : 0; },
            match: function (setKey, obj) { return setKey === 'wm_home' || setKey === 'wm_pins' || isMarkerSaved(setKey, obj); },
            items: function () { return homeItems().concat(savedItems()); }
        });
        S.CATEGORIES.push({
            // Google マップの「現在地の共有」にあたるもの。地図のマーカーはどれも当てはまらないので、
            // 選んでいる間は場所のピンが薄くなり、プレイヤーの顔が目立つ。
            // PC は左の縦の列から、スマホは下のタブから開く（tab … 一覧のシートをタブの上に乗せる。custom-search.js）
            key: 'players', label: 'プレイヤー', icon: ICON.players, sets: [], hidden: true, tab: true,
            count: function () { return onlinePlayers().length; },
            match: function () { return false; },
            items: playerItems,
            header: playerFacesRow
        });
    }

    // ---- 「プレイヤー」の一覧（左の縦の列から開く）----
    // 自分は入れない。ゲームのメニューで地図から隠れている人は、もともと Dynmap の players に入ってこない
    function playerWorldName(p) {
        var w = p.location && p.location.world;
        return w && w.name ? w.name : w;
    }

    function onlinePlayers() {
        var list = [];
        var players = d.players || {};
        for (var k in players) {
            var p = players[k];
            if (p && p.location && p.account && !isSelf(p)) list.push(p);
        }
        return list;
    }

    // 押したら、そのプレイヤーの詳細（いる場所・方角と距離・体力と防具）を開き、地図をその人へ動かす
    function showPlayer(p) {
        if (playerWorldName(p) !== d.world.name) { toast(playerName(p) + ' さんは ' + worldTitle(playerWorldName(p)) + ' のワールドにいます'); return; }
        openPlayer(p);
        S.setViewInVisibleArea(d.getProjection().fromLocationToLatLng(p.location), Math.max(d.map.getZoom(), 4));
    }

    function playerItems() {
        return onlinePlayers().map(function (p) {
            var name = playerName(p);
            var role = roleOf(p);
            var here = playerWorldName(p) === d.world.name;
            var city = here ? S.findCityArea(p.location.x, p.location.z) : null;
            var it = {
                obj: {
                    x: p.location.x, y: p.location.y, z: p.location.z, label: esc(name), desc: '',
                    player: { account: p.account, health: p.health, armor: p.armor }
                },
                id: 'player:' + p.account, type: 'marker', label: esc(name),
                setName: role ? role.label : 'プレイヤー', setKey: 'player', setId: 'player',
                // 一覧の下の段：いる場所（市町村・字）。ほかのワールドならワールドの名前
                subText: here ? (city ? S.htmlToText(city.label) : '') : worldTitle(playerWorldName(p)) + ' のワールド'
            };
            it.open = function () { showPlayer(p); };
            return it;
        });
    }

    // 一覧の上の、顔の横一列（Google マップの「現在地の共有」の画面の上と同じ）。押すとその人へ
    function playerFacesRow(hits) {
        var players = onlinePlayers();
        if (!players.length) return null;
        var row = document.createElement('div');
        row.className = 'wm-player-faces';
        row.setAttribute('role', 'list');
        players.forEach(function (p) {
            var name = playerName(p);
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'wm-player-face';
            b.setAttribute('role', 'listitem');
            b.title = name;
            b.innerHTML = ringedAvatarHtml(p.account, 52, 0) + '<span class="wm-player-face-name">' + esc(name) + '</span>';
            b.addEventListener('click', function (e) {
                e.stopPropagation();
                showPlayer(p);
            });
            row.appendChild(b);
        });
        return row;
    }

    function worldTitle(w) { return (d.worlds && d.worlds[w] && d.worlds[w].title) || w; }

    // ほかのワールドの場所：押すとそのワールドへ移ってから、ピンとして開く
    function remoteItem(name, world, x, y, z, sub) {
        var obj = { x: x, y: y == null ? 64 : y, z: z, label: esc(name), desc: '' };
        var it = { obj: obj, type: 'marker', label: esc(name), setName: sub, setKey: 'pin', setId: 'pin', world: world,
            subText: worldTitle(world) + ' のワールド' };
        it.open = function () { openInWorld(it); };
        return it;
    }

    // ゲームのホーム（ホーム1〜4）。保存済みの一覧のいちばん上に並べる
    function homeItems() {
        var sets = window.dynmapmarkersets || {};
        var here = d.world.name;
        return (me.homes || []).map(function (h) {
            var m = sets.wm_home && sets.wm_home.markers['h' + h.slot];
            if (h.world === here && m) return { obj: m, id: 'h' + h.slot, type: 'marker', label: m.label, setName: 'ホーム', setKey: 'wm_home', setId: 'wm_home' };
            return remoteItem('ホーム' + h.slot, h.world, h.x, h.y, h.z, 'ホーム');
        });
    }

    // 保存した場所（新しい順）。保存済みの一覧で、ホームの下に並べる
    function savedItems() {
        var list = [];
        var sets = window.dynmapmarkersets || {};
        var here = d.world.name;
        (me.saves || []).forEach(function (s) {
            var hit = null;
            if (s.world === here) {
                if (s.ref.indexOf('place:') === 0) {
                    var pm = findPlaceMarker(Number(s.ref.slice(6)));
                    if (pm) hit = { obj: pm.obj, id: 'p' + pm.obj.place.id, type: 'marker', label: pm.obj.label, setName: pm.setName, setKey: pm.setKey, setId: pm.setKey };
                } else if (s.ref.indexOf('pin:') === 0) {
                    var pin = sets.wm_pins && sets.wm_pins.markers['s' + s.id];
                    if (pin) hit = { obj: pin, id: 's' + s.id, type: 'marker', label: pin.label, setName: '保存したピン', setKey: 'wm_pins', setId: 'wm_pins' };
                } else {
                    // marker:<種類>:<セット>/<ID>
                    var rest = s.ref.slice(7), i = rest.indexOf(':'), type = rest.slice(0, i), key = rest.slice(i + 1);
                    var j = key.indexOf('/'), setKey = key.slice(0, j), id = key.slice(j + 1);
                    var coll = sets[setKey] && sets[setKey][TYPE_COLLECTIONS[type]];
                    var o = coll && coll[id];
                    if (o) hit = { obj: o, id: id, type: type, label: o.label || esc(s.name), setName: sets[setKey].label || setKey, setKey: setKey, setId: setKey };
                }
            }
            list.push(hit || remoteItem(s.name, s.world, s.x, s.y, s.z, '保存した場所'));
        });
        return list;
    }

    // ほかのワールドの場所へ移って開く
    function openInWorld(item) {
        var w = d.worlds && d.worlds[item.world];
        if (!w) { toast('そのワールドの地図はありません', true); return; }
        var map = w.defaultmap;
        if (!map && w.maps) for (var k in w.maps) { map = w.maps[k]; break; }
        if (!map) { toast('そのワールドの地図はありません', true); return; }
        var loc = { x: item.obj.x, y: item.obj.y, z: item.obj.z };
        d.selectMapAndPan(map, loc);
        setTimeout(function () {
            S.showDetailPanel(item);
            S.navigateToMarker(item);
        }, 600);
    }

    // ============================================================
    //  現在地
    // ============================================================
    var dotMarker = null;

    function setupLocateButton() {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'wm-locate';
        btn.title = '現在地（ゲームの中の自分の位置）';
        btn.setAttribute('aria-label', '現在地');
        btn.innerHTML = svg(ICON.locate);
        document.body.appendChild(btn);
        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            onLocateClick();
        });
    }

    function setLocateState(state) {
        locateState = state;
        var btn = document.getElementById('wm-locate');
        if (btn) {
            btn.classList.toggle('active', state !== 'off');
            btn.classList.toggle('follow', state === 'follow');
            btn.title = state === 'follow' ? '現在地についていく（地図を動かすとやめます）' : '現在地（ゲームの中の自分の位置）';
        }
    }

    function onLocateClick() {
        if (!me.linked) { openLinkDialog('現在地を出すには、ゲームとの連携が必要です'); return; }
        fetchPosition().then(function () {
            if (!position) {
                setLocateState('off');
                toast('ゲームに入っていないため、現在地がわかりません', true);
                return;
            }
            setLocateState(locateState === 'centered' ? 'follow' : 'centered');
            centerOnPosition(true);
            if (locateState === 'follow') toast('現在地についていきます（地図を動かすとやめます）');
        });
    }

    // 自分の位置へ地図を動かす（別のワールドにいるときは、そのワールドに切り替える）
    function centerOnPosition(zoomIn) {
        if (!position) return;
        var loc = { x: position.x, y: position.y, z: position.z };
        if (position.world !== d.world.name) {
            var w = d.worlds && d.worlds[position.world];
            var map = w && (w.defaultmap || (function () { for (var k in w.maps) return w.maps[k]; })());
            if (!map) { toast('今いるワールドの地図はありません', true); setLocateState('off'); return; }
            d.selectMapAndPan(map, loc);
            return;
        }
        var latlng = d.getProjection().fromLocationToLatLng(loc);
        var zoom = zoomIn ? Math.max(d.map.getZoom(), 4) : d.map.getZoom();
        S.setViewInVisibleArea(latlng, zoom);
    }

    function fetchPosition() {
        if (!me.linked) { position = null; setDotTarget(); return Promise.resolve(); }
        return api('GET', '/position').then(function (p) {
            position = p && p.online ? p : null;
            setDotTarget();   // 「ついていく」も、ここで動かし始める点に合わせる（drawDot）
            if (!position && locateState !== 'off') setLocateState('off');
        }, function (e) {
            if (e.status === 401) setMe(null);
        });
    }

    function positionLoop() {
        // ゲームに入っている間は 1 秒おき（青い点・「ついていく」・経路のナビが、プラグインが送るたびに動くように）。
        // 次は答えが届いてから数えるので、間隔はプラグインの 1 秒より少し長くなる。短いと同じ位置を 2 回受け取り、
        // その間だけ点が止まって見える
        var wait = position ? POS_POLL_MS : POS_POLL_OFFLINE_MS;
        var job = (!document.hidden && me.linked) ? fetchPosition() : Promise.resolve();
        job.then(function () { setTimeout(positionLoop, wait); }, function () { setTimeout(positionLoop, wait); });
    }

    // 検索の距離（custom-search.js）・経路とナビ（route.js）が使う。同じワールドにいるときだけ。yaw は向き（0 が南、90 が西）
    window.inesabaCurrentLocation = function () {
        if (!position || !d || position.world !== d.world.name) return null;
        return { x: position.x, y: position.y, z: position.z, yaw: position.yaw };
    };

    // 青い点と、向いている方向の扇形。
    // 位置は 1 秒おきにしか届かないので、今描いている場所から新しい場所へ、次が届くまでの時間をかけて動かす
    // （向きも短い方へ回す）。届いた位置より 1 回分あとを追う形になるが、カクカクしない。
    // 「ついていく」と経路のナビ（route.js）も、この動いている位置に合わせる
    var shown = null;          // 今描いている位置 { world, x, y, z, yaw }
    var dotAnim = null;        // { from, to, start, dur }
    var dotRaf = 0;
    var lastPosAt = 0;         // 前に位置が届いた時刻
    var DOT_JUMP = 64;         // 一度にこれより遠くへ動いたら（テレポートなど）、動かさずに飛ぶ（ブロック）

    function clearDot() {
        if (dotMarker) { d.map.removeLayer(dotMarker); dotMarker = null; }
        shown = null;
        dotAnim = null;
        if (dotRaf) { cancelAnimationFrame(dotRaf); dotRaf = 0; }
    }

    // 新しい位置が届いたとき
    function setDotTarget() {
        if (!d || !d.map) return;
        if (!position || position.world !== d.world.name) { clearDot(); return; }
        var now = performance.now();
        var interval = lastPosAt ? now - lastPosAt : 0;
        lastPosAt = now;
        var target = { world: position.world, x: position.x, y: position.y, z: position.z, yaw: typeof position.yaw === 'number' ? position.yaw : 0 };
        var far = shown && Math.sqrt((target.x - shown.x) * (target.x - shown.x) + (target.z - shown.z) * (target.z - shown.z)) > DOT_JUMP;
        if (!shown || shown.world !== target.world || far || !interval || document.hidden) {
            shown = target;
            dotAnim = null;
            drawDot();
            return;
        }
        dotAnim = { from: $.extend({}, shown), to: target, start: now, dur: Math.max(200, Math.min(interval, 3000)) };
        if (!dotRaf) dotRaf = requestAnimationFrame(dotFrame);
    }

    function dotFrame(t) {
        dotRaf = 0;
        if (!dotAnim) return;
        var k = Math.max(0, Math.min(1, (t - dotAnim.start) / dotAnim.dur));
        var a = dotAnim.from, b = dotAnim.to;
        var turn = ((b.yaw - a.yaw) % 360 + 540) % 360 - 180;   // 短い方へ回す
        shown = {
            world: b.world,
            x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k,
            yaw: a.yaw + turn * k
        };
        drawDot();
        if (k < 1) dotRaf = requestAnimationFrame(dotFrame);
        else dotAnim = null;
    }

    // 地図の種類・ズームが変わったときなど、今の位置のまま描き直す
    function updateDot() {
        if (!d || !d.map) return;
        if (!position || position.world !== d.world.name) { clearDot(); return; }
        if (!shown) shown = { world: position.world, x: position.x, y: position.y, z: position.z, yaw: position.yaw || 0 };
        drawDot();
    }

    function drawDot() {
        var latlng = d.getProjection().fromLocationToLatLng({ x: shown.x, y: shown.y, z: shown.z });
        if (!dotMarker) {
            dotMarker = L.marker(latlng, {
                icon: L.divIcon({ className: 'wm-location', html: '<div class="wm-loc-cone"></div><div class="wm-loc-dot"></div>', iconSize: [24, 24], iconAnchor: [12, 12] }),
                interactive: false, keyboard: false, zIndexOffset: 25000
            }).addTo(d.map);
        } else {
            dotMarker.setLatLng(latlng);
        }
        // マイクラの向き（yaw）：0 が南（+Z）、90 が西（-X）。地図の向きは地図の種類で違うので、画面の上で測る
        var rad = shown.yaw * Math.PI / 180;
        var ahead = { x: shown.x - Math.sin(rad) * 16, y: shown.y, z: shown.z + Math.cos(rad) * 16 };
        var p0 = d.map.latLngToContainerPoint(latlng);
        var p1 = d.map.latLngToContainerPoint(d.getProjection().fromLocationToLatLng(ahead));
        var deg = Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180 / Math.PI + 90;
        var el = dotMarker.getElement && dotMarker.getElement();
        var cone = el && el.querySelector('.wm-loc-cone');
        if (cone) cone.style.transform = 'rotate(' + deg.toFixed(1) + 'deg)';
        // 「ついていく」：動いている位置を、見えている部分の真ん中に（毎回アニメーションなしで合わせる）
        if (locateState === 'follow') {
            var map = d.map, size = map.getSize(), zoom = map.getZoom();
            var r = S.visibleMapRect ? S.visibleMapRect() : { left: 0, top: 0, right: size.x, bottom: size.y };
            var pt = map.project(latlng, zoom);
            map.setView(map.unproject(L.point(pt.x - ((r.left + r.right) / 2 - size.x / 2), pt.y - ((r.top + r.bottom) / 2 - size.y / 2)), zoom), zoom, { animate: false });
        }
        // 経路のナビ（route.js）に知らせる
        document.dispatchEvent(new CustomEvent('inesaba:location', { detail: { x: shown.x, y: shown.y, z: shown.z, yaw: shown.yaw } }));
    }

    // 今描いている（動かしている途中の）位置。経路のナビが、地図・矢印を滑らかに動かすのに使う
    window.inesabaShownLocation = function () {
        if (!shown || !d || shown.world !== d.world.name) return null;
        return { x: shown.x, y: shown.y, z: shown.z, yaw: shown.yaw };
    };

    // ============================================================
    //  ほかのプレイヤー（Dynmap が配る位置）を、Google マップの「現在地の共有」と同じ形で出す。
    //  大きめの丸い顔に、下向きの小さなとがり（先がいる場所）。右に名前と、役職（鯖主・管理者・ヘルパーだけ）。
    //  連携している本人はピンにせず、現在地の青い点だけ。
    //  Dynmap 本体のプレイヤー表示（.playerMarker）は CSS で隠す（body.wm-player-pins の間だけ）
    // ============================================================
    var playerPins = {};        // アカウント名 → Leaflet のマーカー
    var playerRoles = {};       // アカウント名（小文字）→ owner / admin / helper（API が LuckPerms から読む）
    var followAccount = null;   // 「ついていく」中のプレイヤー
    var selectedAccount = null; // 詳細を開いているプレイヤー
    var PLAYER_LABEL_MIN_ZOOM = 4;   // これより引いているときは名前を出さない（顔だけ）
    var ROLES_POLL_MS = 5 * 60000;
    var ROLE_STYLE = {
        owner: { label: '鯖主', color: '#65318e' },
        admin: { label: '管理者', color: '#d93025' },
        helper: { label: 'ヘルパー', color: '#3b5bdb' }
    };

    function setupPlayerPins() {
        document.body.classList.add('wm-player-pins');
        $(d).bind('playeradded playerupdated', function (e, p) { updatePlayerPin(p); schedulePlayerLayout(); });
        $(d).bind('playerremoved', function (e, p) {
            if (!p) return;
            if (followAccount === p.account) {
                toast(S.htmlToText(p.name || p.account) + ' さんが地図から見えなくなりました（屋内・地下・ログアウト）');
                setFollow(null);
            }
            removePlayerPin(p.account);
        });
        $(d).bind('mapchanged worldchanged', function () { refreshPlayerPins(); });
        d.map.on('zoomend moveend', schedulePlayerLayout);
        d.map.on('dragstart', function () { if (followAccount) setFollow(null); });
        loadRoles();
        setInterval(function () { if (!document.hidden) loadRoles(); }, ROLES_POLL_MS);
        refreshPlayerPins();
    }

    function loadRoles() {
        fetch(API + '/roles').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
            if (!j || !j.roles) return;
            var changed = JSON.stringify(j.roles) !== JSON.stringify(playerRoles);
            playerRoles = j.roles;
            if (changed) refreshPlayerPins();
        }).catch(function () { /* 役職が読めなくても、名前だけで出す */ });
    }

    function roleOf(p) {
        var key = p && p.account ? String(p.account).toLowerCase() : '';
        return ROLE_STYLE[playerRoles[key]] || null;
    }

    function playerName(p) {
        return S.htmlToText(p.name || p.account) || p.account;
    }

    function isSelf(p) {
        return !!(me.linked && me.name && p.account && String(p.account).toLowerCase() === String(me.name).toLowerCase());
    }

    function playerIcon(p) {
        var name = playerName(p);
        var role = roleOf(p);
        return L.divIcon({
            className: 'wm-player',
            iconSize: [0, 0],
            iconAnchor: [0, 0],
            html: '<div class="wm-player-avatar">' +
                '<span class="wm-player-initial">' + esc(String(name).charAt(0).toUpperCase()) + '</span>' +
                '<img src="' + esc(faceUrl(p.account)) + '" alt="" onerror="this.remove()"></div>' +
                '<div class="wm-player-label"><span class="wm-player-name">' + esc(name) + '</span>' +
                (role ? '<span class="wm-player-role" style="background:' + role.color + '">' + esc(role.label) + '</span>' : '') +
                '</div>'
        });
    }

    function updatePlayerPin(p) {
        if (!p || !p.location || !p.account) return;
        if (isSelf(p) || p.location.world !== d.world) { removePlayerPin(p.account); return; }
        var latlng = d.getProjection().fromLocationToLatLng(p.location);
        var pin = playerPins[p.account];
        if (!pin) {
            pin = L.marker(latlng, { icon: playerIcon(p), zIndexOffset: 15000, keyboard: false });
            pin.on('click', function (ev) {
                if (ev && ev.originalEvent) L.DomEvent.stop(ev.originalEvent);
                openPlayer(pin._wmPlayer);
            });
            pin.addTo(d.map);
            playerPins[p.account] = pin;
            markSelectedPlayer();
        } else {
            pin.setLatLng(latlng);
        }
        pin._wmPlayer = p;
        // 開いている詳細のプレイヤーなら、詳細の座標も追いかける。ついていく中なら地図も動かす
        if (selectedAccount === p.account) {
            var sel = S.selectedItem();
            if (sel && sel.setKey === 'player' && sel.obj && sel.obj.player && sel.obj.player.account === p.account) {
                sel.obj.x = p.location.x; sel.obj.y = p.location.y; sel.obj.z = p.location.z;
            } else {
                selectedAccount = null;
                markSelectedPlayer();
            }
        }
        if (followAccount === p.account) {
            if (!document.body.classList.contains('detail-active') || selectedAccount !== p.account) setFollow(null);
            else S.setViewInVisibleArea(latlng, d.map.getZoom());
        }
    }

    function removePlayerPin(account) {
        var pin = playerPins[account];
        if (pin) { d.map.removeLayer(pin); delete playerPins[account]; }
    }

    // ワールド・地図を変えたとき・連携が変わったとき（本人のピンを出す／消す）・役職が変わったときに作り直す
    function refreshPlayerPins() {
        if (!document.body.classList.contains('wm-player-pins')) return;
        Object.keys(playerPins).forEach(removePlayerPin);
        var players = d.players || {};
        for (var k in players) updatePlayerPin(players[k]);
        schedulePlayerLayout();
    }

    // 名前の出し方：引いているときは出さない。ほかのプレイヤーの顔・名前と重なる名前は隠す（顔はいつも出す）。
    // 開いているプレイヤーの名前は、いつも出す
    var playerLayoutQueued = false;
    function schedulePlayerLayout() {
        if (playerLayoutQueued) return;
        playerLayoutQueued = true;
        setTimeout(function () { playerLayoutQueued = false; layoutPlayerLabels(); }, 0);
    }

    function layoutPlayerLabels() {
        var zoomedOut = d.map.getZoom() < PLAYER_LABEL_MIN_ZOOM;
        var items = [];
        Object.keys(playerPins).forEach(function (acct) {
            var el = playerPins[acct].getElement && playerPins[acct].getElement();
            if (!el) return;
            var role = playerRoles[String(acct).toLowerCase()];
            items.push({ el: el, acct: acct, rank: acct === selectedAccount ? 9 : (role === 'owner' ? 3 : role === 'admin' ? 2 : role === 'helper' ? 1 : 0) });
        });
        items.sort(function (a, b) { return b.rank - a.rank || (a.acct < b.acct ? -1 : 1); });
        var placed = [];
        // 顔はどれも出すので、先に全部の顔を置き場所に入れる
        items.forEach(function (it) {
            var av = it.el.querySelector('.wm-player-avatar');
            if (av) it.avatar = av.getBoundingClientRect();
            if (it.avatar) placed.push(it.avatar);
        });
        function hit(r) {
            for (var i = 0; i < placed.length; i++) {
                var b = placed[i];
                if (b === r) continue;
                if (r.left < b.right + 2 && r.right + 2 > b.left && r.top < b.bottom + 2 && r.bottom + 2 > b.top) return true;
            }
            return false;
        }
        items.forEach(function (it) {
            var label = it.el.querySelector('.wm-player-label');
            if (!label) return;
            it.el.classList.remove('label-hidden');
            if (it.acct !== selectedAccount && zoomedOut) { it.el.classList.add('label-hidden'); return; }
            var r = label.getBoundingClientRect();
            if (it.acct !== selectedAccount && hit(r)) { it.el.classList.add('label-hidden'); return; }
            placed.push(r);
        });
    }

    // 詳細を開いているプレイヤーのピンに印（赤いピンの代わりに、顔を大きく）
    function markSelectedPlayer() {
        Object.keys(playerPins).forEach(function (acct) {
            var el = playerPins[acct].getElement && playerPins[acct].getElement();
            if (el) el.classList.toggle('is-selected', acct === selectedAccount);
            playerPins[acct].setZIndexOffset(acct === selectedAccount ? 16000 : 15000);
        });
    }

    // プレイヤーのピンを押したら、詳細（体力・住所・最寄り駅・座標など。ついていくボタン）を出す
    function openPlayer(p) {
        if (!p || !p.location) return;
        var name = playerName(p);
        var role = roleOf(p);
        var item = {
            obj: {
                x: p.location.x, y: p.location.y, z: p.location.z, label: esc(name), desc: '',
                player: { account: p.account, health: p.health, armor: p.armor }
            },
            type: 'marker', label: esc(name), setName: role ? role.label : 'プレイヤー', setKey: 'player', setId: 'player'
        };
        if (followAccount && followAccount !== p.account) setFollow(null);
        selectedAccount = p.account;
        S.showDetailPanel(item);
        markSelectedPlayer();
        schedulePlayerLayout();
    }

    // ついていく（そのプレイヤーが動くと地図も動く）。null でやめる
    function setFollow(account) {
        followAccount = account;
        var sel = S.selectedItem();
        if (sel && sel.setKey === 'player') S.refreshDetail();
        if (account && playerPins[account]) S.setViewInVisibleArea(playerPins[account].getLatLng(), Math.max(d.map.getZoom(), 4));
    }

    // 詳細を閉じたら、選んでいる印とついていくをやめる
    function watchDetailClose() {
        var panel = document.getElementById('detail-panel');
        if (!panel || !window.MutationObserver) return;
        new MutationObserver(function () {
            if (!document.body.classList.contains('detail-active') && (selectedAccount || followAccount)) {
                selectedAccount = null;
                followAccount = null;
                markSelectedPlayer();
                schedulePlayerLayout();
            }
        }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }

    // ============================================================
    //  詳細パネルへの追加（custom-search.js から呼ばれる）
    // ============================================================
    function installHooks() {
        // 「保存」ボタン
        window.inesabaDetailButtons = function (item) {
            if (item.setKey === 'player' && item.obj && item.obj.player) {
                var on = followAccount === item.obj.player.account;
                return [{ id: 'wm-follow', label: on ? 'ついていくのをやめる' : 'ついていく', svg: ICON.follow, active: on }];
            }
            var ref = savedRefFor(item);
            if (!ref) return [];
            var saved = !!savedRefs[ref];
            return [{ id: 'wm-save', label: saved ? '保存済み' : '保存', svg: S.GLYPHS.bookmark, active: saved }];
        };
        window.inesabaDetailAction = function (action, item) {
            if (action === 'wm-save') toggleSave(item);
            if (action === 'wm-follow' && item.obj && item.obj.player) {
                var acct = item.obj.player.account;
                setFollow(followAccount === acct ? null : acct);
            }
        };

        // 現在地からの距離・方角・時間
        window.inesabaDetailRows = function (item, point, row) {
            // プレイヤーの体力・防具（Google マップの現在地の共有でいう、バッテリー残量にあたるもの）。
            // マイクラのハートと防具のアイコンで示し、「体力」「防具」の言葉は title に回す
            var pl = item.obj && item.obj.player;
            if (pl && typeof pl.health === 'number') {
                row(ICON.heart, Math.round(pl.health) + ' / 20' + (typeof pl.armor === 'number' && pl.armor > 0
                    ? '<span class="detail-meta">' + svg(ICON.armor, 'detail-meta-icon') + Math.round(pl.armor) + ' / 20</span>' : ''),
                    '', '', typeof pl.armor === 'number' && pl.armor > 0 ? '体力・防具' : '体力');
            }
            // 現在地から：照準（現在地のボタンと同じ絵）＋その場所の向きの矢印＋距離。「約」や時間は出さない
            var here = window.inesabaCurrentLocation();
            if (!here || !point) return;
            if (item.obj && item.obj.world && item.obj.world !== d.world.name) return;
            var dx = point.x - here.x, dz = point.z - here.z;
            var dist = Math.sqrt(dx * dx + dz * dz);
            if (dist < 2) { row(ICON.locate, 'すぐそば', '', '', '現在地から'); return; }
            row(ICON.locate, '<span class="detail-meta detail-meta-lead">' + S.dirArrowHtml(dx, dz) + '</span>' + S.formatNumber(dist) + ' ブロック',
                '', '', '現在地から');
        };

        // リアクション（情報の行の下。数はあとから届く）
        window.inesabaDetailReactions = function (item) {
            var o = item.obj || {};
            return o.place ? reactionsHtml(o.place) : '';
        };

        // 場所の情報（修正の提案・オーナーとして登録など）
        window.inesabaDetailSection = function (item) {
            var o = item.obj || {};
            var key = item.setKey || item.setId;
            if (o.place) {
                var cat = S.getCategory(o.place.category);
                var adminOnly = cat && cat.adminOnly && !me.isAdmin;
                return '<div class="wm-place-info">' +
                    '<div class="wm-place-info-title">この場所の情報</div>' +
                    (adminOnly
                        ? '<p class="wm-place-note">交通の場所は、運営だけが変更できます。</p>'
                        : '<div class="wm-place-actions">' +
                        '<button type="button" class="wm-chip-btn" data-wm="edit">' + svg(ICON.edit) + '<span>' + (me.isAdmin ? '編集する' : '情報の修正を提案') + '</span></button>' +
                        '<button type="button" class="wm-chip-btn" data-wm="remove">' + svg(ICON.flag) + '<span>' + (me.isAdmin ? '地図から消す' : 'なくなったことを報告') + '</span></button>' +
                        (me.isAdmin ? '<button type="button" class="wm-chip-btn" data-wm="image">' + svg(ICON.image) + '<span>' + (o.place.image ? '画像を変える' : '画像を設定') + '</span></button>' : '') +
                        '</div>') +
                    '<div class="wm-access" data-place="' + o.place.id + '"></div></div>';
            }
            if (key === 'pin' || key === 'wm_pins') {
                return '<div class="wm-place-info"><div class="wm-place-actions">' +
                    '<button type="button" class="wm-chip-btn" data-wm="add-here">' + svg(ICON.add) + '<span>ここに場所を追加</span></button>' +
                    '</div></div>';
            }
            return '';
        };

        window.inesabaDetailBind = function (panel, item, point) {
            var o = item.obj || {};
            if (o.player) {
                var title = panel.querySelector('.detail-title');
                if (title && !title.querySelector('.wm-avatar')) title.insertAdjacentHTML('afterbegin', avatarHtml(o.player.account, 28));
            }
            panel.querySelectorAll('[data-wm]').forEach(function (b) {
                b.addEventListener('click', function (e) {
                    e.stopPropagation();
                    var what = this.getAttribute('data-wm');
                    if (what === 'edit') openPlaceForm({ mode: 'edit', place: o.place });
                    else if (what === 'remove') openRemoveForm(o.place);
                    else if (what === 'image') openImageForm(o.place);
                    else if (what === 'add-here') addPlaceAt({ x: point.x, z: point.z });
                });
            });
            var reactLine = placeReactionLine(panel, o.place);
            var reactBox = panel.querySelector('.wm-reactions');
            if (reactBox && o.place) bindReactions(reactBox, o.place, reactLine);
            // オーナーとして登録・非公開にする（連携している人の土地のときだけ。あとから届く）
            var box = panel.querySelector('.wm-access');
            if (box && o.place && me.linked) {
                api('GET', '/places/' + o.place.id + '/access').then(function (a) {
                    if (!document.body.contains(box)) return;
                    var html = '';
                    if (a.isOwner) html += '<p class="wm-place-note">あなたはこの場所のオーナーです。説明の変更はすぐ反映されます。</p>';
                    if (a.canClaim) html += '<button type="button" class="wm-chip-btn primary" data-acc="claim">' + svg(ICON.key) + '<span>オーナーとして登録</span></button>';
                    if (a.canHide) html += '<button type="button" class="wm-chip-btn" data-acc="hide">' + svg(ICON.hide) + '<span>非公開にする</span></button>';
                    if (a.canClaim) html += '<p class="wm-place-note">この場所はあなたの土地にあります。オーナーとして登録すると、説明をすぐ直せます。</p>';
                    box.innerHTML = html;
                    box.querySelectorAll('[data-acc]').forEach(function (b) {
                        b.addEventListener('click', function (e) {
                            e.stopPropagation();
                            if (this.getAttribute('data-acc') === 'claim') claimPlace(o.place);
                            else confirmHide(o.place);
                        });
                    });
                }, function () { /* 何も出さない */ });
            }
        };
    }

    // ---- リアクション（いねさばのクチコミ）----
    // 荒らしや批判で人がいなくならないように、前向きな決まったものだけ（低い評価や、自由に書ける文はない）。1 人が 1 か所に 1 つ。
    // 見せ方は Google マップのクチコミに合わせる：
    //   名前の下      … 多い順に 3 つまで重ねた絵文字と「16 件のリアクション」（押すとリアクション欄へ）
    //   リアクション欄 … 情報の行の下。種類ごとの棒グラフと大きな合計、自分の顔と 4 つの絵文字のボタン
    //                    （押すとそのリアクション、同じものをもう一度押すと取り消し）
    //   一覧・付近    … 絵文字と合計
    // 種類の名前（「好き」など）と、誰が押したかは画面に出さない（名前は読み上げ用の aria-label だけ）
    var REACTIONS = [
        { key: 'heart', emoji: '❤️', label: '好き' },
        { key: 'good', emoji: '👍', label: 'いいね' },
        { key: 'thanks', emoji: '🙏', label: 'ありがとう' },
        { key: 'yummy', emoji: '😋', label: 'おいしい' }
    ];

    // 一覧・付近のスポットの数は、場所ごとに聞く（まとめて返す API はまだない）。
    // 同じ場所を何度も聞かないよう 5 分覚えておき、同時に聞くのは 4 件まで
    var REACT_CACHE_MS = 5 * 60 * 1000;
    var REACT_PARALLEL = 4;
    var reactCache = {};      // 場所の id → { counts, total, at }
    var reactInflight = {};   // 場所の id → 聞いている途中の Promise
    var reactQueue = [];
    var reactActive = 0;

    function topReactions(counts, n) {
        return REACTIONS.filter(function (r) { return counts[r.key] > 0; })
            .sort(function (a, b) { return counts[b.key] - counts[a.key]; })
            .slice(0, n);
    }

    function reactStackHtml(counts, n) {
        return '<span class="wm-react-stack">' + topReactions(counts, n).map(function (r) {
            return '<span class="wm-react-emoji">' + r.emoji + '</span>';
        }).join('') + '</span>';
    }

    function rememberReactions(id, r) {
        reactCache[id] = { counts: Object.assign({}, r.counts || {}), total: r.total || 0, at: Date.now() };
    }

    function pumpReactQueue() {
        while (reactActive < REACT_PARALLEL && reactQueue.length) {
            var job = reactQueue.shift();
            reactActive++;
            job().then(onJobDone, onJobDone);
        }
        function onJobDone() {
            reactActive--;
            pumpReactQueue();
        }
    }

    function loadReactions(id) {
        var c = reactCache[id];
        if (c && Date.now() - c.at < REACT_CACHE_MS) return Promise.resolve(c);
        if (reactInflight[id]) return reactInflight[id];
        var p = new Promise(function (resolve, reject) {
            reactQueue.push(function () {
                return api('GET', '/places/' + id + '/reactions').then(function (r) {
                    rememberReactions(id, r);
                    resolve(reactCache[id]);
                }, reject);
            });
            pumpReactQueue();
        });
        reactInflight[id] = p;
        p.then(function () { delete reactInflight[id]; }, function () { delete reactInflight[id]; });
        return p;
    }

    // 一覧（.r-rate）・付近のスポット（.nearby-rate）の場所に、絵文字と合計を入れる（custom-search.js から呼ばれる）
    window.inesabaFillListReactions = function (root) {
        if (!S) return;   // まだ起動していない（数は次に一覧を出したときに入る）
        (root || document).querySelectorAll('.r-rate[data-place], .nearby-rate[data-place]').forEach(function (el) {
            var id = el.getAttribute('data-place');
            loadReactions(id).then(function (r) {
                if (!document.body.contains(el)) return;
                var nearby = el.classList.contains('nearby-rate');
                el.innerHTML = r.total > 0
                    ? reactStackHtml(r.counts, nearby ? 1 : 3) + '<span class="wm-react-total">' + S.formatNumber(r.total) + '</span>'
                    : '';
            }, function () { /* 数がわからなければ何も出さない */ });
        });
    };

    function reactionsHtml(place) {
        var face = me.linked
            ? ringedAvatarHtml(me.name, 40, guideLevel())
            : '<span class="wm-react-noface">' + svg(ICON.person) + '</span>';
        return '<div class="wm-reactions" data-place="' + place.id + '">' +
            '<div class="wm-react-title">リアクション</div>' +
            '<div class="wm-react-overview" hidden></div>' +
            '<div class="wm-react-mine">' + face +
            '<div class="wm-react-mine-body"><div class="wm-react-mine-label">この場所にリアクションする</div>' +
            '<div class="wm-react-choices" role="group" aria-label="リアクション">' + REACTIONS.map(function (r) {
                return '<button type="button" class="wm-react-choice" data-kind="' + r.key + '" aria-label="' + r.label + '" aria-pressed="false">' +
                    '<span class="wm-react-emoji">' + r.emoji + '</span></button>';
            }).join('') + '</div></div></div></div>';
    }

    // 名前の下の「絵文字・件数」の行（詳細を開くたびに作り直す。場所でないときは消すだけ）
    function placeReactionLine(panel, place) {
        var old = panel.querySelector('.wm-react-line');
        if (old) old.remove();
        if (!place) return null;
        var title = panel.querySelector('.detail-title');
        if (!title) return null;
        var line = document.createElement('button');
        line.type = 'button';
        line.className = 'wm-react-line';
        line.hidden = true;
        line.addEventListener('click', function (e) {
            e.stopPropagation();
            var sec = panel.querySelector('.wm-reactions');
            if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        title.insertAdjacentElement('afterend', line);
        return line;
    }

    function bindReactions(box, place, line) {
        var cached = reactCache[place.id];
        var state = { counts: cached ? Object.assign({}, cached.counts) : {}, total: cached ? cached.total : 0, mine: null, own: false };
        var overview = box.querySelector('.wm-react-overview');
        var choices = box.querySelectorAll('.wm-react-choice');

        function render() {
            box.classList.toggle('own', state.own);
            choices.forEach(function (b) {
                var on = b.getAttribute('data-kind') === state.mine;
                b.classList.toggle('active', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
            if (state.total > 0) {
                var max = 0;
                REACTIONS.forEach(function (r) { max = Math.max(max, state.counts[r.key] || 0); });
                overview.innerHTML = '<div class="wm-react-bars">' + REACTIONS.map(function (r) {
                    var n = state.counts[r.key] || 0;
                    return '<div class="wm-react-bar" aria-label="' + r.label + ' ' + n + '">' +
                        '<span class="wm-react-emoji">' + r.emoji + '</span>' +
                        '<span class="wm-react-track"><span style="width:' + (max ? Math.round(n / max * 100) : 0) + '%"></span></span>' +
                        '<span class="wm-react-n">' + S.formatNumber(n) + '</span></div>';
                }).join('') + '</div>' +
                    '<div class="wm-react-big"><div class="wm-react-big-num">' + S.formatNumber(state.total) + '</div>' +
                    reactStackHtml(state.counts, 3) + '<div class="wm-react-big-unit">件</div></div>';
                overview.hidden = false;
            } else {
                overview.innerHTML = '';
                overview.hidden = true;
            }
            if (line) {
                line.innerHTML = state.total > 0
                    ? reactStackHtml(state.counts, 3) + '<span class="wm-react-total">' + S.formatNumber(state.total) + '</span><span>件のリアクション</span>'
                    : '';
                line.hidden = !(state.total > 0);
            }
            rememberReactions(place.id, state);
        }

        // 押せるか（連携していない・自分の場所のときは案内を出して false）
        function canReact() {
            if (!me.linked) { openLinkDialog('リアクションするには、ゲームとの連携が必要です'); return false; }
            if (state.own) { toast('自分がオーナーの場所には押せません'); return false; }
            return true;
        }

        // kind にする（null なら取り消す）。先に見た目を変え、届かなかったら戻す
        function setReaction(kind, button) {
            var before = { counts: Object.assign({}, state.counts), total: state.total, mine: state.mine, own: state.own };
            if (state.mine) { state.counts[state.mine] = Math.max(0, (state.counts[state.mine] || 0) - 1); state.total--; }
            if (kind) { state.counts[kind] = (state.counts[kind] || 0) + 1; state.total++; }
            state.mine = kind;
            render();
            if (kind && button) {
                button.classList.remove('pop');
                void button.offsetWidth;   // アニメーションをもう一度
                button.classList.add('pop');
            }
            api('POST', '/places/' + place.id + '/reactions', { kind: kind }).then(function (r) {
                if (!document.body.contains(box)) return;
                state = r;
                render();
            }, function (err) {
                state = before;
                render();
                showError(err);
            });
        }

        choices.forEach(function (b) {
            b.addEventListener('click', function (e) {
                e.stopPropagation();
                if (!canReact()) return;
                var k = this.getAttribute('data-kind');
                setReaction(state.mine === k ? null : k, this);
            });
        });

        render();
        api('GET', '/places/' + place.id + '/reactions').then(function (r) {
            if (!document.body.contains(box)) return;
            state = r;
            render();
        }, function () { /* 数がわからなくても、ボタンは出しておく */ });
    }

    function claimPlace(place) {
        api('POST', '/places/' + place.id + '/claim', {}).then(function () {
            toast('オーナーとして登録しました');
            placesEtag = null;
            loadPlaces();
        }, showError);
    }

    function confirmHide(place) {
        openModal({
            title: '非公開にする',
            html: '<p>「' + esc(place.name) + '」を地図から隠します。</p>' +
                '<p class="wm-note">あなたの土地にある場所なので、すぐ非公開になります。あとでアカウントのメニューの「非公開にした場所」から戻せます。</p>' +
                '<div class="wm-actions"><button type="button" class="wm-btn" data-x="cancel">やめる</button>' +
                '<button type="button" class="wm-btn danger" data-x="ok">非公開にする</button></div>',
            onMount: function (body, close) {
                body.querySelector('[data-x="cancel"]').onclick = close;
                body.querySelector('[data-x="ok"]').onclick = function () {
                    this.disabled = true;
                    api('POST', '/places/' + place.id + '/hide', { hidden: true }).then(function () {
                        close();
                        toast('非公開にしました');
                        S.closeDetailPanel();
                        placesEtag = null;
                        loadPlaces();
                    }, function (e) { showError(e); close(); });
                };
            }
        });
    }

    // ============================================================
    //  場所の追加・修正の提案・なくなったことの報告
    // ============================================================
    function addPlaceAt(loc) {
        if (!me.linked) { openLinkDialog('場所を追加するには、ゲームとの連携が必要です'); return; }
        openPlaceForm({ mode: 'add', world: d.world.name, x: loc.x, z: loc.z });
    }

    // opts: { mode: 'add' | 'edit', place（edit のとき）, world, x, z }
    function openPlaceForm(opts) {
        if (!me.linked) { openLinkDialog('場所を登録・修正するには、ゲームとの連携が必要です'); return; }
        var edit = opts.mode === 'edit';
        var p = edit ? opts.place : null;
        var state = {
            name: p ? p.name : '',
            kana: p ? (p.kana || '') : '',
            category: p ? p.category : '',
            sub: p ? p.sub : '',
            description: p ? p.description : '',
            world: p ? p.world : opts.world,
            x: Math.round((p ? p.x : opts.x) * 10) / 10,
            y: p ? p.y : null,
            z: Math.round((p ? p.z : opts.z) * 10) / 10
        };
        var cats = S.CATEGORIES.filter(function (c) { return c.subs; });

        openModal({
            title: edit ? (me.isAdmin ? '場所を編集' : '情報の修正を提案') : '場所を追加',
            wide: true,
            keep: true,
            html:
                '<form class="wm-form" autocomplete="off">' +
                '<label class="wm-field"><span class="wm-label">名前</span>' +
                '<input type="text" name="name" maxlength="40" required placeholder="例: 白椿カフェ"></label>' +
                '<label class="wm-field"><span class="wm-label">よみ</span>' +
                '<input type="text" name="kana" maxlength="60" placeholder="例: しらつばかふぇ"></label>' +
                '<div class="wm-field"><span class="wm-label">カテゴリ</span><div class="wm-cat-grid">' +
                cats.map(function (c) {
                    var locked = c.adminOnly && !me.isAdmin;
                    return '<button type="button" class="wm-cat" data-cat="' + c.key + '"' + (locked ? ' disabled title="運営だけが追加できます"' : '') +
                        ' style="--cat-color:' + c.color + '">' + svg(c.icon) + '<span>' + esc(c.label) + '</span>' +
                        (locked ? '<small>運営のみ</small>' : '') + '</button>';
                }).join('') +
                '</div><div class="wm-sub-list"></div></div>' +
                '<label class="wm-field"><span class="wm-label">説明 <small class="wm-count"></small></span>' +
                '<textarea name="description" maxlength="300" rows="3" placeholder="どんな場所か（売っている物・使い方など）"></textarea></label>' +
                '<div class="wm-field"><span class="wm-label">場所</span>' +
                '<div class="wm-loc-row"><span class="wm-loc-text"></span>' +
                '<button type="button" class="wm-btn small" data-x="pick">' + svg(ICON.crosshair) + '地図で選び直す</button></div>' +
                '<div class="wm-land"></div></div>' +
                '<p class="wm-note wm-flow"></p>' +
                '<p class="wm-error" hidden></p>' +
                '<div class="wm-actions"><button type="button" class="wm-btn" data-x="cancel">やめる</button>' +
                '<button type="submit" class="wm-btn primary">' + (me.isAdmin ? (edit ? '保存する' : '追加する') : '申請する') + '</button></div>' +
                '</form>',
            onMount: function (body, close) {
                var form = body.querySelector('form');
                var nameInput = form.querySelector('[name="name"]');
                var kanaInput = form.querySelector('[name="kana"]');
                var descInput = form.querySelector('[name="description"]');
                var err = body.querySelector('.wm-error');
                nameInput.value = state.name;
                kanaInput.value = state.kana;
                descInput.value = state.description;

                function renderCount() {
                    body.querySelector('.wm-count').textContent = Array.from(descInput.value).length + ' / 300';
                }
                descInput.addEventListener('input', renderCount);
                renderCount();

                function renderCats() {
                    body.querySelectorAll('.wm-cat').forEach(function (b) {
                        b.classList.toggle('active', b.getAttribute('data-cat') === state.category);
                    });
                    var c = S.getCategory(state.category);
                    var box = body.querySelector('.wm-sub-list');
                    if (!c) { box.innerHTML = ''; return; }
                    box.innerHTML = c.subs.map(function (s) {
                        return '<button type="button" class="wm-sub' + (s.key === state.sub ? ' active' : '') + '" data-sub="' + s.key + '">' +
                            svg(S.GLYPHS[s.glyph]) + '<span>' + esc(s.label) + '</span></button>';
                    }).join('');
                    box.querySelectorAll('.wm-sub').forEach(function (b) {
                        b.onclick = function () { state.sub = this.getAttribute('data-sub'); renderCats(); renderFlow(); };
                    });
                }
                body.querySelectorAll('.wm-cat').forEach(function (b) {
                    b.onclick = function () {
                        var key = this.getAttribute('data-cat');
                        if (key !== state.category) state.sub = '';
                        state.category = key;
                        var c = S.getCategory(key);
                        if (c && c.subs.length === 1) state.sub = c.subs[0].key;
                        renderCats();
                        renderLand();
                        renderFlow();
                    };
                });
                renderCats();

                var land = null;
                function renderLoc() {
                    body.querySelector('.wm-loc-text').textContent = 'X ' + Math.round(state.x) + ' · Z ' + Math.round(state.z) +
                        (state.world !== d.world.name ? '（' + state.world + '）' : '');
                }
                function loadLand() {
                    land = null;
                    renderLand();
                    api('GET', '/land?world=' + encodeURIComponent(state.world) + '&x=' + state.x + '&z=' + state.z).then(function (l) {
                        land = l;
                        renderLand();
                        renderFlow();
                    }, function () { /* 土地がわからなくても申請はできる */ });
                }
                // 土地の持ち主のお知らせ
                function renderLand() {
                    var box = body.querySelector('.wm-land');
                    var c = S.getCategory(state.category);
                    if (!land || !land.region) { box.innerHTML = ''; box.className = 'wm-land'; return; }
                    var owners = land.owners.length ? land.owners.map(esc).join('、') : 'なし';
                    if (land.mine) {
                        box.className = 'wm-land mine';
                        box.innerHTML = 'あなたの土地です' + (c && c.ownerRule ? '。地図に出ると、あなたがこの場所のオーナーになります。' : '。');
                    } else if (land.owners.length) {
                        box.className = 'wm-land other';
                        box.innerHTML = '⚠ 他人の土地です（持ち主：' + owners + '）。個人の家は登録できません。' +
                            (land.plot ? '家を建てるための区画のようです。お店などでなければ登録しないでください。' : '');
                    } else {
                        box.className = 'wm-land';
                        box.innerHTML = '土地 ' + esc(land.region) + '（持ち主なし）';
                    }
                }
                // 申請のあとどうなるか
                function renderFlow() {
                    var t;
                    var g = me.guide || {};
                    if (me.isAdmin) t = '運営なので、すぐ地図に反映されます。';
                    else if (edit && g.instantEdit) t = 'いねさばガイド Lv' + g.level + ' なので、修正はすぐ地図に反映されます。';
                    else if (!edit && g.instantAdd) t = 'いねさばガイド Lv' + g.level + ' なので、追加はすぐ地図に反映されます。';
                    else if (edit && p.owner && land && land.mine) t = 'オーナーが説明だけを直したときは、すぐ反映されます。ほかの変更は運営が確認してから反映されます。';
                    else t = '運営が確認してから、地図に反映されます。承認待ちにできる申請は 5 件までです。';
                    body.querySelector('.wm-flow').textContent = t;
                }
                renderLoc();
                loadLand();
                renderFlow();

                body.querySelector('[data-x="cancel"]').onclick = close;
                body.querySelector('[data-x="pick"]').onclick = function () {
                    state.name = nameInput.value;
                    state.kana = kanaInput.value;
                    state.description = descInput.value;
                    hideModal();
                    pickOnMap({ x: state.x, z: state.z, world: state.world }, function (loc) {
                        showModal();
                        if (loc) {
                            state.x = Math.round(loc.x * 10) / 10;
                            state.z = Math.round(loc.z * 10) / 10;
                            state.world = d.world.name;
                            state.y = null;
                            renderLoc();
                            loadLand();
                        }
                    });
                };

                form.addEventListener('submit', function (e) {
                    e.preventDefault();
                    err.hidden = true;
                    var data = {
                        name: nameInput.value.trim(),
                        kana: kanaInput.value.trim(),
                        category: state.category,
                        sub: state.sub,
                        description: descInput.value,
                        world: state.world, x: state.x, y: state.y, z: state.z
                    };
                    if (!data.name) return showFormError('名前を入れてください');
                    if (!data.category || !data.sub) return showFormError('カテゴリを選んでください');
                    var submit = form.querySelector('[type="submit"]');
                    submit.disabled = true;
                    var body2 = edit ? { kind: 'edit', placeId: p.id, data: data } : { kind: 'add', data: data };
                    api('POST', '/proposals', body2).then(function (r) {
                        close();
                        if (r.applied) {
                            toast(edit ? '変更しました' : '地図に追加しました');
                            placesEtag = null;
                            loadPlaces();
                        } else {
                            toast('申請しました。運営が確認したら地図に反映されます');
                        }
                        loadMe();
                    }, function (e2) {
                        submit.disabled = false;
                        showFormError(e2.message);
                    });
                });
                function showFormError(msg) {
                    err.textContent = msg;
                    err.hidden = false;
                }
            }
        });
    }

    // ---- 場所の画像（運営だけ）----
    // 詳細パネルの上に、俯瞰マップの絵の代わりに出す。ブラウザで横 1280px までに小さくして WebP（だめなら JPEG）にしてから送る
    var IMAGE_MAX_W = 1280;
    var IMAGE_MAX_H = 960;

    function resizeImage(file) {
        return new Promise(function (resolve, reject) {
            var url = URL.createObjectURL(file);
            var img = new Image();
            img.onload = function () {
                URL.revokeObjectURL(url);
                var scale = Math.min(1, IMAGE_MAX_W / img.naturalWidth, IMAGE_MAX_H / img.naturalHeight);
                var w = Math.max(1, Math.round(img.naturalWidth * scale));
                var h = Math.max(1, Math.round(img.naturalHeight * scale));
                var c = document.createElement('canvas');
                c.width = w;
                c.height = h;
                var ctx = c.getContext('2d');
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, 0, 0, w, h);
                c.toBlob(function (b) {
                    if (b && b.type === 'image/webp') return resolve({ blob: b, w: w, h: h });
                    // WebP にできないブラウザ（古い Safari など）は JPEG
                    c.toBlob(function (j) {
                        if (j) resolve({ blob: j, w: w, h: h });
                        else reject(new Error('画像を作れませんでした'));
                    }, 'image/jpeg', 0.85);
                }, 'image/webp', 0.82);
            };
            img.onerror = function () {
                URL.revokeObjectURL(url);
                reject(new Error('画像を読み込めませんでした'));
            };
            img.src = url;
        });
    }

    function uploadPlaceImage(placeId, blob) {
        return fetch(API + '/places/' + placeId + '/image', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': blob.type }, body: blob
        }).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (j) {
                if (!r.ok) throw new Error(j.error || ('エラー（' + r.status + '）'));
                return j;
            });
        });
    }

    function openImageForm(place) {
        var chosen = null;      // { blob, w, h, url }
        openModal({
            title: '場所の画像',
            html: '<div class="wm-image-form">' +
                '<div class="wm-image-preview"></div>' +
                '<p class="wm-image-info wm-note"></p>' +
                '<p class="wm-note">詳細の上に、俯瞰マップの絵の代わりに出ます。ゲームで撮ったスクリーンショット（F1 で手やバーを消して F2）がおすすめです。横長の画像がきれいに収まります。</p>' +
                '<input type="file" accept="image/*" hidden>' +
                '<p class="wm-error" hidden></p>' +
                '<div class="wm-actions">' +
                (place.image ? '<button type="button" class="wm-btn danger" data-x="remove">画像を外す</button><span class="wm-spacer"></span>' : '') +
                '<button type="button" class="wm-btn" data-x="pick">' + svg(ICON.image) + '画像を選ぶ</button>' +
                '<button type="button" class="wm-btn primary" data-x="ok" disabled>設定する</button></div></div>',
            onMount: function (body, close) {
                var preview = body.querySelector('.wm-image-preview');
                var info = body.querySelector('.wm-image-info');
                var input = body.querySelector('input[type="file"]');
                var err = body.querySelector('.wm-error');
                var ok = body.querySelector('[data-x="ok"]');
                function showError(msg) { err.textContent = msg; err.hidden = false; }
                function showPreview(url, text) {
                    preview.innerHTML = '';
                    if (url) {
                        var img = document.createElement('img');
                        img.alt = '';
                        img.src = url;
                        preview.appendChild(img);
                    } else {
                        preview.innerHTML = '<span class="wm-muted">画像はまだありません（俯瞰マップの絵が出ます）</span>';
                    }
                    info.textContent = text || '';
                    info.hidden = !text;
                }
                showPreview(place.imageUrl, place.imageUrl ? '今の画像' : '');

                body.querySelector('[data-x="pick"]').onclick = function () { input.click(); };
                input.onchange = function () {
                    var file = input.files && input.files[0];
                    input.value = '';
                    if (!file) return;
                    err.hidden = true;
                    ok.disabled = true;
                    resizeImage(file).then(function (r) {
                        if (r.blob.size > 3 * 1024 * 1024) throw new Error('画像が大きすぎます');
                        if (chosen) URL.revokeObjectURL(chosen.url);
                        chosen = r;
                        chosen.url = URL.createObjectURL(r.blob);
                        showPreview(chosen.url, r.w + '×' + r.h + ' · ' + Math.max(1, Math.round(r.blob.size / 1024)) + ' KB（この大きさで送ります）');
                        ok.disabled = false;
                    }).catch(function (e) { showError(e.message); });
                };
                ok.onclick = function () {
                    if (!chosen) return;
                    ok.disabled = true;
                    uploadPlaceImage(place.id, chosen.blob).then(function () {
                        URL.revokeObjectURL(chosen.url);
                        close();
                        toast('画像を設定しました');
                        placesEtag = null;
                        loadPlaces();
                    }, function (e) {
                        ok.disabled = false;
                        showError(e.message);
                    });
                };
                var rm = body.querySelector('[data-x="remove"]');
                if (rm) rm.onclick = function () {
                    rm.disabled = true;
                    api('DELETE', '/places/' + place.id + '/image').then(function () {
                        close();
                        toast('画像を外しました');
                        placesEtag = null;
                        loadPlaces();
                    }, function (e) {
                        rm.disabled = false;
                        showError(e.message);
                    });
                };
            }
        });
    }

    function openRemoveForm(place) {
        if (!me.linked) { openLinkDialog('報告するには、ゲームとの連携が必要です'); return; }
        openModal({
            title: me.isAdmin ? '地図から消す' : 'なくなったことを報告',
            html: '<p>「' + esc(place.name) + '」' + (me.isAdmin ? 'を地図から消します。' : 'がなくなった（閉店・取り壊しなど）ことを運営に知らせます。') + '</p>' +
                '<form class="wm-form"><label class="wm-field"><span class="wm-label">理由（なくてもよい）</span>' +
                '<textarea name="note" maxlength="200" rows="2" placeholder="例: 建物がなくなっていました"></textarea></label>' +
                '<p class="wm-error" hidden></p>' +
                '<div class="wm-actions"><button type="button" class="wm-btn" data-x="cancel">やめる</button>' +
                '<button type="submit" class="wm-btn danger">' + (me.isAdmin ? '消す' : '報告する') + '</button></div></form>',
            onMount: function (body, close) {
                var form = body.querySelector('form');
                body.querySelector('[data-x="cancel"]').onclick = close;
                form.addEventListener('submit', function (e) {
                    e.preventDefault();
                    var btn = form.querySelector('[type="submit"]');
                    btn.disabled = true;
                    api('POST', '/proposals', { kind: 'remove', placeId: place.id, data: { note: form.querySelector('textarea').value } }).then(function (r) {
                        close();
                        if (r.applied) {
                            toast('地図から消しました');
                            S.closeDetailPanel();
                            placesEtag = null;
                            loadPlaces();
                        } else {
                            toast('報告しました。ありがとうございます');
                        }
                        loadMe();
                    }, function (e2) {
                        btn.disabled = false;
                        var err = body.querySelector('.wm-error');
                        err.textContent = e2.message;
                        err.hidden = false;
                    });
                });
            }
        });
    }

    // 地図を動かして、真ん中の十字に場所を合わせる。done(loc) … やめたときは null
    function pickOnMap(start, done) {
        S.closeDetailPanel();
        if (start && start.world === d.world.name) {
            d.map.setView(d.getProjection().fromLocationToLatLng({ x: start.x, y: 64, z: start.z }), Math.max(d.map.getZoom(), 4), { animate: false });
        }
        document.body.classList.add('wm-picking');
        var cross = document.createElement('div');
        cross.className = 'wm-pick-cross';
        cross.innerHTML = '<div class="wm-pick-pin"></div>';
        var bar = document.createElement('div');
        bar.className = 'wm-pick-bar';
        bar.innerHTML = '<div class="wm-pick-text">地図を動かして、ピンの先を場所に合わせてください</div>' +
            '<div class="wm-actions"><button type="button" class="wm-btn" data-x="cancel">やめる</button>' +
            '<button type="button" class="wm-btn primary" data-x="ok">ここにする</button></div>';
        document.body.appendChild(cross);
        document.body.appendChild(bar);
        function finish(loc) {
            cross.remove();
            bar.remove();
            document.body.classList.remove('wm-picking');
            done(loc);
        }
        bar.querySelector('[data-x="cancel"]').onclick = function () { finish(null); };
        bar.querySelector('[data-x="ok"]').onclick = function () {
            finish(d.getProjection().fromLatLngToLocation(d.map.getCenter(), 64));
        };
    }

    // ============================================================
    //  自分の申請・非公開にした場所
    // ============================================================
    var KIND_TEXT = { add: '場所の追加', edit: '情報の修正', remove: 'なくなったことの報告' };
    var STATUS_TEXT = { pending: '承認待ち', approved: '反映済み', rejected: '見送り', reverted: '取り消し' };
    // すぐ反映されたものは、だれの決まりで反映されたかを書く（運営の名前のときはそのまま）
    var REVIEWER_TEXT = { admin: '運営（すぐ反映）', owner: 'オーナー（すぐ反映）', guide: 'いねさばガイド（すぐ反映）' };

    function proposalName(pr) {
        return (pr.data && pr.data.name) || pr.placeName || (pr.before && pr.before.name) || '名称なし';
    }

    function formatDate(ms) {
        var t = new Date(ms);
        return (t.getMonth() + 1) + '/' + t.getDate() + ' ' + t.getHours() + ':' + String(t.getMinutes()).padStart(2, '0');
    }

    function openMyProposals() {
        openModal({
            title: '自分の申請',
            html: '<div class="wm-list"><p class="wm-note">読み込み中…</p></div>',
            onMount: function (body) {
                api('GET', '/proposals/mine').then(function (r) {
                    var list = r.proposals || [];
                    body.querySelector('.wm-list').innerHTML = list.length ? list.map(function (pr) {
                        return '<div class="wm-list-item"><div class="wm-list-main">' +
                            '<div class="wm-list-title">' + esc(proposalName(pr)) + '</div>' +
                            '<div class="wm-list-sub">' + KIND_TEXT[pr.kind] + ' · ' + formatDate(pr.createdAt) + '</div>' +
                            (pr.note ? '<div class="wm-list-note">運営より：' + esc(pr.note) + '</div>' : '') +
                            '</div><span class="wm-status ' + pr.status + '">' + STATUS_TEXT[pr.status] + '</span></div>';
                    }).join('') : '<p class="wm-note">まだ申請はありません。地図を長押し（PC は右クリック）して「ここに場所を追加」から申請できます。</p>';
                }, function (e) {
                    body.querySelector('.wm-list').innerHTML = '<p class="wm-error">' + esc(e.message) + '</p>';
                });
            }
        });
    }

    function openHiddenPlaces() {
        openModal({
            title: '非公開にした場所',
            html: '<div class="wm-list"><p class="wm-note">読み込み中…</p></div>',
            onMount: function (body) {
                function render() {
                    api('GET', '/places/hidden/mine').then(function (r) {
                        var list = r.places || [];
                        var box = body.querySelector('.wm-list');
                        box.innerHTML = list.length ? list.map(function (p) {
                            return '<div class="wm-list-item"><div class="wm-list-main">' +
                                '<div class="wm-list-title">' + esc(p.name) + '</div>' +
                                '<div class="wm-list-sub">X ' + Math.round(p.x) + ' · Z ' + Math.round(p.z) + '</div></div>' +
                                '<button type="button" class="wm-btn small" data-id="' + p.id + '">戻す</button></div>';
                        }).join('') : '<p class="wm-note">非公開にした場所はありません。自分の土地にある場所は、詳細の「非公開にする」で地図から隠せます。</p>';
                        box.querySelectorAll('[data-id]').forEach(function (b) {
                            b.onclick = function () {
                                this.disabled = true;
                                api('POST', '/places/' + this.getAttribute('data-id') + '/hide', { hidden: false }).then(function () {
                                    toast('地図に戻しました');
                                    placesEtag = null;
                                    loadPlaces();
                                    render();
                                }, showError);
                            };
                        });
                    }, function (e) {
                        body.querySelector('.wm-list').innerHTML = '<p class="wm-error">' + esc(e.message) + '</p>';
                    });
                }
                render();
            }
        });
    }

    // ============================================================
    //  管理画面（運営だけ）
    // ============================================================
    var FIELD_TEXT = { name: '名前', kana: 'よみ', category: 'カテゴリ', sub: '小カテゴリ', description: '説明', world: 'ワールド', x: 'X', y: 'Y', z: 'Z' };

    function categoryText(cat, sub) {
        var c = S.getCategory(cat), s = S.getSubcategory(cat, sub);
        return (c ? c.label : cat || '') + (s ? '・' + s.label : '');
    }

    // 土地：気にするときだけ 1 行（他人の土地・申請した人の土地）。区画の外・持ち主のいない区画は出さない
    function landHtml(land) {
        if (!land || !land.region) return '';
        if (land.mine) return '<p class="wm-pr-land ok">申請した人の土地（' + esc(land.region) + '）</p>';
        if (!land.owners.length) return '';
        return '<p class="wm-pr-land warn">⚠ 他人の土地：' + land.owners.map(esc).join('、') + (land.plot ? '（個人の区画かも）' : '') + '</p>';
    }

    var KIND_SHORT = { add: '追加', edit: '修正', remove: 'なくなった' };

    function prField(label, value) {
        return '<div class="wm-pr-row"><dt>' + label + '</dt><dd>' + value + '</dd></div>';
    }

    function prText(v) {
        return v == null || v === '' ? '<span class="wm-muted">なし</span>' : esc(v).replace(/\n/g, '<br>');
    }

    function prWhere(o) {
        return (o.world && o.world !== 'world' ? esc(o.world) + ' · ' : '') + 'X ' + Math.round(o.x) + ' · Z ' + Math.round(o.z);
    }

    // 申請の 1 件（管理画面の一覧）
    function proposalCardHtml(pr, done) {
        var html = '<article class="wm-pr" data-id="' + pr.id + '">' +
            '<div class="wm-pr-head"><span class="wm-pr-kind ' + pr.kind + '">' + KIND_SHORT[pr.kind] + '</span>' +
            // 修正は今の名前を見出しにする（名前の変更は下の行に出る）
            '<span class="wm-pr-title">' + esc(pr.kind === 'edit' ? (pr.placeName || (pr.before && pr.before.name) || proposalName(pr)) : proposalName(pr)) + '</span>' +
            (done ? '<span class="wm-status ' + pr.status + '">' + STATUS_TEXT[pr.status] + '</span>' : '') + '</div>' +
            '<div class="wm-pr-meta">' + esc(pr.by) + (pr.byLevel ? ' <span class="wm-card-level">Lv' + pr.byLevel + '</span>' : '') + ' · ' + formatDate(pr.createdAt) +
            (done && pr.reviewer ? ' · ' + esc(REVIEWER_TEXT[pr.reviewer] || pr.reviewer) : '') + '</div>';

        var rows = '';
        if (pr.kind === 'add') {
            var a = pr.data;
            rows = (a.kana ? prField('よみ', prText(a.kana)) : '') +
                prField('カテゴリ', esc(categoryText(a.category, a.sub))) +
                (a.description ? prField('説明', prText(a.description)) : '') +
                prField('場所', prWhere(a));
        } else if (pr.kind === 'edit') {
            var before = pr.before || {};
            var keys = Object.keys(pr.data);
            if (keys.indexOf('category') >= 0 || keys.indexOf('sub') >= 0) {
                keys = keys.filter(function (k) { return k !== 'category' && k !== 'sub'; });
                keys.unshift('cat');
            }
            // 場所（x・y・z・world）は 1 行にまとめる
            if (keys.some(function (k) { return k === 'x' || k === 'z' || k === 'world'; })) {
                keys = keys.filter(function (k) { return ['x', 'y', 'z', 'world'].indexOf(k) < 0; });
                keys.push('where');
            } else {
                keys = keys.filter(function (k) { return k !== 'y'; });
            }
            rows = keys.map(function (k) {
                var b, n;
                if (k === 'cat') {
                    b = esc(categoryText(before.category, before.sub));
                    n = esc(categoryText(pr.data.category || before.category, pr.data.sub || before.sub));
                } else if (k === 'where') {
                    b = prWhere(before);
                    n = prWhere(Object.assign({}, before, pr.data));
                } else {
                    b = prText(before[k]);
                    n = prText(pr.data[k]);
                }
                return prField(FIELD_TEXT[k] || (k === 'cat' ? 'カテゴリ' : k === 'where' ? '場所' : esc(k)),
                    '<span class="wm-pr-old">' + b + '</span><span class="wm-pr-new">' + n + '</span>');
            }).join('');
        } else {
            rows = prField('理由', prText(pr.data && pr.data.note));
        }
        html += '<dl class="wm-pr-fields">' + rows + '</dl>' + landHtml(pr.landNow || pr.land);

        var mapBtn = '<button type="button" class="wm-pr-map" data-act="map">' + svg(ICON.crosshair) + '地図で見る</button>';
        if (done) {
            if (pr.note) html += '<p class="wm-pr-note">理由：' + esc(pr.note) + '</p>';
            // 反映済みのものは元に戻せる（おかしい修正・追加を取り消す。ポイントも数えなくなる）
            if (pr.status === 'approved') {
                html += '<div class="wm-pr-actions">' + mapBtn + '<span class="wm-spacer"></span>' +
                    '<button type="button" class="wm-btn small danger" data-act="revert">元に戻す</button></div>' +
                    '<div class="wm-reject" hidden><textarea maxlength="200" rows="2" placeholder="理由（投稿した人に見えます。なくてもよい）"></textarea>' +
                    '<div class="wm-actions"><button type="button" class="wm-btn small" data-act="reject-cancel">やめる</button>' +
                    '<button type="button" class="wm-btn small danger" data-act="revert-ok">元に戻す</button></div></div>';
            }
        } else {
            html += '<div class="wm-pr-actions">' + mapBtn + '<span class="wm-spacer"></span>' +
                '<button type="button" class="wm-btn small danger" data-act="reject">見送る</button>' +
                '<button type="button" class="wm-btn small primary" data-act="approve">承認する</button></div>' +
                '<div class="wm-reject" hidden><textarea maxlength="200" rows="2" placeholder="理由（申請した人に見えます。なくてもよい）"></textarea>' +
                '<div class="wm-actions"><button type="button" class="wm-btn small" data-act="reject-cancel">やめる</button>' +
                '<button type="button" class="wm-btn small danger" data-act="reject-ok">見送る</button></div></div>';
        }
        return html + '</article>';
    }

    // ============================================================
    //  いねさばガイド（自分のページ・レベルアップのお知らせ）
    // ============================================================
    // そのレベルで、できるようになること
    function guidePerks(level, info) {
        var list = [];
        if (level === GUIDE_BADGE_LEVEL) list.push('アイコンに稲穂のバッジが付きました');
        if (level === info.instantEditLevel) list.push('情報の修正が、承認なしですぐ地図に反映されるようになりました');
        if (level === info.instantAddLevel) list.push('場所の追加も、承認なしですぐ地図に反映されるようになりました');
        if (level === 10) list.push('最高のレベルです。輪が 10 色そろいました');
        return list;
    }

    function openGuide() {
        if (!me.linked) { openLinkDialog('いねさばガイドを見るには、ゲームとの連携が必要です'); return; }
        openModal({
            title: 'いねさばガイド',
            html: '<div class="wm-guide"><p class="wm-note">読み込み中…</p></div>',
            onMount: function (body, close) {
                api('GET', '/guide').then(function (r) {
                    var g = r.guide;
                    var box = body.querySelector('.wm-guide');
                    var perks = [
                        { lv: GUIDE_BADGE_LEVEL, text: 'アイコンに稲穂のバッジ' },
                        { lv: r.instantEditLevel, text: '情報の修正がすぐ反映' },
                        { lv: r.instantAddLevel, text: '場所の追加もすぐ反映' }
                    ];
                    box.innerHTML =
                        '<div class="wm-guide-top">' + ringedAvatarHtml(me.name, 72, g.level) +
                        '<div><div class="wm-guide-level">Lv' + g.level + '</div>' +
                        '<div class="wm-guide-points">' + g.points + ' pt</div></div></div>' +
                        '<div class="wm-guide-bar large"><span style="width:' + guideProgress(g) + '%"></span></div>' +
                        '<p class="wm-note">' + (g.next ? '次の Lv' + g.next.level + ' まで、あと ' + (g.next.points - g.points) + ' pt' : '最高のレベルです。ありがとうございます！') + '</p>' +
                        '<div class="wm-guide-counts">' +
                        '<div><b>' + g.counts.add + '</b><span>場所の追加</span></div>' +
                        '<div><b>' + g.counts.edit + '</b><span>情報の修正</span></div>' +
                        '<div><b>' + g.counts.remove + '</b><span>なくなった報告</span></div></div>' +
                        '<p class="wm-note">ポイントは、運営が承認した投稿にだけ付きます。</p>' +
                        '<div class="wm-guide-perks">' + perks.map(function (p) {
                            var ok = g.level >= p.lv;
                            return '<div class="wm-guide-perk' + (ok ? ' ok' : '') + '"><span class="wm-guide-perk-lv">Lv' + p.lv + '</span>' + esc(p.text) + (ok ? '' : '<span class="wm-muted">（まだ）</span>') + '</div>';
                        }).join('') + '</div>' +
                        '<div class="wm-guide-places-title">追加した場所（' + r.places.length + '）</div>' +
                        (r.places.length ? '<div class="wm-list">' + r.places.map(function (p) {
                            var sub = S.getSubcategory(p.category, p.sub);
                            return '<button type="button" class="wm-list-item wm-guide-place" data-id="' + p.id + '"><div class="wm-list-main">' +
                                '<div class="wm-list-title">' + esc(p.name) + '</div><div class="wm-list-sub">' + esc(sub ? sub.label : '') + '</div></div></button>';
                        }).join('') + '</div>' : '<p class="wm-note">まだありません。地図を長押し（PC は右クリック）して「ここに場所を追加」から追加できます。</p>');
                    box.querySelectorAll('.wm-guide-place').forEach(function (b) {
                        b.onclick = function () {
                            var hit = findPlaceMarker(Number(this.getAttribute('data-id')));
                            if (!hit) { toast('このワールドにはない場所です', true); return; }
                            close();
                            var item = { obj: hit.obj, id: 'p' + hit.obj.place.id, type: 'marker', label: hit.obj.label, setName: hit.setName, setKey: hit.setKey, setId: hit.setKey };
                            S.showDetailPanel(item);
                            S.navigateToMarker(item);
                        };
                    });
                }, function (e) {
                    body.querySelector('.wm-guide').innerHTML = '<p class="wm-error">' + esc(e.message) + '</p>';
                });
            }
        });
    }

    // レベルが上がったときのお知らせ（閉じたら、見たことを API に伝える）
    var levelUpShown = 0;
    function showLevelUp(g) {
        if (levelUpShown === g.levelUp) return;
        levelUpShown = g.levelUp;
        var info = { instantEditLevel: 5, instantAddLevel: 8 };
        var perks = guidePerks(g.level, info);
        var open = function () {
            if (modalEl) { setTimeout(open, 1500); return; }   // ほかの窓を開いている間は待つ
            openModal({
                title: 'レベルが上がりました',
                html: '<div class="wm-levelup">' + ringedAvatarHtml(me.name, 88, g.level) +
                    '<div class="wm-guide-level">いねさばガイド Lv' + g.level + '</div>' +
                    '<p class="wm-note">地図をよくしてくれて、ありがとうございます。</p>' +
                    (perks.length ? '<ul class="wm-levelup-perks">' + perks.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' : '') +
                    '<div class="wm-actions"><button type="button" class="wm-btn primary" data-x="ok">OK</button></div></div>',
                onMount: function (body, close) {
                    body.querySelector('[data-x="ok"]').onclick = close;
                }
            });
            api('POST', '/guide/seen', {}).then(function () { if (me.guide) me.guide.levelUp = null; }, function () { /* 次に開いたときにまた出る */ });
        };
        open();
    }

    // ---- 管理画面のパネル（運営だけ）----
    // PC は左の白い箱（検索・詳細・経路・路線の編集と同じ場所・形。薄い緑の列が広がり、たたむつまみが出る）、スマホは下のシート。
    // 「地図で見る」は、パネルを開いたまま、申請の場所に赤いピンを立てて地図を動かす。
    // 場所の詳細・経路・路線の編集を開いたら、パネルは閉じる（updateRail）
    var adminPanel = null;
    var adminState = { open: false, tab: 'pending', data: [], seq: 0, pin: null, viewing: null };
    var ADMIN_PIN_SVG = '<svg viewBox="0 0 28 40" width="28" height="40" aria-hidden="true">' +
        '<path d="M14 1C6.8 1 1 6.8 1 14c0 9.8 13 25 13 25s13-15.2 13-25C27 6.8 21.2 1 14 1z" fill="#ea4335" stroke="#b31412" stroke-width="1.2"/>' +
        '<circle cx="14" cy="14" r="5" fill="#b31412"/></svg>';

    function buildAdminPanel() {
        adminPanel = document.createElement('div');
        adminPanel.id = 'wm-admin-panel';
        adminPanel.setAttribute('role', 'region');
        adminPanel.setAttribute('aria-label', '管理画面');
        adminPanel.hidden = true;
        adminPanel.innerHTML =
            '<div class="wm-ap-head">' + svg(ICON.shield, 'wm-ap-icon') + '<div class="wm-ap-title">管理画面</div>' +
                '<button type="button" class="wm-ap-close" data-act="close" title="管理画面を閉じる" aria-label="管理画面を閉じる">' + svg(ICON.close) + '</button></div>' +
            '<div class="wm-ap-tabs" role="tablist">' +
                '<button type="button" class="wm-ap-tab active" data-tab="pending" role="tab">承認待ち<span class="wm-ap-count" hidden></span></button>' +
                '<button type="button" class="wm-ap-tab" data-tab="done" role="tab">処理済み</button></div>' +
            '<div class="wm-ap-body"><div class="wm-admin-list"></div></div>' +
            '<div class="wm-ap-foot" hidden>' +
                '<button type="button" class="wm-ap-link" data-act="railedit">' + svg(ICON.route) + '<span>路線を編集</span></button>' +
                '<button type="button" class="wm-ap-link" data-act="roadedit">' + svg(ICON.road) + '<span>道路を編集</span></button>' +
            '</div>';
        document.body.appendChild(adminPanel);

        adminPanel.addEventListener('click', onAdminClick);
        // パネルの中の操作を、地図や検索（「外を押したら閉じる」など）に渡さない
        ['click', 'mousedown', 'touchstart', 'wheel', 'contextmenu', 'dblclick', 'keydown'].forEach(function (ev) {
            adminPanel.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true });
        });
    }

    function openAdmin() {
        if (!me.isAdmin) return;
        if (!adminPanel) buildAdminPanel();
        closeModal();
        if (!adminState.open) {
            // ほかのパネルは閉じる（路線・道路の編集は、保存していない変更があれば聞く）
            var editors = [window.inesabaRailEditor, window.inesabaRoadEditor];
            for (var ei = 0; ei < editors.length; ei++) {
                var editor = editors[ei];
                if (editor && editor.active()) {
                    editor.close(false);
                    if (editor.active()) return;
                }
            }
            if (routeOn() && window.inesabaRouteClose) window.inesabaRouteClose();
            if (document.body.classList.contains('detail-active')) S.closeDetailPanel();
            adminState.open = true;
            adminState.viewing = null;
            adminPanel.hidden = false;
            document.body.classList.add('wm-admin-active');
        }
        adminPanel.querySelector('.wm-ap-foot').hidden = !window.inesabaRailEditOpen && !window.inesabaRoadEditOpen;
        adminPanel.querySelector('[data-act="railedit"]').hidden = !window.inesabaRailEditOpen;
        adminPanel.querySelector('[data-act="roadedit"]').hidden = !window.inesabaRoadEditOpen;
        renderAdmin(true);
        updateRail();
    }

    function closeAdmin() {
        if (!adminState.open) return;
        adminState.open = false;
        adminState.viewing = null;
        adminPanel.hidden = true;
        document.body.classList.remove('wm-admin-active');
        clearAdminPin();
        updateRail();
    }

    // 一覧を読み直す（fresh … タブを切りかえたときなど、読み込み中と出す）
    function renderAdmin(fresh) {
        var tab = adminState.tab;
        adminPanel.querySelectorAll('.wm-ap-tab').forEach(function (t) {
            var on = t.getAttribute('data-tab') === tab;
            t.classList.toggle('active', on);
            t.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        var listBox = adminPanel.querySelector('.wm-admin-list');
        if (fresh) {
            listBox.innerHTML = '<p class="wm-note">読み込み中…</p>';
            adminPanel.querySelector('.wm-ap-body').scrollTop = 0;
        }
        var seq = ++adminState.seq;
        api('GET', '/admin/proposals' + (tab === 'done' ? '?status=done' : '')).then(function (r) {
            if (seq !== adminState.seq || !adminState.open) return;
            adminState.data = r.proposals || [];
            if (tab === 'pending') { adminPending = adminState.data.length; updateRail(); }
            listBox.innerHTML = adminState.data.length ? adminState.data.map(function (pr) { return proposalCardHtml(pr, tab === 'done'); }).join('')
                : '<p class="wm-note">' + (tab === 'done' ? '処理した申請はまだありません。' : '承認待ちの申請はありません。') + '</p>';
            markViewing();
        }, function (e) {
            if (seq !== adminState.seq) return;
            listBox.innerHTML = '<p class="wm-error">' + esc(e.message) + '</p>';
        });
    }

    // 「地図で見る」で見ている申請のカードに印
    function markViewing() {
        adminPanel.querySelectorAll('.wm-pr').forEach(function (c) {
            c.classList.toggle('viewing', Number(c.getAttribute('data-id')) === adminState.viewing);
        });
    }

    function onAdminClick(e) {
        var b = e.target.closest('[data-act], [data-tab]');
        if (!b || b.disabled) return;
        if (b.hasAttribute('data-tab')) {
            var tab = b.getAttribute('data-tab');
            if (tab === adminState.tab) return;
            adminState.tab = tab;
            adminState.viewing = null;
            clearAdminPin();
            renderAdmin(true);
            return;
        }
        var act = b.getAttribute('data-act');
        if (act === 'close') { closeAdmin(); return; }
        if (act === 'railedit') {
            closeAdmin();
            if (window.inesabaRailEditOpen) window.inesabaRailEditOpen();
            return;
        }
        if (act === 'roadedit') {
            closeAdmin();
            if (window.inesabaRoadEditOpen) window.inesabaRoadEditOpen();
            return;
        }
        var card = b.closest('.wm-pr');
        if (!card) return;
        var id = Number(card.getAttribute('data-id'));
        var pr = adminState.data.filter(function (x) { return x.id === id; })[0];
        if (act === 'map' && pr) {
            adminState.viewing = id;
            markViewing();
            showProposalOnMap(pr);
        } else if (act === 'reject' || act === 'revert') {
            card.querySelector('.wm-reject').hidden = false;
            var ta = card.querySelector('.wm-reject textarea');
            if (ta) ta.focus();
        } else if (act === 'reject-cancel') {
            card.querySelector('.wm-reject').hidden = true;
        } else if (act === 'approve' || act === 'reject-ok' || act === 'revert-ok') {
            var action = act === 'approve' ? 'approve' : (act === 'revert-ok' ? 'revert' : 'reject');
            var note = action !== 'approve' ? card.querySelector('.wm-reject textarea').value : '';
            card.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
            api('POST', '/admin/proposals/' + id + '/' + action, { note: note }).then(function () {
                toast({ approve: '承認しました', reject: '見送りました', revert: '元に戻しました' }[action]);
                if (adminState.viewing === id) { adminState.viewing = null; clearAdminPin(); }
                refreshAdminBadge();
                card.remove();
                adminState.data = adminState.data.filter(function (x) { return x.id !== id; });
                if (!adminPanel.querySelector('.wm-pr')) renderAdmin(false);
                placesEtag = null;
                loadPlaces();
            }, function (e2) {
                showError(e2);
                card.querySelectorAll('button').forEach(function (x) { x.disabled = false; });
            });
        }
    }

    function clearAdminPin() {
        if (adminState.pin) { d.map.removeLayer(adminState.pin); adminState.pin = null; }
    }

    // 申請の場所を地図で見る（パネルは開いたまま。赤いピンを立てて、パネルに隠れないところへ動かす）
    function showProposalOnMap(pr) {
        var target = pr.kind === 'add' ? pr.data : Object.assign({}, pr.before || {}, pr.data);
        var go = function () {
            if (!adminState.open || adminState.viewing !== pr.id) return;
            clearAdminPin();
            var ll = d.getProjection().fromLocationToLatLng({ x: target.x, y: target.y == null ? 64 : target.y, z: target.z });
            adminState.pin = L.marker(ll, {
                interactive: false, keyboard: false, zIndexOffset: 3000,
                icon: L.divIcon({ className: 'wm-ap-pin', html: ADMIN_PIN_SVG, iconSize: [28, 40], iconAnchor: [14, 39] })
            }).addTo(d.map);
            var map = d.map, zoom = Math.max(map.getZoom(), 3);
            var p = map.project(ll, zoom), dx = 0, dy = 0;
            var r = adminPanel.getBoundingClientRect();
            if (S.isMobileSheet && S.isMobileSheet()) {
                dy = (window.innerHeight - r.top) / 2;   // 下のシートの上の、見えているところの真ん中
            } else {
                var rail = document.getElementById('wm-rail');
                dx = -Math.max(r.right + 8, rail && rail.offsetWidth ? rail.getBoundingClientRect().right : 0) / 2;
            }
            map.setView(map.unproject(L.point(p.x + dx, p.y + dy), zoom), zoom);
        };
        if (target.world && target.world !== d.world.name) {
            openInWorld({ world: target.world, obj: { x: target.x, y: target.y, z: target.z } });
            setTimeout(go, 700);
        } else {
            go();
        }
    }

    // ============================================================
    //  窓（モーダル）
    // ============================================================
    var modalEl = null;

    // opts: { title, html, wide, onMount(body, close) }
    function openModal(opts) {
        closeModal();
        var back = document.createElement('div');
        back.className = 'wm-modal-back';
        back.innerHTML = '<div class="wm-modal' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' +
            '<div class="wm-modal-head"><div class="wm-modal-title"></div>' +
            '<button type="button" class="wm-modal-close" aria-label="閉じる">' + svg(ICON.close) + '</button></div>' +
            '<div class="wm-modal-body"></div></div>';
        back.querySelector('.wm-modal-title').textContent = opts.title;
        var body = back.querySelector('.wm-modal-body');
        body.innerHTML = opts.html;
        back.querySelector('.wm-modal-close').onclick = closeModal;
        back.addEventListener('mousedown', function (e) { if (e.target === back) closeModal(); });
        // 地図やシートに触った扱いにならないように
        ['click', 'touchstart', 'touchmove', 'wheel', 'contextmenu'].forEach(function (ev) {
            back.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true });
        });
        document.body.appendChild(back);
        modalEl = back;
        if (opts.onMount) opts.onMount(body, closeModal);
    }

    function closeModal() {
        if (modalEl) { modalEl.remove(); modalEl = null; }
    }
    // 地図で選び直す間だけ、窓を隠しておく
    function hideModal() { if (modalEl) modalEl.style.display = 'none'; }
    function showModal() { if (modalEl) modalEl.style.display = ''; }

    // Esc は窓だけを閉じる（詳細パネルまで閉じないように、先に受け取る）
    function setupModalKeys() {
        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape') return;
            var menu = document.getElementById('wm-account-menu');
            if (menu) { menu.remove(); e.stopPropagation(); return; }
            if (modalEl && modalEl.style.display !== 'none') { closeModal(); e.stopPropagation(); }
        }, true);
    }

    // 起動はファイルの最後で（上の var の値がそろってから。準備ができていればすぐ init が走るため）
    ready(init);
})();
