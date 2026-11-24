/*
 * いねさばマップ：路線の編集画面（運営だけ）
 *
 * 開き方：アカウントのメニューの「路線を編集」、駅の詳細の「路線」の欄の「編集」（railway.js の window.inesabaRailEditOpen）
 *   PC    … 左の白い箱（検索・詳細のパネルと同じ場所）。地図はそのまま見える
 *   スマホ … 下のシート（上半分に地図）
 * 直したものは、保存するまで自分の地図にだけ出る（railway.js の setPreview）。保存すると API（/api/webmap/admin/railway）に
 * 新しい版として入り、ほかの人の地図にも 1 分ほどで出る。前の版には「履歴」から戻せる。
 *
 * 画面は 4 つ
 *   一覧   … 路線（並べ替え・追加）、種別（特急・各停など。名前と色）、駅コード
 *   路線   … 名前・色・駅番号の枠・線の太さ・環状。その路線の種別（走らない／全駅／一部の駅）。駅の並び（駅名・駅番号・
 *            一部の駅に停まる種別の札・並べ替え・消す）。駅と駅の間の「通り道」。地図の駅のピンを押すと、その駅を最後に足す
 *   通り道 … 駅と駅の間の線路の通り道。地図を押して点を足し、点をドラッグで動かし、右クリックで消す（どの路線も同じ道を通る）
 *   履歴   … 保存した版の一覧と「この版に戻す」
 *
 * railway.js の窓口（window.inesabaRail）・webmap.js の窓口（window.inesabaWebmap：api・toast・openModal）・
 * custom-search.js の窓口（window.inesabaSearch）を使う。駅名・路線名などは、innerHTML に入れる前に必ず esc() を通す。
 */
