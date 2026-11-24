/*
 * いねさばマップ：道路の編集画面（運営だけ）
 *
 * 開き方：アカウントのメニューの「道路を編集」・管理画面の下の「道路を編集」・道路の詳細の「道路を編集」
 *         （roads.js の window.inesabaRoadEditOpen）
 *   PC    … 左の白い箱（検索・詳細のパネルと同じ場所）。地図はそのまま見える
 *   スマホ … 下のシート（上半分に地図）
 * 見た目は路線の編集画面と同じ（railway-editor.css の re- の部品を使う。足りない分は roads.css）。
 * 直したものは、保存するまで自分の地図にだけ出る（roads.js の setPreview）。保存すると API（/api/webmap/admin/roads）に
 * 新しい版として入り、ほかの人の地図にも 1 分ほどで出る。前の版には「履歴」から戻せる。
 *
 * 画面は 5 つ
 *   一覧 … 道路（高速道路 → 国道 → 地域道（それぞれ番号順）→ 番号のない道路 → 生活道路）と「道路を追加」
 *   道路 … 種類（高速道路／国道／地域道／生活道路）・番号・名前・よみ。区間（道路の通り道。分かれ道などで何本でも）の一覧。
 *          高速道路は IC・JCT・SA・PA の一覧も
 *   区間 … 地図を押して点を足し（線がいちばん短く伸びる所に入る。端の外なら端に足す）、点をドラッグで動かし、右クリックで消す
 *   IC など … 種類・名前と、地図に名前を出す場所（地図を押すと、いちばん近い線の上。ドラッグで線に沿って動かす）
 *   履歴 … 保存した版の一覧と「この版に戻す」
 *
 * roads.js の窓口（window.inesabaRoads）・webmap.js の窓口（window.inesabaWebmap：api・toast・openModal）・
 * custom-search.js の窓口（window.inesabaSearch）を使う。道路名などは、innerHTML に入れる前に必ず esc() を通す。
 */
