// Dynmap Custom Search Addon v4 (Google Maps Style with Detail Panel)
// js/inesaba.js から読み込まれる。
(function () {
    var selectedMarker = null;
    var highlightMarker = null; // 選択中マーカーの赤いピン
    var closeUnifiedPanel = function () {}; // 左下の一覧パネルを閉じる（injectUI で中身を入れる）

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

    // ■ カテゴリのチップ（検索窓の下のボタン）
    var CATEGORIES = [
        { key: 'station', label: '駅', sets: ['station'], icon: 'station' },
        { key: 'shop', label: 'お店', sets: ['ads', 'commercial'], icon: 'commercial' },
        { key: 'public', label: '施設', sets: ['public'], icon: 'public' },
        { key: 'residential', label: '住宅街', sets: ['residential'], icon: 'residential' }
    ];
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
        if (type === 'area' && obj.x.length) {
            var c = calculateAreaCenter(obj);
            if (c) return c;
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

            // 'station'または駅を含むセット名を探す
            if ((setKey === 'station' || setKey.includes('station') || (set.label && set.label.includes('駅'))) && set.markers) {
                for (var mKey in set.markers) {
                    var marker = set.markers[mKey];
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
                <a href="https://www.1necat.net" target="_blank" style="display: flex; align-items: center; text-decoration: none; flex-shrink: 0;">
                    <img src="https://img.1necat.net/%E6%96%B0%E3%83%AD%E3%82%B4.png" alt="Logo" style="width: 36px; height: 36px; margin-right: 12px; border-radius: 50%; object-fit: cover;">
                </a>
                <button type="button" id="active-category-tag" title="カテゴリの絞り込みをやめる"></button>
                <input type="text" id="search-input" placeholder="ここで検索..." autocomplete="off">
                <div id="close-search" title="閉じる" style="flex-shrink: 0; margin-left: 8px;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M18 6L6 18M6 6l12 12"/>
                    </svg>
                </div>
            </div>
            <div id="search-options" style="padding: 6px 15px; border-bottom: 1px solid #e0e0e0; background: #fafafa; display: none;">
                <label style="display: flex; align-items: center; cursor: pointer; font-size: 12px; color: #5f6368;">
                    <input type="checkbox" id="include-protection" style="margin-right: 6px;">
                    領域保護を含める
                </label>
            </div>
            <div id="search-results"></div>
            <div id="detail-panel">
                <div class="detail-header">
                    <div class="detail-title"></div>
                    <div class="detail-subtitle"></div>
                </div>
                <div class="detail-content"></div>
                <div class="detail-actions">
                    <button class="detail-btn detail-btn-primary" id="detail-goto">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align: middle; margin-right: 4px;">
                            <path d="M5 12h14M12 5l7 7-7 7"/>
                        </svg>
                        フォーカスを合わせる
                    </button>
                    <button class="detail-btn detail-btn-secondary" id="detail-close">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align: middle; margin-right: 4px;">
                            <path d="M18 6L6 18M6 6l12 12"/>
                        </svg>
                        閉じる
                    </button>
                </div>
            </div>
        `;
        document.body.appendChild(sidebar);

        // カテゴリのチップは検索カードの外に置き、地図の上に浮かせる
        // （PC は検索窓の右に横並び、スマホは検索窓の下）
        var chipBox = document.createElement('div');
        chipBox.id = 'category-chips';
        document.body.appendChild(chipBox);

        // スマホではチップを検索カードのすぐ下に置くので、カードの下端の位置を CSS に渡す
        // （「領域保護を含める」の行が出るとカードが伸びるため、固定値にはしない）
        function updateSearchBottom() {
            var bottom = Math.round(sidebar.getBoundingClientRect().bottom);
            document.documentElement.style.setProperty('--inesaba-search-bottom', bottom + 'px');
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

        // 可動式コンパスを追加
        var compass = document.createElement('div');
        compass.id = 'rotatable-compass';
        compass.innerHTML = `
            <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
                <circle cx="50" cy="50" r="48" fill="rgba(0,0,0,0.6)" stroke="rgba(255,255,255,0.3)" stroke-width="2"/>
                <polygon points="50,12 42,50 50,42 58,50" fill="#E74C3C"/>
                <polygon points="50,88 42,50 50,58 58,50" fill="#fff"/>
                <circle cx="50" cy="50" r="4" fill="#fff"/>
            </svg>
        `;
        document.body.appendChild(compass);

        // 統合コントロール（左下）
        //   大きいサムネイル … 押すと平面⇔俯瞰をすぐ切り替える（Google マップの「レイヤ」風）
        //   横の小さいボタン … マップタイプ・ワールド・オーバーレイ・ツールの一覧を開く
        var unifiedControl = document.createElement('div');
        unifiedControl.id = 'unified-control';
        unifiedControl.innerHTML = `
            <button type="button" id="map-toggle">
                <span class="map-toggle-tiles"></span>
                <span class="map-toggle-label"></span>
            </button>
            <button type="button" id="unified-control-btn" title="マップ・オーバーレイ・ツール" aria-label="マップ・オーバーレイ・ツールの一覧" aria-expanded="false">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 3L2 8l10 5 10-5-10-5z"/>
                    <path d="M2 13l10 5 10-5"/>
                    <path d="M2 18l10 5 10-5" opacity="0.5"/>
                </svg>
            </button>
            <div id="unified-control-panel"></div>
        `;
        document.body.appendChild(unifiedControl);

        // パネル内容を動的に生成
        function updateUnifiedControlPanel() {
            var panel = document.getElementById('unified-control-panel');
            var d = window.dynmap;
            if (!d || !d.worlds) return;

            var html = '';

            // マップタイプセクション
            html += '<div class="control-section-title">マップタイプ</div>';

            for (var worldName in d.worlds) {
                var world = d.worlds[worldName];
                for (var mapName in world.maps) {
                    var map = world.maps[mapName];
                    var isSelected = d.maptype && d.maptype.options.name === mapName && d.world && d.world.name === worldName;
                    html += '<div class="control-item' + (isSelected ? ' selected' : '') + '" data-world="' + escapeHtml(worldName) + '" data-map="' + escapeHtml(mapName) + '">';
                    html += '<input type="radio" name="maptype" ' + (isSelected ? 'checked' : '') + '>';
                    html += escapeHtml(worldName) + ' - ' + labelHtml(map.options.title || mapName);
                    html += '</div>';
                }
            }

            // オーバーレイセクション
            html += '<div class="control-section-title">オーバーレイ</div>';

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
            if (window.dynmapmarkersets && Object.keys(window.dynmapmarkersets).length > 0) {
                for (var setKey in window.dynmapmarkersets) {
                    var set = window.dynmapmarkersets[setKey];
                    var isVisible = !set.hide;
                    html += '<div class="control-item overlay-item" data-set="' + escapeHtml(setKey) + '">';
                    html += '<input type="checkbox" ' + (isVisible ? 'checked' : '') + '>';
                    html += labelHtml(set.label || setKey);
                    html += '</div>';
                }
            }

            // ツール
            html += '<div class="control-section-title">ツール</div>';
            html += '<div class="control-item tool-item" data-tool="measure">';
            html += '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2" style="margin-right: 6px; vertical-align: middle;"><path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/></svg>';
            html += '距離を測る';
            html += '</div>';

            panel.innerHTML = html;

            // ツールのクリックイベント
            panel.querySelectorAll('.tool-item[data-tool="measure"]').forEach(function (item) {
                item.onclick = function (e) {
                    e.stopPropagation();
                    setUnifiedPanelOpen(false);
                    if (window.inesabaStartMeasure) window.inesabaStartMeasure(null);
                };
            });

            // マップタイプクリックイベント
            panel.querySelectorAll('.control-item[data-map]').forEach(function (item) {
                item.onclick = function () {
                    var worldName = this.getAttribute('data-world');
                    var mapName = this.getAttribute('data-map');
                    var world = d.worlds[worldName];
                    if (world && world.maps[mapName]) {
                        d.selectMapAndPan(world.maps[mapName], null);
                        setUnifiedPanelOpen(false);
                        setTimeout(updateUnifiedControlPanel, 100);
                    }
                };
            });

            // オーバーレイクリックイベント
            panel.querySelectorAll('.overlay-item').forEach(function (item) {
                item.onclick = function (e) {
                    e.stopPropagation();
                    var checkbox = this.querySelector('input');
                    checkbox.checked = !checkbox.checked;

                    // プレイヤー表示の切り替え
                    if (this.getAttribute('data-type') === 'players') {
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
                                    for (var account in window.dynmap.players) {
                                        var player = window.dynmap.players[account];
                                        // プレイヤーデータを使って再追加
                                        window.dynmap.addPlayer({
                                            account: player.account,
                                            name: player.name,
                                            world: player.location.world.name,
                                            x: player.location.x,
                                            y: player.location.y,
                                            z: player.location.z,
                                            health: player.health,
                                            armor: player.armor,
                                            sort: player.sort
                                        });
                                    }
                                }
                            }
                        }
                        return;
                    }

                    // マーカーセットの表示/非表示を切り替え
                    var setKey = this.getAttribute('data-set');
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
                };
            });
        }

        // 一覧パネルの開け閉め
        function setUnifiedPanelOpen(open) {
            var panel = document.getElementById('unified-control-panel');
            if (open) updateUnifiedControlPanel();
            panel.classList.toggle('active', open);
            document.getElementById('unified-control-btn').setAttribute('aria-expanded', open ? 'true' : 'false');
        }
        closeUnifiedPanel = function () { setUnifiedPanelOpen(false); };

        // 小さいボタンで一覧を開く/閉じる
        document.getElementById('unified-control-btn').onclick = function (e) {
            e.stopPropagation();
            setUnifiedPanelOpen(!document.getElementById('unified-control-panel').classList.contains('active'));
        };

        // サムネイル：切り替え先があればすぐ切り替え、なければ一覧を開く
        document.getElementById('map-toggle').onclick = function (e) {
            e.stopPropagation();
            var target = findToggleTarget();
            if (target) {
                setUnifiedPanelOpen(false);
                window.dynmap.selectMap(target);
            } else {
                setUnifiedPanelOpen(!document.getElementById('unified-control-panel').classList.contains('active'));
            }
        };
        setupMapToggleThumbnail();

        // パネル外クリックで閉じる
        document.addEventListener('click', function (e) {
            var control = document.getElementById('unified-control');
            if (control && !control.contains(e.target)) {
                setUnifiedPanelOpen(false);
            }
        });

        // スマホ用: 詳細パネルのスワイプジェスチャー
        if (window.innerWidth <= 768) {
            var detailPanel = document.getElementById('detail-panel');
            var detailHeader = document.querySelector('#detail-panel .detail-header');
            var panelStartY = 0;
            var panelCurrentY = 0;
            var isPanelDragging = false;

            if (detailHeader) {
                detailHeader.addEventListener('touchstart', function (e) {
                    isPanelDragging = true;
                    panelStartY = e.touches[0].clientY;
                    detailPanel.style.transition = 'none';
                }, { passive: true });

                document.addEventListener('touchmove', function (e) {
                    if (!isPanelDragging) return;
                    panelCurrentY = e.touches[0].clientY;
                    var deltaY = panelCurrentY - panelStartY;

                    if (detailPanel.classList.contains('expanded')) {
                        // 展開時は下にスワイプで縮小
                        if (deltaY > 0) {
                            detailPanel.style.transform = 'translateY(' + deltaY + 'px)';
                        }
                    } else {
                        // 縮小時は上にスワイプで展開
                        if (deltaY < 0) {
                            var currentOffset = window.innerHeight * 0.7 - 100;
                            detailPanel.style.transform = 'translateY(calc(100% - 100px + ' + deltaY + 'px))';
                        }
                    }
                }, { passive: true });

                document.addEventListener('touchend', function (e) {
                    if (!isPanelDragging) return;
                    isPanelDragging = false;
                    detailPanel.style.transition = 'transform 0.3s ease';

                    var deltaY = panelCurrentY - panelStartY;

                    if (detailPanel.classList.contains('expanded')) {
                        if (deltaY > 80) {
                            detailPanel.classList.remove('expanded');
                        }
                        detailPanel.style.transform = '';
                    } else {
                        if (deltaY < -80) {
                            detailPanel.classList.add('expanded');
                        }
                        detailPanel.style.transform = '';
                    }
                });
            }

            // 左サイドズームエリアを作成
            var leftZoomArea = document.createElement('div');
            leftZoomArea.id = 'left-zoom-area';
            document.body.appendChild(leftZoomArea);

            var zoomStartY = 0;
            var zoomStartLevel = 0;
            var isZooming = false;

            leftZoomArea.addEventListener('touchstart', function (e) {
                if (!window.dynmap || !window.dynmap.map) return;
                isZooming = true;
                zoomStartY = e.touches[0].clientY;
                zoomStartLevel = window.dynmap.map.getZoom();
                e.preventDefault();
            }, { passive: false });

            leftZoomArea.addEventListener('touchmove', function (e) {
                if (!isZooming || !window.dynmap || !window.dynmap.map) return;
                var deltaY = zoomStartY - e.touches[0].clientY;
                var zoomDelta = deltaY / 50; // 50ピクセルで1ズームレベル
                var newZoom = zoomStartLevel + zoomDelta;

                // ズーム範囲を制限
                var minZoom = window.dynmap.map.getMinZoom();
                var maxZoom = window.dynmap.map.getMaxZoom();
                newZoom = Math.max(minZoom, Math.min(maxZoom, newZoom));

                window.dynmap.map.setZoom(newZoom);
                e.preventDefault();
            }, { passive: false });

            leftZoomArea.addEventListener('touchend', function () {
                isZooming = false;
            });
        }

        // 検索イベント - keyupとinput両方で対応（スマホの確定問題を修正）
        var searchInput = document.getElementById('search-input');
        var searchOptions = document.getElementById('search-options');
        var includeProtectionCheckbox = document.getElementById('include-protection');
        var closeSearchBtn = document.getElementById('close-search');
        var isComposing = false;  // IME変換中かどうかのフラグ

        // IME変換中の入力にも対応
        searchInput.addEventListener('compositionstart', function () {
            isComposing = true;
        });
        searchInput.addEventListener('compositionupdate', function (e) {
            // 変換中のひらがなでも検索を実行
            var fakeEvent = { target: { value: e.data || e.target.value } };
            performHybridSearch(fakeEvent);
        });
        searchInput.addEventListener('compositionend', function (e) {
            isComposing = false;
            performHybridSearch(e);
        });

        searchInput.addEventListener('input', function (e) {
            // ✕ボタンの表示制御（カテゴリを選んでいるときも✕を出す）
            if (e.target.value.length > 0) {
                closeSearchBtn.classList.add('visible');
                searchOptions.style.display = 'block';
            } else {
                if (!activeCategory) closeSearchBtn.classList.remove('visible');
                searchOptions.style.display = 'none';
            }

            // IME変換中でなければ検索実行
            if (!isComposing) {
                performHybridSearch(e);
            }
        });
        searchInput.addEventListener('keyup', function (e) {
            // Enterキーでキーボードを閉じる
            if (e.key === 'Enter' || e.keyCode === 13) {
                searchInput.blur();
            }
        });
        searchInput.addEventListener('focus', function () {
            if (this.value.length > 0) {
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

        document.getElementById('close-search').addEventListener('click', function () {
            var searchInput = document.getElementById('search-input');
            searchInput.value = '';
            setActiveCategory(null);
            document.getElementById('search-results').classList.remove('active');
            searchOptions.style.display = 'none';
            this.classList.remove('visible');  // ✕ボタンを非表示
            closeDetailPanel();
        });

        renderCategoryChips();
        $(window.dynmap).bind('markersupdated', function () {
            renderCategoryChips();
        });
        document.getElementById('detail-close').addEventListener('click', closeDetailPanel);
        document.getElementById('detail-goto').addEventListener('click', function () {
            if (selectedMarker) {
                navigateToMarker(selectedMarker);
            }
        });

        // スマホでヘッダータップで折りたたみトグル
        var detailHeader = document.querySelector('#detail-panel .detail-header');
        if (detailHeader) {
            detailHeader.addEventListener('click', function () {
                if (window.innerWidth <= 768) {
                    var panel = document.getElementById('detail-panel');
                    if (panel.classList.contains('collapsed')) {
                        panel.classList.remove('collapsed');
                    } else {
                        panel.classList.add('collapsed');
                    }
                }
            });
        }
    }

    // ■ 左下のマップ切り替えサムネイル
    // 切り替え先（平面⇔俯瞰）の地図を、今見ている場所で小さく表示する。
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

    // layer の地図で、今の地図の中心のあたりを size×size（CSS px）に収めるタイルの一覧を作る
    function thumbnailTiles(layer, size) {
        var d = window.dynmap;
        var o = layer.options;
        // 中心のワールド座標を、切り替え先の地図の座標に直す（selectMap と同じく y=64 で計算）
        var loc = d.getProjection().fromLatLngToLocation(d.map.getCenter(), 64);
        var latlng = layer.getProjection().fromLocationToLatLng(loc);

        var minZoom = o.minZoom || 0;
        var maxNative = typeof o.maxNativeZoom === 'number' ? o.maxNativeZoom : o.maxZoom;
        // 見せたいズーム（小数）と、実際に読むタイルのズーム（整数。細かい方を縮小して使う）
        var zoom = Math.max(minZoom, Math.min(o.maxZoom, d.map.getZoom() - THUMB_ZOOM_OUT));
        var tileZoom = Math.max(minZoom, Math.min(maxNative, Math.ceil(zoom)));
        var scale = Math.pow(2, zoom - tileZoom);
        var tileSize = typeof o.tileSize === 'number' ? o.tileSize : (o.tileSize && o.tileSize.x) || 256;

        // Leaflet の _getZoomForUrl() と同じ計算
        var urlZoom = (o.zoomReverse ? o.maxZoom - tileZoom : tileZoom) + (o.zoomOffset || 0);
        var proxy = Object.create(layer);
        proxy._getZoomForUrl = function () { return urlZoom; };

        var center = d.map.options.crs.latLngToPoint(latlng, tileZoom);
        var half = size / 2 / scale;
        var x0 = Math.floor((center.x - half) / tileSize), x1 = Math.floor((center.x + half) / tileSize);
        var y0 = Math.floor((center.y - half) / tileSize), y1 = Math.floor((center.y + half) / tileSize);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > THUMB_MAX_TILES) return [];

        var tiles = [];
        for (var y = y0; y <= y1; y++) {
            for (var x = x0; x <= x1; x++) {
                var name = proxy.getTileName({ x: x, y: y, z: tileZoom });
                // 端を整数にそろえて、タイルのすき間（細い線）が出ないようにする
                var left = Math.round((x * tileSize - center.x) * scale + size / 2);
                var top = Math.round((y * tileSize - center.y) * scale + size / 2);
                var right = Math.round(((x + 1) * tileSize - center.x) * scale + size / 2);
                var bottom = Math.round(((y + 1) * tileSize - center.y) * scale + size / 2);
                tiles.push({
                    url: layer.getTileUrlFromName ? layer.getTileUrlFromName(name) : d.getTileUrl(name),
                    left: left, top: top, width: right - left, height: bottom - top
                });
            }
        }
        return tiles;
    }

    // タイルを並べる。古い絵は、新しい絵が読み込み終わってから消す（切り替え時にちらつかないように）
    var thumbGeneration = 0;
    function renderThumbnailTiles(box, tiles) {
        var gen = ++thumbGeneration;
        var existing = {};
        var imgs = box.querySelectorAll('img');
        for (var i = 0; i < imgs.length; i++) {
            existing[imgs[i].getAttribute('data-url')] = imgs[i];
        }

        var pending = 0;
        function sweep() {
            if (gen !== thumbGeneration) return; // もっと新しい描画が始まっている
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

    function setupMapToggleThumbnail() {
        var d = window.dynmap;
        var control = document.getElementById('unified-control');
        var button = document.getElementById('map-toggle');
        var box = button.querySelector('.map-toggle-tiles');
        var label = button.querySelector('.map-toggle-label');
        var timer = null;
        var LABEL_ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3L2 8l10 5 10-5-10-5z"/><path d="M2 13l10 5 10-5"/></svg>';

        function update() {
            timer = null;
            if (!d || !d.map || !d.maptype) return;
            var target = findToggleTarget();
            // 切り替え先がないワールド（shizai など）では、今の地図を暗く出して「俯瞰なし」と書く。
            // 押すと一覧が開くので、そこから別のワールドを選べる
            var shown = target || d.maptype;
            var missing = isFlatMap(d.maptype) ? '俯瞰' : '平面';
            control.classList.toggle('no-alt', !target);
            label.innerHTML = target ? LABEL_ICON + '<span>' + escapeHtml(mapKindLabel(target)) + '</span>'
                : '<span>' + escapeHtml(missing + 'なし') + '</span>';
            var title = target ? mapKindLabel(target) + 'マップに切り替え'
                : 'このワールドには' + missing + 'マップがありません（押すとマップの一覧を開きます）';
            button.title = title;
            button.setAttribute('aria-label', title);
            box.style.backgroundColor = shown.options.background || '';

            var size = box.clientWidth;
            if (!size) return;
            var tiles = [];
            try {
                tiles = thumbnailTiles(shown, size);
            } catch (err) {
                // タイル名が作れない種類の地図など。絵なし（背景色だけ）で続ける
                console.warn('サムネイルのタイルを作れませんでした', err);
            }
            renderThumbnailTiles(box, tiles);
        }

        function schedule() {
            if (timer) clearTimeout(timer);
            timer = setTimeout(update, 150);
        }

        d.map.on('moveend zoomend', schedule);
        $(d).bind('mapchanged', schedule);
        window.addEventListener('resize', schedule);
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

    function categoryIconHtml(cat, size) {
        return window.createMarkerSVGIcon ? '<img src="' + window.createMarkerSVGIcon(cat.icon, size) + '" alt="">' : '';
    }

    function renderCategoryChips() {
        var box = document.getElementById('category-chips');
        if (!box) return;
        var html = '';
        for (var i = 0; i < CATEGORIES.length; i++) {
            var cat = CATEGORIES[i];
            if (countCategoryItems(cat) === 0) continue;
            html += '<button type="button" class="category-chip' + (activeCategory === cat.key ? ' active' : '') +
                '" data-category="' + cat.key + '" aria-pressed="' + (activeCategory === cat.key) + '">' +
                categoryIconHtml(cat, 16) + '<span>' + escapeHtml(cat.label) + '</span></button>';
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

        // dynmapmarkersetsから直接データ検索
        if (window.dynmapmarkersets) {
            for (var setKey in window.dynmapmarkersets) {
                // カテゴリを選んでいるときは、そのカテゴリのセットだけ
                if (category && category.sets.indexOf(setKey) < 0) continue;
                var set = window.dynmapmarkersets[setKey];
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

        function checkAndAdd(obj, type, setName, id, setKey) {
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
                var hay = [normalizeForSearch(label), normalizeForSearch(cleanDesc), normalizeForSearch(setName)];
                matched = terms.every(function (t) {
                    return hay[0].indexOf(t) >= 0 || hay[1].indexOf(t) >= 0 || hay[2].indexOf(t) >= 0;
                });
            }

            if (matched) {
                var uniqueKey = type + "_" + label + "_" + (obj.x || 0);
                if (seenIDs[uniqueKey]) return;
                seenIDs[uniqueKey] = true;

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

        // 地図の中心からの距離（一覧に表示・カテゴリ一覧の並び順に使う）
        var center = mapCenterLocation();
        hits.forEach(function (item) {
            var p = objectPoint(item.obj, item.type);
            if (center && p) {
                var dx = center.x - p.x, dz = center.z - p.z;
                item.distance = Math.sqrt(dx * dx + dz * dz);
            }
        });

        if (category && val.length < 1) {
            // カテゴリだけで探したときは、地図の中心から近い順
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

                // アイコン表示の準備
                var iconHtml = '';
                if (item.type === 'marker') {
                    // マーカーの場合はSVGアイコンを使用
                    var setId = item.setId || 'default';
                    var iconSize = (setId === 'ads') ? 36 : 20; // adsは大きめに
                    if (window.createMarkerSVGIcon) {
                        var iconUrl = window.createMarkerSVGIcon(setId, 20);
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

                var distanceText = '';
                if (item.distance !== undefined) {
                    distanceText = '<div class="r-distance">' +
                        '<svg width="12" height="12" viewBox="0 0 24 24" fill="#70757a" style="vertical-align: middle; margin-right: 4px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>' +
                        '地図の中心から約 ' + formatNumber(item.distance) + ' ブロック</div>';
                }

                var displayDesc = '';
                var isAd = item.setKey === 'ads' || item.setId === 'ads';

                // rawDesc（HTMLタグ付き）を使用してPR文を抽出
                if (isAd && window.parseAdDescription && item.rawDesc) {
                    var adInfo = window.parseAdDescription(item.rawDesc);
                    if (adInfo && adInfo.shopPr) {
                        displayDesc = adInfo.shopPr;
                    }
                }

                div.innerHTML = `
                    <div class="r-icon">${iconHtml}</div>
                    <div class="r-info">
                        <div class="r-title">${labelHtml(item.label)}<span class="r-setname">${labelHtml(item.setName)}</span></div>
                        <div class="r-desc">${escapeHtml(displayDesc)}</div>
                        ${distanceText}
                    </div>
                `;

                div.onclick = function () {
                    showDetailPanel(item);
                    navigateToMarker(item);
                };
                fragment.appendChild(div);
            });
            resultsBox.appendChild(fragment);
        } else {
            resultsBox.innerHTML = '<div style="padding: 20px; text-align: center; color: #70757a;">' +
                '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="opacity: 0.5; margin-bottom: 8px;"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>' +
                '<div>該当する結果が見つかりませんでした</div></div>';
            resultsBox.classList.add('active');
        }
    }

    // ■ 3. 詳細パネル表示
    function showDetailPanel(item) {
        // citiesとazaエリアの詳細は表示しない
        if (item.setId === 'cities' || item.setKey === 'cities' || item.setId === 'aza' || item.setKey === 'aza') {
            return;
        }

        selectedMarker = item;
        var panel = document.getElementById('detail-panel');
        if (!panel) {
            return;
        }
        var target = item.obj;

        var iconHtml = '';
        if (item.type === 'marker') {
            var setId = item.setId || 'default';
            var iconSize = (setId === 'ads') ? 36 : 20; // adsは大きめに
            if (window.createMarkerSVGIcon) {
                // setIdを使ってアイコンを生成
                var iconUrl = window.createMarkerSVGIcon(setId, (setId === 'ads') ? 28 : 20);
                iconHtml = '<img src="' + iconUrl + '" style="width: ' + iconSize + 'px; height: ' + iconSize + 'px; vertical-align: middle; margin-right: 8px;">';
            } else {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="#E74C3C" style="vertical-align: middle; margin-right: 8px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>';
            }
        } else {
            if (item.type === 'area') {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2" style="vertical-align: middle; margin-right: 8px;"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>';
            } else if (item.type === 'line') {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2" style="vertical-align: middle; margin-right: 8px;"><path d="M3 12h18M12 3l9 9-9 9"/></svg>';
            } else if (item.type === 'circle') {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5b8064" stroke-width="2" style="vertical-align: middle; margin-right: 8px;"><circle cx="12" cy="12" r="9"/></svg>';
            } else {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="#5b8064" style="vertical-align: middle; margin-right: 8px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>';
            }
        }

        panel.querySelector('.detail-title').innerHTML = iconHtml + labelHtml(item.label);
        panel.querySelector('.detail-subtitle').textContent =
            htmlToText(item.setName) + ' - ' + getTypeLabel(item.type);

        var content = '';

        // 広告または商用施設の場合は専用の表示形式を使用
        var isShop = item.setId === 'ads' || item.setKey === 'ads' || item.setId === 'commercial' || item.setKey === 'commercial';
        if (isShop && target.desc && window.parseAdDescription) {
            var adInfo = window.parseAdDescription(target.desc);
            if (adInfo) {
                // PR文を最初に目立つように表示
                if (adInfo.shopPr) {
                    content += '<div class="pr-section">' +
                        '<div class="detail-section-content ad-pr-content">' +
                        '<svg width="16" height="16" viewBox="0 0 24 24" fill="#FF9800" style="vertical-align: middle; margin-right: 6px;"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>' +
                        escapeHtml(adInfo.shopPr) +
                        '</div></div>';
                }

                // 店舗名
                if (adInfo.shopName) {
                    content += '<div class="detail-section">' +
                        '<div class="detail-section-title">店舗名</div>' +
                        '<div class="detail-section-content"><strong>' + escapeHtml(adInfo.shopName) + '</strong></div>' +
                        '</div>';
                }

                // 店舗の説明
                if (adInfo.shopDescription) {
                    content += '<div class="detail-section">' +
                        '<div class="detail-section-title">店舗説明</div>' +
                        '<div class="detail-section-content">' + escapeHtml(adInfo.shopDescription) + '</div>' +
                        '</div>';
                }

                // オーナー名
                if (adInfo.shopOwner) {
                    content += '<div class="detail-section">' +
                        '<div class="detail-section-title">オーナー</div>' +
                        '<div class="detail-section-content">' +
                        '<svg width="14" height="14" viewBox="0 0 24 24" fill="#5b8064" style="vertical-align: middle; margin-right: 4px;"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>' +
                        escapeHtml(adInfo.shopOwner) +
                        '</div></div>';
                }
            } else {
                // パースできなかった場合は通常の説明表示
                content += '<div class="detail-section">' +
                    '<div class="detail-section-title">説明</div>' +
                    '<div class="detail-section-content">' + target.desc + '</div>' +
                    '</div>';
            }
        } else if (target.desc && target.desc.trim()) {
            // 通常のマーカーの説明
            content += '<div class="detail-section">' +
                '<div class="detail-section-title">説明</div>' +
                '<div class="detail-section-content">' + target.desc + '</div>' +
                '</div>';
        }

        // 座標情報（エリアは中心の座標で、住所と最寄り駅もそこから出す）
        var point = objectPoint(target, item.type);
        if (point) {
            var x = point.x, y = point.y, z = point.z;

            content += '<div class="detail-section">' +
                '<div class="detail-section-title">' + (item.type === 'area' ? '中心の座標' : '座標') + '</div>' +
                '<div class="detail-section-content">' +
                '<span style="margin-right: 12px;">X: ' + Math.round(x) + '</span>' +
                '<span style="margin-right: 12px;">Y: ' + Math.round(y) + '</span>' +
                '<span>Z: ' + Math.round(z) + '</span>' +
                '<button class="copy-btn" onclick="window.copyTextToClipboard(\'' + Math.round(x) + ' ' + Math.round(y) + ' ' + Math.round(z) + '\')">座標コピー</button>' +
                '</div></div>';

            // 住所欄を追加（市町村エリアに所属しているかチェック）
            var cityArea = findCityArea(x, z);
            if (cityArea) {
                content += '<div class="detail-section">' +
                    '<div class="detail-section-title">住所</div>' +
                    '<div class="detail-section-content">' +
                    '<strong>' + labelHtml(cityArea.label) + '</strong>' +
                    '</div></div>';
            }

            // 駅以外の場合は最寄り駅を表示
            var isStation = (item.setKey === 'station' || item.setKey === 'seiti' ||
                (item.setName && item.setName.includes('駅')));

            if (!isStation) {
                var nearestStation = findNearestStation(x, z);
                if (nearestStation) {
                    content += '<div class="detail-section">' +
                        '<div class="detail-section-title">最寄り駅</div>' +
                        '<div class="detail-section-content">' +
                        '<svg width="14" height="14" viewBox="0 0 16 16" style="vertical-align: middle; margin-right: 4px;">' +
                        '<rect x="1" y="1" width="14" height="14" rx="3" fill="#000000"/>' +
                        '<rect x="3" y="4" width="4" height="3" fill="#FFFFFF"/>' +
                        '<rect x="9" y="4" width="4" height="3" fill="#FFFFFF"/>' +
                        '<circle cx="5" cy="10" r="1.5" fill="#FFFFFF"/>' +
                        '<circle cx="11" cy="10" r="1.5" fill="#FFFFFF"/>' +
                        '</svg>' +
                        '<strong>' + labelHtml(nearestStation.label) + '</strong><br>' +
                        '<span style="margin-top: 4px; display: inline-block;">約 ' + formatNumber(nearestStation.distance) + ' ブロック</span>' +
                        '<div class="travel-time">' + travelTimeText(nearestStation.distance) + '（直線距離）</div>' +
                        '</div></div>';
                }
            }
        }

        // エリア：面積と大きさ
        if (item.type === 'area' && target.x && target.x.length >= 3) {
            var minX = Math.min.apply(null, target.x), maxX = Math.max.apply(null, target.x);
            var minZ = Math.min.apply(null, target.z), maxZ = Math.max.apply(null, target.z);
            // 頂点で囲まれた面積（＝おおよその床面積のブロック数）
            var area = polygonArea(target.x, target.z);
            var heightText = '';
            if (typeof target.ybottom === 'number' && typeof target.ytop === 'number' && target.ytop !== target.ybottom) {
                heightText = '<br>高さ: Y ' + Math.round(Math.min(target.ybottom, target.ytop)) + ' 〜 ' + Math.round(Math.max(target.ybottom, target.ytop));
            }
            content += '<div class="detail-section">' +
                '<div class="detail-section-title">広さ</div>' +
                '<div class="detail-section-content">' +
                '<strong>約 ' + formatNumber(area) + ' ブロック</strong>' +
                '<br>東西 ' + formatNumber(maxX - minX) + ' × 南北 ' + formatNumber(maxZ - minZ) + ' ブロック' +
                heightText +
                '</div></div>';
        }

        // ライン：長さ
        if (item.type === 'line' && target.x && target.x.length >= 2) {
            var len = polylineLength(target.x, target.z);
            content += '<div class="detail-section">' +
                '<div class="detail-section-title">長さ</div>' +
                '<div class="detail-section-content">' +
                '<strong>約 ' + formatNumber(len) + ' ブロック</strong>' +
                '<div class="travel-time">' + travelTimeText(len) + '</div>' +
                '</div></div>';
        }

        // サークル：半径
        if (item.type === 'circle' && typeof target.xr === 'number') {
            var zr = typeof target.zr === 'number' ? target.zr : target.xr;
            var sizeText = (Math.round(target.xr) === Math.round(zr))
                ? '半径 約 ' + formatNumber(target.xr) + ' ブロック'
                : '東西 ' + formatNumber(target.xr * 2) + ' × 南北 ' + formatNumber(zr * 2) + ' ブロック';
            content += '<div class="detail-section">' +
                '<div class="detail-section-title">大きさ</div>' +
                '<div class="detail-section-content">' +
                '<strong>' + sizeText + '</strong>' +
                '<br>面積 約 ' + formatNumber(Math.PI * target.xr * zr) + ' ブロック' +
                '</div></div>';
        }

        // URLコピーボタン（その場所の詳細パネルまで開くリンク）
        if (point) {
            content += '<div class="url-copy-section">' +
                '<button class="url-copy-btn" id="detail-url-copy">' +
                '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>' +
                'この場所のリンクをコピー</button></div>';
        }

        panel.querySelector('.detail-content').innerHTML = content;

        var urlCopyBtn = document.getElementById('detail-url-copy');
        if (urlCopyBtn) {
            urlCopyBtn.onclick = function () {
                var url = generatePlaceUrl(item);
                if (url) window.copyTextToClipboard(url);
            };
        }

        // 角丸制御：.detail-sectionの最初と最後だけに角丸クラスを付与
        var sections = panel.querySelectorAll('.detail-section');
        if (sections.length > 0) {
            sections[0].classList.add('first-section');
            sections[sections.length - 1].classList.add('last-section');
        }

        panel.classList.add('active');

        // スマホでは最初は折りたたみ状態で表示
        if (window.innerWidth <= 768) {
            panel.classList.add('collapsed');
        } else {
            panel.classList.remove('collapsed');
        }

        // Bodyにクラスを追加してCSSで制御しやすくする
        document.body.classList.add('detail-active');

        // 検索結果を非表示
        document.getElementById('search-results').classList.remove('active');

        // 検索オプション（領域保護チェックボックス）を非表示
        var searchOptions = document.getElementById('search-options');
        if (searchOptions) {
            searchOptions.style.display = 'none';
        }

        // 赤いピンマーカーを表示
        addHighlightMarker(item);
    }

    // 選択中のマーカーに赤いピンを表示
    function addHighlightMarker(item) {
        removeHighlightMarker();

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
            // 赤いピンのSVGアイコンを作成（背景なし、より目立つデザイン）
            var redPinSvg = 'data:image/svg+xml;base64,' + btoa(
                '<svg width="40" height="40" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">' +
                '<path d="M12 2 C8.5 2 6 4.5 6 8 C6 12.5 12 20 12 20 S18 12.5 18 8 C18 4.5 15.5 2 12 2 Z" ' +
                'fill="#FF0000" stroke="#FFFFFF" stroke-width="1.5"/>' +
                '<circle cx="12" cy="8" r="3" fill="#FFFFFF"/>' +
                '</svg>'
            );

            var icon = L.icon({
                iconUrl: redPinSvg,
                iconSize: [40, 40],
                iconAnchor: [20, 40]
            });

            highlightMarker = L.marker([lat, lng], {
                icon: icon,
                zIndexOffset: 10000  // 常に最前面に表示
            }).addTo(d.map);

            // マップのズームやパン時も最前面を維持
            if (highlightMarker._icon) {
                highlightMarker._icon.style.zIndex = 10000;
            }
        }
    }

    function removeHighlightMarker() {
        if (highlightMarker) {
            var d = window.dynmap;
            if (d && d.map) {
                d.map.removeLayer(highlightMarker);
            }
            highlightMarker = null;
        }
    }

    // グローバル関数として公開（markers.jsから呼び出せるように）
    window.showMarkerDetailInSidebar = showDetailPanel;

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
        var set = window.dynmapmarkersets && window.dynmapmarkersets[setKey];
        var obj = set && coll && set[coll] ? set[coll][id] : null;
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

        panel.classList.remove('active');
        document.body.classList.remove('detail-active');
        selectedMarker = null;

        // 赤いピンを削除
        removeHighlightMarker();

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

        // 移動先：マーカーはその位置、エリアは中心、ラインは始点
        var point = objectPoint(target, item.type);
        if (point) {
            var x = point.x, y = point.y, z = point.z;

            // Dynmapのworld情報を含めたlocationオブジェクトを作成
            var location = {
                world: d.world ? d.world.name : null,
                x: x,
                y: y,
                z: z
            };

            // panToLocationまたはマップのsetViewを使用
            if (d.panToLocation && location.world) {
                d.panToLocation(location);
                // 移動後に拡大
                setTimeout(function () {
                    if (d.map && d.map.getZoom) {
                        var currentZoom = d.map.getZoom();
                        var targetZoom = Math.max(currentZoom, 3); // 最低でもズームレベル3
                        if (currentZoom < targetZoom) {
                            d.map.setZoom(targetZoom);
                        }
                    }
                }, 500);
            } else {
                // worldが取得できない場合は座標から直接移動
                var proj = d.getProjection();
                if (proj) {
                    var latlng = proj.fromLocationToLatLng(location);
                    if (d.map) {
                        if (d.map.setView) {
                            // setViewで移動とズームを同時に実行
                            var targetZoom = Math.max(d.map.getZoom ? d.map.getZoom() : 1, 3);
                            d.map.setView(latlng, targetZoom);
                        } else if (d.map.panTo) {
                            d.map.panTo(latlng);
                            setTimeout(function () {
                                if (d.map.setZoom) {
                                    var currentZoom = d.map.getZoom();
                                    var targetZoom = Math.max(currentZoom, 3);
                                    if (currentZoom < targetZoom) {
                                        d.map.setZoom(targetZoom);
                                    }
                                }
                            }, 500);
                        }
                    }
                }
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
                closeUnifiedPanel();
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
            showDetailPanel({
                obj: obj,
                type: type,
                label: obj.label || '名称なし',
                desc: (obj.desc || '').replace(/<[^>]*>?/gm, ''),
                setName: set.label || set.id,
                setId: set.id,
                setKey: set.id
            });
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

    // トースト通知を表示
    window.showToast = function (message, isError) {
        var toast = document.createElement('div');
        toast.className = 'toast-notification';
        var icon = isError ?
            '<svg width="18" height="18" viewBox="0 0 24 24" fill="#F44336"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>' :
            '<svg width="18" height="18" viewBox="0 0 24 24" fill="#4CAF50"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>';

        toast.innerHTML = icon + '<span>' + escapeHtml(message) + '</span>';
        if (isError) toast.style.color = '#ffcdd2';

        document.body.appendChild(toast);

        // CSSアニメーション用
        setTimeout(function () { toast.classList.add('show'); }, 10);

        setTimeout(function () {
            toast.classList.remove('show');
            setTimeout(function () {
                if (toast.parentNode) toast.parentNode.removeChild(toast);
            }, 300);
        }, 3000);
    };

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
