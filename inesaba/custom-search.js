// Dynmap Custom Search Addon v4 (Google Maps Style with Detail Panel)
// js/inesaba.js から読み込まれる。
(function () {
    // webmap.js（ゲームとの連携・保存・現在地・場所の登録）を読み込む。
    // 入口の js/inesaba.js は Cloudflare やブラウザに数時間キャッシュされるので、
    // 毎回新しく読まれるこのファイル（?_=時刻 付き）から読む
    (function loadWebmap() {
        var self = document.currentScript && document.currentScript.src;
        if (!self || window.inesabaWebmapRequested) return;
        window.inesabaWebmapRequested = true;
        // railway.js（駅に何線が走っているか・地図の路線）・roads.js（地図の道路）・tour.js（使い方の案内）も同じように読む
        ['webmap.js', 'railway.js', 'roads.js', 'tour.js'].forEach(function (name) {
            var s = document.createElement('script');
            s.src = self.replace(/custom-search\.js(\?.*)?$/, name + '?_=' + new Date().getTime());
            document.head.appendChild(s);
        });
        // 追加の見た目（ui-refresh.css）と、スマホを Google マップのアプリの形にする見た目（mobile-app.css）、使い方の案内（tour.css）。
        // js/inesaba.js が入れた dynmap_style.css より後ろに置くので、同じ強さの指定ならこちらが勝つ
        ['ui-refresh.css', 'mobile-app.css', 'tour.css'].forEach(function (name) {
            var css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = self.replace(/custom-search\.js(\?.*)?$/, name + '?_=' + new Date().getTime());
            document.head.appendChild(css);
        });
    })();

    var selectedMarker = null;
    var highlightMarker = null; // 選択中マーカーの赤いピン
    var lastSearchHits = [];    // 最後に一覧に出した結果（カテゴリを選んだとき、地図をそこへ寄せるのに使う）
    var closeLayerUI = function () {}; // 左下の並び・一覧・シートを閉じる（setupUnifiedControl で中身を入れる）

    // ■ HTML に差し込む文字列の安全化
    // プレイヤーが書いた文字（店名・PR文など）は、必ずこれを通してから innerHTML に入れる
    function escapeHtml(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // Dynmap のラベル（HTML の場合がある）を、ただの文字列にする
    // DOMParser の文書は切り離されているので、画像の読み込みやイベント属性は動かない
    function htmlToText(s) {
        if (s == null) return '';
        s = String(s);
        if (s.indexOf('<') < 0 && s.indexOf('&') < 0) return s;
        return new DOMParser().parseFromString('<!DOCTYPE html><body>' + s + '</body>', 'text/html').body.textContent;
    }

    // ラベルを画面表示用（エスケープ済み）にする
    function labelHtml(s) {
        return escapeHtml(htmlToText(s));
    }

    // ■ 検索用の文字の正規化（表記ゆれ吸収）
    //   全角/半角（NFKC）、大文字/小文字、カタカナ/ひらがな、空白・中黒の有無を同じものとして扱う
    function normalizeForSearch(s) {
        s = String(s == null ? '' : s);
        if (s.normalize) s = s.normalize('NFKC');
        s = s.toLowerCase();
        s = s.replace(/[ァ-ヶ]/g, function (ch) {
            return String.fromCharCode(ch.charCodeAt(0) - 0x60);
        });
        return s.replace(/[\s・･·]/g, '');
    }

    // 検索語を空白で区切る（「白椿 駅」→「白椿」と「駅」の両方を含むものを探す）
    function splitSearchTerms(q) {
        q = String(q == null ? '' : q);
        if (q.normalize) q = q.normalize('NFKC');
        return q.split(/\s+/).map(normalizeForSearch).filter(function (t) { return t.length > 0; });
    }

    // ローマ字で打っている途中の英字（「しろt」「しろｔ」の t）は落として探す（打つたびに一覧が消えないように）。
    // かなのすぐあとの英字だけ。英字だけのときはそのまま
    function dropRomajiTail(s) {
        return String(s == null ? '' : s).replace(/([ぁ-ヿ])[a-zA-Zａ-ｚＡ-Ｚ]+$/, '$1');
    }

    // ■ 絵柄（24×24 の線画。色は付けず、文字と同じ色 currentColor で描く）
    // カテゴリのチップ・地図のピン・検索結果のアイコンで使う（markers.js にも webmap.js から渡す）
    var GLYPHS = {
        train: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14"/><path d="M8.5 13.5h.01M15.5 13.5h.01"/><path d="M8 21l2-4M16 21l-2-4"/>',
        bus: '<rect x="5" y="3" width="14" height="15" rx="2.5"/><path d="M5 11h14M8 21v-3M16 21v-3M8.5 14.5h.01M15.5 14.5h.01"/>',
        anchor: '<circle cx="12" cy="5" r="2"/><path d="M12 7v14M8 10h8"/><path d="M4.5 13a7.5 7.5 0 0 0 15 0"/>',
        plane: '<path d="M10.5 3.5a1.5 1.5 0 0 1 3 0V9l7.5 4.5V16l-7.5-2.5V18l2 1.5V21L12 20l-3.5 1v-1.5l2-1.5v-4.5L3 16v-2.5L10.5 9z"/>',
        bag: '<path d="M5.5 8h13l-1 12.5h-11z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
        cart: '<path d="M3 4h2.5l2.2 10.5h10.3L20 7H7"/><circle cx="9.5" cy="19" r="1.5"/><circle cx="16.5" cy="19" r="1.5"/>',
        sword: '<path d="M20 4l-9.5 9.5M20 4h-4M20 4v4"/><path d="M8 13l3 3M6.5 15.5l-3 3 2 2 3-3"/>',
        sofa: '<path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3"/><path d="M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3z"/><path d="M5 18v2M19 18v2"/>',
        truck: '<path d="M2 6h11v10H2z"/><path d="M13 9h4.5l3.5 3.5V16h-8"/><circle cx="6" cy="17.5" r="1.8"/><circle cx="16.5" cy="17.5" r="1.8"/>',
        food: '<path d="M7 3v7a2 2 0 0 0 2 2v9M11 3v7a2 2 0 0 1-2 2M9 3v6"/><path d="M17 21V3c-2 1.5-3 4-3 7v3h3"/>',
        cafe: '<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 3.5c0 1.5 1.5 1.5 1.5 3M12 3.5c0 1.5 1.5 1.5 1.5 3"/>',
        bar: '<path d="M5 4h14l-7 8z"/><path d="M12 12v8M8 20h8"/>',
        camera: '<path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
        office: '<rect x="6" y="3" width="12" height="18" rx="1"/><path d="M10 7h.01M14 7h.01M10 11h.01M14 11h.01M10 15h.01M14 15h.01M11 21v-3h2v3"/>',
        mountain: '<path d="M3 19l6.5-11 4 6.5 2.5-3.5L21 19z"/>',
        museum: '<path d="M3 9.5L12 4l9 5.5"/><path d="M5 10v10M19 10v10M3.5 20.5h17"/><path d="M8.5 17v-5l3.5 3.5 3.5-3.5v5"/>',
        photo: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M3.5 16l5-5 4 4 2.5-2.5 5 5"/><circle cx="15.5" cy="9.5" r="1.5"/>',
        // 建築：塗った小さな四角 3 つを「品」の形に（上に 1 つ、下に 2 つ）
        blocks: '<g fill="currentColor" stroke="none"><rect x="8.25" y="3.75" width="7.5" height="7.5" rx="1.5"/><rect x="3.75" y="12.75" width="7.5" height="7.5" rx="1.5"/><rect x="12.75" y="12.75" width="7.5" height="7.5" rx="1.5"/></g>',
        // ただの丸（その他など）。ほかの絵柄と同じくらいはっきり見えるよう大きめ
        dot: '<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none"/>',
        star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
        facility: '<path d="M3 9.5L12 4l9 5.5"/><path d="M5.5 10v8M10 10v8M14 10v8M18.5 10v8"/><path d="M3 20.5h18"/>',
        shield: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/>',
        book: '<path d="M3 5h6a3 3 0 0 1 3 3v12a2.5 2.5 0 0 0-2.5-2.5H3z"/><path d="M21 5h-6a3 3 0 0 0-3 3v12a2.5 2.5 0 0 1 2.5-2.5H21z"/>',
        torii: '<path d="M3 5c3 1 15 1 18 0M4.5 8.5h15M7 6.2V21M17 6.2V21"/>',
        tree: '<path d="M12 3l5.5 8H14l4 6H6l4-6H6.5z"/><path d="M12 17v4"/>',
        stadium: '<ellipse cx="12" cy="12" rx="9" ry="6"/><ellipse cx="12" cy="12" rx="4.5" ry="2.5"/>',
        house: '<path d="M3.5 11L12 4l8.5 7"/><path d="M6 9v11h12V9"/><path d="M10 20v-5h4v5"/>',
        apartment: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/>',
        flag: '<path d="M6 21V4M6 4h11l-2.5 3.5L17 11H6"/>',
        bell: '<path d="M4 17h16M6 17a6 6 0 0 1 12 0M12 8V6M10 6h4"/>',
        bank: '<path d="M3 9.5L12 4.5l9 5H3z"/><path d="M5.5 12v5M10 12v5M14 12v5M18.5 12v5M3 20h18"/>',
        mail: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/>',
        bed: '<path d="M3 18V6M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="1.8"/>',
        hospital: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/>',
        parking: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M10 17V7h3a3 3 0 0 1 0 6h-3"/>',
        bookmark: '<path d="M7 3.5h10v17l-5-3.5-5 3.5z"/>',
        // 塗った旗（保存した場所の丸いアイコン。Google マップと同じ形）
        flagFill: '<path d="M7 21V3.5"/><path d="M7 4h11v8.5H7z" fill="currentColor"/>',
        // 分銅（銀行の地図記号 ⛻）：上下はまっすぐ、左右は内側にへこんだ形
        fundo: '<path d="M5 5h14a10 10 0 0 0 0 14H5a10 10 0 0 0 0-14z"/>'
    };

    // ■ カテゴリのチップ（検索窓の横・下のボタン）
    //   Web マップの場所（webmap.js が API から読み、wm_<key> のセットにする）と、今までの Dynmap のマーカーセット。
    //   subs は場所を登録するときに選ぶ小カテゴリ（API の webmap.js の CATEGORIES と同じキーにすること）
    //   名前は 1 単語。色は Google マップに合わせる（飲食 オレンジ・小売 青・サービス 青紫・観光 青緑・公園 緑・公共 グレー）。
    //   交通は黒（今までの駅と同じ）、住宅は茶色（ほかと重ならない色）
    //   ownerRule … 「土地の持ち主＝オーナー」の決まりを使う。adminOnly … 運営だけが追加・変更できる
    //   webmap.js が「保存済み」を先頭に足す（そのときは sets の代わりに match / items で決める）
    var CATEGORIES = [
        {
            key: 'food', label: '飲食', sets: ['wm_food'], color: '#f57c00', glyph: 'food', ownerRule: true,
            subs: [{ key: 'restaurant', label: 'レストラン', glyph: 'food' }, { key: 'cafe', label: 'カフェ', glyph: 'cafe' }, { key: 'bar', label: 'バー', glyph: 'bar' }]
        },
        {
            key: 'shopping', label: '小売', sets: ['wm_shopping', 'ads', 'commercial'], color: '#1a73e8', glyph: 'bag', ownerRule: true,
            subs: [
                { key: 'grocery', label: 'スーパー（食べ物）', glyph: 'cart' }, { key: 'tools', label: '道具・武器', glyph: 'dot' },
                { key: 'interior', label: 'インテリア・建材', glyph: 'sofa' }, { key: 'vehicles', label: '乗り物', glyph: 'truck' },
                { key: 'mall', label: '百貨店・ショッピングモール', glyph: 'bag' }, { key: 'other', label: 'その他', glyph: 'dot' }
            ]
        },
        {
            key: 'leisure', label: '観光', sets: ['wm_leisure'], color: '#129eaf', glyph: 'camera', ownerRule: true,
            subs: [
                { key: 'architecture', label: '建築', glyph: 'blocks' }, { key: 'scenery', label: '景勝地', glyph: 'photo' },
                { key: 'museum', label: '美術館・博物館', glyph: 'museum' }, { key: 'entertainment', label: '娯楽', glyph: 'dot' }
            ]
        },
        {
            key: 'public', label: '公共', sets: ['wm_public', 'public'], color: '#7b7f85', glyph: 'facility',
            subs: [
                { key: 'office', label: '役所', glyph: 'facility' }, { key: 'police', label: '警察・消防', glyph: 'shield' },
                { key: 'school', label: '学校・図書館', glyph: 'book' }, { key: 'shrine', label: '神社・寺・教会', glyph: 'torii' },
                { key: 'other', label: 'その他', glyph: 'dot' }
            ]
        },
        {
            key: 'outdoor', label: '公園', sets: ['wm_outdoor'], color: '#188038', glyph: 'tree', ownerRule: true,
            subs: [{ key: 'park', label: '公園', glyph: 'tree' }, { key: 'stadium', label: 'スタジアム', glyph: 'dot' }]
        },
        {
            key: 'transport', label: '交通', sets: ['wm_transport', 'station'], color: '#202124', glyph: 'train', adminOnly: true,
            subs: [
                { key: 'station', label: '駅', glyph: 'train' }, { key: 'bus', label: 'バス停', glyph: 'bus' },
                { key: 'port', label: '港', glyph: 'anchor' }, { key: 'airport', label: '空港', glyph: 'plane' }
            ]
        },
        {
            key: 'housing', label: '住宅', sets: ['wm_housing', 'residential'], color: '#8d6e63', glyph: 'house', ownerRule: true,
            subs: [{ key: 'residential', label: '住宅街', glyph: 'house' }, { key: 'apartment', label: 'マンション', glyph: 'dot' }, { key: 'lot', label: '分譲地', glyph: 'dot' }]
        },
        {
            key: 'service', label: 'サービス', sets: ['wm_service'], color: '#6a5acd', glyph: 'bell', ownerRule: true,
            subs: [
                { key: 'bank', label: '銀行', glyph: 'fundo' }, { key: 'post', label: '郵便局', glyph: 'mail' },
                { key: 'hotel', label: '宿泊', glyph: 'bed' }, { key: 'hospital', label: '病院', glyph: 'hospital' },
                { key: 'parking', label: '駐車場', glyph: 'parking' }
            ]
        }
    ];
    CATEGORIES.forEach(function (c) { c.icon = GLYPHS[c.glyph]; });

    // 小カテゴリを探す（見つからなければ null）
    function getSubcategory(catKey, subKey) {
        var c = getCategory(catKey);
        if (!c || !c.subs) return null;
        for (var i = 0; i < c.subs.length; i++) if (c.subs[i].key === subKey) return c.subs[i];
        return null;
    }

    // そのカテゴリに、このマーカーが入るか（「保存済み」は match で決める）
    function categoryHas(cat, setKey, obj) {
        if (cat.match) return cat.match(setKey, obj);
        return cat.sets.indexOf(setKey) >= 0;
    }

    var activeCategory = null;

    function getCategory(key) {
        for (var i = 0; i < CATEGORIES.length; i++) {
            if (CATEGORIES[i].key === key) return CATEGORIES[i];
        }
        return null;
    }

    // ■ 距離・時間の表示
    // マイクラの移動速度（ブロック/秒）：歩き 4.317、ダッシュ 5.612
    var WALK_SPEED = 4.317;
    var SPRINT_SPEED = 5.612;

    function formatNumber(n) {
        return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }

    function formatDuration(seconds) {
        if (seconds < 60) {
            return '約' + Math.max(1, Math.round(seconds)) + '秒';
        }
        var m = Math.floor(seconds / 60);
        var s = Math.round((seconds - m * 60) / 10) * 10;
        if (s === 60) { m++; s = 0; }
        return '約' + m + '分' + (s ? s + '秒' : '');
    }

    function travelTimeText(distance) {
        return '徒歩 ' + formatDuration(distance / WALK_SPEED) + '・ダッシュ ' + formatDuration(distance / SPRINT_SPEED);
    }

    // エリアの面積（ブロック数）：多角形の面積の公式
    function polygonArea(xs, zs) {
        var sum = 0;
        for (var i = 0, j = xs.length - 1; i < xs.length; j = i++) {
            sum += (xs[j] + xs[i]) * (zs[j] - zs[i]);
        }
        return Math.abs(sum / 2);
    }

    // ■ 点を通るなめらかな曲線（道路の区間・線路の通り道。roads.js・railway.js・編集画面で使う）
    //   points … [{ x, z, corner }]（corner の点は角：そこで折れる）→ 細かい点の列 [{ x, z }]（始まりと終わりの点も入る）
    //   曲線は centripetal Catmull-Rom：打った点をすべて通り、点の間隔が不ぞろいでも外へふくらんだり輪になったりしにくい。
    //   角の点（と両端）で区切り、区切りの間ごとに曲線にする。両端は、となりの点を折り返した点で向きを決める
    var CURVE_STEP = 3;     // 曲線にした点の間隔のめやす（ブロック）
    var CURVE_MAX = 24;     // 打った点と点の間を、最大で何個に分けるか
    function smoothPath(points) {
        var pts = (points || []).filter(function (p) { return p && isFinite(p.x) && isFinite(p.z); });
        if (pts.length < 3) return pts.map(function (p) { return { x: p.x, z: p.z }; });
        var out = [{ x: pts[0].x, z: pts[0].z }];
        var start = 0;
        for (var i = 1; i < pts.length; i++) {
            if (i < pts.length - 1 && !pts[i].corner) continue;
            appendSpline(pts.slice(start, i + 1), out);
            start = i;
        }
        return out;
    }
    // 角で区切った 1 つの区切り（両端も通る）を out に足す（始まりの点は、もう out に入っている）
    function appendSpline(seg, out) {
        if (seg.length === 2) { out.push({ x: seg[1].x, z: seg[1].z }); return; }
        var n = seg.length;
        function at(k) {
            if (k < 0) return { x: 2 * seg[0].x - seg[1].x, z: 2 * seg[0].z - seg[1].z };
            if (k >= n) return { x: 2 * seg[n - 1].x - seg[n - 2].x, z: 2 * seg[n - 1].z - seg[n - 2].z };
            return seg[k];
        }
        for (var k = 0; k < n - 1; k++) {
            var p0 = at(k - 1), p1 = at(k), p2 = at(k + 1), p3 = at(k + 2);
            var len = Math.sqrt((p2.x - p1.x) * (p2.x - p1.x) + (p2.z - p1.z) * (p2.z - p1.z));
            var steps = Math.max(2, Math.min(CURVE_MAX, Math.ceil(len / CURVE_STEP)));
            for (var s = 1; s <= steps; s++) out.push(catmullRom(p0, p1, p2, p3, s / steps));
        }
    }
    // p1 から p2 までの間の点（u は 0〜1）。点の間隔の平方根で時間を割り振る（centripetal）
    function catmullRom(p0, p1, p2, p3, u) {
        function dt(a, b) { return Math.max(1e-4, Math.pow((b.x - a.x) * (b.x - a.x) + (b.z - a.z) * (b.z - a.z), 0.25)); }
        var t0 = 0, t1 = t0 + dt(p0, p1), t2 = t1 + dt(p1, p2), t3 = t2 + dt(p2, p3);
        var t = t1 + (t2 - t1) * u;
        function lerp(a, b, ta, tb) {
            var w = (t - ta) / (tb - ta);
            return { x: a.x + (b.x - a.x) * w, z: a.z + (b.z - a.z) * w };
        }
        var A1 = lerp(p0, p1, t0, t1), A2 = lerp(p1, p2, t1, t2), A3 = lerp(p2, p3, t2, t3);
        var B1 = lerp(A1, A2, t0, t2), B2 = lerp(A2, A3, t1, t3);
        return lerp(B1, B2, t1, t2);
    }

    // ラインの長さ（水平方向）
    function polylineLength(xs, zs) {
        var len = 0;
        for (var i = 1; i < xs.length; i++) {
            var dx = xs[i] - xs[i - 1], dz = zs[i] - zs[i - 1];
            len += Math.sqrt(dx * dx + dz * dz);
        }
        return len;
    }

    // マーカー・エリア・ライン・サークルの「代表地点」（エリアは中心）
    function objectPoint(obj, type) {
        if (!obj || obj.x === undefined) return null;
        if (obj.road && obj.mid) return obj.mid;   // 道路（roads.js）：いちばん長い区間の真ん中
        if (type === 'area' && obj.x.length) {
            var c = calculateAreaCenter(obj);
            if (c) {
                // 高さは、領域の線を引く高さの真ん中（「Y 全部」の領域でも空の上にならないように）
                var ys = shapeHeights(obj);
                c.y = (ys[0] + ys[ys.length - 1]) / 2;
                return c;
            }
        }
        if (obj.x.length) {
            return {
                x: obj.x[0],
                y: obj.y && obj.y.length ? obj.y[0] : (obj.ytop || obj.ybottom || 64),
                z: obj.z[0]
            };
        }
        return { x: obj.x, y: obj.y || 64, z: obj.z };
    }

    // 地図の中心のワールド座標
    function mapCenterLocation() {
        var d = window.dynmap;
        if (!d || !d.map || !d.getProjection) return null;
        return d.getProjection().fromLatLngToLocation(d.map.getCenter(), 64);
    }

    // マーカーセットの中で、そのオブジェクトの ID を探す（場所リンク用）
    var TYPE_COLLECTIONS = { marker: 'markers', area: 'areas', line: 'lines', circle: 'circles' };
    function findObjectId(setKey, type, obj) {
        var sets = window.dynmapmarkersets;
        var coll = TYPE_COLLECTIONS[type];
        if (!sets || !setKey || !coll || !sets[setKey] || !sets[setKey][coll]) return null;
        var items = sets[setKey][coll];
        for (var id in items) {
            if (items[id] === obj) return id;
        }
        return null;
    }

    // 最寄り駅を探す関数
    function findNearestStation(x, z) {
        if (!window.dynmapmarkersets) {
            return null;
        }

        var markersets = window.dynmapmarkersets;
        var nearestStation = null;
        var minDistance = Infinity;

        // 全てのマーカーセットをチェック
        for (var setKey in markersets) {
            var set = markersets[setKey];

            // 'station'または駅を含むセット名を探す（Web マップの交通は、小カテゴリが「駅」のものだけ）
            var isTransport = setKey === 'wm_transport';
            if ((isTransport || setKey === 'station' || setKey.includes('station') || (set.label && set.label.includes('駅'))) && set.markers) {
                for (var mKey in set.markers) {
                    var marker = set.markers[mKey];
                    if (isTransport && !(marker.place && marker.place.sub === 'station')) continue;
                    if (marker.x !== undefined && marker.z !== undefined) {
                        var dx = x - marker.x;
                        var dz = z - marker.z;
                        var distance = Math.sqrt(dx * dx + dz * dz);

                        if (distance < minDistance) {
                            minDistance = distance;
                            nearestStation = {
                                label: marker.label || '駅',
                                distance: distance,
                                x: marker.x,
                                z: marker.z
                            };
                        }
                    }
                }
            }
        }

        return nearestStation;
    }

    // 市町村エリアを探す関数
    function findCityArea(x, z) {
        if (!window.dynmapmarkersets) {
            return null;
        }

        var result = [];

        // citiesエリアをチェック
        if (window.dynmapmarkersets.cities && window.dynmapmarkersets.cities.areas) {
            for (var aKey in window.dynmapmarkersets.cities.areas) {
                var area = window.dynmapmarkersets.cities.areas[aKey];
                if (area.x && area.z && area.x.length > 0) {
                    if (isPointInPolygon(x, z, area.x, area.z)) {
                        result.push(area.label || '名称なし');
                    }
                }
            }
        }

        // azaエリアをチェック
        if (window.dynmapmarkersets.aza && window.dynmapmarkersets.aza.areas) {
            for (var aKey in window.dynmapmarkersets.aza.areas) {
                var area = window.dynmapmarkersets.aza.areas[aKey];
                if (area.x && area.z && area.x.length > 0) {
                    if (isPointInPolygon(x, z, area.x, area.z)) {
                        result.push(area.label || '名称なし');
                    }
                }
            }
        }

        if (result.length > 0) {
            return {
                label: result.join(' ')  // 市町村と字をスペースで結合
            };
        }

        return null;
    }

    // 点がポリゴン内にあるか判定（Ray Casting Algorithm）
    function isPointInPolygon(x, z, polyX, polyZ) {
        var inside = false;
        for (var i = 0, j = polyX.length - 1; i < polyX.length; j = i++) {
            var xi = polyX[i], zi = polyZ[i];
            var xj = polyX[j], zj = polyZ[j];

            var intersect = ((zi > z) !== (zj > z)) &&
                (x < (xj - xi) * (z - zi) / (zj - zi) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    // ■ 1. 画面を作る部分
    function injectUI() {
        // Styles are now managed in dynmap_style.css for better performance


        var sidebar = document.createElement('div');
        sidebar.id = 'custom-sidebar';
        sidebar.innerHTML = `
            <div class="search-container">
                <button type="button" id="search-back" title="戻る" aria-label="戻る">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M20 12H5M11 5l-7 7 7 7"/>
                    </svg>
                </button>
                <a href="https://www.1necat.net" target="_blank" style="display: flex; align-items: center; text-decoration: none; flex-shrink: 0;">
                    <img src="https://img.1necat.net/%E6%96%B0%E3%83%AD%E3%82%B4.png" alt="Logo" style="width: 32px; height: 32px; margin-right: 12px; border-radius: 50%; object-fit: cover;">
                </a>
                <button type="button" id="active-category-tag" title="カテゴリの絞り込みをやめる"></button>
                <input type="text" id="search-input" placeholder="ここで検索..." autocomplete="off">
                <button type="button" id="search-submit" title="検索" aria-label="検索">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                        <circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>
                    </svg>
                </button>
                <div id="close-search" title="閉じる">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                        <path d="M18 6L6 18M6 6l12 12"/>
                    </svg>
                </div>
            </div>
            <div id="search-options" style="display: none;">
                <label class="search-option-chip">
                    <input type="checkbox" id="include-protection">
                    領域保護を含める
                </label>
            </div>
            <div id="search-home"></div>
            <div id="search-results"></div>
            <div id="detail-panel">
                <div class="detail-hero">
                    <div class="detail-hero-tiles"></div>
                    <svg class="detail-hero-shape" aria-hidden="true"></svg>
                </div>
                <div class="detail-header">
                    <div class="detail-header-text">
                        <div class="detail-kana" hidden></div>
                        <div class="detail-title"></div>
                        <div class="detail-subtitle"></div>
                    </div>
                    <div class="detail-header-tools">
                        <button type="button" class="detail-tool" data-tool="share" title="共有" aria-label="共有"></button>
                        <button type="button" class="detail-tool" data-tool="close" title="閉じる" aria-label="閉じる"></button>
                    </div>
                </div>
                <div class="detail-buttons"></div>
                <div class="detail-content"></div>
            </div>
        `;
        document.body.appendChild(sidebar);
        setupOverlayScrollbars();

        // カテゴリのチップは検索カードの外に置き、地図の上に浮かせる
        // （PC は検索窓の右に横並び、スマホは検索窓の下）
        var chipBox = document.createElement('div');
        chipBox.id = 'category-chips';
        document.body.appendChild(chipBox);

        // スマホではチップを検索カードのすぐ下に置くので、カードの下端の位置を CSS に渡す
        // （「領域保護を含める」の行が出るとカードが伸びるため、固定値にはしない）
        // 検索窓の上端も渡す（スマホで詳細を上まで広げると、シートは検索窓の上端まで来る。Google マップと同じ）
        function updateSearchBottom() {
            if (searchScreenOpen()) return;   // スマホの検索の画面（画面全体）の間は測らない（閉じると大きさが戻って測り直す）
            var box = sidebar.getBoundingClientRect();
            document.documentElement.style.setProperty('--inesaba-search-bottom', Math.round(box.bottom) + 'px');
            document.documentElement.style.setProperty('--inesaba-search-top', Math.round(box.top) + 'px');
        }
        if (window.ResizeObserver) {
            new ResizeObserver(updateSearchBottom).observe(sidebar);
        }
        window.addEventListener('resize', updateSearchBottom);
        updateSearchBottom();

        document.getElementById('active-category-tag').addEventListener('click', function (e) {
            e.stopPropagation();
            chooseCategory(null);
        });

        // 可動式コンパスを追加（白い角丸の四角に、北が赤・南が灰色の針。形は右下のほかのボタンにそろえる）
        var compass = document.createElement('div');
        compass.id = 'rotatable-compass';
        compass.innerHTML = `
            <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
                <rect x="1" y="1" width="98" height="98" rx="23" fill="#fff"/>
                <polygon points="50,12 42,50 50,42 58,50" fill="#E74C3C"/>
                <polygon points="50,88 42,50 50,58 58,50" fill="#9aa0a6"/>
                <circle cx="50" cy="50" r="4" fill="#fff"/>
            </svg>
        `;
        document.body.appendChild(compass);

        // 左下：平面⇔俯瞰のサムネイル、マップの種類の並び（PC）・シート（スマホ）
        setupUnifiedControl();

        // スマホ用: 詳細のシートを指で上下に動かす（3 段階の高さ）
        setupSheetGestures();
        // スマホ用: 検索結果も下からのシート。詳細は下へスクロールするとボタンが画面の下に並ぶ
        setupResultsSheet();
        setupDetailDock();

        if (window.innerWidth <= 768) {
            // 左サイドズームエリアを作成
            var leftZoomArea = document.createElement('div');
            leftZoomArea.id = 'left-zoom-area';
            document.body.appendChild(leftZoomArea);

            // 左の端を上下になぞると拡大・縮小する（片手で使えるように。上へなぞると拡大、50px で 1 段）。
            // 2 本指のピンチと同じ動かし方（Leaflet の TouchZoom と同じく、1 コマに 1 回だけ倍率を変え、
            // 指を離したらピンチの終わりと同じ片付けをする）。
            // 以前は指が動くたびに setZoom を呼んでいたが、setZoom は毎回 0.25 秒のアニメーションを始め、
            // そのアニメーション中の呼び出しは捨てられるので、倍率が 0.25 秒ごとにしか変わらずカクカクし、
            // 指を離した位置とも合わなかった
            var EDGE_PX_PER_LEVEL = 50;
            var edge = null;   // なぞっている間だけ { startY, startZoom, center, zoom, moved, raf }

            function edgeMap() {
                return window.dynmap && window.dynmap.map;
            }

            // Leaflet の内部の関数が使えないとき（Leaflet が大きく変わったとき）は、アニメーションなしの setView にする
            function edgeCanPinch(map) {
                return typeof map._move === 'function' && typeof map._moveStart === 'function' &&
                    typeof map._animateZoom === 'function' && typeof map._limitZoom === 'function';
            }

            leftZoomArea.addEventListener('touchstart', function (e) {
                var map = edgeMap();
                if (!map || e.touches.length !== 1 || map._animatingZoom) return;
                edge = {
                    startY: e.touches[0].clientY, startZoom: map.getZoom(),
                    center: map.getCenter(), zoom: map.getZoom(), moved: false, raf: 0
                };
                e.preventDefault();
            }, { passive: false });

            leftZoomArea.addEventListener('touchmove', function (e) {
                var map = edgeMap();
                var g = edge;
                if (!g || !map) return;
                e.preventDefault();
                var z = g.startZoom + (g.startY - e.touches[0].clientY) / EDGE_PX_PER_LEVEL;
                z = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), z));
                if (z === g.zoom) return;
                g.zoom = z;
                if (!edgeCanPinch(map)) {
                    cancelAnimationFrame(g.raf);
                    g.raf = requestAnimationFrame(function () { map.setView(g.center, g.zoom, { animate: false }); });
                    return;
                }
                if (!g.moved) {
                    map._moveStart(true);
                    g.moved = true;
                }
                cancelAnimationFrame(g.raf);
                g.raf = requestAnimationFrame(function () {
                    map._move(g.center, g.zoom, { pinch: true, round: false });
                });
            }, { passive: false });

            function endEdgeZoom() {
                var map = edgeMap();
                var g = edge;
                edge = null;
                if (!g || !map) return;
                cancelAnimationFrame(g.raf);
                if (!g.moved) return;
                // ピンチの終わりと同じ：新しい倍率で地図の画像を読み直し、zoomend・moveend を出す
                if (map.options.zoomAnimation) {
                    map._animateZoom(g.center, map._limitZoom(g.zoom), true, map.options.zoomSnap);
                } else {
                    map._resetView(g.center, map._limitZoom(g.zoom));
                }
            }
            leftZoomArea.addEventListener('touchend', endEdgeZoom);
            leftZoomArea.addEventListener('touchcancel', endEdgeZoom);
        }

        // 検索イベント - keyupとinput両方で対応（スマホの確定問題を修正）
        var searchInput = document.getElementById('search-input');
        var searchOptions = document.getElementById('search-options');
        var includeProtectionCheckbox = document.getElementById('include-protection');
        var closeSearchBtn = document.getElementById('close-search');
        var isComposing = false;  // IME変換中かどうかのフラグ

        // 詳細を開いたまま文字を打ち始めたら、詳細を閉じて検索の一覧だけにする（詳細と一覧を同時に出さない）。
        // 検索窓の場所の名前は、元の検索の文字に戻さず、打った文字のままにする
        function leaveDetailForSearch() {
            if (!document.body.classList.contains('detail-active')) return;
            placeNameInSearch = null;
            searchQueryBeforeDetail = '';
            closeDetailPanel();
        }

        // IME変換中の入力にも対応
        searchInput.addEventListener('compositionstart', function () {
            isComposing = true;
        });
        searchInput.addEventListener('compositionupdate', function (e) {
            leaveDetailForSearch();
            wantResultsState('full');
            // 変換中のひらがなでも検索を実行（場所の「よみ」でもひっかかる）
            var fakeEvent = { target: { value: dropRomajiTail(e.data || e.target.value) } };
            performHybridSearch(fakeEvent);
        });
        searchInput.addEventListener('compositionend', function (e) {
            isComposing = false;
            performHybridSearch(e);
        });

        searchInput.addEventListener('input', function (e) {
            document.body.classList.remove('wm-panel-collapsed');   // たたんだパネルを広げる（webmap.js）
            leaveDetailForSearch();
            // ✕ボタンの表示制御（カテゴリを選んでいるときも✕を出す）
            if (e.target.value.length > 0) {
                closeSearchBtn.classList.add('visible');
                searchOptions.style.display = 'block';
            } else {
                if (!activeCategory) closeSearchBtn.classList.remove('visible');
                searchOptions.style.display = 'none';
            }

            // スマホ：打っている間は、一覧のシートを検索窓のすぐ下まで広げる（下はキーボードに隠れるので）
            if (e.target.value.length > 0) wantResultsState('full');

            // IME変換中でなければ検索実行
            if (!isComposing) {
                performHybridSearch(e);
            }
        });
        searchInput.addEventListener('keyup', function (e) {
            // Enterキーでキーボードを閉じる
            if (e.key === 'Enter' || e.keyCode === 13) {
                searchInput.blur();
                wantResultsState('mid');   // スマホ：キーボードを閉じたら、地図と一覧の両方が見える高さに
            }
        });
        // スマホの検索の画面で Enter：一覧があれば地図に戻して、地図と一覧の両方を見せる。
        // かなを漢字に変える Enter（変換中）では閉じない
        searchInput.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || !searchScreenOpen()) return;
            if (document.getElementById('search-results').classList.contains('active')) closeSearchScreen();
        });
        searchInput.addEventListener('focus', function () {
            if (isMobileSheet()) { openSearchScreen(); return; }   // スマホは画面全体の検索の画面
            if (document.body.classList.contains('detail-active')) return;   // 詳細のまま（打ち始めたら一覧へ）
            if (this.value.length > 0) {
                // 検索窓が開いている場所の名前のときは、その名前で候補を出し直す（前の検索の一覧が出ないように）
                if (placeNameInSearch !== null && this.value === placeNameInSearch) performHybridSearch({ target: this });
                document.getElementById('search-results').classList.add('active');
                searchOptions.style.display = 'block';
                closeSearchBtn.classList.add('visible');
            } else if (activeCategory) {
                document.getElementById('search-results').classList.add('active');
            }
        });

        // チェックボックス変更時に再検索
        includeProtectionCheckbox.addEventListener('change', function () {
            if (searchInput.value.length > 0) {
                performHybridSearch({ target: searchInput });
            }
        });

        // 検索窓の ✕ と、詳細の ✕（スマホで名前の右）は、どちらも検索窓を空にして詳細も閉じる
        function clearSearchAndCloseDetail() {
            resultsKeepState = false;
            searchInput.value = '';
            setActiveCategory(null);
            document.getElementById('search-results').classList.remove('active');
            searchOptions.style.display = 'none';
            closeSearchBtn.classList.remove('visible');  // ✕ボタンを非表示
            closeDetailPanel();
        }

        closeSearchBtn.addEventListener('click', function () {
            clearSearchAndCloseDetail();
            // スマホの検索の画面では、画面はそのままで、何も打っていないときの中身に戻して続けて打てるようにする
            if (searchScreenOpen()) searchInput.focus();
        });
        clearSearchFn = clearSearchAndCloseDetail;   // 下の window.inesabaSearch から呼べるように

        // スマホの検索の画面：← と、何も打っていないときの中身（ホーム・保存済み・カテゴリ）
        document.getElementById('search-back').addEventListener('click', function (e) {
            e.stopPropagation();
            backFromSearchScreen();
        });
        document.getElementById('search-home').addEventListener('click', function (e) {
            var b = e.target.closest('[data-cat], [data-home], [data-help]');
            if (!b) return;
            var cat = b.getAttribute('data-cat');
            var home = searchHomeItems[Number(b.getAttribute('data-home'))];
            closeSearchScreen();
            if (b.hasAttribute('data-help')) { if (window.inesabaTour) window.inesabaTour.start(); return; }
            if (cat) chooseCategory(cat);
            else if (home) openResultItem(home);
        });
        window.addEventListener('resize', function () {
            if (searchScreenOpen() && !isMobileSheet()) closeSearchScreen();
        });

        // 虫眼鏡（PC。Google マップと同じく検索窓の右）：打った文字で一覧を出し直す。空なら入力を始められるようにする
        document.getElementById('search-submit').addEventListener('click', function () {
            if (searchInput.value.length > 0 || activeCategory) {
                document.body.classList.remove('wm-panel-collapsed');
                leaveDetailForSearch();
                performHybridSearch({ target: searchInput });
                document.getElementById('search-results').classList.add('active');
            } else {
                searchInput.focus();
            }
        });

        renderCategoryChips();
        $(window.dynmap).bind('markersupdated', function () {
            renderCategoryChips();
        });
        // スマホでは名前のところを押すと、シートの高さを変える（最小→中、中→全、全→中）
        var detailHeader = document.querySelector('#detail-panel .detail-header');
        if (detailHeader) {
            detailHeader.addEventListener('click', function (e) {
                if (e.target.closest('.detail-tool')) return;
                if (isMobileSheet()) {
                    setSheetState(sheetState === 'mid' ? 'full' : 'mid');
                }
            });
        }

        // スマホ：名前の右の丸いボタン（Google マップと同じく、共有と閉じる）
        document.querySelectorAll('#detail-panel .detail-tool').forEach(function (btn) {
            var tool = btn.getAttribute('data-tool');
            btn.innerHTML = tool === 'share' ? detailIcon('share') : detailIcon('close');
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                if (tool === 'close') {
                    clearSearchAndCloseDetail();
                } else if (selectedMarker) {
                    var url = generatePlaceUrl(selectedMarker);
                    if (url) window.copyTextToClipboard(url);
                }
            });
        });

        setupDetailHero();

        // 平面⇔俯瞰を切り替えたら、赤いピンの位置（地図ごとに座標の向きが違う）と、ボタンの「俯瞰で見る／平面で見る」を直す
        // 左下の「俯瞰マップへの窓」も、もう俯瞰マップを見ているなら隠す
        $(window.dynmap).bind('mapchanged', function () {
            if (selectedMarker && document.body.classList.contains('detail-active')) {
                addHighlightMarker(selectedMarker);
                renderDetailButtons(selectedMarker);
            }
            updateOverviewCard();
        });
    }

    // ■ 左下の統合コントロール
    //   大きいサムネイル … 押すと平面⇔俯瞰をすぐ切り替える（Google マップの「レイヤ」風）
    //   PC（マウス）     … サムネイルにカーソルを合わせると、右にマップの種類がずらっと並ぶ。
    //                       最後の「その他」で、オーバーレイ・ツールの一覧を開く
    //   スマホ・タッチ   … 横の小さいボタンで、マップの種類・オーバーレイ・ツールをまとめた
    //                       下からのシートを開く
    // ホバーできない端末や狭い画面ではシートにする（dynmap_style.css の同じ条件と合わせること）
    var SHEET_MEDIA = '(max-width: 768px), (hover: none), (pointer: coarse)';
    function isSheetMode() {
        return window.matchMedia ? window.matchMedia(SHEET_MEDIA).matches : window.innerWidth <= 768;
    }

    var LAYER_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3L2 8l10 5 10-5-10-5z"/><path d="M2 13l10 5 10-5"/><path d="M2 18l10 5 10-5" opacity="0.5"/></svg>';
    var MORE_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
    var MEASURE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2" style="margin-right: 6px; vertical-align: middle;"><path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/></svg>';
    var CLOSE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>';

    // ---- サムネイル（地図の小さな絵）----
    // 地図に載っていないレイヤーでは getTileInfo() が使う _getZoomForUrl() の値が取れないので、
    // ズームの段階は自分で計算し、その値を返す「身代わり」のオブジェクト（Object.create）からタイル名を作る。
    // こうすると Dynmap 本体と同じタイル名・URL になり、切り替えたあとはブラウザのキャッシュも効く。
    var THUMB_ZOOM_OUT = 2;   // 今のズームより何段階引いた絵にするか（少し広めに見せて場所を分かりやすく）
    var THUMB_MAX_TILES = 16; // 念のための上限（通常は 4 枚以下）

    // 真上から見た地図か（Dynmap の HD マップは、視点の角度が 90 度なら平面）
    function isFlatMap(map) {
        var o = (map && map.options) || {};
        return o.name === 'flat' || /_90(_|$)/.test(o.perspective || '');
    }

    function mapKindLabel(map) {
        return isFlatMap(map) ? '平面' : '俯瞰';
    }

    // 今のワールドで、平面⇔俯瞰の切り替え先を探す（なければ null）
    function findToggleTarget() {
        var d = window.dynmap;
        if (!d || !d.world || !d.maptype) return null;
        var maps = d.world.maps;
        var wantFlat = !isFlatMap(d.maptype);
        var preferred = maps[wantFlat ? 'flat' : 'surface'];
        if (preferred && preferred !== d.maptype && isFlatMap(preferred) === wantFlat) return preferred;
        for (var name in maps) {
            if (maps[name] !== d.maptype && isFlatMap(maps[name]) === wantFlat) return maps[name];
        }
        return null;
    }

    // サムネイルの中心にする場所（ワールド座標）
    // 今のワールドの地図は今の中心。別のワールドは、切り替えたときに表示される場所（前回見ていた位置か初期位置）
    function thumbnailLocation(map) {
        var d = window.dynmap;
        var world = map.options.world;
        if (world === d.world) {
            // selectMap と同じく y=64 で計算
            return d.getProjection().fromLatLngToLocation(d.map.getCenter(), 64);
        }
        return world.lastcenter || $.extend({ x: 0, y: 64, z: 0 }, world.center);
    }

    // タイルの URL（dynmap.getTileUrl と同じ形）
    // dynmap.getTileUrl は「今のワールド」の名前で URL を作り、タイル名だけをキーに覚えてしまうので、
    // 別のワールドの絵に使うと URL もキャッシュもおかしくなる。ここで自分で組み立てる。
    function thumbnailTileUrl(world, tileName) {
        var d = window.dynmap;
        var url = d.options.url.tiles + escape(world.name + '/' + tileName);
        if (typeof d.inittime !== 'undefined') {
            url += (url.indexOf('?') === -1 ? '?timestamp=' : '&timestamp=') + d.inittime;
        }
        return url;
    }

    // layer の地図で、thumbnailLocation() のあたりを size×size（CSS px）に収めるタイルの一覧を作る
    function thumbnailTiles(layer, size) {
        return mapImageTiles(layer, thumbnailLocation(layer), window.dynmap.map.getZoom() - THUMB_ZOOM_OUT,
            size, size, THUMB_MAX_TILES);
    }

    // layer の地図で、場所 location（ワールド座標。地図の緯度経度 L.LatLng でもよい）を真ん中にして、
    // width×height（CSS px）に収めるタイルの一覧を作る。
    // zoom は Leaflet のズーム（小数でよい）。地図のズームの範囲に収め、細かい方のタイルを縮小して使う
    function mapImageTiles(layer, location, zoom, width, height, maxTiles) {
        var d = window.dynmap;
        var o = layer.options;
        var latlng = typeof location.lat === 'number' ? location : layer.getProjection().fromLocationToLatLng(location);

        var minZoom = o.minZoom || 0;
        var maxNative = typeof o.maxNativeZoom === 'number' ? o.maxNativeZoom : o.maxZoom;
        // 見せたいズーム（小数）と、実際に読むタイルのズーム（整数。細かい方を縮小して使う）
        zoom = Math.max(minZoom, Math.min(o.maxZoom, zoom));
        var tileZoom = Math.max(minZoom, Math.min(maxNative, Math.ceil(zoom)));
        var scale = Math.pow(2, zoom - tileZoom);
        var tileSize = typeof o.tileSize === 'number' ? o.tileSize : (o.tileSize && o.tileSize.x) || 256;

        // Leaflet の _getZoomForUrl() と同じ計算
        var urlZoom = (o.zoomReverse ? o.maxZoom - tileZoom : tileZoom) + (o.zoomOffset || 0);
        var proxy = Object.create(layer);
        proxy._getZoomForUrl = function () { return urlZoom; };

        var center = d.map.options.crs.latLngToPoint(latlng, tileZoom);
        var halfW = width / 2 / scale, halfH = height / 2 / scale;
        var x0 = Math.floor((center.x - halfW) / tileSize), x1 = Math.floor((center.x + halfW) / tileSize);
        var y0 = Math.floor((center.y - halfH) / tileSize), y1 = Math.floor((center.y + halfH) / tileSize);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > maxTiles) return [];

        var tiles = [];
        for (var y = y0; y <= y1; y++) {
            for (var x = x0; x <= x1; x++) {
                var name = proxy.getTileName({ x: x, y: y, z: tileZoom });
                // 端を整数にそろえて、タイルのすき間（細い線）が出ないようにする
                var left = Math.round((x * tileSize - center.x) * scale + width / 2);
                var top = Math.round((y * tileSize - center.y) * scale + height / 2);
                var right = Math.round(((x + 1) * tileSize - center.x) * scale + width / 2);
                var bottom = Math.round(((y + 1) * tileSize - center.y) * scale + height / 2);
                tiles.push({
                    url: thumbnailTileUrl(o.world, name),
                    left: left, top: top, width: right - left, height: bottom - top
                });
            }
        }
        return tiles;
    }

    // タイルを並べる。古い絵は、新しい絵が読み込み終わってから消す（切り替え時にちらつかないように）
    function renderThumbnailTiles(box, tiles) {
        var gen = box._thumbGen = (box._thumbGen || 0) + 1;
        var existing = {};
        var imgs = box.querySelectorAll('img');
        for (var i = 0; i < imgs.length; i++) {
            existing[imgs[i].getAttribute('data-url')] = imgs[i];
        }

        var pending = 0;
        function sweep() {
            if (gen !== box._thumbGen) return; // もっと新しい描画が始まっている
            var all = box.querySelectorAll('img');
            for (var j = 0; j < all.length; j++) {
                if (all[j]._thumbGen !== gen) all[j].parentNode.removeChild(all[j]);
            }
        }
        function onDone() {
            pending--;
            if (pending === 0) sweep();
        }

        tiles.forEach(function (t) {
            var img = existing[t.url];
            if (!img) {
                img = document.createElement('img');
                img.alt = '';
                img.draggable = false;
                img.setAttribute('data-url', t.url);
                pending++;
                img.onload = onDone;
                img.onerror = function () {
                    // まだ描かれていない場所など。背景色のままにする
                    this.style.visibility = 'hidden';
                    onDone();
                };
                img.src = t.url;
                box.appendChild(img);
            }
            img._thumbGen = gen;
            img.style.left = t.left + 'px';
            img.style.top = t.top + 'px';
            img.style.width = t.width + 'px';
            img.style.height = t.height + 'px';
        });

        if (pending === 0) {
            sweep();
        } else {
            setTimeout(sweep, 1500); // 読み込みが遅いときも、いつまでも古い絵を残さない
        }
    }

    // box（中身が空の要素）に、地図 map のサムネイルを描く。見えていない（幅 0）ときは何もしない
    function drawThumbnail(box, map) {
        box.style.backgroundColor = map.options.background || '';
        var size = box.clientWidth;
        if (!size) return;
        var tiles = [];
        try {
            tiles = thumbnailTiles(map, size);
        } catch (err) {
            // タイル名が作れない種類の地図など。絵なし（背景色だけ）で続ける
            console.warn('サムネイルのタイルを作れませんでした', err);
        }
        renderThumbnailTiles(box, tiles);
    }

    // ---- マップの種類の一覧（PC の横の並び・スマホのシートで共通）----
    function buildMapTypeItems(list) {
        var d = window.dynmap;
        var html = '';
        for (var worldName in d.worlds) {
            var world = d.worlds[worldName];
            // 同じ種類（平面/俯瞰）が2つ以上あるワールドは、地図の名前で区別する
            var kinds = {};
            for (var m in world.maps) {
                var k = mapKindLabel(world.maps[m]);
                kinds[k] = (kinds[k] || 0) + 1;
            }
            var worldHtml = labelHtml(world.title || world.name);
            for (var mapName in world.maps) {
                var map = world.maps[mapName];
                var kind = mapKindLabel(map);
                var kindHtml = kinds[kind] > 1 ? labelHtml(map.options.title || mapName) : escapeHtml(kind);
                html += '<button type="button" class="map-type-item" data-world="' + escapeHtml(worldName) +
                    '" data-map="' + escapeHtml(mapName) + '" title="' + worldHtml + '（' + kindHtml + '）">' +
                    '<span class="map-type-thumb"></span>' +
                    '<span class="map-type-labels"><span class="map-type-world">' + worldHtml + '</span>' +
                    '<span class="map-type-kind">' + kindHtml + '</span></span></button>';
            }
        }
        list.innerHTML = html;
    }

    function mapOfItem(item) {
        var d = window.dynmap;
        var world = d.worlds[item.getAttribute('data-world')];
        return world ? world.maps[item.getAttribute('data-map')] : null;
    }

    // 表示中の印を付け直し、サムネイルを描き直す
    function refreshMapTypeItems(list) {
        var d = window.dynmap;
        var items = list.querySelectorAll('.map-type-item');
        for (var i = 0; i < items.length; i++) {
            var map = mapOfItem(items[i]);
            if (!map) continue;
            var selected = map === d.maptype;
            items[i].classList.toggle('selected', selected);
            items[i].setAttribute('aria-pressed', selected ? 'true' : 'false');
            drawThumbnail(items[i].querySelector('.map-type-thumb'), map);
        }
    }

    // ---- オーバーレイ・ツール（PC の「その他」・スマホのシートで共通）----
    function overlayItemsHtml() {
        var html = '';
        // プレイヤー表示の切り替え
        var playersVisible = true;
        if (window.dynmap && window.dynmap.players) {
            playersVisible = window.dynmap.options.showplayermarkers !== false;
        }
        html += '<div class="control-item overlay-item" data-type="players">';
        html += '<input type="checkbox" ' + (playersVisible ? 'checked' : '') + '>';
        html += 'プレイヤー';
        html += '</div>';

        // マーカーセット
        if (window.dynmapmarkersets) {
            for (var setKey in window.dynmapmarkersets) {
                var set = window.dynmapmarkersets[setKey];
                html += '<div class="control-item overlay-item" data-set="' + escapeHtml(setKey) + '">';
                html += '<input type="checkbox" ' + (!set.hide ? 'checked' : '') + '>';
                html += labelHtml(set.label || setKey);
                html += '</div>';
            }
        }
        return html;
    }

    function toolItemsHtml() {
        return '<div class="control-item tool-item" data-tool="measure">' + MEASURE_ICON + '距離を測る</div>';
    }

    // beforeMeasure: 計測を始める前に呼ぶ（パネルやシートを閉じる）
    function bindOverlayAndToolItems(container, beforeMeasure) {
        container.querySelectorAll('.overlay-item').forEach(function (item) {
            item.onclick = function (e) {
                e.stopPropagation();
                toggleOverlayItem(this, e);
            };
        });
        container.querySelectorAll('.tool-item[data-tool="measure"]').forEach(function (item) {
            item.onclick = function (e) {
                e.stopPropagation();
                beforeMeasure();
                if (window.inesabaStartMeasure) window.inesabaStartMeasure(null);
            };
        });
    }

    // オーバーレイの表示/非表示を切り替える
    function toggleOverlayItem(item, e) {
        var checkbox = item.querySelector('input');
        // チェックボックスそのものを押したときは、ブラウザがもう切り替えているので反転しない
        if (!e || e.target !== checkbox) {
            checkbox.checked = !checkbox.checked;
        }


        // プレイヤー表示の切り替え
        if (item.getAttribute('data-type') === 'players') {
            if (window.dynmap) {
                var isChecked = checkbox.checked;
                window.dynmap.options.showplayermarkers = isChecked;

                if (!isChecked) {
                    // プレイヤー非表示: addPlayer関数をオーバーライド
                    if (!window.dynmap._originalAddPlayer) {
                        window.dynmap._originalAddPlayer = window.dynmap.addPlayer;
                    }

                    // プレイヤー追加を無効化
                    window.dynmap.addPlayer = function (update) {
                        // プレイヤーデータは保持するが、マーカーは追加しない
                        var player = this.players[update.account] = {
                            name: update.name,
                            location: new Location(this.worlds[update.world], parseFloat(update.x), parseFloat(update.y), parseFloat(update.z)),
                            health: update.health,
                            armor: update.armor,
                            account: update.account,
                            sort: update.sort
                        };
                        // イベントは発火させる
                        $(this).trigger('playeradded', [player]);
                        // メニューアイテムやマーカーは追加しない
                    };

                    // 既存のプレイヤーマーカーとメニューアイテムを削除
                    if (window.dynmap.players) {
                        for (var account in window.dynmap.players) {
                            var player = window.dynmap.players[account];
                            if (player.menuitem) {
                                player.menuitem.remove();
                                delete player.menuitem;
                            }
                            if (player.marker && window.dynmap.map) {
                                window.dynmap.map.removeLayer(player.marker);
                                delete player.marker;
                            }
                        }
                    }
                } else {
                    // プレイヤー表示: 元のaddPlayer関数を復元
                    if (window.dynmap._originalAddPlayer) {
                        window.dynmap.addPlayer = window.dynmap._originalAddPlayer;
                        delete window.dynmap._originalAddPlayer;
                    }

                    // 既存のプレイヤーを再追加
                    if (window.dynmap.players) {
                        for (var account2 in window.dynmap.players) {
                            var p = window.dynmap.players[account2];
                            // プレイヤーデータを使って再追加
                            window.dynmap.addPlayer({
                                account: p.account,
                                name: p.name,
                                world: p.location.world.name,
                                x: p.location.x,
                                y: p.location.y,
                                z: p.location.z,
                                health: p.health,
                                armor: p.armor,
                                sort: p.sort
                            });
                        }
                    }
                }
            }
            return;
        }

        // マーカーセットの表示/非表示を切り替え
        var setKey = item.getAttribute('data-set');
        if (window.dynmapmarkersets && window.dynmapmarkersets[setKey]) {
            var set = window.dynmapmarkersets[setKey];
            set.hide = !checkbox.checked;
            // layergroupの追加/削除で表示を切り替え
            if (window.dynmap && window.dynmap.map && set.layergroup) {
                if (checkbox.checked) {
                    window.dynmap.map.addLayer(set.layergroup);
                } else {
                    window.dynmap.map.removeLayer(set.layergroup);
                }
            }
        }
    }

    // ---- 地図の詳細（Google マップのレイヤの「交通機関」などにあたる、オン・オフのタイル）----
    // ほかのファイルが window.inesabaLayerTiles に足す（railway.js の「路線」）。
    // { key, label, icon（SVG の HTML）, isOn(), setOn(on) }。PC はマップの種類の並びの右、スマホはシートの「地図の詳細」
    function renderLayerTiles(box) {
        // 並びは order の小さい順（読み込みの早さで入れかわらないように。路線 0 → 道路 1）
        var tiles = (window.inesabaLayerTiles || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
        box.innerHTML = tiles.map(function (t) {
            var on = t.isOn();
            return '<button type="button" class="map-type-item layer-tile' + (on ? ' selected' : '') + '" data-layer="' + escapeHtml(t.key) + '"' +
                ' aria-pressed="' + (on ? 'true' : 'false') + '" title="' + escapeHtml(t.label) + '">' +
                '<span class="map-type-thumb layer-tile-thumb">' + t.icon + '</span>' +
                '<span class="map-type-labels"><span class="map-type-kind">' + escapeHtml(t.label) + '</span></span></button>';
        }).join('');
        return tiles.length;
    }

    function bindLayerTiles(box) {
        box.addEventListener('click', function (e) {
            var btn = e.target.closest('.layer-tile');
            if (!btn) return;
            e.stopPropagation();
            (window.inesabaLayerTiles || []).forEach(function (t) {
                if (t.key === btn.getAttribute('data-layer')) t.setOn(!t.isOn());
            });
            renderLayerTiles(box);
        });
    }

    // ---- 組み立て ----
    // inesaba/dynmap_style.css は後から読み込まれるので、それまでの間に並びやシートが素のまま
    // 見えてしまわないよう hidden を付けておく。CSS 側でそれぞれ display を指定しているので、
    // CSS が読み込まれたあとは CSS の指定（visibility などで隠す）が優先される。
    function setupUnifiedControl() {
        var d = window.dynmap;

        var control = document.createElement('div');
        control.id = 'unified-control';
        control.innerHTML =
            '<button type="button" id="map-toggle">' +
                '<span class="map-toggle-tiles"></span>' +
                '<span class="map-toggle-label"></span>' +
            '</button>' +
            // PC：カーソルを合わせると出る、マップの種類の並び
            '<div id="map-type-row" role="group" aria-label="マップの種類" hidden>' +
                '<div class="map-type-list"></div>' +
                '<span class="map-type-sep"></span>' +
                '<div class="layer-tile-list"></div>' +
                '<button type="button" class="map-type-item map-type-more" title="オーバーレイ・ツール" aria-expanded="false">' +
                    '<span class="map-type-thumb">' + MORE_ICON + '</span>' +
                    '<span class="map-type-labels"><span class="map-type-kind">その他</span></span>' +
                '</button>' +
            '</div>' +
            // スマホ：シートを開くボタン
            '<button type="button" id="unified-control-btn" title="マップ・オーバーレイ・ツール" aria-label="マップ・オーバーレイ・ツールを開く" aria-expanded="false" hidden>' +
                LAYER_ICON +
            '</button>' +
            // PC：「その他」で開く一覧
            '<div id="unified-control-panel"></div>';
        document.body.appendChild(control);

        // スマホ：下から出るシート（マップの種類・オーバーレイ・ツールをまとめたもの）
        var backdrop = document.createElement('div');
        backdrop.id = 'layer-sheet-backdrop';
        backdrop.hidden = true;
        document.body.appendChild(backdrop);

        var sheet = document.createElement('div');
        sheet.id = 'layer-sheet';
        sheet.hidden = true;
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-label', 'マップと表示の設定');
        sheet.innerHTML =
            '<div class="layer-sheet-header">' +
                '<div class="layer-sheet-title">マップ</div>' +
                '<button type="button" class="layer-sheet-close" aria-label="閉じる">' + CLOSE_ICON + '</button>' +
            '</div>' +
            '<div class="layer-sheet-body">' +
                '<div class="layer-sheet-section-title">マップの種類</div>' +
                '<div class="map-type-list map-type-grid"></div>' +
                '<div class="layer-sheet-details" hidden>' +
                    '<div class="layer-sheet-section-title">地図の詳細</div>' +
                    '<div class="map-type-grid layer-tile-list"></div>' +
                '</div>' +
                '<div class="layer-sheet-section-title">オーバーレイ</div>' +
                '<div class="layer-sheet-overlays"></div>' +
                '<div class="layer-sheet-section-title">ツール</div>' +
                '<div class="layer-sheet-tools"></div>' +
            '</div>';
        document.body.appendChild(sheet);

        var toggle = control.querySelector('#map-toggle');
        var toggleBox = toggle.querySelector('.map-toggle-tiles');
        var toggleLabel = toggle.querySelector('.map-toggle-label');
        var row = control.querySelector('#map-type-row');
        var rowList = row.querySelector('.map-type-list');
        var moreBtn = row.querySelector('.map-type-more');
        var sheetBtn = control.querySelector('#unified-control-btn');
        var panel = control.querySelector('#unified-control-panel');
        var sheetList = sheet.querySelector('.map-type-list');
        var rowTiles = row.querySelector('.layer-tile-list');
        var sheetTiles = sheet.querySelector('.layer-sheet-details .layer-tile-list');

        buildMapTypeItems(rowList);
        buildMapTypeItems(sheetList);
        bindLayerTiles(rowTiles);
        bindLayerTiles(sheetTiles);

        // ---- 開け閉め ----
        function isRowOpen() { return control.classList.contains('row-open'); }
        function isPanelOpen() { return panel.classList.contains('active'); }
        function isSheetOpen() { return sheet.classList.contains('open'); }

        function setRowOpen(open) {
            if (open && isSheetMode()) open = false;
            if (open === isRowOpen()) return;
            control.classList.toggle('row-open', open);
            if (open) {
                refreshMapTypeItems(rowList);
                // 地図の詳細のタイル（なければ区切りごと出さない）
                row.classList.toggle('has-layer-tiles', renderLayerTiles(rowTiles) > 0);
            }
        }

        // PC の「その他」（オーバーレイ・ツールの一覧）
        function setPanelOpen(open) {
            if (open) {
                panel.innerHTML =
                    '<div class="control-section-title">オーバーレイ</div>' + overlayItemsHtml() +
                    '<div class="control-section-title">ツール</div>' + toolItemsHtml();
                bindOverlayAndToolItems(panel, function () { setPanelOpen(false); });
            }
            panel.classList.toggle('active', open);
            moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        }

        function setSheetOpen(open) {
            if (open === isSheetOpen()) return;
            if (open) {
                sheet.querySelector('.layer-sheet-details').hidden = renderLayerTiles(sheetTiles) === 0;
                sheet.querySelector('.layer-sheet-overlays').innerHTML = overlayItemsHtml();
                sheet.querySelector('.layer-sheet-tools').innerHTML = toolItemsHtml();
                bindOverlayAndToolItems(sheet, function () { setSheetOpen(false); });
            }
            sheet.classList.toggle('open', open);
            backdrop.classList.toggle('open', open);
            sheetBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (open) {
                // 隠れている間も（visibility: hidden なので）大きさは決まっているので、すぐ描ける
                refreshMapTypeItems(sheetList);
                sheet.querySelector('.layer-sheet-close').focus({ preventScroll: true });
            } else if (sheet.contains(document.activeElement)) {
                sheetBtn.focus({ preventScroll: true });
            }
        }

        function closeAll() {
            setRowOpen(false);
            setPanelOpen(false);
            setSheetOpen(false);
        }
        closeLayerUI = closeAll;

        // ---- サムネイル（切り替え）----
        // 切り替え先があればすぐ切り替える。ないワールド（shizai など）では、マップの種類を開く
        toggle.onclick = function (e) {
            e.stopPropagation();
            var target = findToggleTarget();
            if (target) {
                setPanelOpen(false);
                d.selectMap(target);
            } else if (isSheetMode()) {
                setSheetOpen(true);
            } else {
                setRowOpen(true);
            }
        };

        // ---- PC：カーソルを合わせると並びを出す ----
        // サムネイルと並びの間を通るときに消えないよう、閉じるのは少し待つ
        var rowTimer = null;
        function scheduleRow(open, delay) {
            clearTimeout(rowTimer);
            rowTimer = setTimeout(function () { setRowOpen(open); }, delay);
        }
        control.addEventListener('mouseenter', function () { clearTimeout(rowTimer); });
        control.addEventListener('mouseleave', function () { scheduleRow(false, 300); });
        toggle.addEventListener('mouseenter', function () {
            if (!isSheetMode()) scheduleRow(true, 60);
        });
        // キーボードで選んだときも出す
        toggle.addEventListener('focus', function () {
            if (!isSheetMode()) setRowOpen(true);
        });
        control.addEventListener('focusout', function (e) {
            if (!control.contains(e.relatedTarget)) setRowOpen(false);
        });

        // 並びの地図を押したら切り替え（並びは開いたまま。表示中の印が移る）
        rowList.addEventListener('click', function (e) {
            var item = e.target.closest('.map-type-item');
            if (!item) return;
            e.stopPropagation();
            var map = mapOfItem(item);
            if (map && map !== d.maptype) d.selectMap(map);
        });

        moreBtn.onclick = function (e) {
            e.stopPropagation();
            var open = !isPanelOpen();
            setRowOpen(false);
            setPanelOpen(open);
        };

        // ---- スマホ：シート ----
        sheetBtn.onclick = function (e) {
            e.stopPropagation();
            setSheetOpen(!isSheetOpen());
        };
        backdrop.addEventListener('click', function () { setSheetOpen(false); });
        sheet.querySelector('.layer-sheet-close').addEventListener('click', function () { setSheetOpen(false); });

        // シートの地図を押したら切り替えて閉じる（地図が見えるように）
        sheetList.addEventListener('click', function (e) {
            var item = e.target.closest('.map-type-item');
            if (!item) return;
            var map = mapOfItem(item);
            if (map && map !== d.maptype) d.selectMap(map);
            setSheetOpen(false);
        });

        // 見出しを下にスワイプして閉じる
        var sheetHeader = sheet.querySelector('.layer-sheet-header');
        var swipeStartY = null, swipeDY = 0;
        sheetHeader.addEventListener('touchstart', function (e) {
            swipeStartY = e.touches[0].clientY;
            swipeDY = 0;
            sheet.style.transition = 'none';
        }, { passive: true });
        sheetHeader.addEventListener('touchmove', function (e) {
            if (swipeStartY === null) return;
            swipeDY = Math.max(0, e.touches[0].clientY - swipeStartY);
            sheet.style.transform = 'translateY(' + swipeDY + 'px)';
        }, { passive: true });
        sheetHeader.addEventListener('touchend', function () {
            if (swipeStartY === null) return;
            swipeStartY = null;
            sheet.style.transition = '';
            sheet.style.transform = '';
            if (swipeDY > 80) setSheetOpen(false);
        });

        // パネル外クリックで、PC の並びと「その他」を閉じる
        document.addEventListener('click', function (e) {
            if (!control.contains(e.target)) {
                setRowOpen(false);
                setPanelOpen(false);
            }
        });

        // PC 表示とスマホ表示が入れ替わったら（画面の回転・ウィンドウの幅など）いったん全部閉じる
        if (window.matchMedia) {
            var mql = window.matchMedia(SHEET_MEDIA);
            if (mql.addEventListener) mql.addEventListener('change', closeAll);
            else if (mql.addListener) mql.addListener(closeAll);
        }

        // ---- 描き直し ----
        var LABEL_ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3L2 8l10 5 10-5-10-5z"/><path d="M2 13l10 5 10-5"/></svg>';
        var timer = null;

        function update() {
            timer = null;
            if (!d || !d.map || !d.maptype) return;
            var target = findToggleTarget();
            // 切り替え先がないワールド（shizai など）では、今の地図を暗く出して「俯瞰なし」と書く
            var shown = target || d.maptype;
            var missing = isFlatMap(d.maptype) ? '俯瞰' : '平面';
            control.classList.toggle('no-alt', !target);
            toggleLabel.innerHTML = target ? LABEL_ICON + '<span>' + escapeHtml(mapKindLabel(target)) + '</span>'
                : '<span>' + escapeHtml(missing + 'なし') + '</span>';
            var title = target ? mapKindLabel(target) + 'マップに切り替え'
                : 'このワールドには' + missing + 'マップがありません（押すとマップの種類を開きます）';
            toggle.title = title;
            toggle.setAttribute('aria-label', title);
            drawThumbnail(toggleBox, shown);

            if (isRowOpen()) refreshMapTypeItems(rowList);
            if (isSheetOpen()) refreshMapTypeItems(sheetList);
        }

        function schedule() {
            if (timer) clearTimeout(timer);
            timer = setTimeout(update, 150);
        }

        d.map.on('moveend zoomend', schedule);
        $(d).bind('mapchanged', schedule);
        window.addEventListener('resize', schedule);
        // CSS が読み込まれたとき（それまでは大きさ 0 で描けない）や、PC⇔スマホで大きさが変わったときに描き直す
        if (window.ResizeObserver) {
            new ResizeObserver(schedule).observe(toggleBox);
        }
        update();
    }

    // エリアの中心座標を計算する関数
    function calculateAreaCenter(area) {
        if (!area.x || !area.z || area.x.length === 0) {
            return null;
        }

        var sumX = 0, sumZ = 0;
        for (var i = 0; i < area.x.length; i++) {
            sumX += area.x[i];
            sumZ += area.z[i];
        }

        return {
            x: sumX / area.x.length,
            z: sumZ / area.z.length,
            y: area.ytop || area.ybottom || 64
        };
    }

    // カテゴリーの優先順位を返す関数
    function getCategoryPriority(setKey, setName, label) {
        // 広告
        if (setKey === 'ads' || setKey.includes('ad') || setName.includes('広告')) {
            return 1;
        }
        // 市町村
        if (setKey === 'cities' || setKey.includes('cities') || setName.includes('市町村')) {
            return 2;
        }
        // 字
        if (setKey === 'aza' || setKey.includes('aza') || setName.includes('字')) {
            return 3;
        }
        // Web マップの場所（ホーム・保存したピンは自分のものなので先に）
        if (setKey === 'wm_home' || setKey === 'wm_pins') return 3;
        if (setKey.indexOf('wm_') === 0) return 5;
        // 住宅街
        if (setKey.includes('jyuutaku') || setName.includes('住宅') || label.includes('住宅')) {
            return 4;
        }
        // 施設
        if (setKey.includes('shisetsu') || setName.includes('施設') || setKey === 'seiti' || setName.includes('整地')) {
            return 5;
        }
        // 商業施設
        if (setKey.includes('shougyo') || setName.includes('商業') || setName.includes('店')) {
            return 6;
        }
        // 領域保護
        if (setKey.includes('protection') || setName.includes('領域保護') || setKey.includes('領域保護')) {
            return 7;
        }
        // その他
        return 8;
    }

    // ■ カテゴリのチップを描く（中身が1件以上あるカテゴリだけ出す）
    function countCategoryItems(cat) {
        if (cat.count) return cat.count();
        var sets = window.dynmapmarkersets || {};
        var n = 0;
        for (var i = 0; i < cat.sets.length; i++) {
            var s = sets[cat.sets[i]];
            if (!s) continue;
            n += Object.keys(s.markers || {}).length + Object.keys(s.areas || {}).length +
                Object.keys(s.lines || {}).length + Object.keys(s.circles || {}).length;
        }
        return n;
    }

    // カテゴリのアイコン（白黒の線画。色はボタンの文字色に合わせる）
    function categoryIconHtml(cat, size) {
        return '<svg class="category-icon" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none"' +
            ' stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            cat.icon + '</svg>';
    }

    function renderCategoryChips() {
        var box = document.getElementById('category-chips');
        if (!box) return;
        var html = '';
        for (var i = 0; i < CATEGORIES.length; i++) {
            var cat = CATEGORIES[i];
            // hidden … 保存済み・ホーム・プレイヤー（左の縦の列から開く）。mobileChip のものは、列のないスマホではチップに出す
            if ((cat.hidden && !(cat.mobileChip && isMobileSheet())) || countCategoryItems(cat) === 0) continue;
            html += '<button type="button" class="category-chip' + (activeCategory === cat.key ? ' active' : '') +
                '" data-category="' + cat.key + '" aria-pressed="' + (activeCategory === cat.key) + '">' +
                categoryIconHtml(cat, 18) + '<span>' + escapeHtml(cat.label) + '</span></button>';
        }
        box.innerHTML = html;
        box.style.display = html ? '' : 'none';
        box.querySelectorAll('.category-chip').forEach(function (chip) {
            chip.onclick = function (e) {
                e.stopPropagation();
                var key = this.getAttribute('data-category');
                chooseCategory(activeCategory === key ? null : key);
            };
        });
        renderCategoryTag();
    }

    // カテゴリを選ぶ（null で解除）。詳細パネルを開いていたら閉じて、一覧に切り替える
    function chooseCategory(key) {
        document.body.classList.remove('wm-panel-collapsed');   // たたんだパネルを広げる（webmap.js）
        resultsKeepState = false;
        wantResultsState('mid');   // スマホ：一覧のシートは中の高さから（地図に結果が見えるように）
        setActiveCategory(key);
        if (document.body.classList.contains('detail-active')) {
            closeDetailPanel();
        }
        var input = document.getElementById('search-input');
        var closeBtn = document.getElementById('close-search');
        if (activeCategory || input.value.length > 0) {
            closeBtn.classList.add('visible');
        } else {
            closeBtn.classList.remove('visible');
        }
        performHybridSearch({ target: input });
        syncResultsSheet();   // タブの上に乗る一覧かどうかが変わる（「保存済み」→「プレイヤー」など）
        // カテゴリだけで探したときは、近い結果が地図に収まるように寄せる（Google マップと同じ）
        if (activeCategory && input.value.length < 1) fitMapToResults(lastSearchHits);
    }

    function setActiveCategory(key) {
        activeCategory = key;
        var chips = document.querySelectorAll('#category-chips .category-chip');
        for (var i = 0; i < chips.length; i++) {
            var on = chips[i].getAttribute('data-category') === key;
            chips[i].classList.toggle('active', on);
            chips[i].setAttribute('aria-pressed', on);
        }
        renderCategoryTag();
        updateCategoryPins();
    }

    // 今、地図に出ているマーカーの要素ごとに fn(要素, マーカーセットのID, マーカー) を呼ぶ
    function forEachMarkerElement(fn) {
        var sets = window.dynmapmarkersets || {};
        for (var setKey in sets) {
            var markers = sets[setKey].markers || {};
            for (var id in markers) {
                var layer = markers[id].our_layer;
                var el = layer && layer.getElement ? layer.getElement() : null;
                if (el) fn(el, setKey, markers[id]);
            }
        }
    }

    // 地図のマーカー：選んだカテゴリのマーカーだけ赤いピンにして手前に出し、
    // ほかは小さく薄くする（Google マップで「レストラン」などを探したときの見え方）。
    // 見た目は dynmap_style.css の .filter-hit。マーカーは地図を動かすと作り直されるので、
    // 当てはまるマーカーセットを window.inesabaFilterSets に置き、markers.js も作るときに印を付ける
    function updateCategoryPins() {
        var cat = activeCategory ? getCategory(activeCategory) : null;
        window.inesabaFilterSets = cat && !cat.match ? cat.sets.slice() : null;
        window.inesabaFilterMatch = cat && cat.match ? cat.match : null;
        document.body.classList.toggle('inesaba-category-filtering', !!cat);
        forEachMarkerElement(function (el, setKey, marker) {
            el.classList.toggle('filter-hit', !!cat && categoryHas(cat, setKey, marker));
        });
        // ピンの大きさや優先度が変わるので、名前の左右・重なりを置き直す（markers.js）
        if (window.inesabaRelayoutMarkers) window.inesabaRelayoutMarkers();
    }

    // 検索窓の中の「選んでいるカテゴリ」の札
    // スマホでチップが隠れている間（一覧・詳細パネルを開いている間）に、何で絞り込んでいるかを示す
    function renderCategoryTag() {
        var tag = document.getElementById('active-category-tag');
        if (!tag) return;
        var cat = activeCategory ? getCategory(activeCategory) : null;
        if (!cat) {
            tag.classList.remove('show');
            tag.innerHTML = '';
            return;
        }
        tag.innerHTML = categoryIconHtml(cat, 14) + '<span>' + escapeHtml(cat.label) + '</span>' +
            '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M18 6L6 18M6 6l12 12"/></svg>';
        tag.classList.add('show');
    }

    // ■ 2. 強力な検索ロジック (dynmapmarkersetsから直接データ取得)
    function performHybridSearch(e) {
        var terms = splitSearchTerms(e.target.value);
        var val = terms.join('');
        var resultsBox = document.getElementById('search-results');
        resultsBox.innerHTML = '';

        var category = activeCategory ? getCategory(activeCategory) : null;
        if (val.length < 1 && !category) { resultsBox.classList.remove('active'); return; }

        var hits = [];
        var seenIDs = {};

        // 「保存済み」のように、一覧を webmap.js が作るカテゴリ
        if (category && category.items) {
            category.items().forEach(function (item) {
                checkAndAdd(item.obj, item.type, item.setName, item.id, item.setKey, item);
            });
        }

        // dynmapmarkersetsから直接データ検索
        if (window.dynmapmarkersets && !(category && category.items)) {
            for (var setKey in window.dynmapmarkersets) {
                var set = window.dynmapmarkersets[setKey];
                // カテゴリを選んでいるときは、そのカテゴリのセットだけ
                if (category && !category.match && category.sets.indexOf(setKey) < 0) continue;
                var setName = set.label || setKey;

                // マーカー
                if (set.markers) {
                    for (var mKey in set.markers) {
                        checkAndAdd(set.markers[mKey], 'marker', setName, mKey, setKey);
                    }
                }
                // エリア
                if (set.areas) {
                    for (var aKey in set.areas) {
                        checkAndAdd(set.areas[aKey], 'area', setName, aKey, setKey);
                    }
                }
                // ライン
                if (set.lines) {
                    for (var lKey in set.lines) {
                        checkAndAdd(set.lines[lKey], 'line', setName, lKey, setKey);
                    }
                }
                // サークル
                if (set.circles) {
                    for (var cKey in set.circles) {
                        checkAndAdd(set.circles[cKey], 'circle', setName, cKey, setKey);
                    }
                }
            }
        }

        // 道路（roads.js。経済ワールドだけ）。カテゴリを選んでいるときは出さない
        if (!category && window.inesabaRoads && val.length > 0) {
            window.inesabaRoads.items().forEach(function (it) {
                checkAndAdd(it.obj, it.type, it.setName, it.id, it.setKey);
            });
        }

        function checkAndAdd(obj, type, setName, id, setKey, preset) {
            if (category && category.match && !preset && !category.match(setKey, obj)) return;
            // 領域保護チェック: チェックボックスがオフの場合は除外
            var includeProtection = document.getElementById('include-protection');
            if (!includeProtection || !includeProtection.checked) {
                // 領域保護に関連するセット名・ラベルをフィルタ
                if (setName.includes('領域保護') || setKey.includes('領域保護') ||
                    setKey.toLowerCase().includes('protection') || setName.toLowerCase().includes('protection')) {
                    return;
                }
            }

            var label = htmlToText(obj.label || "");
            var desc = obj.desc || "";
            var cleanDesc = htmlToText(desc);

            // 文字が空ならカテゴリの全件。文字があれば表記ゆれを吸収し、
            // 区切った語がすべて「名前・説明・種類（駅、施設など）」のどれかに含まれるものを出す
            var matched = true;
            if (terms.length > 0) {
                // Web マップの場所は、小カテゴリの名前（「カフェ」など）でも引っかかるように searchText も、
                // 変換する前のかなでも引っかかるように よみ（kana）も見る
                var hay = [normalizeForSearch(label), normalizeForSearch(cleanDesc), normalizeForSearch(setName),
                    normalizeForSearch(obj.searchText || ''), normalizeForSearch(obj.kana || '')];
                matched = terms.every(function (t) {
                    return hay.some(function (h) { return h.indexOf(t) >= 0; });
                });
            }

            if (matched) {
                var uniqueKey = type + "_" + label + "_" + (obj.x || 0);
                if (seenIDs[uniqueKey]) return;
                seenIDs[uniqueKey] = true;

                if (preset) {
                    hits.push(preset);
                    return;
                }
                hits.push({
                    obj: obj,
                    id: id,
                    type: type,
                    label: label || "名称なし",
                    desc: cleanDesc,
                    rawDesc: desc,
                    setName: setName,
                    setKey: setKey,
                    setId: setKey,
                    icon: obj.icon
                });
            }
        }

        // 距離（一覧に表示・カテゴリ一覧の並び順に使う）
        // ゲームに入っていて現在地がわかるとき（同じワールド）は現在地から、ほかは地図の中心から
        var here = window.inesabaCurrentLocation ? window.inesabaCurrentLocation() : null;
        var center = here || mapCenterLocation();
        var fromText = here ? '現在地から' : '地図の中心から';
        hits.forEach(function (item) {
            var p = objectPoint(item.obj, item.type);
            if (item.world && window.dynmap && item.world !== window.dynmap.world.name) return;   // ほかのワールド
            // 道路は、いちばん近い所までの距離
            if (center && item.obj && item.obj.road && window.inesabaRoads) {
                item.distance = window.inesabaRoads.distanceTo(item.obj.road, center);
                return;
            }
            if (center && p) {
                var dx = center.x - p.x, dz = center.z - p.z;
                item.distance = Math.sqrt(dx * dx + dz * dz);
            }
        });

        if (category && category.items && val.length < 1) {
            // 「保存済み」は webmap.js が並べた順（新しい順）
        } else if ((category && val.length < 1) || (here && val.length > 0)) {
            // カテゴリだけで探したとき・現在地がわかるときは、近い順
            hits.sort(function (a, b) {
                var da = a.distance === undefined ? Infinity : a.distance;
                var db = b.distance === undefined ? Infinity : b.distance;
                return da - db;
            });
        } else {
            // カテゴリー順にソート
            hits.sort(function (a, b) {
                var priorityA = getCategoryPriority(a.setKey, a.setName, a.label);
                var priorityB = getCategoryPriority(b.setKey, b.setName, b.label);

                if (priorityA !== priorityB) {
                    return priorityA - priorityB;
                }

                // 同じカテゴリー内では名前順
                return a.label.localeCompare(b.label, 'ja');
            });
        }

        lastSearchHits = hits;

        // 結果表示
        if (hits.length > 0) {
            resultsBox.classList.add('active');
            var fragment = document.createDocumentFragment();
            hits.forEach(function (item) {
                var div = document.createElement('div');
                div.className = 'result-item';

                // 広告の場合は特別なクラスを追加
                if (item.setKey === 'ads' || item.setId === 'ads') {
                    div.className += ' ad-item';
                }
                // マーカー（色の丸のアイコン）か、領域・線など（うすい緑の丸に入れる）か
                if (item.type === 'marker') div.className += ' is-marker';

                // アイコン表示の準備
                var iconHtml = '';
                if (item.obj && item.obj.player) {
                    // プレイヤー（「プレイヤー」の一覧）は顔
                    iconHtml = faceHtml(item.obj.player.account, 32);
                } else if (item.obj && item.obj.road && window.inesabaRoads) {
                    // 道路（roads.js）：番号の札。番号のない道路は道路の絵
                    iconHtml = window.inesabaRoads.iconHtml(item.obj.road);
                } else if (item.type === 'marker') {
                    // マーカーの場合はSVGアイコンを使用
                    var setId = item.setId || 'default';
                    var iconSize = 32;   // カテゴリの色の丸を、そのまま大きめに出す（Google マップの一覧と同じ）
                    if (window.createMarkerSVGIcon) {
                        var iconUrl = window.createMarkerSVGIcon(setId, 32, item.obj && item.obj.icon);
                        iconHtml = '<img src="' + iconUrl + '" style="width: ' + iconSize + 'px; height: ' + iconSize + 'px;">';
                    } else {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="#E74C3C"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>';
                    }
                } else {
                    // エリア、ライン、サークルの場合もSVG
                    if (item.type === 'area') {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>';
                    } else if (item.type === 'line') {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2"><path d="M3 12h18M12 3l9 9-9 9"/></svg>';
                    } else if (item.type === 'circle') {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>';
                    } else {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="#5b8064"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>';
                    }
                }

                // 距離は詳細パネル・縮尺バーと同じく「ブロック」で
                var distanceText = item.distance !== undefined ? formatBlocks(item.distance) : '';

                var displayDesc = item.subText || '';
                var isAd = item.setKey === 'ads' || item.setId === 'ads';

                // rawDesc（HTMLタグ付き）を使用してPR文を抽出
                if (isAd && window.parseAdDescription && item.rawDesc) {
                    var adInfo = window.parseAdDescription(item.rawDesc);
                    if (adInfo && adInfo.shopPr) {
                        displayDesc = adInfo.shopPr;
                    }
                }

                // 1 行目：名前、2 行目：リアクション（あるときだけ。webmap.js があとから入れる）、
                // 3 行目：「カテゴリ · 距離」（灰色）。左に地図のピンと同じアイコン。
                // 広告の PR 文・ほかのワールドの印などは、あるときだけその下に
                var metaHtml = [labelHtml(categoryLabelOf(item)), escapeHtml(distanceText)].filter(Boolean).join(' · ');
                var metaClass = 'r-meta';
                if (isMobileSheet()) {
                    // スマホは、経路の場所の一覧と同じ形：「距離 · カテゴリ」。駅はカテゴリの代わりに止まる路線の札
                    var rail = window.inesabaRail;
                    var chips = rail && rail.lineChipsHtml ? rail.lineChipsHtml(rail.stationKey(item.obj, item.setKey)) : '';
                    var catText = chips ? '' : categoryLabelOf(item);
                    metaHtml = (distanceText ? '<span>' + escapeHtml(distanceText) + '</span>' : '') +
                        (distanceText && catText ? '<span>·</span>' : '') +
                        (catText ? '<span>' + labelHtml(catText) + '</span>' : '') + chips;
                    metaClass += ' r-meta-row';
                }
                var placeId = item.obj && item.obj.place ? item.obj.place.id : null;
                div.style.setProperty('--cat-color', categoryColorOf(item));
                div.innerHTML = `
                    <span class="r-icon" aria-hidden="true">${iconHtml}</span>
                    <div class="r-info">
                        <div class="r-title">${labelHtml(item.label)}</div>
                        ${placeId !== null ? '<div class="r-rate" data-place="' + placeId + '"></div>' : ''}
                        <div class="${metaClass}">${metaHtml}</div>
                        ${displayDesc ? '<div class="r-desc">' + escapeHtml(displayDesc) + '</div>' : ''}
                    </div>
                `;

                div.onclick = function () {
                    closeSearchScreen();   // スマホの検索の画面から選んだら、地図に戻る
                    openResultItem(item);
                };
                fragment.appendChild(div);
            });
            resultsBox.appendChild(fragment);
            // カテゴリによっては、一覧の上に見出しを置く（「プレイヤー」の顔の列。webmap.js が作る）
            if (category && category.header && val.length < 1) {
                var head = category.header(hits);
                if (head) resultsBox.insertBefore(head, resultsBox.firstChild);
            }
            if (window.inesabaFillListReactions) window.inesabaFillListReactions(resultsBox);
        } else {
            resultsBox.innerHTML = '<div style="padding: 20px; text-align: center; color: #70757a;">' +
                '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="opacity: 0.5; margin-bottom: 8px;"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>' +
                '<div>該当する結果が見つかりませんでした</div></div>';
            resultsBox.classList.add('active');
        }
    }

    // ■ 一覧の距離（詳細パネル・縮尺バーと同じく「ブロック」。1,000 を超えたら 100 ブロック単位に丸める）
    function formatBlocks(d) {
        if (d < 1000) return Math.round(d) + ' ブロック';
        return formatNumber(Math.round(d / 100) * 100) + ' ブロック';
    }

    // ■ 場所のカテゴリの表示（詳細の名前の下・一覧・付近のスポットで同じものを出す）
    //   Web マップの場所は小カテゴリ（「駅」「百貨店・ショッピングモール」など）。小カテゴリが「その他」や
    //   未設定のときだけ、親のカテゴリ（「小売」など）にする。Dynmap のマーカーはマーカーセットの名前
    function categoryLabelOf(item) {
        // 道路（roads.js）は「国道 12 号」など
        if (item && item.obj && item.obj.road && window.inesabaRoads) return window.inesabaRoads.subtitleOf(item.obj.road);
        var place = item && item.obj && item.obj.place;
        if (place) {
            var sub = getSubcategory(place.category, place.sub);
            if (sub && sub.label !== 'その他') return sub.label;
            var cat = getCategory(place.category);
            if (cat) return cat.label;
        }
        return htmlToText(item ? item.setName : '');
    }

    // 一覧の行に渡すカテゴリの色（--cat-color）：その場所のカテゴリの色（ホームは青、保存したピンは緑。カテゴリがないものは灰色）
    function categoryColorOf(item) {
        var place = item.obj && item.obj.place;
        if (place) {
            var pc = getCategory(place.category);
            if (pc && pc.color) return pc.color;
        }
        var key = item.setKey || item.setId;
        if (key === 'wm_home') return '#1a73e8';
        if (key === 'wm_pins') return '#188038';
        for (var i = 0; i < CATEGORIES.length; i++) {
            if (CATEGORIES[i].color && CATEGORIES[i].sets && CATEGORIES[i].sets.indexOf(key) >= 0) return CATEGORIES[i].color;
        }
        return '#c4c7c5';
    }

    // ■ 3. 詳細パネル（Google マップ風）
    //   上から：俯瞰マップの絵 → 名前・カテゴリ → 丸いボタン（経路・保存・俯瞰で見る・距離を測る・共有）
    //   → 説明 → アイコン付きの項目（住所・最寄り駅・土地・座標・広さ・ワールド）→ 付近のスポット
    //   プレイヤーが書いた文字（名前・説明・区画名・持ち主など）は、必ず escapeHtml / labelHtml を通す
    var DETAIL_IMAGE_WORLDS = ['world'];  // 絵を出すワールド（経済ワールドだけ。ほかのワールドとドロップしたピンは灰色の枠）
    var HERO_ZOOM_DEFAULT = 4;            // 絵の最初の近さ（ホイールで変えられる範囲の、いちばん引いたところ）
    var HERO_ZOOM_MIN = 4;                // ホイールで変えられる範囲（領域は、全体が入る近さまで引ける）
    var HERO_ZOOM_MAX = 8;
    var HERO_ZOOM_STEP = 0.5;
    var HERO_MAX_TILES = 48;
    var HERO_FIT_PAD = 16;                // 領域を絵に収めるときの、ふちとのすき間（px）
    var HERO_FULL_HEIGHT_RATIO = 0.75;    // 領域の高さがワールドの高さのこの割合以上なら「Y 全部」とみなす
    var NEARBY_SETS = ['station', 'ads', 'commercial', 'public', 'residential', 'markers'];
    var NEARBY_RADIUS = 500;              // 付近のスポットを探す範囲（ブロック）
    var NEARBY_LIMIT = 4;
    var LAND_SET = 'worldguard.markerset';

    // 詳細パネルのアイコン（24×24 の線画）
    var DETAIL_ICONS = {
        pin: '<path d="M12 21s-6.5-5.8-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 15.2 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.3"/>',
        train: GLYPHS.train,
        // 土地は区画の四隅（家の絵は「住宅」のピンと同じになるので使わない）。座標は XYZ の 3 本の軸
        // （照準の絵は現在地のボタン・現在地の行で使う）
        land: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
        coords: '<path d="M12 13V3.5M9 6.5l3-3 3 3"/><path d="M12 13l-7.5 4.5M5.2 14.2l-.7 3.3 3.3.6"/><path d="M12 13l7.5 4.5M16.2 18.1l3.3-.6-.7-3.3"/>',
        chevron: '<path d="M6 9l6 6 6-6"/>',
        size: '<path d="M4 17L17 4l3 3L7 20z"/><path d="M8 13l2 2M11 10l2 2M14 7l2 2"/>',
        world: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>',
        copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
        overhead: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
        flat: '<path d="M3.5 6.5l5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path d="M9 4.5v13M15 6.5v13"/>',
        measure: '<path d="M4 17L17 4l3 3L7 20z"/><path d="M8 13l2 2M11 10l2 2M14 7l2 2"/>',
        share: '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>'
    };

    // 方角の矢印（上が北）。dx・dz は「基準（駅・現在地）→ その場所」の向き
    function dirArrowHtml(dx, dz) {
        var deg = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
        return '<svg class="detail-dir" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"' +
            ' stroke-linejoin="round" style="transform: rotate(' + Math.round(deg) + 'deg)" aria-hidden="true"><path d="M12 20V4M6 10l6-6 6 6"/></svg>';
    }

    // プレイヤーの顔（Dynmap の faces。webmap.js の avatarHtml と同じ形。読めないときは頭文字）
    function faceHtml(name, size) {
        var d = window.dynmap;
        var base = (d && d.options && d.options.url && d.options.url.markers) || 'tiles/';
        var url = window.concatURL ? window.concatURL(base, 'faces/32x32/' + encodeURIComponent(name) + '.png')
            : base + 'faces/32x32/' + encodeURIComponent(name) + '.png';
        return '<span class="wm-avatar" style="width:' + size + 'px;height:' + size + 'px">' +
            '<span class="wm-avatar-initial">' + escapeHtml(String(name || '?').charAt(0).toUpperCase()) + '</span>' +
            '<img src="' + escapeHtml(url) + '" alt="" onerror="this.remove()"></span>';
    }

    function detailIcon(name) {
        return '<svg class="detail-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
            ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + DETAIL_ICONS[name] + '</svg>';
    }

    function itemSetKey(item) {
        return item.setKey || item.setId;
    }

    // HTML の説明を、改行を残したただの文字にする（<br> や </div> を改行にしてから文字だけ取り出す）
    function descToText(desc) {
        return htmlToText(String(desc || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li)>/gi, '\n'))
            .replace(/\n{2,}/g, '\n').trim();
    }

    // ---- 絵（俯瞰マップ）----
    // heroState: { layer, location, zoom, shape, base, fitZoom, autoZoom }。絵を出さないときは null（灰色の枠）
    //   shape があるとき（領域）は、全体が入る近さと真ん中を絵の大きさから決める（base は真ん中の地図の緯度経度）
    var heroState = null;
    // 場所の画像（運営が設定したもの）の URL。あれば俯瞰マップの絵の代わりに出す（heroState は「俯瞰マップへの窓」用に残す）
    var heroImage = null;

    // PC は検索窓が絵の上に浮いているので、その下の見えている部分の真ん中に場所が来るようにする。
    // 検索窓が絵にかぶっている高さ（px）。パネルをスクロールしていても、いちばん上にあるときの値
    function heroTopInset(hero) {
        if (window.matchMedia('(max-width: 768px)').matches) return 0;
        var sc = document.querySelector('#custom-sidebar .search-container');
        var panel = document.getElementById('detail-panel');
        if (!sc || !panel) return 0;
        var heroTop = hero.getBoundingClientRect().top + panel.scrollTop;
        return Math.max(0, Math.min(hero.clientHeight / 2, sc.getBoundingClientRect().bottom - heroTop));
    }

    function heroLayerFor(item) {
        var d = window.dynmap;
        if (!d || !d.world || itemSetKey(item) === 'pin' || DETAIL_IMAGE_WORLDS.indexOf(d.world.name) < 0) return null;
        for (var name in d.world.maps) {
            if (!isFlatMap(d.world.maps[name])) return d.world.maps[name];
        }
        return null;
    }

    // 領域の線を引く高さ。俯瞰マップは高さで絵の上の位置が変わるので、
    // 高さが「Y 全部」のときは真ん中の高さ 1 つ、そうでなければ下と上の両方（両方が入るように収める）
    function shapeHeights(obj) {
        var yb = typeof obj.ybottom === 'number' ? obj.ybottom : null;
        var yt = typeof obj.ytop === 'number' ? obj.ytop : null;
        if (yb === null && yt === null) return [64];
        if (yb === null || yt === null || yb === yt) return [yt !== null ? yt : yb];
        var lo = Math.min(yb, yt), hi = Math.max(yb, yt);
        var w = window.dynmap && window.dynmap.world;
        var top = (w && w.worldheight) || 256;
        var bottom = top >= 320 ? -64 : 0;   // 1.18 以降のワールドは Y -64 から
        if (hi - lo >= (top - bottom) * HERO_FULL_HEIGHT_RATIO) return [Math.round((lo + hi) / 2)];
        return [lo, hi];
    }

    // 領域（エリア・サークル・ライン）の線を、ワールド座標の点の列にする。マーカーは null
    function heroShapeOf(item) {
        var obj = item.obj;
        if (!obj || obj.x === undefined || obj.z === undefined) return null;
        if (item.type === 'area' && obj.x.length >= 3) {
            return {
                closed: true,
                rings: shapeHeights(obj).map(function (y) {
                    return obj.x.map(function (x, i) { return { x: x, y: y, z: obj.z[i] }; });
                })
            };
        }
        if (item.type === 'circle' && typeof obj.xr === 'number') {
            var zr = typeof obj.zr === 'number' ? obj.zr : obj.xr;
            var cy = typeof obj.y === 'number' ? obj.y : 64;
            var ring = [];
            for (var k = 0; k < 48; k++) {
                var t = k / 48 * Math.PI * 2;
                ring.push({ x: obj.x + obj.xr * Math.cos(t), y: cy, z: obj.z + zr * Math.sin(t) });
            }
            return { closed: true, rings: [ring] };
        }
        // 道路（roads.js）：全部の区間
        if (item.type === 'line' && obj.road && obj.paths) {
            return {
                closed: false,
                rings: obj.paths.map(function (p) {
                    return p.map(function (q) { return { x: q.x, y: 64, z: q.z }; });
                })
            };
        }
        if (item.type === 'line' && obj.x.length >= 2) {
            return {
                closed: false,
                rings: [obj.x.map(function (x, i) {
                    return { x: x, y: obj.y && typeof obj.y[i] === 'number' ? obj.y[i] : 64, z: obj.z[i] };
                })]
            };
        }
        return null;
    }

    // 領域の全体が w×h の絵に入る近さと、真ん中を決める。
    // 小さい領域は、点と同じいちばん引いた近さ（HERO_ZOOM_DEFAULT）のまま。大きい領域だけさらに引く
    function fitHeroToShape(w, h) {
        var fit = shapeFit(w, h, HERO_FIT_PAD);
        heroState.fitZoom = fit.zoom;
        heroState.zoom = fit.zoom;
        heroState.base = fit.center;
    }

    // 領域の全体が w×h（まわりに pad px あける）に入る近さ zoom と、真ん中の地図の緯度経度 center
    function shapeFit(w, h, pad) {
        var layer = heroState.layer;
        var crs = window.dynmap.map.options.crs;
        var proj = layer.getProjection();
        var REF = 10;   // 計算に使うズーム（どれでも同じ結果になる）
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        heroState.shape.rings.forEach(function (ring) {
            ring.forEach(function (p) {
                var pt = crs.latLngToPoint(proj.fromLocationToLatLng(p), REF);
                if (pt.x < minX) minX = pt.x;
                if (pt.x > maxX) maxX = pt.x;
                if (pt.y < minY) minY = pt.y;
                if (pt.y > maxY) maxY = pt.y;
            });
        });
        var fw = Math.max(w - pad * 2, 1) / Math.max(maxX - minX, 1);
        var fh = Math.max(h - pad * 2, 1) / Math.max(maxY - minY, 1);
        var fit = REF + Math.log(Math.min(fw, fh)) / Math.LN2;
        return {
            zoom: Math.max(layer.options.minZoom || 0, Math.min(HERO_ZOOM_DEFAULT, fit)),
            center: crs.pointToLatLng(L.point((minX + maxX) / 2, (minY + maxY) / 2), REF)
        };
    }

    // 領域の線を絵に重ねる（数字だけなので、プレイヤーの文字は入らない）。center は絵の真ん中の地図の緯度経度
    function renderHeroShape(svg, w, h, center, zoom) {
        if (!heroState || !heroState.shape) {
            svg.innerHTML = '';
            return;
        }
        var crs = window.dynmap.map.options.crs;
        var proj = heroState.layer.getProjection();
        var c = crs.latLngToPoint(center, zoom);
        var tag = heroState.shape.closed ? 'polygon' : 'polyline';
        var html = '';
        heroState.shape.rings.forEach(function (ring) {
            var pts = ring.map(function (p) {
                var pt = crs.latLngToPoint(proj.fromLocationToLatLng(p), zoom);
                return (pt.x - c.x + w / 2).toFixed(1) + ',' + (pt.y - c.y + h / 2).toFixed(1);
            }).join(' ');
            html += '<' + tag + ' class="detail-hero-shape-halo" points="' + pts + '"/>' +
                '<' + tag + ' class="detail-hero-shape-line" points="' + pts + '"/>';
        });
        svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        svg.innerHTML = html;
    }

    function renderDetailHero() {
        var hero = document.querySelector('#detail-panel .detail-hero');
        if (!hero) return;
        var box = hero.querySelector('.detail-hero-tiles');
        var svg = hero.querySelector('.detail-hero-shape');
        if (heroImage) {
            renderHeroPhoto(hero, box, svg);
            return;
        }
        if (box.getAttribute('data-photo')) {
            // 画像から絵に戻すときは、画像を消してから
            box.removeAttribute('data-photo');
            box.innerHTML = '';
        }
        hero.classList.remove('has-photo');
        hero.classList.toggle('is-empty', !heroState);
        hero.title = heroState ? '俯瞰マップで見る（ホイールで拡大・縮小）' : '';
        if (!heroState) {
            box.innerHTML = '';
            svg.innerHTML = '';
            return;
        }
        var w = box.clientWidth, h = box.clientHeight;
        if (!w || !h) return;
        var tiles = [];
        try {
            var inset = heroTopInset(hero);
            // ホイールで近さを変えるまでは、絵の大きさ（検索窓の下の見えている部分）に合わせて収め直す
            if (heroState.shape && heroState.autoZoom) fitHeroToShape(w, h - inset);
            var crs = window.dynmap.map.options.crs;
            var o = heroState.layer.options;
            var zoom = Math.max(o.minZoom || 0, Math.min(o.maxZoom, heroState.zoom));
            var base = heroState.base || heroState.layer.getProjection().fromLocationToLatLng(heroState.location);
            // 見えている部分の真ん中に来るよう、絵の真ん中を検索窓のぶんの半分だけ上へずらす
            var c = crs.latLngToPoint(base, zoom);
            var center = crs.pointToLatLng(L.point(c.x, c.y - inset / 2), zoom);
            tiles = mapImageTiles(heroState.layer, center, zoom, w, h, HERO_MAX_TILES);
            renderHeroShape(svg, w, h, center, zoom);
        } catch (err) {
            console.warn('詳細パネルの絵を作れませんでした', err);
        }
        renderThumbnailTiles(box, tiles);
    }

    // 場所の画像を絵の場所いっぱいに出す（はみ出す部分は切る）。読めなければ俯瞰マップの絵に戻す
    function renderHeroPhoto(hero, box, svg) {
        var url = heroImage;
        hero.classList.remove('is-empty');
        hero.classList.add('has-photo');
        hero.title = '画像を大きく見る';
        svg.innerHTML = '';
        if (box.getAttribute('data-photo') === url) return;
        box._thumbGen = (box._thumbGen || 0) + 1;   // 描いている途中の絵があれば止める
        box.setAttribute('data-photo', url);
        box.innerHTML = '';
        var img = document.createElement('img');
        img.className = 'detail-hero-photo';
        img.alt = '';
        img.draggable = false;
        img.onerror = function () {
            if (heroImage !== url) return;
            heroImage = null;
            renderDetailHero();
        };
        img.src = url;
        box.appendChild(img);
    }

    // 画像を画面いっぱいに大きく見る。どこかを押すか Esc で閉じる
    function openPhotoViewer(url) {
        var old = document.getElementById('detail-photo-viewer');
        if (old) old.remove();
        var v = document.createElement('div');
        v.id = 'detail-photo-viewer';
        v.setAttribute('role', 'dialog');
        v.setAttribute('aria-label', '画像');
        var img = document.createElement('img');
        img.alt = '';
        img.src = url;
        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'detail-photo-close';
        close.setAttribute('aria-label', '閉じる');
        close.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
        v.appendChild(img);
        v.appendChild(close);
        function onKey(e) { if (e.key === 'Escape') shut(); }
        function shut() {
            document.removeEventListener('keydown', onKey);
            v.remove();
        }
        v.addEventListener('click', function (e) { e.stopPropagation(); shut(); });
        document.addEventListener('keydown', onKey);
        document.body.appendChild(v);
    }

    function setupDetailHero() {
        var hero = document.querySelector('#detail-panel .detail-hero');
        if (!hero) return;
        // ホイールで拡大・縮小だけできる（つかんで動かすことはできない。いつも場所が真ん中）
        hero.addEventListener('wheel', function (e) {
            if (!heroState || heroImage) return;
            e.preventDefault();
            var z = heroState.zoom + (e.deltaY < 0 ? HERO_ZOOM_STEP : -HERO_ZOOM_STEP);
            var min = typeof heroState.fitZoom === 'number' ? Math.min(HERO_ZOOM_MIN, heroState.fitZoom) : HERO_ZOOM_MIN;
            heroState.zoom = Math.max(min, Math.min(HERO_ZOOM_MAX, z));
            heroState.autoZoom = false;
            renderDetailHero();
        }, { passive: false });
        // PC は押すと、俯瞰マップでその場所を表示する。
        // スマホは押しても何もしない（シートを動かすときに触るので。代わりに左下の「俯瞰マップへの窓」を使う）
        hero.addEventListener('click', function (e) {
            if (heroImage) {
                e.stopPropagation();
                openPhotoViewer(heroImage);
                return;
            }
            if (!heroState || isMobileSheet()) return;
            e.stopPropagation();
            showHeroOnMap();
        });
        setupOverviewCard();
        window.addEventListener('resize', function () {
            if (heroState) renderDetailHero();
            if (document.body.classList.contains('detail-active')) updateSheetPeek();
            updateOverviewCard();
        });
    }

    // 絵の場所を、俯瞰マップ（メインの地図）で、見えている部分の真ん中に表示する
    function showHeroOnMap() {
        if (!heroState) return;
        var d = window.dynmap;
        var layer = heroState.layer;
        if (d.maptype !== layer) d.selectMapAndPan(layer, heroState.location);
        var target = heroState.base || layer.getProjection().fromLocationToLatLng(heroState.location);
        setViewInVisibleArea(target, d.map.getZoom());
    }

    // ---- スマホ：左下の「俯瞰マップへの窓」（Google マップのストリートビューの小さな写真と同じ場所）----
    // シートのすぐ上の左に、その場所の俯瞰マップの絵を小さく出す。押すとメインの地図が俯瞰マップになる
    var OVERVIEW_CARD_W = 96;
    var OVERVIEW_CARD_H = 64;
    var OVERVIEW_FIT_PAD = 6;

    function setupOverviewCard() {
        var card = document.createElement('button');
        card.type = 'button';
        card.id = 'detail-overview-card';
        card.hidden = true;
        card.title = '俯瞰マップで見る';
        card.setAttribute('aria-label', '俯瞰マップで見る');
        card.innerHTML =
            '<span class="detail-overview-tiles"></span>' +
            '<svg class="detail-overview-shape" aria-hidden="true"></svg>' +
            '<span class="detail-overview-badge">' + detailIcon('overhead') + '俯瞰</span>';
        card.addEventListener('click', function (e) {
            e.stopPropagation();
            showHeroOnMap();
        });
        document.body.appendChild(card);
    }

    // 窓を出すか決めて、出すなら絵を描く。
    // 出すのは、スマホで詳細を開いていて、俯瞰マップの絵があり、シートが最小か中で、まだ俯瞰マップを見ていないとき
    function updateOverviewCard() {
        var card = document.getElementById('detail-overview-card');
        if (!card) return;
        var d = window.dynmap;
        var show = !!(heroState && isMobileSheet() && document.body.classList.contains('detail-active') &&
            sheetState !== 'full' && d && d.maptype !== heroState.layer);
        card.hidden = !show;
        if (!show) return;
        var box = card.querySelector('.detail-overview-tiles');
        var svg = card.querySelector('.detail-overview-shape');
        var w = OVERVIEW_CARD_W, h = OVERVIEW_CARD_H;
        var tiles = [];
        try {
            var o = heroState.layer.options;
            var zoom, center;
            if (heroState.shape) {
                // 領域は、小さな窓にも全体が入るように（点と同じ近さより近くはしない）
                var fit = shapeFit(w, h, OVERVIEW_FIT_PAD);
                zoom = fit.zoom;
                center = fit.center;
            } else {
                zoom = HERO_ZOOM_DEFAULT;
                center = heroState.layer.getProjection().fromLocationToLatLng(heroState.location);
            }
            zoom = Math.max(o.minZoom || 0, Math.min(o.maxZoom, zoom));
            tiles = mapImageTiles(heroState.layer, center, zoom, w, h, 16);
            renderHeroShape(svg, w, h, center, zoom);
        } catch (err) {
            console.warn('俯瞰マップへの窓の絵を作れませんでした', err);
        }
        renderThumbnailTiles(box, tiles);
    }

    // ---- 土地（領域保護の区画）----
    // その地点を含む区画を、小さい（細かい）順に 2 つまで。説明（HTML）から区画名・持ち主・メンバーを文字として取り出す
    function regionInfo(area) {
        var text = htmlToText(String(area.desc || '').replace(/<br\s*\/?>/gi, '\n'));
        function field(name) {
            var m = text.match(new RegExp(name + '[ \\t]*([^\\n]*)'));
            return m ? m[1].replace(/\*/g, '').trim() : '';
        }
        return { name: htmlToText(area.label) || '名称なし', owners: field('Owners'), members: field('Members') };
    }

    function findLandRegions(x, z) {
        var set = window.dynmapmarkersets && window.dynmapmarkersets[LAND_SET];
        if (!set || !set.areas) return [];
        var hits = [];
        for (var id in set.areas) {
            var a = set.areas[id];
            if (!a.x || !a.z || a.x.length < 2) continue;
            var inside, size;
            if (a.x.length === 2) {
                // 2 点だけのときは四角（対角の 2 点）
                var minX = Math.min(a.x[0], a.x[1]), maxX = Math.max(a.x[0], a.x[1]);
                var minZ = Math.min(a.z[0], a.z[1]), maxZ = Math.max(a.z[0], a.z[1]);
                inside = x >= minX && x <= maxX && z >= minZ && z <= maxZ;
                size = (maxX - minX) * (maxZ - minZ);
            } else {
                inside = isPointInPolygon(x, z, a.x, a.z);
                size = polygonArea(a.x, a.z);
            }
            if (inside) hits.push({ area: a, size: size });
        }
        hits.sort(function (p, q) { return p.size - q.size; });
        return hits.slice(0, 2).map(function (h) { return regionInfo(h.area); });
    }

    // ---- 付近のスポット ----
    function findNearbySpots(item, point) {
        var sets = window.dynmapmarkersets || {};
        var list = [];
        // Web マップの場所（wm_）も入れる。自分のホーム・保存したピンは入れない
        var keys = NEARBY_SETS.slice();
        for (var k in sets) {
            if (k.indexOf('wm_') === 0 && k !== 'wm_home' && k !== 'wm_pins') keys.push(k);
        }
        keys.forEach(function (setKey) {
            var set = sets[setKey];
            if (!set || !set.markers) return;
            for (var id in set.markers) {
                var m = set.markers[id];
                if (m === item.obj || typeof m.x !== 'number') continue;
                var dx = m.x - point.x, dz = m.z - point.z;
                var dist = Math.sqrt(dx * dx + dz * dz);
                if (dist > NEARBY_RADIUS) continue;
                list.push({
                    obj: m, id: id, type: 'marker', label: htmlToText(m.label) || '名称なし', desc: '',
                    setName: set.label || setKey, setKey: setKey, setId: setKey, distance: dist
                });
            }
        });
        list.sort(function (a, b) { return a.distance - b.distance; });
        return list.slice(0, NEARBY_LIMIT);
    }

    // ---- ボタン（PC は丸いボタンの下に文字。スマホは横に並ぶ角の丸いボタンで、共有は名前の右へ）----
    function renderDetailButtons(item) {
        var box = document.querySelector('#detail-panel .detail-buttons');
        if (!box) return;
        var point = objectPoint(item.obj, item.type);
        if (!point) {
            box.innerHTML = '';
            return;
        }
        var target = findToggleTarget();
        var buttons = [];
        // 「経路」（route.js。経済ワールドの場所だけ。色の付いたボタンで、いちばん左）
        if (window.inesabaRouteButton) {
            var routeBtn = window.inesabaRouteButton(item);
            if (routeBtn) buttons.push(routeBtn);
        }
        // 「保存」など webmap.js のボタン（{ id, label, svg（24×24 の線画）, active }）
        if (window.inesabaDetailButtons) {
            window.inesabaDetailButtons(item).forEach(function (b) { buttons.push(b); });
        }
        if (target) {
            buttons.push({ id: 'switch', icon: isFlatMap(target) ? 'flat' : 'overhead', label: mapKindLabel(target) + 'で見る' });
        }
        buttons.push({ id: 'measure', icon: 'measure', label: '距離を測る' });   // 「ここから測る」だと PC で 2 行に折れる
        buttons.push({ id: 'share', icon: 'share', label: '共有' });
        box.innerHTML = buttons.map(function (b) {
            var icon = b.svg
                ? '<svg class="detail-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + b.svg + '</svg>'
                : detailIcon(b.icon);
            return '<button type="button" class="detail-action detail-action-' + b.id + (b.primary ? ' primary' : '') + (b.active ? ' active' : '') + '" data-action="' + b.id + '">' +
                '<span class="detail-action-circle">' + icon + '</span>' +
                '<span class="detail-action-label">' + escapeHtml(b.label) + '</span></button>';
        }).join('');
        box.querySelectorAll('.detail-action').forEach(function (btn) {
            btn.onclick = function (e) {
                e.stopPropagation();
                runDetailAction(this.getAttribute('data-action'), item, point, target);
            };
        });
    }

    function runDetailAction(action, item, point, target) {
        var d = window.dynmap;
        var location = { x: point.x, y: point.y, z: point.z };
        if (action === 'switch' && target) {
            d.selectMapAndPan(target, location);
        } else if (action === 'route' && window.inesabaRouteOpen) {
            window.inesabaRouteOpen(item, point);
        } else if (action === 'measure') {
            if (window.inesabaStartMeasure) window.inesabaStartMeasure({ x: point.x, z: point.z });
        } else if (action === 'share') {
            var url = generatePlaceUrl(item);
            if (url) window.copyTextToClipboard(url);
        } else if (window.inesabaDetailAction) {
            window.inesabaDetailAction(action, item, point);
        }
    }

    // ---- 検索窓に、開いた場所の名前を出す ----
    // 検索窓は検索のときだけ変わる。出すのは、検索の候補・一覧から場所を開いたときだけ
    // （地図のピンを直接押したときや、付近のスポットから移ったときは、検索窓はそのまま）。
    // 開く前に入っていた検索の文字は覚えておき、× 以外で詳細を閉じたとき（Esc など）は元に戻して一覧に戻れるようにする
    var placeNameInSearch = null;       // 検索窓に出した場所の名前（出していなければ null）
    var searchQueryBeforeDetail = '';   // 詳細を開く前に検索窓に入っていた文字

    function showPlaceNameInSearch(item) {
        var input = document.getElementById('search-input');
        if (!input) return;
        // 詳細を開いたまま別の場所へ移ったときは、最初に覚えた検索の文字のまま
        if (!document.body.classList.contains('detail-active') || placeNameInSearch === null) {
            searchQueryBeforeDetail = input.value;
        }
        // value に入れるので、HTML ではなくただの文字にする（innerHTML には入れない）
        placeNameInSearch = htmlToText(item.label || '') || '名称なし';
        input.value = placeNameInSearch;
        var closeBtn = document.getElementById('close-search');
        if (closeBtn) closeBtn.classList.add('visible');
    }

    // 詳細を閉じるとき：検索窓が場所の名前のままなら、開く前の検索の文字に戻す
    // （× で閉じたときは、先に検索窓を空にしているので何もしない）
    function restoreSearchQuery() {
        var input = document.getElementById('search-input');
        if (input && placeNameInSearch !== null && input.value === placeNameInSearch) {
            input.value = searchQueryBeforeDetail;
            var closeBtn = document.getElementById('close-search');
            if (closeBtn && !input.value && !activeCategory) closeBtn.classList.remove('visible');
        }
        placeNameInSearch = null;
        searchQueryBeforeDetail = '';
    }

    // ---- 詳細パネルを開く ----
    // opts.fromSearch … 検索の候補・一覧から開いたとき true（検索窓に場所の名前を出す）
    function showDetailPanel(item, opts) {
        // 市町村・字のエリアは詳細を出さない
        var key = itemSetKey(item);
        if (key === 'cities' || key === 'aza') return;
        var panel = document.getElementById('detail-panel');
        if (!panel) return;

        selectedMarker = item;
        document.body.classList.remove('wm-panel-collapsed');   // たたんだパネルを広げる（webmap.js）
        if (opts && opts.fromSearch) showPlaceNameInSearch(item);
        var target = item.obj;
        var point = objectPoint(target, item.type);
        var adInfo = (key === 'ads' || key === 'commercial') && target.desc && window.parseAdDescription
            ? window.parseAdDescription(target.desc) : null;

        // Web マップの場所（webmap.js が API から読んだもの。名前・説明はプレイヤーが書いた文字）
        var place = target && target.place ? target.place : null;

        // 名前と「カテゴリ · オーナー」
        // 道路（roads.js）は「国道 12 号」など（「ライン」とは出さない）
        var road = target && target.road ? target.road : null;
        var subtitle = [road && window.inesabaRoads ? window.inesabaRoads.subtitleOf(road) : categoryLabelOf(item)];
        if (place && place.owner) subtitle.push('オーナー ' + place.owner);
        if (item.type !== 'marker' && !road) subtitle.push(getTypeLabel(item.type));
        if (adInfo && adInfo.shopOwner) subtitle.push('オーナー ' + adInfo.shopOwner);
        panel.querySelector('.detail-title').innerHTML = labelHtml(item.label);
        panel.querySelector('.detail-subtitle').textContent = subtitle.filter(Boolean).join(' · ');

        var content = '';

        // 経路（route.js）に、詳細を開いたことを知らせる（経路を出している間に別の場所を開いたら、経路を閉じる）
        if (window.inesabaRouteHtml) content += window.inesabaRouteHtml(item, point) || '';

        // 説明（お店は PR 文と店舗説明。それ以外はマーカーの説明を、HTML ではなく文字として出す）
        var descHtml = '';
        if (place) {
            if (place.description) descHtml = '<div>' + escapeHtml(place.description).replace(/\n/g, '<br>') + '</div>';
        } else if (adInfo) {
            if (adInfo.shopPr) descHtml += '<div class="detail-desc-pr">' + escapeHtml(adInfo.shopPr) + '</div>';
            if (adInfo.shopDescription) descHtml += '<div>' + escapeHtml(adInfo.shopDescription) + '</div>';
        } else if (key !== 'pin' && key !== LAND_SET && target.desc) {
            var plain = descToText(target.desc);
            if (plain) descHtml = '<div>' + escapeHtml(plain).replace(/\n/g, '<br>') + '</div>';
        }
        if (descHtml) content += '<div class="detail-desc">' + descHtml + '</div>';

        // 駅か（駅には「路線」の欄を出し、最寄り駅の行は出さない）
        var isStation = key === 'station' || key === 'seiti' || String(item.setName || '').indexOf('駅') >= 0 ||
            !!(place && place.category === 'transport' && place.sub === 'station');

        // 駅は、名前の上にふりがな（場所の「よみ」。名前がかなだけなら出さない。railway.js）
        var rail = window.inesabaRail;
        var kanaText = isStation && place && rail && rail.furigana ? rail.furigana(place.name, place.kana) : '';
        var kanaEl = panel.querySelector('.detail-kana');
        kanaEl.textContent = kanaText;
        kanaEl.hidden = !kanaText;
        // スマホ：右の共有・閉じるボタンを、ふりがなの行のぶん下げて名前にそろえる（mobile-app.css）
        panel.querySelector('.detail-header').classList.toggle('has-kana', !!kanaText);

        // 路線（その駅・バス停などに走っている路線・駅番号・停車駅。railway.js）
        var isTransport = isStation || !!(place && place.category === 'transport');
        if (isTransport && window.inesabaRailStationHtml) content += window.inesabaRailStationHtml(item, point) || '';
        // 地図には、その駅を通る路線だけを出す（駅でなければ元に戻す。railway.js）
        if (window.inesabaRailFocus) window.inesabaRailFocus(isTransport ? item : null);

        // 道路（roads.js）：地図でその道路を目立たせる。運営には「道路を編集」
        if (window.inesabaRoadFocus) window.inesabaRoadFocus(road ? item : null);   // 目立たせていた道路を元に戻す（roads.js）

        // アイコン付きの項目（Google マップと同じく、何の項目かはアイコンで示し、文字は値だけ。
        // 項目の名前（「最寄り駅」「土地」など）は、マウスを乗せたときに出る title に回す）
        var rows = '';
        // icon は DETAIL_ICONS の名前か、24×24 の線画そのもの（'<' で始まる）か、顔などの HTML（'<span' で始まる）
        function row(icon, mainHtml, subHtml, extraHtml, title) {
            var iconHtml = icon.indexOf('<span') === 0 ? icon : icon.charAt(0) === '<'
                ? '<svg class="detail-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icon + '</svg>'
                : detailIcon(icon);
            rows += '<div class="detail-row"' + (title ? ' title="' + escapeHtml(title) + '"' : '') + '>' + iconHtml +
                '<div class="detail-row-text">' + mainHtml + (subHtml ? '<div class="detail-row-sub">' + subHtml + '</div>' : '') + '</div>' +
                (extraHtml || '') + '</div>';
        }
        if (point) {
            // 住所（市町村＋字）
            var city = findCityArea(point.x, point.z);
            if (city) row('pin', labelHtml(city.label), '', '', '住所');

            // 現在地からの距離など（webmap.js）
            if (window.inesabaDetailRows) window.inesabaDetailRows(item, point, row);

            // 最寄り駅（駅そのものには出さない）
            if (!isStation) {
                var st = findNearestStation(point.x, point.z);
                if (st) {
                    // 駅名と、駅から見たその場所の向き・距離（「約」や徒歩の時間は出さない。座標から出した正確な直線距離）。
                    // 下に、その駅の路線の駅ナンバリング（railway.js）
                    row('train', labelHtml(st.label) + '<span class="detail-meta">' + dirArrowHtml(point.x - st.x, point.z - st.z) +
                        formatNumber(st.distance) + ' ブロック</span>',
                        window.inesabaRailBadgesHtml ? window.inesabaRailBadgesHtml(st.label) : '', '', '最寄り駅');
                }
            }

            // 土地（領域保護の区画）。持ち主は区画名の後ろに、顔と名前を薄い字で並べる（メンバーは title に）。
            // 区画が 2 つ以上あるときは 1 つ目だけを出し、右の矢印で残りを開く
            var lands = findLandRegions(point.x, point.z);
            var landRow = function (r, moreCount) {
                var owners = r.owners ? r.owners.split(/[,、\s]+/).filter(Boolean) : [];
                var ownerHtml = owners.length ? '<span class="detail-meta detail-owner">' + faceHtml(owners[0], 18) + escapeHtml(owners[0]) +
                    (owners.length > 1 ? ' ほか' + (owners.length - 1) + '人' : '') + '</span>' : '';
                var extra = moreCount ? '<span class="detail-count">+' + moreCount + '</span>' +
                    '<button type="button" class="detail-row-btn detail-more-btn" title="ほかの区画も見る" aria-label="ほかの区画も見る" aria-expanded="false">' +
                    detailIcon('chevron') + '</button>' : '';
                row('land', escapeHtml(r.name) + ownerHtml, '', extra,
                    '土地' + (owners.length ? '・持ち主 ' + owners.join('、') : '') + (r.members ? '・メンバー ' + r.members : ''));
            };
            if (lands.length) {
                landRow(lands[0], lands.length - 1);
                if (lands.length > 1) {
                    rows += '<div class="detail-more" hidden>';
                    lands.slice(1).forEach(function (r) { landRow(r, 0); });
                    rows += '</div>';
                }
            }

            // 座標（右のボタンでコピー）
            var x = Math.round(point.x), y = Math.round(point.y), z = Math.round(point.z);
            row('coords', (item.type === 'area' ? '中心 ' : '') + 'X ' + x + ' · Y ' + y + ' · Z ' + z, '',
                '<button type="button" class="detail-row-btn" data-copy="' + x + ' ' + y + ' ' + z + '" title="座標をコピー" aria-label="座標をコピー">' +
                detailIcon('copy') + '</button>', '座標');
        }

        // エリアの広さ・ラインの長さ・サークルの大きさ
        if (item.type === 'area' && target.x && target.x.length >= 3) {
            var minX = Math.min.apply(null, target.x), maxX = Math.max.apply(null, target.x);
            var minZ = Math.min.apply(null, target.z), maxZ = Math.max.apply(null, target.z);
            var heightText = '';
            if (typeof target.ybottom === 'number' && typeof target.ytop === 'number' && target.ytop !== target.ybottom) {
                heightText = ' · 高さ Y ' + Math.round(Math.min(target.ybottom, target.ytop)) + '〜' + Math.round(Math.max(target.ybottom, target.ytop));
            }
            row('size', '広さ ' + formatNumber(polygonArea(target.x, target.z)) + ' ブロック',
                '東西 ' + formatNumber(maxX - minX) + ' × 南北 ' + formatNumber(maxZ - minZ) + ' ブロック' + heightText);
        } else if (item.type === 'line' && target.x && target.x.length >= 2) {
            var len = target.road ? target.length : polylineLength(target.x, target.z);   // 道路は全部の区間の合計
            row('size', '長さ ' + formatNumber(len) + ' ブロック');
        } else if (item.type === 'circle' && typeof target.xr === 'number') {
            var zr = typeof target.zr === 'number' ? target.zr : target.xr;
            var sizeText = (Math.round(target.xr) === Math.round(zr))
                ? '半径 ' + formatNumber(target.xr) + ' ブロック'
                : '東西 ' + formatNumber(target.xr * 2) + ' × 南北 ' + formatNumber(zr * 2) + ' ブロック';
            row('size', sizeText, '面積 ' + formatNumber(Math.PI * target.xr * zr) + ' ブロック');
        }

        // ワールド
        var d = window.dynmap;
        if (d && d.world) row('world', labelHtml(d.world.title || d.world.name), '', '', 'ワールド');

        if (rows) content += '<div class="detail-rows">' + rows + '</div>';

        // リアクション（いねさばのクチコミ。情報の行の下。webmap.js）
        if (window.inesabaDetailReactions) content += window.inesabaDetailReactions(item) || '';

        // 付近のスポット（押すとその場所の詳細へ）
        var nearby = point ? findNearbySpots(item, point) : [];
        if (nearby.length) {
            content += '<div class="detail-nearby"><div class="detail-nearby-title">付近のスポット</div><div class="detail-nearby-list">' +
                nearby.map(function (n, i) {
                    return '<button type="button" class="detail-nearby-item" data-index="' + i + '">' +
                        '<span class="detail-nearby-name">' + labelHtml(n.label) + '</span>' +
                        '<span class="detail-nearby-sub">' + escapeHtml(categoryLabelOf(n)) + ' · ' +
                        (n.obj && n.obj.place ? '<span class="nearby-rate" data-place="' + n.obj.place.id + '"></span>' : '') +
                        formatNumber(n.distance) + ' ブロック</span></button>';
                }).join('') + '</div></div>';
        }

        // 情報の修正・オーナーとして登録など（webmap.js）
        if (window.inesabaDetailSection) content += window.inesabaDetailSection(item, point) || '';

        panel.querySelector('.detail-content').innerHTML = content;
        if (window.inesabaDetailBind) window.inesabaDetailBind(panel, item, point);
        if (window.inesabaRailBind) window.inesabaRailBind(panel);   // 路線の欄（railway.js）
        if (window.inesabaFillListReactions) window.inesabaFillListReactions(panel);   // 付近のスポットのリアクション（webmap.js）
        panel.querySelectorAll('.detail-more-btn').forEach(function (btn) {
            btn.onclick = function (e) {
                e.stopPropagation();
                var more = panel.querySelector('.detail-more');
                if (!more) return;
                more.hidden = !more.hidden;
                this.classList.toggle('open', !more.hidden);
                this.setAttribute('aria-expanded', more.hidden ? 'false' : 'true');
            };
        });
        panel.querySelectorAll('.detail-row-btn[data-copy]').forEach(function (btn) {
            btn.onclick = function (e) {
                e.stopPropagation();
                window.copyTextToClipboard(this.getAttribute('data-copy'));
            };
        });
        panel.querySelectorAll('.detail-nearby-item').forEach(function (btn) {
            btn.onclick = function (e) {
                e.stopPropagation();
                var n = nearby[parseInt(this.getAttribute('data-index'), 10)];
                if (!n) return;
                showDetailPanel(n);
                navigateToMarker(n);
            };
        });

        renderDetailButtons(item);

        // 絵（経済ワールドの俯瞰マップ。ほかは灰色の枠）
        // 領域（エリア・サークル・ライン）は全体が入るように収めて、線を重ねる
        var heroLayer = point ? heroLayerFor(item) : null;
        heroState = null;
        heroImage = place && place.imageUrl ? place.imageUrl : null;
        if (heroLayer) {
            var shape = heroShapeOf(item);
            heroState = {
                layer: heroLayer,
                location: { x: point.x, y: point.y, z: point.z },
                zoom: HERO_ZOOM_DEFAULT,
                shape: shape,
                base: null,
                fitZoom: null,
                autoZoom: !!shape
            };
        }

        // 検索結果と「領域保護を含める」は隠す（絵の位置が決まるように、絵を描く前に）。
        // スマホで一覧のシートから開いたときは、詳細を閉じて一覧に戻ったら、前の高さのまま
        if (resultsOpen) resultsKeepState = true;
        document.getElementById('search-results').classList.remove('active');
        var searchOptions = document.getElementById('search-options');
        if (searchOptions) searchOptions.style.display = 'none';

        panel.classList.add('active');
        panel.style.transform = '';
        setSheetState('mid');   // スマホは中の高さ（絵まで見える）から
        panel.scrollTop = 0;
        document.body.classList.add('detail-active');
        // パネルを広げた形（webmap.js の wm-panel-open）を先に決めてから絵を描く。
        // 決まる前に描くと、検索窓が絵に重なる分を計算に入れられず、場所が上に寄る
        if (window.inesabaSyncPanelLayout) window.inesabaSyncPanelLayout();
        renderDetailHero();
        updateSheetPeek();
        updateOverviewCard();

        // 赤いピンを表示
        addHighlightMarker(item);
    }

    // ---- スマホ：詳細は下から出るシート。高さは 3 段階（Google マップのスマホと同じ）----
    //   最小 'min'  … つまみ・名前・横に並ぶボタンだけ
    //   中   'mid'  … その下の絵の上半分まで（開いたときの高さ）
    //   全   'full' … 上まで。中身をスクロールできる
    // CSS には、中と最小の高さ（--sheet-peek・--sheet-min）と、
    // 今のシートの見えている高さ（--sheet-visible。ズームボタン・コンパス・左下の窓の位置に使う）を渡す
    var SHEET_PEEK_MAX = 0.55;
    var sheetState = 'mid';

    function isMobileSheet() {
        return window.matchMedia('(max-width: 768px)').matches;
    }

    function sheetHeights() {
        var css = getComputedStyle(document.documentElement);
        var peek = parseFloat(css.getPropertyValue('--sheet-peek')) || 160;
        var min = parseFloat(css.getPropertyValue('--sheet-min')) || 120;
        return { peek: peek, min: Math.min(min, peek) };
    }

    function setSheetVisible(px) {
        document.documentElement.style.setProperty('--sheet-visible', Math.round(px) + 'px');
    }

    function setSheetState(state) {
        var panel = document.getElementById('detail-panel');
        if (!panel) return;
        sheetState = state;
        panel.classList.toggle('expanded', state === 'full');
        panel.classList.toggle('sheet-min', state === 'min');
        if (state !== 'full') panel.scrollTop = 0;
        var hs = sheetHeights();
        // 全のときは、ズームボタンなどは中の高さのまま（シートの下に隠れる）
        setSheetVisible(state === 'min' ? hs.min : hs.peek);
        updateOverviewCard();
        updateDetailDock();
    }

    // 中と最小の高さを測って CSS に渡す。
    // 中は、名前・カテゴリ・ボタンと、その下の絵の上半分まで（絵はシートの縁で見切れる。画面の高さの 55% まで）
    var SHEET_PEEK_HERO_RATIO = 0.5;
    function updateSheetPeek() {
        var panel = document.getElementById('detail-panel');
        if (!panel) return;
        var header = panel.querySelector('.detail-header');
        var buttons = panel.querySelector('.detail-buttons');
        var min = header.offsetHeight + buttons.offsetHeight + 12;
        var peek = header.offsetHeight + buttons.offsetHeight + 8;
        var hero = panel.querySelector('.detail-hero');
        if (hero && hero.offsetHeight && isMobileSheet()) {
            var cs = window.getComputedStyle(hero);
            peek = header.offsetHeight + buttons.offsetHeight + (parseFloat(cs.marginTop) || 0) +
                hero.offsetHeight * SHEET_PEEK_HERO_RATIO;
        }
        peek = Math.ceil(Math.min(peek, window.innerHeight * SHEET_PEEK_MAX));
        min = Math.ceil(Math.min(min, peek));
        document.documentElement.style.setProperty('--sheet-peek', peek + 'px');
        document.documentElement.style.setProperty('--sheet-min', min + 'px');
        setSheetVisible(sheetState === 'min' ? min : peek);
    }

    // シートを指で動かす。
    //   最小・中のとき … シートのどこをなぞっても上下に動く（横になぞったときは、ボタンの列の横スクロール）
    //   全のとき       … 中身のスクロール。中身が一番上にあるときに下へなぞると、シートごと下がる。
    //                    スクロールして一番上まで戻ったら、指を離さなくてもそのままシートが下がり始める
    //   指を離したら、離した位置と勢いから近い高さ（全・中・最小）に止まる。最小より下へは行かない（閉じるのは ×）
    var SHEET_DRAG_SLOP = 6;        // これだけ動いたら、どちらへのなぞりか決める（px）
    var SHEET_FLING_MS = 250;       // 離したときの勢いで、何ミリ秒先まで進むとみなすか

    function setupSheetGestures() {
        var panel = document.getElementById('detail-panel');
        if (!panel) return;
        makeSheetDraggable(panel, {
            enabled: function () { return panel.classList.contains('active'); },
            state: function () { return sheetState; },
            offsets: function () {
                var H = panel.offsetHeight;
                var hs = sheetHeights();
                return { full: 0, mid: Math.max(0, H - hs.peek), min: Math.max(0, H - hs.min) };
            },
            set: setSheetState,
            // ズームボタン・コンパス・左下の窓も、シートについてくる（中の高さより上へは行かない）
            move: function (off) {
                setSheetVisible(Math.max(0, Math.min(sheetHeights().peek, panel.offsetHeight - off)));
            }
        });
    }

    // ■ スクロールバー（PC。マウスで使うとき）
    // 本来のスクロールバーは CSS で全部隠し（ui-refresh.css）、スクロールする場所（一覧・詳細・経路・地図の種類・
    // 管理画面など）の右端に、細い灰色のつまみを重ねる。本来のものだと、右に白い帯（スクロールバーの場所）ができ、
    // Windows では ▲▼ も出ていた。
    //   ・つまみは、マウスがその場所の上にある間と、スクロールした直後だけ出す。つかんで動かすこともできる
    //   ・つまみを入れる箱は、角丸で中を切り取っている外枠（例：左のパネルの #custom-sidebar。角丸 16px）と同じ場所・
    //     同じ角丸にする。つまみの上下の端が、角丸の外にはみ出さずに隠れる（箱の中は、つまみ以外押しても下に抜ける）
    //   ・つまみは 1 つだけで、今マウスが乗っている（スクロールした）場所に付ける。場所はその都度探すので、
    //     あとから作られる画面（経路・管理画面など）にも、何もしなくても付く
    // スマホ・タブレット（指で動かす）では使わない（本来のスクロールバーのまま）
    var OVERLAY_SCROLL_MEDIA = '(min-width: 769px) and (hover: hover)';   // ui-refresh.css の @media と同じにする

    function setupOverlayScrollbars() {
        var MIN_THUMB = 32;     // つまみのいちばん短い長さ
        var HIDE_MS = 1000;     // スクロールが止まって（マウスが外れて）から、つまみを隠すまで
        var mq = window.matchMedia ? window.matchMedia(OVERLAY_SCROLL_MEDIA) : null;
        var bar = document.createElement('div');
        bar.className = 'overlay-scrollbar';
        bar.setAttribute('aria-hidden', 'true');
        var thumb = document.createElement('div');
        thumb.className = 'overlay-scrollbar-thumb';
        bar.appendChild(thumb);
        document.body.appendChild(bar);
        var target = null;      // つまみを付けている、スクロールする場所
        var frame = null;       // その外枠（角丸で切り取っている要素。なければ target 自身）
        var frameRadius = '';
        var hover = null;       // マウスが乗っている、スクロールする場所
        var drag = null, hideTimer = 0, raf = 0, room = 0;

        function enabled() { return !mq || mq.matches; }

        // 縦にスクロールする場所か
        function isScroller(el) {
            if (!el || el.nodeType !== 1 || el === document.body || el === document.documentElement) return false;
            if (el.scrollHeight <= el.clientHeight + 1) return false;
            var oy = getComputedStyle(el).overflowY;
            return oy === 'auto' || oy === 'scroll';
        }

        // el から上へたどって、いちばん内側のスクロールする場所（地図の上は探さない）
        function scrollerOf(el) {
            if (!el || el.nodeType !== 1) return null;
            if (el === bar || el === thumb) return target;
            if (el.closest && el.closest('.leaflet-map-pane')) return null;
            for (var n = el; n && n !== document.body; n = n.parentElement) {
                if (isScroller(n)) return n;
            }
            return null;
        }

        // 角丸の外枠：右の角が丸い、自分か祖先のうち、いちばん近いもの（パネル・モーダルの箱など）。
        // 右端が離れている外枠の角丸は、つまみにかからないので使わない
        function frameOf(el) {
            var right = el.getBoundingClientRect().right;
            for (var n = el; n && n !== document.body; n = n.parentElement) {
                var cs = getComputedStyle(n);
                if (!(parseFloat(cs.borderTopRightRadius) > 0 || parseFloat(cs.borderBottomRightRadius) > 0)) continue;
                return Math.abs(n.getBoundingClientRect().right - right) <= 1 ? n : el;
            }
            return el;
        }

        // 重なりの順番：その場所を含む、いちばん外側の重なりの箱（body の直下に近いもの）の z-index。
        // つまみの箱は body の最後に置き直すので、同じ値なら上に出て、それより上の画面（メニューなど）には隠れる
        function stackZ(el) {
            var z = '';
            for (var n = el; n && n !== document.body; n = n.parentElement) {
                var cs = getComputedStyle(n);
                if (cs.position !== 'static' && cs.zIndex !== 'auto') z = cs.zIndex;
            }
            return z;
        }

        function setTarget(el) {
            if (el === target) return;
            target = el;
            frame = el ? frameOf(el) : null;
            frameRadius = frame ? getComputedStyle(frame).borderRadius : '';
            bar.style.zIndex = frame ? stackZ(frame) : '';
            // あとから body に足された画面（モーダルなど）より後ろに置く（同じ z-index なら、後ろにあるほうが上に出る）
            if (el && document.body.lastElementChild !== bar) document.body.appendChild(bar);
        }

        function update() {
            raf = 0;
            if (!target || !enabled() || !target.isConnected || target.offsetParent === null || !isScroller(target)) {
                bar.style.display = 'none';
                return;
            }
            var f = frame.getBoundingClientRect(), r = target.getBoundingClientRect();
            var h = Math.max(MIN_THUMB, r.height * target.clientHeight / target.scrollHeight);
            var max = target.scrollHeight - target.clientHeight;
            room = r.height - h;
            bar.style.display = 'block';
            bar.style.left = f.left + 'px';
            bar.style.top = f.top + 'px';
            bar.style.width = f.width + 'px';
            bar.style.height = f.height + 'px';
            bar.style.borderRadius = frameRadius;
            thumb.style.height = h + 'px';
            // 箱の右端からの位置（スクロールする場所が外枠の右端より内側にあっても、その右端に付ける）
            thumb.style.right = (f.right - r.right) + 'px';
            thumb.style.transform = 'translateY(' + (r.top - f.top + room * target.scrollTop / max) + 'px)';
            // 出している間は毎コマ測り直す（中身が変わった・パネルが動いた、など）
            if (bar.classList.contains('show')) raf = requestAnimationFrame(update);
        }

        function schedule() {
            if (!raf) raf = requestAnimationFrame(update);
        }

        // つまみを出す。stay … 出したままにする（マウスが上にある・つかんでいる）
        function show(stay) {
            bar.classList.add('show');
            clearTimeout(hideTimer);
            if (!stay) hideTimer = setTimeout(function () {
                if (!hover && !drag) bar.classList.remove('show');
            }, HIDE_MS);
            schedule();
        }

        // マウスが乗った場所に付ける
        document.addEventListener('mouseover', function (e) {
            if (!enabled() || drag) return;
            var s = scrollerOf(e.target);
            if (s === hover) return;
            hover = s;
            if (s) {
                setTarget(s);
                show(true);
            } else if (target) {
                show(false);
            }
        }, true);
        document.documentElement.addEventListener('mouseleave', function () {
            hover = null;
            if (target) show(false);
        });

        // スクロールした場所に付ける（ホイール・キー・中の操作で動いたとき）
        document.addEventListener('scroll', function (e) {
            if (!enabled() || !isScroller(e.target)) return;
            setTarget(e.target);
            show(hover === e.target);
        }, true);

        // つかんで動かす
        thumb.addEventListener('pointerdown', function (e) {
            if (e.button !== 0 || !target) return;
            e.preventDefault();
            drag = { y: e.clientY, top: target.scrollTop };
            thumb.setPointerCapture(e.pointerId);
            bar.classList.add('dragging');
        });
        thumb.addEventListener('pointermove', function (e) {
            if (!drag || !target) return;
            if (room > 0) target.scrollTop = drag.top + (e.clientY - drag.y) * (target.scrollHeight - target.clientHeight) / room;
        });
        function endDrag() {
            if (!drag) return;
            drag = null;
            bar.classList.remove('dragging');
            show(!!hover);
        }
        thumb.addEventListener('pointerup', endDrag);
        thumb.addEventListener('pointercancel', endDrag);
        // つまみの上でホイールを回したときも、その場所をスクロールする
        thumb.addEventListener('wheel', function (e) {
            if (!target) return;
            e.preventDefault();
            target.scrollTop += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? target.clientHeight : 1);
        }, { passive: false });

        window.addEventListener('resize', schedule);
        if (mq) {
            var onMedia = function () { if (!enabled()) { bar.classList.remove('show'); bar.style.display = 'none'; } };
            if (mq.addEventListener) mq.addEventListener('change', onMedia);
            else if (mq.addListener) mq.addListener(onMedia);
        }
    }

    // シートを指で動かす仕組み（詳細のシート・検索結果のシート・経路のシート（route.js）で共通）。
    //   ctl.enabled() … いま動かせるか（開いているか）
    //   ctl.state()   … 今の高さ（'full'・'mid'・'min'）
    //   ctl.offsets() … 高さごとのシートの位置（translateY の px）{ full, mid, min }
    //   ctl.set(s)    … 指を離したあと、その高さに止める
    //   ctl.move(off) … 動かしている間（シートについてくるボタンの位置を直す。なくてもよい）
    //   ctl.scroller  … 中身をスクロールする要素（なければシートそのもの）
    function makeSheetDraggable(panel, ctl) {
        var drag = null;
        var scroller = ctl.scroller || panel;

        // 今のシートの位置（translateY の px）。動いている途中でも、見えている位置を返す
        function currentOffset() {
            var m = /matrix(3d)?\(([^)]+)\)/.exec(getComputedStyle(panel).transform || '');
            if (!m) return 0;
            var v = m[2].split(',');
            return parseFloat(m[1] ? v[13] : v[5]) || 0;
        }

        function beginSheetDrag(y, offset) {
            drag.mode = 'sheet';
            drag.baseY = y;
            drag.baseOffset = offset;
            drag.offsets = ctl.offsets();
            panel.style.transition = 'none';
            document.body.classList.add('sheet-dragging');
        }

        panel.addEventListener('touchstart', function (e) {
            drag = null;
            if (!isMobileSheet() || !ctl.enabled() || e.touches.length !== 1) return;
            var t = e.touches[0];
            drag = {
                mode: null,         // null（まだ決めていない）・'sheet'（シートを動かす）・'scroll'（中身のスクロール）・'none'
                startX: t.clientX, startY: t.clientY,
                topY: null,         // 中身が一番上に来たときの指の位置
                samples: [{ y: t.clientY, t: e.timeStamp }]
            };
        }, { passive: true });

        panel.addEventListener('touchmove', function (e) {
            if (!drag || drag.mode === 'none') return;
            var t = e.touches[0];
            var x = t.clientX, y = t.clientY;
            drag.samples.push({ y: y, t: e.timeStamp });
            if (drag.samples.length > 12) drag.samples.shift();

            if (drag.mode === null) {
                var dx = x - drag.startX, dy = y - drag.startY;
                if (Math.abs(dx) < SHEET_DRAG_SLOP && Math.abs(dy) < SHEET_DRAG_SLOP) return;
                if (Math.abs(dx) > Math.abs(dy)) {
                    drag.mode = 'none';   // 横になぞった（ボタンの列のスクロールなど）
                    return;
                }
                if (ctl.state() !== 'full' || (scroller.scrollTop <= 0 && dy > 0)) {
                    beginSheetDrag(y, currentOffset());
                } else {
                    drag.mode = 'scroll';
                }
            }

            if (drag.mode === 'scroll') {
                // 中身のスクロール中。一番上まで戻って、さらに下へ動かしたら、そこからシートを下げる
                if (scroller.scrollTop > 0) {
                    drag.topY = null;
                    return;
                }
                if (drag.topY === null) {
                    drag.topY = y;
                    return;
                }
                if (y <= drag.topY) return;
                beginSheetDrag(drag.topY, 0);
            }

            if (e.cancelable) e.preventDefault();
            var off = drag.baseOffset + (y - drag.baseY);
            var maxOff = drag.offsets.min;
            if (off < 0) off = 0;
            if (off > maxOff) off = maxOff + (off - maxOff) * 0.2;   // 最小より下は、ゴムのように少しだけ
            if (scroller.scrollTop !== 0) scroller.scrollTop = 0;
            panel.style.transform = 'translateY(' + off + 'px)';
            drag.offset = off;
            if (ctl.move) ctl.move(off);
        }, { passive: false });

        function endDrag() {
            var d = drag;
            drag = null;
            if (!d || d.mode !== 'sheet') return;
            document.body.classList.remove('sheet-dragging');
            panel.style.transition = '';

            // 離す直前（0.1 秒ほど）の指の速さ（px/ms。下向きが正）
            var last = d.samples[d.samples.length - 1];
            var first = last;
            for (var i = d.samples.length - 1; i >= 0; i--) {
                first = d.samples[i];
                if (last.t - first.t >= 100) break;
            }
            var v = last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
            var projected = (typeof d.offset === 'number' ? d.offset : d.baseOffset) + v * SHEET_FLING_MS;

            var best = 'mid', bestDist = Infinity;
            ['full', 'mid', 'min'].forEach(function (s) {
                var dist = Math.abs(d.offsets[s] - projected);
                if (dist < bestDist) {
                    best = s;
                    bestDist = dist;
                }
            });
            panel.style.transform = '';
            ctl.set(best);
        }

        panel.addEventListener('touchend', endDrag);
        panel.addEventListener('touchcancel', endDrag);
    }

    // ---- スマホ：検索結果は下からのシート（Google マップのアプリと同じ）----
    //   最小 'min'  … つまみと、1 件目の頭まで
    //   中   'mid'  … 画面の半分ほど（開いたときの高さ。上半分に地図とピンが見える）
    //   全   'full' … 検索窓のすぐ下まで。一覧をスクロールできる（文字を打っている間もこれ）
    // 動かし方は詳細のシートと同じ（makeSheetDraggable）。
    // CSS には、シートの下端（下のタブの上に乗るときはタブの高さ。--results-bottom）、全の高さ（--results-full）、
    // 今の見えている高さ（--results-visible）、現在地のボタンを置く高さ（--results-anchor。全のときは中の高さ）を渡す
    var RESULTS_MID_RATIO = 0.45;
    var RESULTS_MIN_PX = 132;
    var RESULTS_TOP_GAP = 8;        // 検索窓（「領域保護を含める」が出ていればその下）とのすき間
    var resultsState = 'mid';
    var resultsOpen = false;        // 最後に見たときに、一覧が出ていたか
    var resultsWanted = null;       // 次に一覧が出たとき（もう出ていれば今）の高さ
    var resultsKeepState = false;   // 詳細を開いて一覧が隠れた。閉じて一覧に戻ったら、前の高さのまま

    // 下のタブ（webmap.js）の上に乗せる一覧か（「保存済み」「プレイヤー」のようにタブから開くもの）
    function resultsOnTabs() {
        var cat = activeCategory && getCategory(activeCategory);
        return !!(cat && cat.tab && !document.getElementById('search-input').value);
    }

    function resultsGeometry() {
        var tabbar = document.getElementById('wm-tabbar');
        var bottom = 0;
        if (resultsOnTabs()) bottom = (tabbar && tabbar.offsetHeight) || 64;
        var top = document.getElementById('custom-sidebar').getBoundingClientRect().bottom;
        var opts = document.getElementById('search-options');
        if (opts && opts.offsetHeight) top = Math.max(top, opts.getBoundingClientRect().bottom);
        var full = Math.max(160, Math.round(window.innerHeight - bottom - top - RESULTS_TOP_GAP));
        var mid = Math.min(full, Math.round(window.innerHeight * RESULTS_MID_RATIO));
        return { bottom: bottom, full: full, mid: mid, min: Math.min(mid, RESULTS_MIN_PX) };
    }

    function syncResultsSheet() {
        var el = document.getElementById('search-results');
        // 検索の画面（画面全体）の中に出している間は、下からのシートではない
        var open = el.classList.contains('active') && isMobileSheet() && !searchScreenOpen();
        if (open && !resultsOpen) {
            // 一覧が出た：打ち始めなら全、詳細から戻ったなら前の高さ、それ以外は中から
            if (resultsWanted) resultsState = resultsWanted;
            else if (!resultsKeepState) resultsState = 'mid';
            el.scrollTop = 0;
        }
        if (open) {
            resultsWanted = null;
            resultsKeepState = false;
        }
        resultsOpen = open;
        el.classList.toggle('sheet-full', open && resultsState === 'full');
        document.body.classList.toggle('results-on-tabs', open && resultsOnTabs());
        if (!open) return;
        var g = resultsGeometry();
        var root = document.documentElement.style;
        root.setProperty('--results-bottom', g.bottom + 'px');
        root.setProperty('--results-full', g.full + 'px');
        root.setProperty('--results-visible', g[resultsState] + 'px');
        root.setProperty('--results-anchor', Math.min(g[resultsState], g.mid) + 'px');
    }

    function setResultsState(state) {
        resultsState = state;
        var el = document.getElementById('search-results');
        if (state !== 'full') el.scrollTop = 0;
        syncResultsSheet();
    }

    function wantResultsState(state) {
        if (!isMobileSheet()) return;
        if (resultsOpen && document.getElementById('search-results').classList.contains('active')) setResultsState(state);
        else resultsWanted = state;
    }

    function setupResultsSheet() {
        var el = document.getElementById('search-results');
        if (!el) return;
        if (window.MutationObserver) {
            new MutationObserver(syncResultsSheet).observe(el, { attributes: true, attributeFilter: ['class'] });
        }
        window.addEventListener('resize', syncResultsSheet);
        makeSheetDraggable(el, {
            enabled: function () { return el.classList.contains('active') && !searchScreenOpen(); },
            state: function () { return resultsState; },
            offsets: function () {
                var g = resultsGeometry();
                return { full: 0, mid: g.full - g.mid, min: g.full - g.min };
            },
            set: setResultsState,
            move: function (off) {
                var g = resultsGeometry();
                document.documentElement.style.setProperty('--results-anchor', Math.max(0, Math.min(g.mid, g.full - off)) + 'px');
            }
        });
        // マウス（狭くした PC の画面など）：つまみのところを押すと中⇔全、ホイールで下を見ようとしたら全へ
        el.addEventListener('click', function (e) {
            if (!isMobileSheet() || searchScreenOpen() || e.clientY - el.getBoundingClientRect().top > 20) return;
            setResultsState(resultsState === 'full' ? 'mid' : 'full');
        });
        el.addEventListener('wheel', function (e) {
            if (!isMobileSheet() || searchScreenOpen() || !el.classList.contains('active')) return;
            if (resultsState !== 'full' && e.deltaY > 0) setResultsState('full');
            else if (resultsState === 'full' && el.scrollTop <= 0 && e.deltaY < -20) setResultsState('mid');
        }, { passive: true });
    }

    // ---- スマホ：検索窓を押すと、画面全体の検索の画面にする（経路の出発地・目的地を選ぶ画面と同じ形。route.js）----
    // 何も打っていないとき … ホーム・保存済み、カテゴリ、使い方（#search-home。見た目は railway.css の .rp-pick-*）。
    //                         押すと地図に戻って、その場所の詳細・カテゴリの一覧・使い方の案内（tour.js）を出す
    // 打っているとき       … 一覧（#search-results）をこの画面の中に出す。選ぶと地図に戻って詳細
    // ←                   … 開く前に戻す（打った文字は捨てる）
    var searchScreen = null;     // 開いている間だけ { value（開いたときの文字）, detail（詳細を開いていたか）}
    var searchHomeItems = [];    // 何も打っていないときに並べたホーム（data-home の番号で引く）
    var SCREEN_GLYPHS = {
        home: '<path d="M4 11l8-7 8 7"/><path d="M6.5 9.5V20h11V9.5"/>',
        bookmark: '<path d="M7 4h10v16l-5-3.6L7 20z"/>',
        help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 4.8 1c0 1.7-2.3 2-2.3 3.5"/><path d="M12 17h.01"/>'
    };

    function screenIcon(paths) {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
    }

    function searchScreenOpen() {
        return !!searchScreen;
    }

    function openSearchScreen() {
        if (searchScreen || !isMobileSheet()) return;
        var input = document.getElementById('search-input');
        searchScreen = {
            value: input.value, detail: document.body.classList.contains('detail-active'),
            options: document.getElementById('search-options').style.display
        };
        document.body.classList.add('search-screen');
        renderSearchHome();
        // 文字（詳細を開いているときは場所の名前）やカテゴリがあれば、その一覧から
        if (input.value.length > 0 || activeCategory) performHybridSearch({ target: input });
        if (input.value.length > 0) {
            document.getElementById('search-options').style.display = 'block';
            document.getElementById('close-search').classList.add('visible');
        }
        syncResultsSheet();
    }

    function closeSearchScreen() {
        if (!searchScreen) return;
        searchScreen = null;
        document.body.classList.remove('search-screen');
        document.getElementById('search-input').blur();
        // 一覧が残るなら、地図に戻ったら中の高さのシート（地図と一覧の両方が見える）
        resultsWanted = document.getElementById('search-results').classList.contains('active') ? 'mid' : null;
        syncResultsSheet();
    }

    function backFromSearchScreen() {
        var start = searchScreen;
        if (!start) return;
        var input = document.getElementById('search-input');
        var results = document.getElementById('search-results');
        var detail = document.body.classList.contains('detail-active');
        if (start.detail && !detail) {
            // 打ち始めて詳細を閉じたあと：何も出ていない地図に戻す
            if (clearSearchFn) clearSearchFn();
        } else {
            if (input.value !== start.value) {
                input.value = start.value;
                performHybridSearch({ target: input });   // 空でカテゴリもなければ、一覧は閉じる
            }
            if (detail) {
                results.classList.remove('active');       // 詳細に戻る
                document.getElementById('search-options').style.display = start.options;
            } else {
                document.getElementById('search-options').style.display = input.value ? 'block' : 'none';
                document.getElementById('close-search').classList.toggle('visible', !!input.value || !!activeCategory);
            }
        }
        closeSearchScreen();
    }

    // 何も打っていないとき：ホームは 1 つずつ、保存した場所は「保存済み」にまとめる → カテゴリ（地図の上のチップと同じ順）
    function renderSearchHome() {
        var box = document.getElementById('search-home');
        if (!box) return;
        var html = '';
        var saved = getCategory('saved');
        var items = saved && saved.items ? saved.items() : [];
        searchHomeItems = items.filter(function (it) { return it.setName === 'ホーム'; });
        var saves = items.length - searchHomeItems.length;
        if (searchHomeItems.length || saves) {
            html += '<div class="rp-pick-short">' +
                searchHomeItems.map(function (it, i) {
                    return '<button type="button" class="rp-pick-item rp-pick-chip" data-home="' + i + '">' +
                        '<span class="rp-pick-chip-icon">' + screenIcon(SCREEN_GLYPHS.home) + '</span>' +
                        '<span>' + labelHtml(it.label) + '</span></button>';
                }).join('') +
                (saves ? '<button type="button" class="rp-pick-item rp-pick-chip" data-cat="saved">' +
                    '<span class="rp-pick-chip-icon saved">' + screenIcon(SCREEN_GLYPHS.bookmark) + '</span>' +
                    '<span>保存済み<small>' + saves + ' か所</small></span></button>' : '') +
                '</div><div class="rp-pick-gap"></div>';
        }
        var cats = CATEGORIES.filter(function (c) { return !c.hidden && countCategoryItems(c) > 0; });
        if (cats.length) {
            html += '<div class="rp-pick-cats">' + cats.map(function (c) {
                return '<button type="button" class="rp-pick-item rp-pick-cat" data-cat="' + c.key + '">' +
                    '<span class="rp-pick-cat-icon" style="background:' + c.color + '">' + screenIcon(c.icon) + '</span>' +
                    '<span>' + escapeHtml(c.label) + '</span></button>';
            }).join('') + '</div>';
        }
        // いちばん下に「使い方」（tour.js の案内をもう一度見る）
        if (window.inesabaTour) {
            html += (html ? '<div class="rp-pick-gap"></div>' : '') +
                '<button type="button" class="rp-pick-item rp-pick-row" data-help="1">' +
                '<span class="rp-pick-icon"><span class="rp-pick-glyph">' + screenIcon(SCREEN_GLYPHS.help) + '</span></span>' +
                '<span class="rp-pick-text"><span class="rp-pick-name">使い方</span></span></button>';
        }
        box.innerHTML = html;
    }

    // 一覧・検索の画面で場所を選んだとき：詳細を開いて、地図をそこへ
    function openResultItem(item) {
        // ほかのワールドの保存した場所などは、webmap.js が開き方を決める
        if (item.open) { item.open(); return; }
        // 道路（roads.js）は詳細を開かない：検索窓に道路の名前を出し、一覧を閉じて、地図をその道路の全体が見える所へ
        // （roads.js の showRoad がその道路を目立たせる。✕ で検索窓を空にすると元に戻る）
        if (item.obj && item.obj.road && window.inesabaRoads && window.inesabaRoads.showRoad) {
            if (document.body.classList.contains('detail-active')) closeDetailPanel();
            var input = document.getElementById('search-input');
            input.value = htmlToText(item.label || '');
            input.blur();
            document.getElementById('close-search').classList.add('visible');
            document.getElementById('search-results').classList.remove('active');
            document.getElementById('search-options').style.display = 'none';
            syncResultsSheet();
            window.inesabaRoads.showRoad(item.obj.road);
            return;
        }
        showDetailPanel(item, { fromSearch: true });   // 検索から開いたときだけ、検索窓に名前を出す
        navigateToMarker(item);
    }

    // ---- スマホ：詳細を上まで広げて下へスクロールすると、名前の下のボタンは画面の下に並ぶ（Google マップのアプリと同じ）----
    // 名前の行は上に貼り付いて 1 行に縮む（CSS の body.detail-docked）。
    // 下の列のボタンは、名前の下のボタンの写し。押すと、元のボタンを押したことにする
    function setupDetailDock() {
        var panel = document.getElementById('detail-panel');
        var src = panel && panel.querySelector('.detail-buttons');
        if (!src) return;
        var dock = document.createElement('div');
        dock.id = 'detail-dock';
        document.body.appendChild(dock);
        function copy() { dock.innerHTML = src.innerHTML; }
        if (window.MutationObserver) {
            new MutationObserver(copy).observe(src, { childList: true, subtree: true, attributes: true, characterData: true });
        }
        copy();
        dock.addEventListener('click', function (e) {
            var b = e.target.closest('.detail-action');
            if (!b) return;
            e.stopPropagation();
            var orig = src.querySelector('.detail-action[data-action="' + b.getAttribute('data-action') + '"]');
            if (orig) orig.click();
        });
        panel.addEventListener('scroll', updateDetailDock, { passive: true });
    }

    // 名前の下のボタンが、上に貼り付いた名前の行の下に隠れたら、下の列を出す
    function updateDetailDock() {
        var panel = document.getElementById('detail-panel');
        var on = false;
        if (panel && isMobileSheet() && sheetState === 'full' && document.body.classList.contains('detail-active')) {
            var h = panel.querySelector('.detail-header').getBoundingClientRect();
            var b = panel.querySelector('.detail-buttons').getBoundingClientRect();
            on = b.height > 0 && b.bottom < h.bottom + 2;
        }
        document.body.classList.toggle('detail-docked', on);
    }

    // 地図の見えている部分（スマホは検索窓とチップより下、詳細のシートより上。PC は左のパネルより右）
    function visibleMapRect() {
        var map = window.dynmap.map;
        var size = map.getSize();
        var r = { left: 0, top: 0, right: size.x, bottom: size.y };
        var detailOpen = document.body.classList.contains('detail-active');
        var sidebar = document.getElementById('custom-sidebar');
        if (isMobileSheet()) {
            if (sidebar) r.top = Math.max(r.top, sidebar.getBoundingClientRect().bottom);
            var chips = document.getElementById('category-chips');
            if (chips && chips.offsetParent && chips.offsetHeight) r.top = Math.max(r.top, chips.getBoundingClientRect().bottom);
            var results = document.getElementById('search-results');
            if (!detailOpen && results && results.classList.contains('active')) {
                // 検索結果のシートより上（全のときは中の高さとみなす）
                var g = resultsGeometry();
                r.bottom = Math.min(r.bottom, size.y - g.bottom - Math.min(g[resultsState], g.mid));
            }
            if (detailOpen) {
                // 今のシートの高さ（最小・中。全のときは中）より上
                var css = getComputedStyle(document.documentElement);
                var visible = parseFloat(css.getPropertyValue('--sheet-visible')) || parseFloat(css.getPropertyValue('--sheet-peek')) || 0;
                r.bottom = Math.min(r.bottom, size.y - visible);
            }
        } else {
            if (detailOpen && sidebar) r.left = Math.max(r.left, sidebar.getBoundingClientRect().right);
            // 左の縦の列（webmap.js。PC だけ）に隠れるところもよける
            var rail = document.getElementById('wm-rail');
            if (rail && rail.offsetWidth) r.left = Math.max(r.left, rail.getBoundingClientRect().right);
        }
        // 路線・道路の編集画面（PC は左の白い箱、スマホは下のシート）に隠れるところもよける
        ['rail-editor', 'road-editor'].forEach(function (id) {
            var ed = document.getElementById(id);
            if (!ed || ed.hidden || !ed.offsetWidth) return;
            var b = ed.getBoundingClientRect();
            if (isMobileSheet()) r.bottom = Math.min(r.bottom, b.top);
            else r.left = Math.max(r.left, b.right);
        });
        if (r.right - r.left < 80 || r.bottom - r.top < 80) return { left: 0, top: 0, right: size.x, bottom: size.y };
        return r;
    }

    // 見えている部分の真ん中に latlng が来るよう、地図の中心とズームを決めて動かす
    // カテゴリで絞り込んだ結果のうち、近いもの（一覧の上から）が地図に収まるように寄せる。
    // 一覧はワールド全体の場所を近い順に並べているので、全部を収めると引きすぎる。
    // スマホは一覧が画面の上を占めて地図が狭いので、件数を減らす。パネル・一覧・右下のボタンにかからないよう余白をとる
    // 遠くの結果まで入れると世界全体まで引いてしまうので、地図の真ん中（現在地）から FIT_RESULTS_RADIUS ブロック以内に
    // 絞る。近くに 2 件もないときだけ、近い 3 件を収める
    var FIT_RESULTS_PC = 10;
    var FIT_RESULTS_MOBILE = 6;
    var FIT_RESULTS_RADIUS = 1200;
    function fitMapToResults(hits) {
        var d = window.dynmap;
        if (!d || !d.map || !hits || hits.length < 2) return;
        var mobile = window.matchMedia('(max-width: 768px)').matches;
        var proj = d.getProjection();
        var lls = [];
        var near = hits.slice(0, mobile ? FIT_RESULTS_MOBILE : FIT_RESULTS_PC).filter(function (h) {
            return h.distance !== undefined && h.distance <= FIT_RESULTS_RADIUS;
        });
        if (near.length < 2) near = hits.slice(0, 3);
        near.forEach(function (h) {
            if (h.obj && h.obj.world && d.world && h.obj.world !== d.world.name) return;   // ほかのワールドの保存した場所など
            var p = objectPoint(h.obj, h.type);
            if (p) lls.push(proj.fromLocationToLatLng(p));
        });
        if (lls.length < 2) return;
        var box = document.getElementById('custom-sidebar').getBoundingClientRect();
        var sheet = 70;
        if (mobile) {
            // 下からの一覧のシート（開いたときの高さ）と、その下のタブの上に収める
            var g = resultsGeometry();
            sheet = g.bottom + Math.min(g.mid, g[resultsOpen ? resultsState : (resultsWanted || 'mid')]) + 24;
        }
        d.map.fitBounds(L.latLngBounds(lls), {
            paddingTopLeft: mobile ? [24, box.bottom + 24] : [box.right + 56, 90],
            paddingBottomRight: mobile ? [60, sheet] : [190, 60],
            maxZoom: 4
        });
    }

    function setViewInVisibleArea(latlng, zoom) {
        var map = window.dynmap.map;
        var size = map.getSize();
        var r = visibleMapRect();
        var dx = (r.left + r.right) / 2 - size.x / 2;
        var dy = (r.top + r.bottom) / 2 - size.y / 2;
        var p = map.project(latlng, zoom);
        map.setView(map.unproject(L.point(p.x - dx, p.y - dy), zoom), zoom);
    }

    // 地図で押した場所が、シートや左のパネルに隠れるときだけ、見えている部分の真ん中へ動かす（ズームはそのまま）
    function panIntoVisibleArea(latlng) {
        var map = window.dynmap.map;
        var pt = map.latLngToContainerPoint(latlng);
        var r = visibleMapRect();
        var M = 40;
        if (pt.x >= r.left + M && pt.x <= r.right - M && pt.y >= r.top + M && pt.y <= r.bottom - M) return;
        setViewInVisibleArea(latlng, map.getZoom());
    }

    // 選択中のマーカーに赤いピンを表示
    function addHighlightMarker(item) {
        removeHighlightMarker();

        // プレイヤーは赤いピンを出さない（webmap.js がプレイヤーのピン（顔）を大きくして示す）
        if ((item.setKey || item.setId) === 'player') return;
        // 道路も出さない（roads.js がその道路を太くして示す）
        if (item.obj && item.obj.road) return;

        var d = window.dynmap;
        if (!d || !d.map) return;

        var target = item.obj;
        var lat, lng;

        // 座標を取得（エリアは中心、ラインは始点）
        var point = objectPoint(target, item.type);
        if (point) {
            var p = d.getProjection().fromLocationToLatLng({ x: point.x, y: point.y, z: point.z });
            lat = p.lat;
            lng = p.lng;
        }

        if (lat !== undefined && lng !== undefined) {
            // 選んだ場所の大きな赤いピン（Google マップと同じ、赤いしずく形に濃い赤の丸）。
            // 先端（下の真ん中）が場所を指す
            // 大きさは 28×37（地図のピン 22px より一回り大きい。markers.js の SELECTED_PIN と同じ）
            var redPinSvg = 'data:image/svg+xml;base64,' + btoa(
                '<svg width="28" height="37" viewBox="0 0 26 34" xmlns="http://www.w3.org/2000/svg">' +
                '<path d="M13 1C6.4 1 1 6.2 1 12.8 1 21.6 13 33 13 33s12-11.4 12-20.2C25 6.2 19.6 1 13 1z" ' +
                'fill="#EA4335" stroke="#B31412" stroke-width="1"/>' +
                '<circle cx="13" cy="12.5" r="4.5" fill="#B31412"/>' +
                '</svg>'
            );

            var icon = L.icon({
                iconUrl: redPinSvg,
                iconSize: [28, 37],
                iconAnchor: [14, 36]
            });

            // いちばん手前に出す（住宅街のマーカー z-index 20000 よりも手前）
            highlightMarker = L.marker([lat, lng], {
                icon: icon,
                zIndexOffset: 30000
            }).addTo(d.map);

            // マップのズームやパン時も最前面を維持
            if (highlightMarker._icon) {
                highlightMarker._icon.style.zIndex = 30000;
            }

            // 赤いピンと二重にならないよう、選んだマーカーのもとのピン（駅は四角）は隠す
            // （見た目は dynmap_style.css の .is-selected。作り直されたときは markers.js が付け直す）
            if (item.type === 'marker') {
                window.inesabaSelectedMarker = target;
                setSelectedMarkerClass(target, true);
            }
        }
    }

    function setSelectedMarkerClass(marker, on) {
        var el = marker && marker.our_layer && marker.our_layer.getElement ? marker.our_layer.getElement() : null;
        if (el) el.classList.toggle('is-selected', on);
    }

    function removeHighlightMarker() {
        if (highlightMarker) {
            var d = window.dynmap;
            if (d && d.map) {
                d.map.removeLayer(highlightMarker);
            }
            highlightMarker = null;
        }
        if (window.inesabaSelectedMarker) {
            setSelectedMarkerClass(window.inesabaSelectedMarker, false);
            window.inesabaSelectedMarker = null;
        }
    }

    // グローバル関数として公開（markers.js・map-tweaks.js から呼び出せるように）
    window.showMarkerDetailInSidebar = showDetailPanel;
    window.inesabaCloseDetailPanel = function () { closeDetailPanel(); };

    var clearSearchFn = null;   // 検索窓の ✕ と同じ処理（検索窓を作ったときに入る）

    // webmap.js（ログイン・保存・現在地・場所の登録）から使う窓口
    window.inesabaSearch = {
        GLYPHS: GLYPHS,
        CATEGORIES: CATEGORIES,
        getCategory: getCategory,
        getSubcategory: getSubcategory,
        escapeHtml: escapeHtml,
        labelHtml: labelHtml,
        htmlToText: htmlToText,
        dropRomajiTail: dropRomajiTail,
        formatNumber: formatNumber,
        travelTimeText: travelTimeText,
        dirArrowHtml: dirArrowHtml,
        faceHtml: faceHtml,
        categoryLabelOf: categoryLabelOf,
        formatBlocks: formatBlocks,
        findCityArea: findCityArea,
        objectPoint: objectPoint,
        isMobileSheet: isMobileSheet,
        showDetailPanel: showDetailPanel,
        closeDetailPanel: closeDetailPanel,
        navigateToMarker: navigateToMarker,
        setViewInVisibleArea: setViewInVisibleArea,
        visibleMapRect: visibleMapRect,   // 地図の見えている部分（画面の上の座標。webmap.js が使う）
        smoothPath: smoothPath,           // 点を通るなめらかな曲線（道路の区間・線路の通り道）
        selectedItem: function () { return selectedMarker; },
        // 開いている詳細を描き直す（保存した・オーナーになった、など）
        refreshDetail: function () {
            if (selectedMarker && document.body.classList.contains('detail-active')) {
                var keepState = sheetState;
                var panel = document.getElementById('detail-panel');
                var scroll = panel ? panel.scrollTop : 0;
                showDetailPanel(selectedMarker);
                if (keepState !== 'mid') setSheetState(keepState);
                if (panel) panel.scrollTop = scroll;
            }
        },
        // カテゴリのチップと、開いている一覧を作り直す
        refreshCategories: function () {
            renderCategoryChips();
            updateCategoryPins();
            var input = document.getElementById('search-input');
            var results = document.getElementById('search-results');
            if (input && results && results.classList.contains('active')) performHybridSearch({ target: input });
        },
        chooseCategory: chooseCategory,
        activeCategory: function () { return activeCategory; },
        openPlaceFromUrl: openPlaceFromUrl,
        // スマホの詳細のシートの高さ（'min' / 'mid' / 'full'）と、地図の見えている部分（railway.js の経路で使う）
        setSheetState: setSheetState,
        visibleMapRect: visibleMapRect,
        // シートを指で動かす仕組み（route.js の経路のシートで使う）
        makeSheetDraggable: makeSheetDraggable,
        // 検索窓を空にして、詳細も閉じる（検索窓の ✕ と同じ。route.js がスマホで経路を閉じたときに使う）
        clearSearchAndCloseDetail: function () {
            if (clearSearchFn) clearSearchFn();
        }
    };

    // ■ 場所ごとのリンク
    // 形式: ?worldname=..&mapname=..&zoom=3&x=..&y=..&z=..&place=<種類>:<セットID>:<ID>
    // x/y/z などは Dynmap 本体が地図の位置合わせに使い、place はこのファイルが詳細パネルを開くのに使う
    function generatePlaceUrl(item) {
        var p = objectPoint(item.obj, item.type);
        if (!p) return null;
        var url = window.generateMapUrl(p.x, p.y, p.z);
        var setKey = item.setKey || item.setId;
        var id = item.id || findObjectId(setKey, item.type, item.obj);
        if (setKey && id && setKey !== 'pin') {
            url += '&place=' + encodeURIComponent(item.type + ':' + setKey + ':' + id);
        }
        return url;
    }

    var placeOpened = false;
    function openPlaceFromUrl() {
        if (placeOpened) return;
        var param = getUrlParameter('place');
        if (!param) return;
        var parts = param.split(':');
        if (parts.length < 3) return;
        var type = parts[0], setKey = parts[1], id = parts.slice(2).join(':');
        var coll = TYPE_COLLECTIONS[type];
        var sets = window.dynmapmarkersets || {};
        var set = sets[setKey];
        var obj = set && coll && set[coll] ? set[coll][id] : null;
        // Web マップの場所は、カテゴリが変わってもリンクが切れないよう、ID でどのセットからも探す。
        // 場所に写した今までのマーカー（public など）のリンクは、写した先の場所を開く
        if (!obj && type === 'marker') {
            for (var k in sets) {
                if (k.indexOf('wm_') !== 0) continue;
                var ms = sets[k].markers || {};
                for (var mid in ms) {
                    var p = ms[mid].place;
                    if (mid === id || (p && p.legacyKey === setKey + '/' + id)) {
                        obj = ms[mid]; set = sets[k]; setKey = k; id = mid;
                        break;
                    }
                }
                if (obj) break;
            }
        }
        if (!obj) return;
        placeOpened = true;
        showDetailPanel({
            obj: obj,
            id: id,
            type: type,
            label: obj.label || '名称なし',
            desc: '',
            setName: set.label || setKey,
            setId: setKey,
            setKey: setKey
        });
    }

    function closeDetailPanel() {
        var panel = document.getElementById('detail-panel');
        var searchInput = document.getElementById('search-input');
        var searchOptions = document.getElementById('search-options');

        panel.classList.remove('active', 'expanded', 'sheet-min');
        panel.style.transform = '';
        sheetState = 'mid';
        document.body.classList.remove('detail-active', 'sheet-dragging', 'detail-docked');
        selectedMarker = null;
        heroState = null;
        heroImage = null;
        renderDetailHero();
        updateOverviewCard();
        restoreSearchQuery();

        // 赤いピンを削除
        removeHighlightMarker();
        if (window.inesabaRailFocus) window.inesabaRailFocus(null);   // 駅の路線だけを出していたら元に戻す（railway.js）
        if (window.inesabaRoadFocus) window.inesabaRoadFocus(null);   // 選んでいた道路を元に戻す（roads.js）

        // 検索ボックスに値があれば、検索結果と検索オプションを再表示
        if (searchInput && searchInput.value.length > 0) {
            document.getElementById('search-results').classList.add('active');
            if (searchOptions) {
                searchOptions.style.display = 'block';
            }
        } else if (activeCategory) {
            // カテゴリの一覧から開いていた場合は、一覧に戻る
            document.getElementById('search-results').classList.add('active');
        }
    }

    function navigateToMarker(item) {
        var d = window.dynmap;
        if (!d) return;

        var target = item.obj;

        // 道路（roads.js）は、全体が見える近さで
        if (target && target.road && window.inesabaRoads) {
            window.inesabaRoads.fitRoad(target.road);
            return;
        }

        // 移動先：マーカーはその位置、エリアは中心、ラインは始点
        var point = objectPoint(target, item.type);
        if (point) {
            var x = point.x, y = point.y, z = point.z;

            // 検索結果のマーカーはいつも今のワールドのもの。
            // 詳細を開いているときは、シート（スマホ）や左のパネル（PC）に隠れない、見えている部分の真ん中へ（Google マップと同じ）
            var proj = d.getProjection();
            if (proj && d.map) {
                var latlng = proj.fromLocationToLatLng({ x: x, y: y, z: z });
                setViewInVisibleArea(latlng, Math.max(d.map.getZoom(), 3));   // 最低でもズームレベル 3
            }
        }
    }


    function getTypeLabel(type) {
        switch (type) {
            case 'marker': return 'マーカー';
            case 'area': return 'エリア';
            case 'line': return 'ライン';
            case 'circle': return 'サークル';
            default: return type;
        }
    }

    // ■ 4. 起動待機とキーボードショートカット
    function setupKeyboardShortcuts() {
        document.addEventListener('keydown', function (e) {
            if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
                e.preventDefault();
                var searchInput = document.getElementById('search-input');
                if (searchInput) searchInput.focus();
            }
            if (e.key === 'Escape') {
                if (searchScreenOpen()) { backFromSearchScreen(); return; }   // スマホの検索の画面は ← と同じ
                closeLayerUI();
                // 距離の計測中は計測の終了だけ（map-tweaks.js 側で処理）
                if (window.inesabaIsMeasuring && window.inesabaIsMeasuring()) return;
                var searchResults = document.getElementById('search-results');
                if (searchResults) searchResults.classList.remove('active');
                closeDetailPanel();
            }
        });
    }

    // Dynmapの準備完了を待ってからUIを表示
    function waitForDynmapAndInit() {
        // Dynmapとマップが準備完了しているか確認
        if (window.dynmap && window.dynmap.map && window.dynmap.world) {
            injectUI();
            setupKeyboardShortcuts();
            window.showMarkerDetailInSidebar = showDetailPanel;

            // マーカーセットの読み込み完了を待つ
            var checkMarkers = setInterval(function () {
                if (window.dynmapmarkersets && Object.keys(window.dynmapmarkersets).length > 0) {
                    clearInterval(checkMarkers);
                    attachClickEventsToExistingMarkers();
                    renderCategoryChips();
                    openPlaceFromUrl();
                }
            }, 500);
        } else {
            // まだ準備できていない場合は再試行
            setTimeout(waitForDynmapAndInit, 100);
        }
    }

    // ページ読み込み後にDynmap待機開始
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            waitForDynmapAndInit();
        });
    } else {
        waitForDynmapAndInit();
    }

    // 既存のマーカーにクリックイベントを追加する関数
    function attachClickEventsToExistingMarkers() {
        if (window.dynmapmarkersets) {
            for (var setKey in window.dynmapmarkersets) {
                var set = window.dynmapmarkersets[setKey];

                // マーカー
                if (set.markers) {
                    for (var mKey in set.markers) {
                        var marker = set.markers[mKey];
                        if (marker.our_layer) {
                            attachMarkerClickEvent(marker, set, 'marker');
                        }
                    }
                }

                // エリア
                if (set.areas) {
                    for (var aKey in set.areas) {
                        var area = set.areas[aKey];
                        if (area.our_layer) {
                            attachMarkerClickEvent(area, set, 'area');
                        }
                    }
                }

                // ライン
                if (set.lines) {
                    for (var lKey in set.lines) {
                        var line = set.lines[lKey];
                        if (line.our_layer) {
                            attachMarkerClickEvent(line, set, 'line');
                        }
                    }
                }

                // サークル
                if (set.circles) {
                    for (var cKey in set.circles) {
                        var circle = set.circles[cKey];
                        if (circle.our_layer) {
                            attachMarkerClickEvent(circle, set, 'circle');
                        }
                    }
                }
            }
        }
    }

    // マーカーにクリックイベントを追加
    function attachMarkerClickEvent(obj, set, type) {
        if (!obj.our_layer || obj._clickAttached) return;

        obj.our_layer.off('click');
        obj.our_layer.on('click', function (e) {
            var item = {
                obj: obj,
                type: type,
                label: obj.label || '名称なし',
                desc: (obj.desc || '').replace(/<[^>]*>?/gm, ''),
                setName: set.label || set.id,
                setId: set.id,
                setKey: set.id
            };
            showDetailPanel(item);
            // 押した場所がシートや左のパネルに隠れるなら、見えるところへ動かす
            var p = objectPoint(obj, type);
            if (p && window.dynmap && window.dynmap.map && document.body.classList.contains('detail-active')) {
                panIntoVisibleArea(window.dynmap.getProjection().fromLocationToLatLng(p));
            }
            if (e && e.originalEvent) {
                e.originalEvent.stopPropagation();
                e.originalEvent.preventDefault();
            }
            return false;
        });

        obj._clickAttached = true;
    }

    // URLパラメータ取得のヘルパー
    function getUrlParameter(name) {
        name = name.replace(/[\[]/, '\\[').replace(/[\]]/, '\\]');
        var regex = new RegExp('[\\?&]' + name + '=([^&#]*)');
        var results = regex.exec(location.search);
        return results === null ? '' : decodeURIComponent(results[1].replace(/\+/g, ' '));
    }

    // ■ 下に出る短いお知らせ（Google マップのスナックバーと同じ形。見た目は dynmap_style.css の .toast-notification）
    // ・1 つずつ出す。新しいお知らせが来たら、前のは消す（同じ場所に重ねない）
    // ・ふつうのお知らせは印なし。失敗（isError）のときだけ、左に赤い「!」
    // ・出す場所：スマホは下のタブ・詳細や一覧のシートと、その上の天気・現在地のボタンのすぐ上（幅いっぱい）。
    //            PC は左の列（パネルを開いていればパネルまで）を除いた地図の下の、左下の部品と右下のボタンの間
    // ・出しておく時間は文の長さで 3〜6 秒
    var TOAST_ERROR_ICON = '<svg class="toast-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 7v6" stroke="#323232" stroke-width="2.4" stroke-linecap="round"/>' +
        '<circle cx="12" cy="16.8" r="1.4" fill="#323232"/></svg>';
    // スマホ：下に付いていて上によける部品と、その上に浮いているボタン
    var TOAST_BOTTOM_PARTS = ['#wm-tabbar', '#detail-panel', '#search-results', '#route-panel', '#route-nav', '#rail-editor', '#road-editor', '#layer-sheet'];
    var TOAST_FLOAT_PARTS = ['#world-info', '#wm-locate', '#scale-bar'];
    // PC：地図の下の左右にあって、横によける部品
    var TOAST_SIDE_PARTS = ['#unified-control', '#scale-bar', '#world-info', '#wm-locate', '#rotatable-compass', '.leaflet-control-zoom'];
    var TOAST_GAP = 12;          // よける部品・画面の端とのすき間（px）
    var TOAST_BOTTOM = 16;       // 何もよけないときの、画面の下とのすき間（CSS の bottom と同じ）
    var TOAST_MAX_WIDTH = 480;   // PC の最大の幅（px）
    var TOAST_MIN_WIDTH = 240;   // PC で左右の部品の間がこれより狭いときは、部品に重ねて地図の真ん中に出す
    var toastEl = null;
    var toastTimers = [];

    function visiblePartRect(sel) {
        var el = document.querySelector(sel);
        if (!el || el.closest('[hidden]')) return null;
        var r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return null;
        var cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null;
        return r;
    }

    function placeToast() {
        if (!toastEl) return;
        var vw = window.innerWidth, vh = window.innerHeight;
        if (isMobileSheet()) {
            // 下に付いている部品のうち、いちばん上の端の、すぐ上。
            // 画面の半分より上まで広げたシートは、その上に出すと画面の真ん中になるので、よけずに重ねる
            var top = vh;
            TOAST_BOTTOM_PARTS.forEach(function (sel) {
                var r = visiblePartRect(sel);
                if (!r || r.width < vw / 2 || r.top >= vh - 4 || r.bottom < vh - 4 || r.top < vh * 0.45) return;
                top = Math.min(top, r.top);
            });
            // そのすぐ上に浮いている天気・現在地のボタン・縮尺もよける
            TOAST_FLOAT_PARTS.forEach(function (sel) {
                var r = visiblePartRect(sel);
                if (r && r.bottom <= top + 2 && r.bottom > top - 80) top = Math.min(top, r.top);
            });
            toastEl.style.setProperty('--toast-bottom', top < vh ? (vh - top + TOAST_GAP) + 'px' : '0px');
            toastEl.style.left = TOAST_GAP + 'px';
            toastEl.style.width = (vw - TOAST_GAP * 2) + 'px';
            toastEl.style.maxWidth = '';
            return;
        }
        var mapLeft = 0;
        var rail = document.getElementById('wm-rail');
        if (rail && rail.offsetWidth) mapLeft = rail.getBoundingClientRect().right;
        var left = mapLeft, right = vw;
        toastEl.style.setProperty('--toast-bottom', '0px');
        toastEl.style.width = '';
        toastEl.style.maxWidth = Math.min(TOAST_MAX_WIDTH, right - left - TOAST_GAP * 2) + 'px';
        // お知らせの高さの帯にかかる左下・右下の部品の間に収める（幅が変わると高さも変わるので、2 回合わせる）
        for (var pass = 0; pass < 2; pass++) {
            var bandTop = vh - TOAST_BOTTOM - toastEl.offsetHeight - TOAST_GAP;
            var mid = (mapLeft + vw) / 2;
            left = mapLeft; right = vw;
            TOAST_SIDE_PARTS.forEach(function (sel) {
                var r = visiblePartRect(sel);
                if (!r || r.bottom < bandTop || r.right <= mapLeft) return;
                if ((r.left + r.right) / 2 < mid) left = Math.max(left, r.right);
                else right = Math.min(right, r.left);
            });
            if (right - left - TOAST_GAP * 2 < TOAST_MIN_WIDTH) { left = mapLeft; right = vw; }
            toastEl.style.maxWidth = Math.min(TOAST_MAX_WIDTH, right - left - TOAST_GAP * 2) + 'px';
        }
        toastEl.style.left = Math.round(left + (right - left - toastEl.offsetWidth) / 2) + 'px';
    }

    function removeToast() {
        toastTimers.forEach(clearTimeout);
        toastTimers = [];
        if (toastEl && toastEl.parentNode) toastEl.parentNode.removeChild(toastEl);
        toastEl = null;
    }

    window.showToast = function (message, isError) {
        removeToast();
        var text = String(message == null ? '' : message);
        var toast = document.createElement('div');
        toast.className = 'toast-notification' + (isError ? ' error' : '');
        toast.setAttribute('role', isError ? 'alert' : 'status');
        toast.innerHTML = (isError ? TOAST_ERROR_ICON : '') + '<span class="toast-text">' + escapeHtml(text) + '</span>';
        document.body.appendChild(toast);
        toastEl = toast;
        placeToast();
        // シートが動いている途中に出したときのため、少しあとにもう一度合わせる
        toastTimers.push(setTimeout(placeToast, 350));
        toastTimers.push(setTimeout(function () { toast.classList.add('show'); }, 10));
        var ms = Math.max(3000, Math.min(6000, 1500 + text.length * 60));
        toastTimers.push(setTimeout(function () {
            toast.classList.remove('show');
            toastTimers.push(setTimeout(function () { if (toastEl === toast) removeToast(); }, 250));
        }, ms));
    };
    window.addEventListener('resize', placeToast);

    // クリップボードにコピー
    window.copyTextToClipboard = function (text) {
        if (navigator.clipboard) {
            navigator.clipboard.writeText(text).then(function () {
                window.showToast('コピーしました');
            }, function (err) {
                console.error('コピーできませんでした: ', err);
                fallbackCopyTextToClipboard(text);
            });
        } else {
            fallbackCopyTextToClipboard(text);
        }
    };

    function fallbackCopyTextToClipboard(text) {
        var textArea = document.createElement("textarea");
        textArea.value = text;

        // iOSでの画面揺れを防ぐためのスタイル
        textArea.style.position = 'fixed';
        textArea.style.top = '0';
        textArea.style.left = '0';
        textArea.style.width = '2em';
        textArea.style.height = '2em';
        textArea.style.padding = '0';
        textArea.style.border = 'none';
        textArea.style.outline = 'none';
        textArea.style.boxShadow = 'none';
        textArea.style.background = 'transparent';

        document.body.appendChild(textArea);

        if (navigator.userAgent.match(/ipad|iphone/i)) {
            // iOS向けの選択処理
            textArea.contentEditable = true;
            textArea.readOnly = false;
            var range = document.createRange();
            range.selectNodeContents(textArea);
            var selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            textArea.setSelectionRange(0, 999999);
        } else {
            textArea.select();
        }

        try {
            document.execCommand('copy');
            window.showToast('コピーしました');
        } catch (err) {
            window.showToast('コピーに失敗しました', true);
        }
        document.body.removeChild(textArea);
    }

    // マップURL生成
    window.generateMapUrl = function (x, y, z) {
        var worldName = window.dynmap ? window.dynmap.world.name : (getUrlParameter('worldname') || 'world');
        // 表示中のマップタイプ（dynmap.map は Leaflet の地図なので name を持たない）
        var mapName = (window.dynmap && window.dynmap.maptype && window.dynmap.maptype.options.name) ||
            getUrlParameter('mapname') || 'flat';
        var zoom = 3; // ズームレベルを3に固定

        var url = location.protocol + '//' + location.host + location.pathname +
            '?worldname=' + encodeURIComponent(worldName) +
            '&mapname=' + encodeURIComponent(mapName) +
            '&zoom=' + zoom +
            '&x=' + Math.round(x) +
            '&y=' + Math.round(y) +
            '&z=' + Math.round(z);
        return url;
    };

})();