(function () {
    'use strict';

    if (window.inesabaRoadEditor) return;

    var GL = {
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        back: '<path d="M20 12H5M11 5l-7 7 7 7"/>',
        trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
        locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
        chevron: '<path d="M9 5l7 7-7 7"/>',
        track: '<path d="M5 19c3-1 4-5 7-7s4-6 7-7"/><circle cx="5" cy="19" r="1.6" fill="currentColor"/><circle cx="19" cy="5" r="1.6" fill="currentColor"/>',
        undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
        road: '<path d="M8 3L4 21M16 3l4 18"/><path d="M12 4v3M12 10.5v3M12 17v3"/>'
    };

    function svg(name) {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + GL[name] + '</svg>';
    }

    function RD() { return window.inesabaRoads; }
    function S() { return window.inesabaSearch; }
    function W() { return window.inesabaWebmap; }
    function esc(s) { return RD().esc(s); }
    function toast(msg, isError) { if (W() && W().toast) W().toast(msg, isError); }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function isMobile() { return !!(S().isMobileSheet && S().isMobileSheet()); }
    function dist(a, b) { var dx = a[0] - b[0], dz = a[1] - b[1]; return Math.sqrt(dx * dx + dz * dz); }
    function fmt(n) { return Math.round(n).toLocaleString('ja-JP'); }

    // 見た目：路線の編集画面の部品（railway-editor.css）を、このファイルと同じ場所から読む
    (function () {
        var self = document.currentScript && document.currentScript.src;
        var css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = (self ? self.replace(/road-editor\.js(\?.*)?$/, 'railway-editor.css') : 'inesaba/railway-editor.css') + '?_=' + Date.now();
        document.head.appendChild(css);
    })();

    // ---------------- 状態 ----------------
    var st = {
        active: false,
        base: 0,            // 編集を始めた版（保存するとき、ほかの人が先に保存していないかを確かめる）
        draft: null,        // 直している定義（API と同じ形）{ roads: [...] }
        savedJson: '',      // 最後に読み込んだ・保存した定義（変更があるかの目安）
        view: 'list',       // 'list' | 'road' | 'path' | 'fac' | 'history'
        road: null,         // 開いている道路の番号（draft.roads の何番目か）
        path: null,         // 直している区間の番号
        fac: null,          // 直している IC などの番号（facilities の何番目か）
        undo: [],           // 区間を直している間の、前の点の並び（「1 つ戻す」）
        busy: false,
        history: null,      // 履歴の一覧（読んだら入る）
        newer: null         // 編集している間にほかの運営が保存した版
    };
    var panel = null;

    function dirty() { return !!st.draft && JSON.stringify(st.draft) !== st.savedJson; }

    function normalize(raw) {
        var d = clone(raw || {});
        d.roads = Array.isArray(d.roads) ? d.roads : [];
        d.roads.forEach(function (r) {
            r.kind = RD().KINDS[r.kind] ? r.kind : 'regional';
            r.number = r.number == null || r.kind === 'local' ? '' : String(r.number);
            r.name = r.name == null ? '' : String(r.name);
            r.kana = r.kana == null ? '' : String(r.kana);
            // 区間と、区間ごとの車線の数（lanes は区間と同じ並び。ない区間は種類の初めの値）
            // 曲線にするか（curves）も区間と同じ並び。点は [x, z]、角の点は [x, z, 1]
            var rawLanes = Array.isArray(r.lanes) ? r.lanes : [];
            var rawCurves = Array.isArray(r.curves) ? r.curves : [];
            var rawPaths = Array.isArray(r.paths) ? r.paths : [];
            r.paths = [];
            r.lanes = [];
            r.curves = [];
            rawPaths.forEach(function (p, i) {
                if (!Array.isArray(p)) return;
                r.paths.push(p);
                r.lanes.push(RD().laneOf(rawLanes[i], r.kind));
                r.curves.push(rawCurves[i] === true);
            });
            // IC・JCT・SA・PA（高速道路だけ地図に出る。種類を変えても、保存するまでは残す）。場所を選ぶ前は x・z が null
            r.facilities = (Array.isArray(r.facilities) ? r.facilities : []).filter(function (f) { return f && typeof f === 'object'; }).map(function (f) {
                return {
                    type: RD().FACILITY[f.type] ? f.type : 'ic',
                    name: f.name == null ? '' : String(f.name),
                    x: typeof f.x === 'number' ? f.x : null,
                    z: typeof f.z === 'number' ? f.z : null
                };
            });
        });
        return d;
    }

    // 車線の数の選びかた（区間の行と、区間を直す画面）
    function lanesSelect(r, k) {
        var cur = r.lanes[k];
        return '<select class="re-select re-lanes" data-f="lanes" data-k="' + k + '" title="車線の数（上下線が分かれている所は片側の数）" aria-label="区間 ' + (k + 1) + ' の車線の数">' +
            RD().LANE_CHOICES.map(function (n) { return '<option value="' + n + '"' + (n === cur ? ' selected' : '') + '>' + n + ' 車線</option>'; }).join('') +
            '</select>';
    }

    function loadFrom(live) {
        st.base = live ? live.version : 0;
        st.draft = normalize(live ? live.data : null);
        st.savedJson = JSON.stringify(st.draft);
        st.newer = null;
    }

    function curRoad() { return st.road != null && st.draft ? st.draft.roads[st.road] || null : null; }
    function curPath() { var r = curRoad(); return r && st.path != null ? r.paths[st.path] || null : null; }
    function curFac() { var r = curRoad(); return r && st.fac != null ? r.facilities[st.fac] || null : null; }
    function hasPlace(f) { return f.x != null && f.z != null; }
    // IC などの見出し（「白椿IC」。名前がまだなければ種類だけ）
    function facTitle(f) { return f.name ? RD().facilityText(f) : RD().FACILITY[f.type]; }

    // 地図に出す形（roads.js）にする：点が 2 つ未満の区間はまだ線にならない
    function previewData() { return clone(st.draft); }

    // ---------------- 直したものを地図に出す ----------------
    var previewTimer = null;
    function changed(rerender) {
        if (rerender) render();
        else updateFoot();
        if (previewTimer) clearTimeout(previewTimer);
        previewTimer = setTimeout(function () {
            previewTimer = null;
            if (!st.active) return;
            RD().setPreview(previewData());
            syncEdit();
        }, 120);
    }

    function syncEdit() {
        var r = curRoad();
        RD().setEdit({ id: r && st.view !== 'list' && st.view !== 'history' ? r.id : null, fac: st.view === 'fac' ? st.fac : null });
    }

    // 道路の id（英小文字と数字。かぶらないもの）
    function newId() {
        var id;
        do {
            id = 'r' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
        } while (st.draft.roads.some(function (r) { return r.id === id; }));
        return id;
    }

    function roadLength(r) {
        var len = 0;
        r.paths.forEach(function (p) { for (var i = 1; i < p.length; i++) len += dist(p[i - 1], p[i]); });
        return len;
    }

    // 一覧の並び：高速道路 → 国道 → 地域道（それぞれ番号順）→ 番号のない道路（名前順）→ 生活道路
    function sortedIndexes() {
        var roads = st.draft.roads;
        // 高速道路 → 国道 → 地域道（番号のあるもの）→ 番号のない道路 → 生活道路
        function rank(r) { return r.kind === 'local' ? 4 : !r.number ? 3 : r.kind === 'expressway' ? 0 : r.kind === 'national' ? 1 : 2; }
        return roads.map(function (r, i) { return i; }).sort(function (a, b) {
            var A = roads[a], B = roads[b];
            var ka = rank(A), kb = rank(B);
            if (ka !== kb) return ka - kb;
            var na = parseInt(A.number, 10), nb = parseInt(B.number, 10);
            if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
            return String(A.number || A.name).localeCompare(String(B.number || B.name), 'ja');
        });
    }

    function roadIcon(r) {
        return r.number && r.kind !== 'local' ? RD().shieldSvg(r, 28) : svg('road');
    }

    function roadTitle(r) {
        return RD().titleOf(r) || '（名前なし）';
    }

    // ---------------- 画面 ----------------
    function buildPanel() {
        panel = document.createElement('div');
        panel.id = 'road-editor';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', '道路の編集');
        panel.hidden = true;
        panel.innerHTML =
            '<div class="re-head">' +
                '<button type="button" class="re-icon re-back" data-act="back" title="戻る" aria-label="戻る">' + svg('back') + '</button>' +
                '<div class="re-title"></div>' +
                '<button type="button" class="re-icon re-hist-btn" data-act="history" title="履歴（前の版に戻す）" aria-label="履歴">' + svg('history') + '</button>' +
                '<button type="button" class="re-icon" data-act="close" title="編集を終える" aria-label="編集を終える">' + svg('close') + '</button>' +
            '</div>' +
            '<div class="re-body"></div>' +
            '<div class="re-foot">' +
                '<div class="re-status"></div>' +
                '<div class="re-foot-btns">' +
                    '<button type="button" class="re-btn" data-act="discard">元に戻す</button>' +
                    '<button type="button" class="re-btn primary" data-act="save">保存</button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(panel);

        panel.addEventListener('click', onClick);
        panel.addEventListener('input', onInput);
        panel.addEventListener('change', onChange);
        panel.addEventListener('keydown', function (e) { e.stopPropagation(); });
        // パネルの中の操作を、地図や検索（「外を押したら閉じる」など）に渡さない
        ['click', 'mousedown', 'touchstart', 'wheel', 'contextmenu', 'dblclick'].forEach(function (ev) {
            panel.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true });
        });
    }

    function render() {
        if (!panel) return;
        var body = panel.querySelector('.re-body');
        var keepScroll = body.getAttribute('data-view') === st.view + ':' + st.road;
        var scroll = body.scrollTop;
        var title, html;
        var r = curRoad();
        if (!st.draft) {
            title = '道路の編集';
            html = '<p class="re-note re-pad">読み込み中…</p>';
        } else if (st.view === 'road' && r) {
            title = roadTitle(r);
            html = roadHtml(r);
        } else if (st.view === 'path' && r && curPath()) {
            title = '区間 ' + (st.path + 1);
            html = pathHtml(r);
        } else if (st.view === 'fac' && r && curFac()) {
            title = facTitle(curFac());
            html = facHtml(r);
        } else if (st.view === 'history') {
            title = '履歴';
            html = historyHtml();
        } else {
            st.view = 'list';
            st.road = null;
            st.path = null;
            st.fac = null;
            title = '道路の編集';
            html = listHtml();
        }
        panel.querySelector('.re-title').innerHTML = svg('road') + '<span>' + esc(title) + '</span>';
        panel.classList.toggle('view-list', st.view === 'list');
        body.innerHTML = html;
        body.setAttribute('data-view', st.view + ':' + st.road);
        if (keepScroll) body.scrollTop = scroll;
        updateFoot();
        drawPathLayer();
        syncEdit();
    }

    function updateFoot() {
        if (!panel) return;
        var status = panel.querySelector('.re-status');
        var d = dirty();
        var text;
        if (st.busy) text = '保存中…';
        else if (st.newer) text = (st.newer.updatedBy || 'ほかの運営') + ' が保存しました';
        else if (d) text = '未保存の変更あり';
        else text = st.draft ? '保存済み（版 ' + st.base + '）' : '';
        status.textContent = text;
        status.classList.toggle('warn', !!st.newer || d);
        panel.querySelector('[data-act="save"]').disabled = !d || st.busy;
        panel.querySelector('[data-act="discard"]').disabled = (!d && !st.newer) || st.busy;
    }

    // ---- 一覧 ----
    function listHtml() {
        var roads = st.draft.roads;
        var rows = sortedIndexes().map(function (i) {
            var r = roads[i];
            var sub = [];
            if (r.name && r.number) sub.push(RD().numberText(r));
            else sub.push(RD().KINDS[r.kind].label);
            sub.push('区間 ' + r.paths.length);
            var len = roadLength(r);
            if (len) sub.push(fmt(len) + ' ブロック');
            return '<li class="re-line-row">' +
                '<button type="button" class="re-line-open" data-act="open-road" data-i="' + i + '">' +
                    '<span class="re-road-icon">' + roadIcon(r) + '</span>' +
                    '<span class="re-line-text"><span class="re-line-name">' + esc(roadTitle(r)) + '</span>' +
                    '<span class="re-line-sub">' + esc(sub.join(' · ')) + '</span></span>' +
                    '<span class="re-chev">' + svg('chevron') + '</span>' +
                '</button></li>';
        }).join('');
        return '<section class="re-sec">' +
                '<div class="re-sec-title">道路<span class="re-count">' + roads.length + '</span></div>' +
                (rows ? '<ul class="re-lines">' + rows + '</ul>' : '<p class="re-note">まだ道路がありません。</p>') +
                '<button type="button" class="re-add" data-act="add-road">' + svg('plus') + '道路を追加</button>' +
            '</section>';
    }

    // ---- 道路 ----
    function roadHtml(r) {
        var kinds = RD().KIND_ORDER.map(function (k) {
            var sample = { kind: k, number: k === 'expressway' ? 'E1' : (/^\d+$/.test(r.number) ? r.number : '1') };
            var icon = k === 'local' ? svg('road') : RD().shieldSvg(sample, 22);   // 生活道路に番号の札はない
            return '<button type="button" data-act="kind" data-k="' + k + '" class="' + (r.kind === k ? 'on' : '') + '" aria-pressed="' + (r.kind === k) + '">' +
                icon + esc(RD().KINDS[k].label) + '</button>';
        }).join('');
        var local = r.kind === 'local';
        var paths = r.paths.map(function (p, k) {
            var few = p.length < 2;
            return '<li class="re-path-row' + (few ? ' warn' : '') + '">' +
                '<span class="re-path-text">区間 ' + (k + 1) + '<small>' + (few ? '点が足りません' : p.length + ' 点' + (r.curves[k] ? ' · 曲線' : '')) + '</small></span>' +
                lanesSelect(r, k) +
                (p.length ? '<button type="button" class="re-icon xs" data-act="path-locate" data-k="' + k + '" title="地図で見る" aria-label="地図で見る">' + svg('locate') + '</button>' : '') +
                '<button type="button" class="re-icon xs" data-act="edit-path" data-k="' + k + '" title="地図で直す" aria-label="地図で直す">' + svg('track') + '</button>' +
                '<button type="button" class="re-icon xs" data-act="path-del" data-k="' + k + '" title="この区間を消す" aria-label="この区間を消す">' + svg('trash') + '</button>' +
            '</li>';
        }).join('');
        return '<section class="re-sec re-fields">' +
                '<div class="re-field"><span>種類</span><div class="re-seg-choice">' + kinds + '</div></div>' +
                '<div class="re-field-row">' +
                    '<label class="re-field narrow"><span>番号</span><input type="text" class="re-input" data-f="number" value="' + esc(r.number) + '" maxlength="6"' +
                        (r.kind === 'expressway' ? ' placeholder="E1"' : ' inputmode="numeric" placeholder="なし"') + (local ? ' disabled' : '') + '></label>' +
                    '<label class="re-field"><span>名前</span><input type="text" class="re-input" data-f="name" value="' + esc(r.name) + '" maxlength="40" placeholder="〇〇通り"></label>' +
                '</div>' +
                '<label class="re-field"><span>よみ</span><input type="text" class="re-input" data-f="kana" value="' + esc(r.kana) + '" maxlength="60" placeholder="ひらがな"></label>' +
            '</section>' +
            '<section class="re-sec">' +
                '<div class="re-sec-title">区間<span class="re-count">' + r.paths.length + '</span></div>' +
                (paths ? '<ul class="re-paths">' + paths + '</ul>' : '<p class="re-note">まだ区間がありません。</p>') +
                '<button type="button" class="re-add" data-act="add-path">' + svg('plus') + '区間を追加</button>' +
            '</section>' +
            (r.kind === 'expressway' ? facListHtml(r) : '') +
            '<section class="re-sec">' +
                '<button type="button" class="re-btn danger" data-act="road-del">この道路を消す</button>' +
            '</section>';
    }

    // ---- IC・JCT・SA・PA（高速道路だけ）----
    function facListHtml(r) {
        var rows = r.facilities.map(function (f, k) {
            var placed = hasPlace(f);
            return '<li class="re-path-row' + (!f.name || !placed ? ' warn' : '') + '">' +
                '<span class="re-path-text">' + (f.name ? '<span class="re-fac-chip">' + esc(RD().facilityText(f)) + '</span>' : esc(RD().FACILITY[f.type])) +
                    (!f.name ? '<small>名前なし</small>' : !placed ? '<small>場所なし</small>' : '') + '</span>' +
                (placed ? '<button type="button" class="re-icon xs" data-act="fac-locate" data-k="' + k + '" title="地図で見る" aria-label="地図で見る">' + svg('locate') + '</button>' : '') +
                '<button type="button" class="re-icon xs" data-act="edit-fac" data-k="' + k + '" title="直す" aria-label="直す">' + svg('track') + '</button>' +
                '<button type="button" class="re-icon xs" data-act="fac-del" data-k="' + k + '" title="消す" aria-label="消す">' + svg('trash') + '</button>' +
            '</li>';
        }).join('');
        return '<section class="re-sec">' +
                '<div class="re-sec-title">IC・JCT・SA・PA<span class="re-count">' + r.facilities.length + '</span></div>' +
                (rows ? '<ul class="re-paths">' + rows + '</ul>' : '') +
                '<button type="button" class="re-add" data-act="add-fac">' + svg('plus') + 'IC・PA などを追加</button>' +
            '</section>';
    }

    function facHtml(r) {
        var f = curFac();
        var types = RD().FACILITY_ORDER.map(function (t) {
            return '<button type="button" data-act="fac-type" data-t="' + t + '" class="' + (f.type === t ? 'on' : '') + '" aria-pressed="' + (f.type === t) + '">' +
                esc(RD().FACILITY[t]) + '</button>';
        }).join('');
        return '<section class="re-sec re-fields">' +
                '<div class="re-track-head"><span class="re-road-icon">' + roadIcon(r) + '</span><b>' + esc(roadTitle(r)) + '</b></div>' +
                '<div class="re-field"><span>種類</span><div class="re-seg-choice re-fac-types">' + types + '</div></div>' +
                '<label class="re-field"><span>名前（「IC」などは付けない）</span><input type="text" class="re-input" data-f="fac-name" value="' + esc(f.name) + '" maxlength="20" placeholder="白椿"></label>' +
                '<p class="re-note">' + (hasPlace(f) ? 'ドラッグで線に沿って動かす・地図を押すといちばん近い線の上へ移す' : '地図を押すと、いちばん近い線の上に置く') + '</p>' +
                '<div class="re-row re-track-btns"><button type="button" class="re-btn primary" data-act="back">完了</button></div>' +
            '</section>';
    }

    // ---- 区間 ----
    function pathHtml(r) {
        var p = curPath();
        return '<section class="re-sec">' +
                '<div class="re-track-head"><span class="re-road-icon">' + roadIcon(r) + '</span><b>' + esc(roadTitle(r)) + '</b></div>' +
                '<p class="re-note">地図を押して点を追加・ドラッグで移動・右クリックで削除' + (r.curves[st.path] ? '・点を押すと角となめらかを切りかえ' : '') + '</p>' +
                '<label class="re-check"><input type="checkbox" data-f="curve"' + (r.curves[st.path] ? ' checked' : '') + '> 曲線（点をなめらかにつなぐ）</label>' +
                '<label class="re-field"><span>車線の数（上下線が分かれている所は片側の数）</span>' + lanesSelect(r, st.path) + '</label>' +
            '</section>' +
            '<section class="re-sec">' +
                '<div class="re-sec-title">点<span class="re-count">' + p.length + '</span></div>' +
                '<div class="re-row re-track-btns">' +
                    '<button type="button" class="re-btn" data-act="pt-undo"' + (st.undo.length ? '' : ' disabled') + '>' + svg('undo') + '1 つ戻す</button>' +
                    '<button type="button" class="re-btn" data-act="pt-clear"' + (p.length ? '' : ' disabled') + '>点をすべて消す</button>' +
                    '<button type="button" class="re-btn primary" data-act="back">完了</button>' +
                '</div>' +
            '</section>';
    }

    // ---- 履歴 ----
    function historyHtml() {
        if (!st.history) return '<p class="re-note re-pad">読み込み中…</p>';
        if (!st.history.length) return '<p class="re-note re-pad">まだ履歴がありません。</p>';
        var cur = RD().live() ? RD().live().version : st.base;
        return '<section class="re-sec">' +
            '<ul class="re-hist">' + st.history.map(function (h) {
                var sub = [(h.roads || 0) + ' 本', '区間 ' + (h.paths || 0)];
                if (h.note) sub.push(h.note);
                return '<li class="re-hist-row">' +
                    '<div class="re-hist-text"><div><b>版 ' + h.version + '</b> · ' + esc(h.by || '不明') + ' · ' + esc(timeText(h.at)) + '</div>' +
                    '<div class="re-line-sub">' + esc(sub.join(' · ')) + '</div></div>' +
                    (h.version === cur ? '<span class="re-badge">いまの版</span>'
                        : '<button type="button" class="re-btn sm" data-act="restore" data-v="' + h.version + '">この版に戻す</button>') +
                '</li>';
            }).join('') + '</ul></section>';
    }

    function timeText(t) {
        if (!t) return '';
        var d = new Date(t);
        function p(n) { return (n < 10 ? '0' : '') + n; }
        return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }

    // ---------------- 操作 ----------------
    function onClick(e) {
        var b = e.target.closest('[data-act]');
        if (!b || b.disabled || !st.draft) return;
        var act = b.getAttribute('data-act');
        var i = Number(b.getAttribute('data-i'));
        var k = Number(b.getAttribute('data-k'));
        var d = st.draft;
        var r = curRoad();

        switch (act) {
            case 'close': close(false); return;
            case 'back':
                if (st.view === 'path') {
                    // 点のない区間は、戻るときに消す（区間を追加して何も描かずに戻ったとき）
                    if (r && curPath() && !curPath().length) { r.paths.splice(st.path, 1); r.lanes.splice(st.path, 1); r.curves.splice(st.path, 1); }
                    st.view = 'road';
                    st.path = null;
                    st.undo = [];
                    changed(true);
                } else if (st.view === 'fac') {
                    // 名前も場所もない IC などは、戻るときに消す（追加して何もせずに戻ったとき）
                    var cf = curFac();
                    if (r && cf && !cf.name && !hasPlace(cf)) r.facilities.splice(st.fac, 1);
                    st.view = 'road';
                    st.fac = null;
                    changed(true);
                } else {
                    st.view = 'list';
                    st.road = null;
                    render();
                }
                return;
            case 'history': openHistory(); return;
            case 'save': save(); return;
            case 'discard': discard(); return;
            case 'restore': restore(Number(b.getAttribute('data-v'))); return;

            case 'open-road':
                st.view = 'road';
                st.road = i;
                render();
                panel.querySelector('.re-body').scrollTop = 0;
                if (curRoad() && curRoad().paths.some(function (p) { return p.length; })) fitRoad(curRoad());
                return;
            case 'add-road':
                d.roads.push({ id: newId(), kind: 'regional', number: '', name: '', kana: '', paths: [], lanes: [], curves: [] });
                st.view = 'road';
                st.road = d.roads.length - 1;
                changed(true);
                var input = panel.querySelector('[data-f="name"]');
                if (input) input.focus();
                return;
            case 'road-del':
                if (!r || !confirm('「' + roadTitle(r) + '」を消しますか？（保存するまでは「元に戻す」で戻せます）')) return;
                d.roads.splice(st.road, 1);
                st.view = 'list';
                st.road = null;
                changed(true);
                return;
            case 'kind': {
                if (!r) return;
                var nk = b.getAttribute('data-k');
                var oldLanes = RD().KINDS[r.kind].lanes;
                r.kind = RD().KINDS[nk] ? nk : 'regional';
                if (r.kind === 'local') r.number = '';   // 生活道路に番号はない
                // 車線の数が前の種類の初めの値のままの区間は、新しい種類の初めの値にする（国道 4 → 地域道 2 など）
                var newLanes = RD().KINDS[r.kind].lanes;
                r.lanes = r.lanes.map(function (n) { return n === oldLanes ? newLanes : n; });
                changed(true);
                return;
            }

            case 'add-path':
                if (!r) return;
                r.paths.push([]);
                r.lanes.push(RD().KINDS[r.kind].lanes);
                r.curves.push(false);
                st.path = r.paths.length - 1;
                st.view = 'path';
                st.undo = [];
                changed(true);
                return;
            case 'edit-path':
                if (!r || !r.paths[k]) return;
                st.path = k;
                st.view = 'path';
                st.undo = [];
                render();
                if (r.paths[k].length) fitPath(r.paths[k]);
                return;
            case 'path-locate':
                if (r && r.paths[k] && r.paths[k].length) fitPath(r.paths[k]);
                return;
            case 'path-del':
                if (!r || !r.paths[k]) return;
                if (r.paths[k].length >= 2 && !confirm('区間 ' + (k + 1) + ' を消しますか？')) return;
                r.paths.splice(k, 1);
                r.lanes.splice(k, 1);
                r.curves.splice(k, 1);
                changed(true);
                return;

            case 'add-fac':
                if (!r) return;
                r.facilities.push({ type: 'ic', name: '', x: null, z: null });
                st.fac = r.facilities.length - 1;
                st.view = 'fac';
                changed(true);
                var fi = panel.querySelector('[data-f="fac-name"]');
                if (fi) fi.focus();
                return;
            case 'edit-fac':
                if (!r || !r.facilities[k]) return;
                st.fac = k;
                st.view = 'fac';
                render();
                if (hasPlace(r.facilities[k])) fitFac(r.facilities[k]);
                return;
            case 'fac-locate':
                if (r && r.facilities[k] && hasPlace(r.facilities[k])) fitFac(r.facilities[k]);
                return;
            case 'fac-del':
                if (!r || !r.facilities[k]) return;
                if (r.facilities[k].name && !confirm('「' + facTitle(r.facilities[k]) + '」を消しますか？')) return;
                r.facilities.splice(k, 1);
                changed(true);
                return;
            case 'fac-type': {
                var f = curFac();
                if (!f) return;
                var nt = b.getAttribute('data-t');
                f.type = RD().FACILITY[nt] ? nt : 'ic';
                changed(true);
                return;
            }

            case 'pt-undo':
                if (!st.undo.length || !r) return;
                r.paths[st.path] = st.undo.pop();
                changed(true);
                return;
            case 'pt-clear':
                if (!r || !confirm('この区間の点をすべて消しますか？')) return;
                pushUndo();
                r.paths[st.path] = [];
                changed(true);
                return;
        }
    }

    // 文字の入力：その場で中身を直す（描き直さない。入力中の文字が消えないように）
    function onInput(e) {
        var el = e.target, f = el.getAttribute('data-f');
        var r = curRoad();
        if (!f || !r) return;
        if (f === 'lanes') {
            var k = Number(el.getAttribute('data-k'));
            if (r.paths[k]) r.lanes[k] = Number(el.value);
            changed(false);
            return;
        }
        if (f === 'fac-name') {
            var cf = curFac();
            if (!cf) return;
            cf.name = el.value.trim();
            var ft = panel.querySelector('.re-title span');
            if (ft) ft.textContent = facTitle(cf);
            drawPathLayer();   // 地図の名前の札も直す
            changed(false);
            return;
        }
        if (f === 'number') r.number = el.value.trim();
        else if (f === 'name') r.name = el.value.trim();
        else if (f === 'kana') r.kana = el.value.trim();
        else return;
        var t = panel.querySelector('.re-title span');
        if (t) t.textContent = roadTitle(r);
        changed(false);
    }

    // 選ぶ・切りかえる入力（曲線のチェック）
    function onChange(e) {
        var el = e.target, f = el.getAttribute('data-f');
        var r = curRoad();
        if (f !== 'curve' || !r || st.path == null || !r.paths[st.path]) return;
        r.curves[st.path] = !!el.checked;
        changed(true);
    }

    function pushUndo() {
        var p = curPath();
        if (!p) return;
        st.undo.push(clone(p));
        if (st.undo.length > 100) st.undo.shift();
    }

    function checkDraft() {
        var roads = st.draft.roads;
        for (var i = 0; i < roads.length; i++) {
            var r = roads[i];
            var label = roadTitle(r);
            if (!r.name && !r.number && r.kind !== 'local') return '「' + label + '」に、名前か番号を入れてください';
            var full = r.paths.filter(function (p) { return p.length >= 2; });
            if (r.paths.some(function (p) { return p.length === 1; })) return '「' + label + '」に点が 1 つだけの区間があります（2 点以上）';
            if (!full.length) return '「' + label + '」に区間がありません。地図で通り道を描いてください';
            if (r.kana && !/^[ぁ-ゖゝゞァ-ヾｦ-ﾟ\s　]+$/.test(r.kana)) return '「' + label + '」のよみは、ひらがなかカタカナで入れてください';
            if (r.kind === 'expressway') {
                for (var j = 0; j < r.facilities.length; j++) {
                    var f = r.facilities[j];
                    if (!f.name) return '「' + label + '」に、名前のない IC・PA などがあります';
                    if (!hasPlace(f)) return '「' + facTitle(f) + '」の場所を、地図で選んでください';
                }
            }
        }
        return null;
    }

    function save() {
        if (st.busy || !dirty()) return;
        var err = checkDraft();
        if (err) { toast(err, true); return; }
        // 点のない区間は送らない（車線の数も、同じ区間の分を落とす）
        st.draft.roads.forEach(function (r) {
            var keep = r.paths.map(function (p) { return p.length > 0; });
            r.paths = r.paths.filter(function (p, i) { return keep[i]; });
            r.lanes = r.lanes.filter(function (n, i) { return keep[i]; });
            r.curves = r.curves.filter(function (c, i) { return keep[i]; });
        });
        st.busy = true;
        updateFoot();
        W().api('POST', '/admin/roads', { baseVersion: st.base, data: st.draft }).then(function (res) {
            st.busy = false;
            var keepId = curRoad() ? curRoad().id : null;
            loadFrom(res);
            st.history = null;
            RD().setLive(res);
            RD().setPreview(null);
            // 開いていた道路を開いたままにする（並びが変わっても）
            if (keepId) {
                var at = -1;
                st.draft.roads.forEach(function (x, j) { if (x.id === keepId) at = j; });
                if (at >= 0) st.road = at; else { st.view = 'list'; st.road = null; }
                if (st.view === 'path' || st.view === 'fac') { st.view = 'road'; st.path = null; st.fac = null; }
            }
            render();
            toast(res.changed ? '道路を保存しました（版 ' + res.version + '）' : '変更はありませんでした');
        }, function (e) {
            st.busy = false;
            updateFoot();
            if (e.status === 409) conflict();
            else toast(e.message, true);
        });
    }

    // ほかの運営が先に保存していたとき：上書きするか、読み込み直すか
    function conflict() {
        RD().reload().then(function (live) {
            W().openModal({
                title: 'ほかの運営が先に保存しました',
                html: '<p>' + esc((live && live.updatedBy) || 'ほかの運営') + ' が、' + esc(timeText(live && live.updatedAt)) + ' に道路を保存しました（版 ' + (live ? live.version : '?') + '）。</p>' +
                    '<p>自分の変更で上書きすると、その人の変更は消えます（履歴からは戻せます）。</p>' +
                    '<div class="wm-actions">' +
                        '<button type="button" class="wm-btn" data-c="load">自分の変更を捨てて読み込む</button>' +
                        '<button type="button" class="wm-btn primary" data-c="force">自分の変更で上書き</button>' +
                    '</div>',
                onMount: function (body, closeModal) {
                    body.addEventListener('click', function (ev) {
                        var c = ev.target.closest('[data-c]');
                        if (!c) return;
                        closeModal();
                        var what = c.getAttribute('data-c');
                        if (what === 'force') { st.base = live ? live.version : 0; save(); }
                        else if (what === 'load') {
                            loadFrom(live);
                            st.view = 'list'; st.road = null; st.path = null; st.fac = null;
                            RD().setPreview(previewData());
                            render();
                        }
                    });
                }
            });
        }, function () { toast('道路を読み込めませんでした', true); });
    }

    function discard() {
        if (dirty() && !confirm('保存していない変更を捨てて、保存してある版に戻しますか？')) return;
        var keepId = curRoad() ? curRoad().id : null;
        loadFrom(RD().live());
        var at = -1;
        if (keepId) st.draft.roads.forEach(function (x, j) { if (x.id === keepId) at = j; });
        if (at >= 0) { st.road = at; if (st.view === 'path' || st.view === 'fac') { st.view = 'road'; st.path = null; st.fac = null; } }
        else if (st.view !== 'history') { st.view = 'list'; st.road = null; st.path = null; st.fac = null; }
        st.undo = [];
        RD().setPreview(previewData());
        render();
    }

    function openHistory() {
        st.view = 'history';
        st.history = null;
        render();
        W().api('GET', '/admin/roads/history').then(function (res) {
            st.history = res.versions || [];
            if (st.view === 'history') render();
        }, function (e) { toast(e.message, true); });
    }

    function restore(version) {
        if (dirty() && !confirm('保存していない変更は消えます。版 ' + version + ' に戻しますか？')) return;
        if (!dirty() && !confirm('版 ' + version + ' に戻しますか？（いまの版も履歴に残ります）')) return;
        var base = RD().live() ? RD().live().version : st.base;
        W().api('POST', '/admin/roads/restore', { version: version, baseVersion: base }).then(function (res) {
            loadFrom(res);
            RD().setLive(res);
            RD().setPreview(previewData());
            toast('版 ' + version + ' に戻しました（版 ' + res.version + ' として保存）');
            openHistory();
        }, function (e) {
            if (e.status === 409) toast('ほかの運営が保存したところです。履歴を開き直してください', true);
            else toast(e.message, true);
        });
    }

    // ほかの運営が保存したとき（roads.js が 1 分おきに読み直す）。こちらに変更がなければ、そのまま読み込む
    function onLive(live) {
        if (!st.active || st.busy || !st.draft || !live || live.version <= st.base) return;
        if (!dirty()) {
            loadFrom(live);
            if (st.road != null && !st.draft.roads[st.road]) { st.view = 'list'; st.road = null; st.path = null; st.fac = null; }
            else if (st.view === 'fac' && !curFac()) { st.view = 'road'; st.fac = null; }
            RD().setPreview(previewData());
            render();
            toast((live.updatedBy || 'ほかの運営') + ' が保存した道路を読み込みました');
        } else {
            st.newer = live;
            updateFoot();
        }
    }

    // ---------------- 地図 ----------------
    // PC で地図の左を覆っている幅（パネルと、その下で広がっている薄い緑の列）
    function coverRight() {
        var right = panel.hidden ? 0 : panel.getBoundingClientRect().right;
        var rail = document.getElementById('wm-rail');
        if (rail && rail.offsetParent) right = Math.max(right, rail.getBoundingClientRect().right);
        return right;
    }

    function fitPoints(pts, maxZoom) {
        if (!pts.length) return;
        var d = window.dynmap, map = d.map, proj = d.getProjection();
        var lls = pts.map(function (p) { return proj.fromLocationToLatLng({ x: p[0], y: 64, z: p[1] }); });
        // スマホ：シートの上の端。開いた直後でまだ測れないときは、ふつうの高さ（画面の 62%。railway-editor.css）とみなす
        var top = panel.getBoundingClientRect().top;
        if (!(top > 120 && top < window.innerHeight - 40)) top = window.innerHeight * 0.38;
        var pad = isMobile()
            ? { paddingTopLeft: L.point(30, 80), paddingBottomRight: L.point(30, window.innerHeight - top + 30) }
            : { paddingTopLeft: L.point(coverRight() + 30, 40), paddingBottomRight: L.point(40, 40) };
        pad.maxZoom = maxZoom != null ? maxZoom : map.getMaxZoom() - 1;
        map.fitBounds(L.latLngBounds(lls), pad);
    }

    function fitPath(p) { fitPoints(p); }
    function fitRoad(r) { fitPoints([].concat.apply([], r.paths)); }
    // IC など：名前が地図に出る近さ（いちばん近い所から 2 段）で、その場所を真ん中に
    function fitFac(f) { fitPoints([[f.x, f.z]], window.dynmap.map.getMaxZoom() - 2); }

    var pathLayer = null;
    var clickBound = false;

    function clearPathLayer() {
        if (pathLayer) { window.dynmap.map.removeLayer(pathLayer); pathLayer = null; }
    }

    // 直している区間：太い線と、動かせる点。直している IC など：動かせる名前の札
    function drawPathLayer() {
        clearPathLayer();
        var facEditing = st.active && st.view === 'fac' && curFac();
        if (facEditing) { drawFacLayer(); return; }
        var editing = st.active && st.view === 'path' && curPath();
        bindMapClick(!!editing);
        if (!editing) return;
        var r = curRoad(), pts = curPath();
        var d = window.dynmap, map = d.map, proj = d.getProjection();
        if (!map.getPane('inesabaRoadEdit')) map.createPane('inesabaRoadEdit').style.zIndex = 460;   // 道路・路線（440・450）の上、ピン（600）の下
        var kind = RD().KINDS[r.kind];
        var curve = !!r.curves[st.path];
        function ll(p) { return proj.fromLocationToLatLng({ x: p[0], y: 64, z: p[1] }); }
        // 線：曲線の区間は、点をなめらかにつないだ形（地図に出すときと同じ計算。custom-search.js の smoothPath）
        var work = pts.map(function (p) { return { x: p[0], z: p[1], corner: p[2] === 1 }; });
        function lineLatLngs() {
            var line = curve && work.length >= 3 && S().smoothPath ? S().smoothPath(work) : work;
            return line.map(function (q) { return proj.fromLocationToLatLng({ x: q.x, y: 64, z: q.z }); });
        }

        pathLayer = L.layerGroup().addTo(map);
        var casing = null, poly = null;
        if (work.length >= 2) {
            var lls = lineLatLngs();
            casing = L.polyline(lls, { pane: 'inesabaRoadEdit', color: kind.casing, weight: 11, opacity: 0.95, interactive: false, lineJoin: 'round', lineCap: 'round' }).addTo(pathLayer);
            poly = L.polyline(lls, { pane: 'inesabaRoadEdit', color: kind.fill, weight: 7, opacity: 1, interactive: false, lineJoin: 'round', lineCap: 'round' }).addTo(pathLayer);
        }
        var vcolor = r.kind === 'national' ? '#8c7640' : '#5f6368';   // 点の番号の丸の色（国道はクリーム色の線に合う濃い黄土色）

        // 点：曲線の区間では、角の点は四角、なめらかな点は丸。押すと切りかわる
        pts.forEach(function (p, k) {
            var corner = curve && p[2] === 1;
            var m = L.marker(ll(p), {
                draggable: true,
                zIndexOffset: 2000,
                bubblingMouseEvents: false,
                title: curve ? (corner ? '角（押すとなめらか）' : 'なめらか（押すと角）') : '',
                icon: L.divIcon({ className: 're-vertex' + (corner ? ' corner' : ''), html: '<span style="--c:' + vcolor + '">' + (k + 1) + '</span>', iconSize: [24, 24], iconAnchor: [12, 12] })
            }).addTo(pathLayer);
            m.on('drag', function () {
                var loc = proj.fromLatLngToLocation(m.getLatLng(), 64);
                work[k] = { x: loc.x, z: loc.z, corner: work[k].corner };
                if (poly) { var lls2 = lineLatLngs(); poly.setLatLngs(lls2); casing.setLatLngs(lls2); }
            });
            m.on('dragend', function () {
                var loc = proj.fromLatLngToLocation(m.getLatLng(), 64);
                pushUndo();
                var np = [Math.round(loc.x), Math.round(loc.z)];
                if (p[2] === 1) np.push(1);   // 角の印は動かしても残す
                curPath()[k] = np;
                changed(true);
            });
            m.on('click', function (ev) {
                if (ev.originalEvent) L.DomEvent.stop(ev.originalEvent);
                if (!curve) return;
                pushUndo();
                var cur = curPath()[k];
                curPath()[k] = cur[2] === 1 ? [cur[0], cur[1]] : [cur[0], cur[1], 1];
                changed(true);
            });
            m.on('contextmenu', function (ev) {
                if (ev.originalEvent) L.DomEvent.stop(ev.originalEvent);
                pushUndo();
                curPath().splice(k, 1);
                changed(true);
            });
        });
    }

    // IC など：いちばん近い線の上の場所（[x, z]）。地図に出すときも roads.js が同じく線の上へ寄せる。
    // 線は地図に出している形（曲線の区間は曲線）。道路にまだ線がなければ、押した場所のまま
    function snapFac(x, z) {
        var r = curRoad(), data = RD().data();
        var road = r && data && data.byId[r.id];
        var on = road ? RD().nearestOnPaths(road.paths, { x: x, z: z }) : { x: x, z: z };
        return [Math.round(on.x), Math.round(on.z)];
    }

    function drawFacLayer() {
        bindMapClick(true);
        var f = curFac();
        if (!hasPlace(f)) return;
        var d = window.dynmap, map = d.map, proj = d.getProjection();
        if (!map.getPane('inesabaRoadEdit')) map.createPane('inesabaRoadEdit').style.zIndex = 460;
        pathLayer = L.layerGroup().addTo(map);
        var at = snapFac(f.x, f.z);
        function ll(p) { return proj.fromLocationToLatLng({ x: p[0], y: 64, z: p[1] }); }
        var m = L.marker(ll(at), {
            draggable: true,
            zIndexOffset: 2000,
            bubblingMouseEvents: false,
            icon: L.divIcon({ className: 'road-fac-icon editing', iconSize: [0, 0], iconAnchor: [0, 0],
                html: RD().facilityHtml({ type: f.type, name: f.name || '名前' }) })
        }).addTo(pathLayer);
        // ドラッグ中も線の上に沿わせる
        m.on('drag', function () {
            var loc = proj.fromLatLngToLocation(m.getLatLng(), 64);
            m.setLatLng(ll(snapFac(loc.x, loc.z)));
        });
        m.on('dragend', function () {
            var loc = proj.fromLatLngToLocation(m.getLatLng(), 64);
            var cur = curFac();
            if (!cur) return;
            var p = snapFac(loc.x, loc.z);
            cur.x = p[0];
            cur.z = p[1];
            m.setLatLng(ll(p));
            changed(false);
        });
        m.on('click', function (ev) { if (ev.originalEvent) L.DomEvent.stop(ev.originalEvent); });
    }

    function bindMapClick(on) {
        var map = window.dynmap.map;
        if (on && !clickBound) { map.on('click', onMapClick); clickBound = true; }
        else if (!on && clickBound) { map.off('click', onMapClick); clickBound = false; }
        document.body.classList.toggle('rail-track-editing', !!on);   // 地図の上の十字のカーソル（railway-editor.css）
    }

    // 地図を押した：区間に点を足す。足したときに線がいちばん短く伸びる所に入れる（端の外を押せば端に足す）
    function onMapClick(e) {
        // IC など：押した所へ名前を移す
        if (st.active && st.view === 'fac' && curFac()) {
            var at = window.dynmap.getProjection().fromLatLngToLocation(e.latlng, 64);
            var hadPlace = hasPlace(curFac());
            var sp = snapFac(at.x, at.z);   // いちばん近い線の上
            curFac().x = sp[0];
            curFac().z = sp[1];
            if (hadPlace) { drawPathLayer(); changed(false); }
            else changed(true);   // 案内の文を「ドラッグで動かす」に変える
            return;
        }
        var pts = curPath();
        if (!st.active || st.view !== 'path' || !pts) return;
        var loc = window.dynmap.getProjection().fromLatLngToLocation(e.latlng, 64);
        var p = [Math.round(loc.x), Math.round(loc.z)];
        pushUndo();
        if (pts.length < 2) {
            pts.push(p);
        } else {
            var best = { cost: dist(p, pts[pts.length - 1]), at: pts.length };   // 終わりに足す
            var head = dist(p, pts[0]);
            if (head < best.cost) best = { cost: head, at: 0 };                 // 始まりに足す
            for (var i = 0; i < pts.length - 1; i++) {
                var c = dist(pts[i], p) + dist(p, pts[i + 1]) - dist(pts[i], pts[i + 1]);
                if (c < best.cost) best = { cost: c, at: i + 1 };
            }
            pts.splice(best.at, 0, p);
        }
        changed(true);
    }

    // ---------------- 開く・閉じる ----------------
    var listening = false;

    function open(opts) {
        opts = opts || {};
        // 路線の編集画面を開いていたら閉じる（同時には開かない）
        var rail = window.inesabaRailEditor;
        if (rail && rail.active && rail.active()) {
            rail.close(false);
            if (rail.active()) return;   // 保存していない変更があって、閉じるのをやめたとき
        }
        if (!panel) buildPanel();
        if (!listening) { RD().onLive(onLive); listening = true; }
        var wasActive = st.active;
        if (!wasActive) {
            // 経路・場所の詳細は閉じる（道路の表示が混ざらないように）
            if (window.inesabaRouteActive && window.inesabaRouteActive() && window.inesabaRouteClose) window.inesabaRouteClose();
            if (document.body.classList.contains('detail-active') && S().closeDetailPanel) S().closeDetailPanel();
            st.active = true;
            st.draft = null;
            st.view = 'list';
            st.road = null;
            st.path = null;
            st.fac = null;
            st.undo = [];
            panel.hidden = false;
            document.body.classList.add('rail-editing');   // 検索窓・一覧・詳細などを隠す（railway-editor.css。路線の編集画面と共通）
            render();
        }
        var go = function () {
            if (opts.id && st.draft) {
                st.draft.roads.forEach(function (r, j) { if (r.id === opts.id) { st.view = 'road'; st.road = j; st.path = null; st.fac = null; } });
            }
            render();
            RD().setPreview(previewData());
            if (st.view === 'road' && curRoad()) fitRoad(curRoad());
        };
        if (wasActive && st.draft) { go(); return; }
        RD().reload().then(function (live) {
            if (!st.active) return;
            loadFrom(live);
            go();
        }, function () {
            toast('道路を読み込めませんでした', true);
            close(true);
        });
    }

    function close(force) {
        if (!st.active) return;
        if (!force && dirty() && !confirm('保存していない変更があります。捨てて閉じますか？')) return;
        st.active = false;
        st.view = 'list';
        st.path = null;
        st.fac = null;
        if (panel) panel.hidden = true;
        document.body.classList.remove('rail-editing');
        clearPathLayer();
        bindMapClick(false);
        if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
        RD().setEdit(null);
        RD().setPreview(null);
    }

    // ページを離れるときに、保存していない変更があれば止める
    window.addEventListener('beforeunload', function (e) {
        if (st.active && dirty()) { e.preventDefault(); e.returnValue = ''; }
    });

    window.inesabaRoadEditor = {
        open: open,
        close: close,
        active: function () { return st.active; }
    };
})();