(function () {
    'use strict';

    if (window.inesabaRailEditor) return;

    var WIDTHS = [{ v: 4, label: '細い（地下鉄・BRT）' }, { v: 6, label: 'ふつう' }, { v: 8, label: '太い' }];
    // 新しい路線の色（まだ使っていないものから）
    var NEW_COLORS = ['#e60012', '#f39800', '#009944', '#0068b7', '#8f3f97', '#a0522d', '#00a7db', '#d7003a', '#6c9a1f', '#b8860b'];
    var NEW_SERVICE_COLORS = ['#16a34a', '#9333ea', '#ea580c', '#0d9488', '#64748b'];

    var GL = {
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        back: '<path d="M20 12H5M11 5l-7 7 7 7"/>',
        up: '<path d="M6 15l6-6 6 6"/>',
        down: '<path d="M6 9l6 6 6-6"/>',
        trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
        locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
        chevron: '<path d="M9 5l7 7-7 7"/>',
        track: '<path d="M5 19c3-1 4-5 7-7s4-6 7-7"/><circle cx="5" cy="19" r="1.6" fill="currentColor"/><circle cx="19" cy="5" r="1.6" fill="currentColor"/>',
        train: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14"/><path d="M8.5 13.5h.01M15.5 13.5h.01"/><path d="M8 21l2-4M16 21l-2-4"/>'
    };

    function svg(name) {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + GL[name] + '</svg>';
    }

    function R() { return window.inesabaRail; }
    function S() { return window.inesabaSearch; }
    function W() { return window.inesabaWebmap; }
    function esc(s) { return R().esc(s); }
    function norm(s) { return R().norm(s); }
    function toast(msg, isError) { if (W() && W().toast) W().toast(msg, isError); }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function isMobile() { return !!(S().isMobileSheet && S().isMobileSheet()); }
    function safeColor(c) { return /^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : '#888888'; }
    function dist(a, b) { var dx = a.x - b.x, dz = a.z - b.z; return Math.sqrt(dx * dx + dz * dz); }

    // 見た目（railway-editor.css）は、このファイルと同じ場所から読む
    (function () {
        var self = document.currentScript && document.currentScript.src;
        var css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = (self ? self.replace(/railway-editor\.js(\?.*)?$/, 'railway-editor.css') : 'inesaba/railway-editor.css') + '?_=' + Date.now();
        document.head.appendChild(css);
    })();

    // ---------------- 状態 ----------------
    var st = {
        active: false,
        base: 0,            // 編集を始めた版（保存するとき、ほかの人が先に保存していないかを確かめる）
        draft: null,        // 直している定義（API と同じ形）
        savedJson: '',      // 最後に読み込んだ・保存した定義（変更があるかの目安）
        view: 'list',       // 'list' | 'line' | 'track' | 'history'
        line: null,         // 開いている路線の番号
        seg: null,          // 通り道を直している区間 { a, b }（駅名）
        busy: false,
        history: null,      // 履歴の一覧（読んだら入る）
        newer: null         // 編集している間にほかの運営が保存した版
    };
    var panel = null;

    function dirty() { return !!st.draft && JSON.stringify(st.draft) !== st.savedJson; }

    function normalize(raw) {
        var d = clone(raw || {});
        d.services = Array.isArray(d.services) ? d.services : [];
        d.lines = Array.isArray(d.lines) ? d.lines : [];
        d.lines.forEach(function (l) {
            l.stops = Array.isArray(l.stops) ? l.stops : [];
            l.stops.forEach(function (s) { s.numbers = Array.isArray(s.numbers) ? s.numbers : []; });
            l.services = Array.isArray(l.services) ? l.services : [];
            l.width = l.width || 6;
        });
        d.codes = d.codes && typeof d.codes === 'object' ? d.codes : {};
        d.tracks = Array.isArray(d.tracks) ? d.tracks : [];
        return d;
    }

    function loadFrom(live) {
        st.base = live ? live.version : 0;
        st.draft = normalize(live ? live.data : null);
        st.savedJson = JSON.stringify(st.draft);
        st.newer = null;
    }

    // ---------------- 直したものを地図に出す ----------------
    var previewTimer = null;
    function changed(rerender) {
        if (rerender) render();
        else updateFoot();
        if (previewTimer) clearTimeout(previewTimer);
        previewTimer = setTimeout(function () {
            previewTimer = null;
            if (!st.active) return;
            R().setPreview(clone(st.draft));
            syncEdit();
        }, 120);
    }

    function syncEdit() {
        R().setEdit({
            line: (st.view === 'line' || st.view === 'track') ? st.line : null,
            onPick: onPick
        });
    }

    // ---------------- 地図の駅 ----------------
    function index() { return R().transportIndex(); }
    function stationAt(name) { return index()[norm(name)] || null; }

    // 入力の候補（地図の交通の場所の名前。駅を先に）
    function stationOptions() {
        var idx = index(), list = [];
        Object.keys(idx).forEach(function (k) {
            var it = idx[k];
            var place = it.item.obj && it.item.obj.place;
            list.push({ name: it.item.label, station: !place || place.sub === 'station' });
        });
        list.sort(function (a, b) { return (b.station - a.station) || a.name.localeCompare(b.name, 'ja'); });
        return list;
    }

    // ---------------- 通り道 ----------------
    function findTrack(a, b) {
        for (var i = 0; i < st.draft.tracks.length; i++) {
            var t = st.draft.tracks[i];
            if (t.a === a && t.b === b) return { i: i, t: t, rev: false };
            if (t.a === b && t.b === a) return { i: i, t: t, rev: true };
        }
        return null;
    }

    // a → b の向きの点（[x, z]。角の点は [x, z, 1]）
    function trackPoints(a, b) {
        var f = findTrack(a, b);
        if (!f) return [];
        var pts = f.t.points.map(function (p) { return p[2] === 1 ? [p[0], p[1], 1] : [p[0], p[1]]; });
        return f.rev ? pts.reverse() : pts;
    }

    // 曲線（駅と点をなめらかにつなぐ）か
    function trackCurve(a, b) {
        var f = findTrack(a, b);
        return !!(f && f.t.curve);
    }

    // 点を入れかえる。curve を渡さなければ、今の曲線の入・切のまま（点がなくなれば通り道ごと消える）
    function setTrackPoints(a, b, pts, curve) {
        var f = findTrack(a, b);
        var keepCurve = curve !== undefined ? !!curve : !!(f && f.t.curve);
        if (f) st.draft.tracks.splice(f.i, 1);
        if (!pts.length) return;
        var t = { a: a, b: b, points: pts.map(function (p) {
            var q = [Math.round(p[0]), Math.round(p[1])];
            if (p[2] === 1) q.push(1);
            return q;
        }) };
        if (keepCurve) t.curve = true;
        st.draft.tracks.push(t);
    }

    // 区間 i（駅 i と次の駅）。環状線は最後の駅から最初の駅へも
    function segments(line) {
        var out = [], n = line.stops.length;
        for (var i = 0; i < n - 1; i++) out.push({ i: i, a: line.stops[i].name, b: line.stops[i + 1].name });
        if (line.loop && n > 2) out.push({ i: n - 1, a: line.stops[n - 1].name, b: line.stops[0].name });
        return out;
    }

    // その区間を通るほかの路線の名前
    function linesOnSegment(a, b, exceptLine) {
        var names = [];
        st.draft.lines.forEach(function (l, li) {
            if (li === exceptLine) return;
            if (segments(l).some(function (s) { return (s.a === a && s.b === b) || (s.a === b && s.b === a); })) {
                if (names.indexOf(l.name) < 0) names.push(l.name);
            }
        });
        return names;
    }

    // ---------------- 名前の付け替え ----------------
    function usedStationNames() {
        var seen = {}, out = [];
        st.draft.lines.forEach(function (l) {
            l.stops.forEach(function (s) {
                if (s.name && !seen[s.name]) { seen[s.name] = true; out.push(s.name); }
            });
        });
        return out;
    }

    // 路線 li の駅 i の名前を変えたとき：その路線の種別の停車駅も変える。古い名前をどこも使わなくなったら、駅コード・通り道もつけかえる
    function renameStop(li, i, next) {
        var line = st.draft.lines[li], prev = line.stops[i].name;
        if (prev === next) return;
        line.stops[i].name = next;
        var stillInLine = line.stops.some(function (s) { return s.name === prev; });
        if (!stillInLine) {
            line.services.forEach(function (sv) {
                sv.stops = sv.stops.map(function (n) { return n === prev ? next : n; });
            });
        }
        if (!prev || usedStationNames().indexOf(prev) >= 0) return;
        if (st.draft.codes[prev] && !st.draft.codes[next]) st.draft.codes[next] = st.draft.codes[prev];
        delete st.draft.codes[prev];
        st.draft.tracks.forEach(function (t) {
            if (t.a === prev) t.a = next;
            if (t.b === prev) t.b = next;
        });
    }

    // 駅を外したあと、その路線の種別の停車駅から、もうない駅を外す
    function cleanLineServices(line) {
        var names = {};
        line.stops.forEach(function (s) { names[s.name] = true; });
        line.services.forEach(function (sv) { sv.stops = sv.stops.filter(function (n) { return names[n]; }); });
    }

    // 次の駅番号の見当（前の 2 駅が CE03・CE04 なら CE05、CW07・CW06 なら CW05）
    function guessNumber(line) {
        var n = line.stops.length;
        if (!n) return '';
        var last = line.stops[n - 1].numbers;
        if (!last.length) return '';
        var m = String(last[last.length - 1]).match(/^(.*?)(\d+)$/);
        if (!m) return '';
        var step = 1;
        if (n > 1) {
            var prev = line.stops[n - 2].numbers;
            for (var k = 0; k < prev.length; k++) {
                var pm = String(prev[k]).match(/^(.*?)(\d+)$/);
                if (pm && pm[1] === m[1]) {
                    var d = Number(m[2]) - Number(pm[2]);
                    if (d === 1 || d === -1) step = d;
                    break;
                }
            }
        }
        var next = Number(m[2]) + step;
        if (next < 0) return '';
        var s = String(next);
        while (s.length < m[2].length) s = '0' + s;
        return m[1] + s;
    }

    function parseNumbers(text) {
        var out = [];
        String(text || '').split(/[\s,、・]+/).forEach(function (t) {
            t = t.trim();
            if (t && out.indexOf(t) < 0) out.push(t);
        });
        return out.slice(0, 4);
    }

    // ---------------- 画面 ----------------
    function buildPanel() {
        panel = document.createElement('div');
        panel.id = 'rail-editor';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', '路線の編集');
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
        panel.addEventListener('keydown', function (e) {
            e.stopPropagation();
            // 駅名の入力で Enter → 追加
            if (e.key === 'Enter' && e.target.id === 're-new-stop') { e.preventDefault(); addStopFromInput(); }
        });
        // パネルの中の操作を、地図や検索（「外を押したら閉じる」など）に渡さない
        ['click', 'mousedown', 'touchstart', 'wheel', 'contextmenu', 'dblclick'].forEach(function (ev) {
            panel.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true });
        });
    }

    function render() {
        if (!panel) return;
        var body = panel.querySelector('.re-body');
        var keepScroll = body.getAttribute('data-view') === st.view + ':' + st.line;
        var scroll = body.scrollTop;
        var title, html;
        if (!st.draft) {
            title = '路線の編集';
            html = '<p class="re-note re-pad">読み込み中…</p>';
        } else if (st.view === 'line' && st.draft.lines[st.line]) {
            title = st.draft.lines[st.line].name || '（名前なし）';
            html = lineHtml(st.line);
        } else if (st.view === 'track' && st.draft.lines[st.line] && st.seg) {
            title = '通り道';
            html = trackHtml();
        } else if (st.view === 'history') {
            title = '履歴';
            html = historyHtml();
        } else {
            st.view = 'list';
            st.line = null;
            title = '路線の編集';
            html = listHtml();
        }
        panel.querySelector('.re-title').innerHTML = svg('train') + '<span>' + esc(title) + '</span>';
        panel.classList.toggle('view-list', st.view === 'list');
        body.innerHTML = html;
        body.setAttribute('data-view', st.view + ':' + st.line);
        if (keepScroll) body.scrollTop = scroll;
        updateFoot();
        drawTrackLayer();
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
        var d = st.draft;
        var lines = d.lines.map(function (l, i) {
            var sub = [l.stops.length + ' 駅'];
            if (l.loop) sub.push('環状');
            if (l.services.length) sub.push(l.services.map(function (s) { return s.name; }).join('・'));
            return '<li class="re-line-row">' +
                '<button type="button" class="re-line-open" data-act="open-line" data-i="' + i + '">' +
                    '<span class="re-swatch" style="--c:' + safeColor(l.color) + '"></span>' +
                    '<span class="re-line-text"><span class="re-line-name">' + esc(l.name || '（名前なし）') + '</span>' +
                    '<span class="re-line-sub">' + esc(sub.join(' · ')) + '</span></span>' +
                    '<span class="re-chev">' + svg('chevron') + '</span>' +
                '</button>' +
                '<button type="button" class="re-icon sm" data-act="line-up" data-i="' + i + '" title="上へ" aria-label="上へ"' + (i ? '' : ' disabled') + '>' + svg('up') + '</button>' +
                '<button type="button" class="re-icon sm" data-act="line-down" data-i="' + i + '" title="下へ" aria-label="下へ"' + (i < d.lines.length - 1 ? '' : ' disabled') + '>' + svg('down') + '</button>' +
            '</li>';
        }).join('');

        var services = d.services.map(function (s, i) {
            return '<div class="re-row re-svc-row">' +
                '<input type="color" class="re-color" data-f="svc-color" data-i="' + i + '" value="' + safeColor(s.color) + '" title="色">' +
                '<input type="text" class="re-input" data-f="svc-name" data-i="' + i + '" value="' + esc(s.name) + '" maxlength="20" placeholder="種別の名前">' +
                '<button type="button" class="re-icon sm" data-act="svc-del" data-i="' + i + '" title="この種別を消す" aria-label="この種別を消す">' + svg('trash') + '</button>' +
            '</div>';
        }).join('');

        var names = usedStationNames();
        Object.keys(d.codes).forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
        var codes = names.map(function (n) {
            return '<label class="re-row re-code-row"><span class="re-code-name">' + esc(n) + '</span>' +
                '<input type="text" class="re-input" data-f="code" data-name="' + esc(n) + '" value="' + esc(d.codes[n] || '') + '" maxlength="12" placeholder="なし"></label>';
        }).join('');

        return '<section class="re-sec">' +
                '<div class="re-sec-title">路線<span class="re-count">' + d.lines.length + '</span></div>' +
                (lines ? '<ul class="re-lines">' + lines + '</ul>' : '<p class="re-note">まだ路線がありません。</p>') +
                '<button type="button" class="re-add" data-act="add-line">' + svg('plus') + '路線を追加</button>' +
            '</section>' +
            '<section class="re-sec">' +
                '<div class="re-sec-title">種別</div>' +
                services +
                '<button type="button" class="re-add" data-act="add-svc">' + svg('plus') + '種別を追加</button>' +
            '</section>' +
            (codes ? '<section class="re-sec"><div class="re-sec-title">駅コード</div>' + codes + '</section>' : '');
    }

    // ---- 路線 ----
    function lineHtml(li) {
        var l = st.draft.lines[li];
        var idx = index();
        var widthOpts = WIDTHS.slice();
        if (!widthOpts.some(function (w) { return w.v === l.width; })) widthOpts.push({ v: l.width, label: l.width + '（いまの太さ）' });

        var svcRows = st.draft.services.map(function (s) {
            var cur = l.services.filter(function (x) { return x.name === s.name; })[0];
            var v = !cur ? '' : cur.all ? 'all' : 'some';
            return '<div class="re-row re-lsvc-row">' +
                '<span class="rail-service" style="--svc-color:' + safeColor(s.color) + '">' + esc(s.name) + '</span>' +
                '<select class="re-select" data-f="line-svc" data-svc="' + esc(s.name) + '">' +
                    '<option value=""' + (v === '' ? ' selected' : '') + '>走らない</option>' +
                    '<option value="all"' + (v === 'all' ? ' selected' : '') + '>全駅に停車</option>' +
                    '<option value="some"' + (v === 'some' ? ' selected' : '') + '>一部の駅に停車</option>' +
                '</select></div>';
        }).join('');
        var partial = l.services.filter(function (x) { return !x.all; });
        var colorOf = {};
        st.draft.services.forEach(function (s) { colorOf[s.name] = safeColor(s.color); });

        var segByStop = {};
        segments(l).forEach(function (s) { segByStop[s.i] = s; });

        var stops = l.stops.map(function (s, i) {
            var onMap = !!idx[norm(s.name)];
            var chips = partial.map(function (sv) {
                var on = sv.stops.indexOf(s.name) >= 0;
                return '<button type="button" class="re-chip' + (on ? ' on' : '') + '" data-act="stop-svc" data-i="' + i + '" data-svc="' + esc(sv.name) + '"' +
                    ' style="--svc-color:' + (colorOf[sv.name] || '#5f6368') + '" aria-pressed="' + on + '" title="' + esc(sv.name) + 'が停まる">' + esc(sv.name) + '</button>';
            }).join('');
            var html = '<li class="re-stop' + (onMap ? '' : ' missing') + '">' +
                '<span class="re-stop-dot" aria-hidden="true"></span>' +
                '<div class="re-stop-main">' +
                    '<div class="re-stop-line1">' +
                        '<input type="text" class="re-input re-stop-name" data-f="stop-name" data-i="' + i + '" value="' + esc(s.name) + '" list="re-stations" maxlength="40" placeholder="駅名" aria-label="駅名">' +
                        '<input type="text" class="re-input re-stop-num" data-f="stop-num" data-i="' + i + '" value="' + esc(s.numbers.join(' ')) + '" maxlength="40" placeholder="駅番号" aria-label="駅番号（2 つあるときは空白で区切る）" title="駅番号（2 つあるときは空白で区切る）">' +
                    '</div>' +
                    '<div class="re-stop-line2">' +
                        chips +
                        (onMap ? '' : '<span class="re-warn">地図になし</span>') +
                        '<span class="re-stop-tools">' +
                            (onMap ? '<button type="button" class="re-icon xs" data-act="stop-locate" data-i="' + i + '" title="地図で見る" aria-label="地図で見る">' + svg('locate') + '</button>' : '') +
                            (segByStop[i] ? '<button type="button" class="re-icon xs" data-act="edit-track" data-i="' + i + '" title="次の駅までの通り道を直す" aria-label="次の駅までの通り道を直す"' +
                                (segOk(segByStop[i], idx) ? '' : ' disabled') + '>' + svg('track') + '</button>' : '') +
                            '<button type="button" class="re-icon xs" data-act="stop-up" data-i="' + i + '" title="上へ" aria-label="上へ"' + (i ? '' : ' disabled') + '>' + svg('up') + '</button>' +
                            '<button type="button" class="re-icon xs" data-act="stop-down" data-i="' + i + '" title="下へ" aria-label="下へ"' + (i < l.stops.length - 1 ? '' : ' disabled') + '>' + svg('down') + '</button>' +
                            '<button type="button" class="re-icon xs" data-act="stop-del" data-i="' + i + '" title="この駅を外す" aria-label="この駅を外す">' + svg('trash') + '</button>' +
                        '</span>' +
                    '</div>' +
                '</div>' +
            '</li>';
            var seg = segByStop[i];
            if (seg) html += segHtml(seg, idx);
            return html;
        }).join('');

        var options = stationOptions().map(function (o) { return '<option value="' + esc(o.name) + '"></option>'; }).join('');
        var guess = guessNumber(l);

        return '<section class="re-sec re-fields">' +
                '<label class="re-field"><span>名前</span><input type="text" class="re-input" data-f="line-name" value="' + esc(l.name) + '" maxlength="40" placeholder="〇〇線"></label>' +
                '<div class="re-field-row">' +
                    '<label class="re-field narrow"><span>色</span><input type="color" class="re-color" data-f="line-color" value="' + safeColor(l.color) + '"></label>' +
                    '<label class="re-field"><span>駅番号の枠</span><select class="re-select" data-f="line-circle">' +
                        '<option value="0"' + (l.circle ? '' : ' selected') + '>四角</option>' +
                        '<option value="1"' + (l.circle ? ' selected' : '') + '>丸（地下鉄）</option></select></label>' +
                    '<label class="re-field"><span>線の太さ</span><select class="re-select" data-f="line-width">' +
                        widthOpts.map(function (w) { return '<option value="' + w.v + '"' + (w.v === l.width ? ' selected' : '') + '>' + esc(w.label) + '</option>'; }).join('') +
                    '</select></label>' +
                '</div>' +
                '<label class="re-check"><input type="checkbox" data-f="line-loop"' + (l.loop ? ' checked' : '') + '> 環状線</label>' +
            '</section>' +
            (svcRows ? '<section class="re-sec"><div class="re-sec-title">種別</div>' + svcRows + '</section>' : '') +
            '<section class="re-sec">' +
                '<div class="re-sec-title">駅<span class="re-count">' + l.stops.length + '</span></div>' +
                (stops ? '<ol class="re-stops" style="--rail-color:' + safeColor(l.color) + '">' + stops + '</ol>' : '') +
                '<div class="re-row re-add-stop">' +
                    '<input type="text" class="re-input" id="re-new-stop" list="re-stations" maxlength="40" placeholder="駅名（地図のピンでも追加）" aria-label="足す駅の名前">' +
                    '<input type="text" class="re-input re-stop-num" id="re-new-num" maxlength="40" value="' + esc(guess) + '" placeholder="駅番号" aria-label="足す駅の駅番号">' +
                    '<button type="button" class="re-btn" data-act="add-stop">追加</button>' +
                '</div>' +
                '<datalist id="re-stations">' + options + '</datalist>' +
            '</section>' +
            '<section class="re-sec">' +
                '<button type="button" class="re-btn danger" data-act="line-del">この路線を消す</button>' +
            '</section>';
    }

    function segOk(seg, idx) {
        return !!(seg.a !== seg.b && idx[norm(seg.a)] && idx[norm(seg.b)]);
    }

    // 駅と駅の間：通り道に点があるときだけ、小さく出す（まっすぐの区間は何も出さない。直すのは駅の行の線のボタン）
    function segHtml(seg, idx) {
        var n = trackPoints(seg.a, seg.b).length;
        if (!n) return '';
        return '<li class="re-seg">' +
            '<button type="button" class="re-seg-btn" data-act="edit-track" data-i="' + seg.i + '"' + (segOk(seg, idx) ? '' : ' disabled') + '>' +
                svg('track') + '<span>通り道 ' + n + ' 点</span></button></li>';
    }

    // ---- 通り道 ----
    function trackHtml() {
        var l = st.draft.lines[st.line];
        var pts = trackPoints(st.seg.a, st.seg.b);
        var curve = trackCurve(st.seg.a, st.seg.b);
        var others = linesOnSegment(st.seg.a, st.seg.b, st.line);
        var list = pts.map(function (p, k) {
            return '<li class="re-row re-point"><span class="re-point-no">' + (k + 1) + '</span>' +
                '<span class="re-point-xz">X ' + p[0] + ' · Z ' + p[1] + (curve && p[2] === 1 ? '<small class="re-corner-tag">角</small>' : '') + '</span>' +
                '<button type="button" class="re-icon xs" data-act="pt-del" data-k="' + k + '" title="この点を消す" aria-label="この点を消す">' + svg('trash') + '</button></li>';
        }).join('');
        return '<section class="re-sec">' +
                '<div class="re-track-head"><span class="re-swatch" style="--c:' + safeColor(l.color) + '"></span>' +
                    '<b>' + esc(st.seg.a) + '</b><span class="re-arrow">→</span><b>' + esc(st.seg.b) + '</b></div>' +
                '<p class="re-note">地図を押して点を追加・ドラッグで移動・右クリックで削除' + (curve ? '・点を押すと角となめらかを切りかえ' : '') + '</p>' +
                '<label class="re-check"><input type="checkbox" data-f="track-curve"' + (curve ? ' checked' : '') + (pts.length ? '' : ' disabled') + '> 曲線（駅と点をなめらかにつなぐ）</label>' +
                (others.length ? '<p class="re-note">' + esc(others.join('・')) + ' と共通</p>' : '') +
            '</section>' +
            '<section class="re-sec">' +
                '<div class="re-sec-title">点<span class="re-count">' + pts.length + '</span></div>' +
                (list ? '<ol class="re-points">' + list + '</ol>' : '<p class="re-note">なし（まっすぐ）</p>') +
                '<div class="re-row re-track-btns">' +
                    '<button type="button" class="re-btn" data-act="pt-clear"' + (pts.length ? '' : ' disabled') + '>点をすべて消す</button>' +
                    '<button type="button" class="re-btn primary" data-act="back">完了</button>' +
                '</div>' +
            '</section>';
    }

    // ---- 履歴 ----
    function historyHtml() {
        if (!st.history) return '<p class="re-note re-pad">読み込み中…</p>';
        if (!st.history.length) return '<p class="re-note re-pad">まだ履歴がありません。</p>';
        var cur = R().live() ? R().live().version : st.base;
        return '<section class="re-sec">' +
            '<ul class="re-hist">' + st.history.map(function (h) {
                var sub = [h.lines + ' 路線', h.stops + ' 駅'];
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
        var d = st.draft;
        var line = st.line != null ? d.lines[st.line] : null;

        switch (act) {
            case 'close': close(false); return;
            case 'back':
                if (st.view === 'track') { st.view = 'line'; st.seg = null; }
                else { st.view = 'list'; st.line = null; }
                render();
                return;
            case 'history': openHistory(); return;
            case 'save': save(); return;
            case 'discard': discard(); return;
            case 'restore': restore(Number(b.getAttribute('data-v'))); return;

            case 'open-line': st.view = 'line'; st.line = i; render(); panel.querySelector('.re-body').scrollTop = 0; return;
            case 'line-up': case 'line-down': {
                var j = act === 'line-up' ? i - 1 : i + 1;
                if (j < 0 || j >= d.lines.length) return;
                var t = d.lines[i]; d.lines[i] = d.lines[j]; d.lines[j] = t;
                changed(true);
                return;
            }
            case 'add-line': {
                var used = d.lines.map(function (l) { return String(l.color).toLowerCase(); });
                var color = NEW_COLORS.filter(function (c) { return used.indexOf(c) < 0; })[0] || NEW_COLORS[d.lines.length % NEW_COLORS.length];
                d.lines.push({ name: '新しい路線', color: color, circle: false, width: 6, loop: false, stops: [], services: [] });
                st.view = 'line';
                st.line = d.lines.length - 1;
                changed(true);
                var input = panel.querySelector('[data-f="line-name"]');
                if (input) { input.focus(); input.select(); }
                return;
            }
            case 'line-del':
                if (!line || !confirm('「' + (line.name || '名前なし') + '」を消しますか？（保存するまでは「元に戻す」で戻せます）')) return;
                d.lines.splice(st.line, 1);
                st.view = 'list';
                st.line = null;
                changed(true);
                return;

            case 'add-svc': {
                var name = '種別' + (d.services.length + 1);
                while (d.services.some(function (s) { return s.name === name; })) name += '+';
                d.services.push({ name: name, color: NEW_SERVICE_COLORS[d.services.length % NEW_SERVICE_COLORS.length] });
                changed(true);
                var inputs = panel.querySelectorAll('[data-f="svc-name"]');
                if (inputs.length) { inputs[inputs.length - 1].focus(); inputs[inputs.length - 1].select(); }
                return;
            }
            case 'svc-del': {
                var sv = d.services[i];
                if (!sv) return;
                var usedBy = d.lines.filter(function (l) { return l.services.some(function (x) { return x.name === sv.name; }); }).map(function (l) { return l.name; });
                if (usedBy.length && !confirm('「' + sv.name + '」は ' + usedBy.join('・') + ' で使っています。消すと、その路線からも外れます。消しますか？')) return;
                d.services.splice(i, 1);
                d.lines.forEach(function (l) { l.services = l.services.filter(function (x) { return x.name !== sv.name; }); });
                changed(true);
                return;
            }

            case 'stop-svc': {
                var svName = b.getAttribute('data-svc');
                var lsv = line.services.filter(function (x) { return x.name === svName; })[0];
                var stopName = line.stops[i] && line.stops[i].name;
                if (!lsv || !stopName) return;
                var at = lsv.stops.indexOf(stopName);
                if (at >= 0) lsv.stops.splice(at, 1);
                else lsv.stops.push(stopName);
                changed(true);
                return;
            }
            case 'stop-up': case 'stop-down': {
                var k = act === 'stop-up' ? i - 1 : i + 1;
                if (k < 0 || k >= line.stops.length) return;
                var s = line.stops[i]; line.stops[i] = line.stops[k]; line.stops[k] = s;
                changed(true);
                return;
            }
            case 'stop-del':
                line.stops.splice(i, 1);
                cleanLineServices(line);
                changed(true);
                return;
            case 'stop-locate': {
                var hit = line.stops[i] && stationAt(line.stops[i].name);
                if (hit) centerOn(hit.x, hit.y, hit.z, 3);
                return;
            }
            case 'add-stop': addStopFromInput(); return;

            case 'edit-track': {
                var seg = segments(line).filter(function (x) { return x.i === i; })[0];
                if (!seg) return;
                st.seg = { a: seg.a, b: seg.b };
                st.view = 'track';
                render();
                fitSegment();
                return;
            }
            case 'pt-del': {
                var pts = trackPoints(st.seg.a, st.seg.b);
                pts.splice(Number(b.getAttribute('data-k')), 1);
                setTrackPoints(st.seg.a, st.seg.b, pts);
                changed(true);
                return;
            }
            case 'pt-clear':
                setTrackPoints(st.seg.a, st.seg.b, []);
                changed(true);
                return;
        }
    }

    // 文字の入力：その場で中身を直す（描き直さない。入力中の文字が消えないように）
    function onInput(e) {
        var el = e.target, f = el.getAttribute('data-f');
        if (!f || !st.draft) return;
        var i = Number(el.getAttribute('data-i'));
        var line = st.line != null ? st.draft.lines[st.line] : null;
        switch (f) {
            case 'line-name':
                line.name = el.value;
                panel.querySelector('.re-title span').textContent = el.value || '（名前なし）';
                break;
            case 'line-color':
                line.color = el.value;
                var ol = panel.querySelector('.re-stops');
                if (ol) ol.style.setProperty('--rail-color', el.value);
                break;
            case 'stop-num': line.stops[i].numbers = parseNumbers(el.value); break;
            case 'svc-color': st.draft.services[i].color = el.value; break;
            case 'code': {
                var n = el.getAttribute('data-name'), v = el.value.trim();
                if (v) st.draft.codes[n] = v; else delete st.draft.codes[n];
                break;
            }
            default: return;
        }
        changed(false);
    }

    // 決まったとき（選ぶ・入力を終える）：名前の付け替えなど、ほかにも響くものはここで直して描き直す
    function onChange(e) {
        var el = e.target, f = el.getAttribute('data-f');
        if (!f || !st.draft) return;
        var i = Number(el.getAttribute('data-i'));
        var d = st.draft;
        var line = st.line != null ? d.lines[st.line] : null;
        switch (f) {
            case 'line-name': line.name = el.value.trim(); break;
            case 'line-circle': line.circle = el.value === '1'; break;
            case 'line-width': line.width = Number(el.value) || 6; break;
            case 'line-loop':
                line.loop = el.checked;
                if (line.loop && line.stops.length < 3) toast('環状線は、駅が 3 つ以上のときに働きます');
                break;
            case 'line-svc': {
                var name = el.getAttribute('data-svc');
                var cur = line.services.filter(function (x) { return x.name === name; })[0];
                if (!el.value) line.services = line.services.filter(function (x) { return x.name !== name; });
                else if (cur) { cur.all = el.value === 'all'; if (cur.all) cur.stops = []; }
                else line.services.push({ name: name, all: el.value === 'all', stops: [] });
                // 種別の一覧の順にそろえる
                var order = d.services.map(function (s) { return s.name; });
                line.services.sort(function (a, b) { return order.indexOf(a.name) - order.indexOf(b.name); });
                break;
            }
            case 'stop-name': {
                var next = el.value.trim();
                if (!next) { toast('駅名を入れてください', true); break; }
                renameStop(st.line, i, next);
                break;
            }
            case 'svc-name': {
                var sv = d.services[i], nn = el.value.trim();
                if (!nn) { toast('種別の名前を入れてください', true); break; }
                if (d.services.some(function (s, k) { return k !== i && s.name === nn; })) { toast('「' + nn + '」はもうあります', true); break; }
                var old = sv.name;
                sv.name = nn;
                d.lines.forEach(function (l) { l.services.forEach(function (x) { if (x.name === old) x.name = nn; }); });
                break;
            }
            case 'track-curve':
                if (!st.seg) return;
                setTrackPoints(st.seg.a, st.seg.b, trackPoints(st.seg.a, st.seg.b), el.checked);
                break;
            case 'stop-num': case 'line-color': case 'svc-color': case 'code':
                break;   // onInput で直してある
            default: return;
        }
        changed(true);
    }

    function addStopFromInput() {
        var input = panel.querySelector('#re-new-stop');
        var numInput = panel.querySelector('#re-new-num');
        var name = input ? input.value.trim() : '';
        if (!name) { if (input) input.focus(); return; }
        addStop(name, numInput ? parseNumbers(numInput.value) : []);
        var again = panel.querySelector('#re-new-stop');
        if (again) again.focus();
    }

    function addStop(name, numbers) {
        var line = st.draft.lines[st.line];
        if (!line) return;
        // 地図の場所の名前に合わせる（全角・半角などの違いを直す）
        var hit = stationAt(name);
        if (hit) name = hit.item.label;
        line.stops.push({ name: name, numbers: numbers || [] });
        changed(true);
        var body = panel.querySelector('.re-body');
        var add = panel.querySelector('.re-add-stop');
        if (body && add) body.scrollTop = Math.max(0, add.offsetTop - body.clientHeight + 120);
    }

    // 地図で場所を押したとき（railway.js の inesabaRailFocus から）。詳細は開かず、駅なら路線に足す
    function onPick(item) {
        if (!st.active) return;
        // 詳細は、この知らせのあとで開いた扱いになる（detail-active が付く）ので、少し待ってから閉じる
        if (item) {
            setTimeout(function () {
                if (st.active && document.body.classList.contains('detail-active')) S().closeDetailPanel();
            }, 0);
        }
        if (!item) return;
        var place = item.obj && item.obj.place;
        var name = R().plain(place ? place.name : item.label);
        if (!name) return;
        if (st.view === 'line' && st.draft.lines[st.line]) {
            var line = st.draft.lines[st.line];
            if (line.stops.length && norm(line.stops[line.stops.length - 1].name) === norm(name)) {
                toast('「' + name + '」はもう最後にあります');
                return;
            }
            addStop(name, parseNumbers(guessNumber(line)));
            toast('「' + name + '」を ' + (line.name || '路線') + ' の最後に足しました');
        } else if (st.view === 'list') {
            toast('路線を開いてから駅のピンを押すと、その駅を足せます');
        }
    }

    // ---------------- 保存 ----------------
    function checkDraft() {
        var d = st.draft;
        for (var i = 0; i < d.lines.length; i++) {
            var l = d.lines[i];
            if (!String(l.name || '').trim()) return (i + 1) + ' 番目の路線に名前を入れてください';
            if (!l.stops.length) return '「' + l.name + '」に駅を入れてください';
            for (var k = 0; k < l.stops.length; k++) if (!String(l.stops[k].name || '').trim()) return '「' + l.name + '」に名前のない駅があります';
        }
        return null;
    }

    function save() {
        if (st.busy || !dirty()) return;
        var err = checkDraft();
        if (err) { toast(err, true); return; }
        st.busy = true;
        updateFoot();
        W().api('POST', '/admin/railway', { baseVersion: st.base, data: st.draft }).then(function (r) {
            st.busy = false;
            loadFrom(r);
            st.history = null;
            R().setLive(r);
            R().setPreview(null);
            render();
            toast(r.changed ? '路線を保存しました（版 ' + r.version + '）' : '変更はありませんでした');
        }, function (e) {
            st.busy = false;
            updateFoot();
            if (e.status === 409) conflict();
            else toast(e.message, true);
        });
    }

    // ほかの運営が先に保存していたとき：上書きするか、読み込み直すか
    function conflict() {
        R().reload().then(function (live) {
            W().openModal({
                title: 'ほかの運営が先に保存しました',
                html: '<p>' + esc((live && live.updatedBy) || 'ほかの運営') + ' が、' + esc(timeText(live && live.updatedAt)) + ' に路線を保存しました（版 ' + (live ? live.version : '?') + '）。</p>' +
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
                        else if (what === 'load') { loadFrom(live); R().setPreview(clone(st.draft)); render(); }
                    });
                }
            });
        }, function () { toast('路線を読み込めませんでした', true); });
    }

    function discard() {
        if (dirty() && !confirm('保存していない変更を捨てて、保存してある版に戻しますか？')) return;
        loadFrom(R().live());
        if (st.line != null && !st.draft.lines[st.line]) { st.view = 'list'; st.line = null; }
        if (st.view === 'track') { st.view = 'line'; st.seg = null; }
        R().setPreview(clone(st.draft));
        render();
    }

    function openHistory() {
        st.view = 'history';
        st.history = null;
        render();
        W().api('GET', '/admin/railway/history').then(function (r) {
            st.history = r.versions || [];
            if (st.view === 'history') render();
        }, function (e) { toast(e.message, true); });
    }

    function restore(version) {
        if (dirty() && !confirm('保存していない変更は消えます。版 ' + version + ' に戻しますか？')) return;
        if (!dirty() && !confirm('版 ' + version + ' に戻しますか？（いまの版も履歴に残ります）')) return;
        var base = R().live() ? R().live().version : st.base;
        W().api('POST', '/admin/railway/restore', { version: version, baseVersion: base }).then(function (r) {
            loadFrom(r);
            R().setLive(r);
            R().setPreview(clone(st.draft));
            toast('版 ' + version + ' に戻しました（版 ' + r.version + ' として保存）');
            openHistory();
        }, function (e) {
            if (e.status === 409) toast('ほかの運営が保存したところです。履歴を開き直してください', true);
            else toast(e.message, true);
        });
    }

    // ほかの運営が保存したとき（railway.js が 1 分おきに読み直す）。こちらに変更がなければ、そのまま読み込む
    function onLive(live) {
        // 開いた直後の読み込み（st.draft がまだない）は open() が受け取る
        if (!st.active || st.busy || !st.draft || !live || live.version <= st.base) return;
        if (!dirty()) {
            loadFrom(live);
            R().setPreview(clone(st.draft));
            render();
            toast((live.updatedBy || 'ほかの運営') + ' が保存した路線を読み込みました');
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

    // パネルに隠れないところへ動かす
    function centerOn(x, y, z, minZoom) {
        var d = window.dynmap, map = d.map;
        var zoom = Math.max(map.getZoom(), minZoom || 0);
        var p = map.project(d.getProjection().fromLocationToLatLng({ x: x, y: y, z: z }), zoom);
        var dx = 0, dy = 0;
        if (isMobile()) dy = (window.innerHeight - panel.getBoundingClientRect().top) / 2;
        else dx = -coverRight() / 2;
        map.setView(map.unproject(L.point(p.x + dx, p.y + dy), zoom), zoom);
    }

    function fitSegment() {
        var A = stationAt(st.seg.a), B = stationAt(st.seg.b);
        if (!A || !B) return;
        var d = window.dynmap, map = d.map, proj = d.getProjection();
        var pts = [proj.fromLocationToLatLng(A), proj.fromLocationToLatLng(B)];
        trackPoints(st.seg.a, st.seg.b).forEach(function (p) { pts.push(proj.fromLocationToLatLng({ x: p[0], y: (A.y + B.y) / 2, z: p[1] })); });
        var pad = isMobile()
            ? { paddingTopLeft: L.point(30, 80), paddingBottomRight: L.point(30, window.innerHeight - panel.getBoundingClientRect().top + 30) }
            : { paddingTopLeft: L.point(coverRight() + 30, 40), paddingBottomRight: L.point(40, 40) };
        map.fitBounds(L.latLngBounds(pts), pad);
    }

    var trackLayer = null;
    var clickBound = false;

    function clearTrackLayer() {
        if (trackLayer) { window.dynmap.map.removeLayer(trackLayer); trackLayer = null; }
    }

    // 通り道を直している区間：太い線と、動かせる点
    function drawTrackLayer() {
        clearTrackLayer();
        var editing = st.active && st.view === 'track' && st.seg;
        bindMapClick(!!editing);
        if (!editing) return;
        var A = stationAt(st.seg.a), B = stationAt(st.seg.b);
        if (!A || !B) return;
        var d = window.dynmap, map = d.map, proj = d.getProjection();
        if (!map.getPane('inesabaRailEdit')) map.createPane('inesabaRailEdit').style.zIndex = 460;   // 路線（450）の上、ピン（600）の下
        var line = st.draft.lines[st.line];
        var yMid = (A.y + B.y) / 2;
        var pts = trackPoints(st.seg.a, st.seg.b);
        var curve = trackCurve(st.seg.a, st.seg.b);
        function ll(x, z, y) { return proj.fromLocationToLatLng({ x: x, y: y == null ? yMid : y, z: z }); }
        // 線：駅 → 点 → 駅。曲線の通り道は、なめらかにつないだ形（地図に出すときと同じ計算。custom-search.js の smoothPath）
        var work = [{ x: A.x, z: A.z }].concat(pts.map(function (p) { return { x: p[0], z: p[1], corner: p[2] === 1 }; }), [{ x: B.x, z: B.z }]);
        function lineLatLngs() {
            var lineN = curve && work.length >= 3 && S().smoothPath ? S().smoothPath(work) : work;
            return lineN.map(function (q) { return ll(q.x, q.z); });
        }
        var latlngs = lineLatLngs();

        trackLayer = L.layerGroup().addTo(map);
        var casing = L.polyline(latlngs, { pane: 'inesabaRailEdit', color: '#ffffff', weight: 11, opacity: 0.95, interactive: false, lineJoin: 'round', lineCap: 'round' }).addTo(trackLayer);
        var poly = L.polyline(latlngs, { pane: 'inesabaRailEdit', color: safeColor(line.color), weight: 6, opacity: 1, interactive: false, lineJoin: 'round', lineCap: 'round' }).addTo(trackLayer);

        // 点：曲線の通り道では、角の点は四角、なめらかな点は丸。押すと切りかわる
        pts.forEach(function (p, k) {
            var corner = curve && p[2] === 1;
            var m = L.marker(ll(p[0], p[1]), {
                draggable: true,
                zIndexOffset: 2000,
                bubblingMouseEvents: false,
                title: curve ? (corner ? '角（押すとなめらか）' : 'なめらか（押すと角）') : '',
                icon: L.divIcon({ className: 're-vertex' + (corner ? ' corner' : ''), html: '<span style="--c:' + safeColor(line.color) + '">' + (k + 1) + '</span>', iconSize: [24, 24], iconAnchor: [12, 12] })
            }).addTo(trackLayer);
            m.on('drag', function () {
                var loc = proj.fromLatLngToLocation(m.getLatLng(), yMid);
                work[k + 1] = { x: loc.x, z: loc.z, corner: work[k + 1].corner };
                var lls = lineLatLngs();
                poly.setLatLngs(lls);
                casing.setLatLngs(lls);
            });
            m.on('dragend', function () {
                var loc = proj.fromLatLngToLocation(m.getLatLng(), yMid);
                var cur = trackPoints(st.seg.a, st.seg.b);
                cur[k] = p[2] === 1 ? [Math.round(loc.x), Math.round(loc.z), 1] : [Math.round(loc.x), Math.round(loc.z)];   // 角の印は動かしても残す
                setTrackPoints(st.seg.a, st.seg.b, cur);
                changed(true);
            });
            m.on('click', function (ev) {
                if (ev.originalEvent) L.DomEvent.stop(ev.originalEvent);
                if (!curve) return;
                var cur = trackPoints(st.seg.a, st.seg.b);
                cur[k] = cur[k][2] === 1 ? [cur[k][0], cur[k][1]] : [cur[k][0], cur[k][1], 1];
                setTrackPoints(st.seg.a, st.seg.b, cur);
                changed(true);
            });
            m.on('contextmenu', function (ev) {
                if (ev.originalEvent) L.DomEvent.stop(ev.originalEvent);
                var cur = trackPoints(st.seg.a, st.seg.b);
                cur.splice(k, 1);
                setTrackPoints(st.seg.a, st.seg.b, cur);
                changed(true);
            });
        });
    }

    function bindMapClick(on) {
        var map = window.dynmap.map;
        if (on && !clickBound) { map.on('click', onMapClick); clickBound = true; }
        else if (!on && clickBound) { map.off('click', onMapClick); clickBound = false; }
        document.body.classList.toggle('rail-track-editing', !!on);
    }

    // 地図を押した：通り道に点を足す（足したときに線がいちばん短く伸びるところに入れる）
    function onMapClick(e) {
        if (!st.active || st.view !== 'track' || !st.seg) return;
        var A = stationAt(st.seg.a), B = stationAt(st.seg.b);
        if (!A || !B) return;
        var loc = window.dynmap.getProjection().fromLatLngToLocation(e.latlng, 64);
        var p = { x: Math.round(loc.x), z: Math.round(loc.z) };
        var pts = trackPoints(st.seg.a, st.seg.b);
        var chain = [{ x: A.x, z: A.z }].concat(pts.map(function (q) { return { x: q[0], z: q[1] }; }), [{ x: B.x, z: B.z }]);
        var best = 0, bestCost = Infinity;
        for (var i = 0; i < chain.length - 1; i++) {
            var c = dist(chain[i], p) + dist(p, chain[i + 1]) - dist(chain[i], chain[i + 1]);
            if (c < bestCost) { bestCost = c; best = i; }
        }
        pts.splice(best, 0, [p.x, p.z]);
        setTrackPoints(st.seg.a, st.seg.b, pts);
        changed(true);
    }

    // ---------------- 開く・閉じる ----------------
    var listening = false;

    function open(opts) {
        opts = opts || {};
        // 道路の編集画面（road-editor.js）を開いていたら閉じる（同時には開かない）
        var road = window.inesabaRoadEditor;
        if (road && road.active && road.active()) {
            road.close(false);
            if (road.active()) return;   // 保存していない変更があって、閉じるのをやめたとき
        }
        if (!panel) buildPanel();
        if (!listening) { R().onLive(onLive); listening = true; }
        var wasActive = st.active;
        if (!wasActive) {
            // 経路・場所の詳細は閉じる（路線の表示が混ざらないように）
            if (window.inesabaRouteActive && window.inesabaRouteActive() && window.inesabaRouteClose) window.inesabaRouteClose();
            if (document.body.classList.contains('detail-active') && S().closeDetailPanel) S().closeDetailPanel();
            st.active = true;
            st.draft = null;
            st.view = 'list';
            st.line = null;
            st.seg = null;
            panel.hidden = false;
            document.body.classList.add('rail-editing');
            render();
        }
        var go = function () {
            if (opts.line != null && st.draft && st.draft.lines[opts.line]) { st.view = 'line'; st.line = opts.line; st.seg = null; }
            render();
            R().setPreview(clone(st.draft));
        };
        if (wasActive && st.draft) { go(); return; }
        R().reload().then(function (live) {
            if (!st.active) return;
            loadFrom(live);
            go();
        }, function () {
            toast('路線を読み込めませんでした', true);
            close(true);
        });
    }

    function close(force) {
        if (!st.active) return;
        if (!force && dirty() && !confirm('保存していない変更があります。捨てて閉じますか？')) return;
        st.active = false;
        st.view = 'list';
        st.seg = null;
        if (panel) panel.hidden = true;
        document.body.classList.remove('rail-editing');
        clearTrackLayer();
        bindMapClick(false);
        if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
        R().setEdit(null);
        R().setPreview(null);
    }

    // ページを離れるときに、保存していない変更があれば止める
    window.addEventListener('beforeunload', function (e) {
        if (st.active && dirty()) { e.preventDefault(); e.returnValue = ''; }
    });

    window.inesabaRailEditor = {
        open: open,
        close: close,
        active: function () { return st.active; }
    };
})();
