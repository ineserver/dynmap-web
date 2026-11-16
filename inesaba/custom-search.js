// Dynmap Custom Search Addon v4 (Google Maps Style with Detail Panel)
// js/inesaba.js から読み込まれる。
(function () {
    var selectedMarker = null;
    var highlightMarker = null; // 選択中マーカーの赤いピン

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

        // 統合コントロール（マップタイプ + レイヤー）を追加
        var unifiedControl = document.createElement('div');
        unifiedControl.id = 'unified-control';
        unifiedControl.innerHTML = `
            <button id="unified-control-btn">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 2L3 7L12 12L21 7L12 2Z" fill="white" fill-opacity="0.8"/>
                    <path d="M3 17L12 22L21 17M3 12L12 17L21 12" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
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

            panel.innerHTML = html;

            // マップタイプクリックイベント
            panel.querySelectorAll('.control-item[data-map]').forEach(function (item) {
                item.onclick = function () {
                    var worldName = this.getAttribute('data-world');
                    var mapName = this.getAttribute('data-map');
                    var world = d.worlds[worldName];
                    if (world && world.maps[mapName]) {
                        d.selectMapAndPan(world.maps[mapName], null);
                        document.getElementById('unified-control-panel').classList.remove('active');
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

        // ボタンクリックでパネル表示/非表示
        document.getElementById('unified-control-btn').onclick = function (e) {
            e.stopPropagation();
            var panel = document.getElementById('unified-control-panel');
            if (!panel.classList.contains('active')) {
                updateUnifiedControlPanel();
            }
            panel.classList.toggle('active');
        };

        // パネル外クリックで閉じる
        document.addEventListener('click', function (e) {
            var control = document.getElementById('unified-control');
            if (control && !control.contains(e.target)) {
                document.getElementById('unified-control-panel').classList.remove('active');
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
            // ✕ボタンの表示制御
            if (e.target.value.length > 0) {
                closeSearchBtn.classList.add('visible');
                searchOptions.style.display = 'block';
            } else {
                closeSearchBtn.classList.remove('visible');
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
            document.getElementById('search-results').classList.remove('active');
            searchOptions.style.display = 'none';
            this.classList.remove('visible');  // ✕ボタンを非表示
            closeDetailPanel();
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

    // ■ 2. 強力な検索ロジック (dynmapmarkersetsから直接データ取得)
    function performHybridSearch(e) {
        var val = e.target.value.toLowerCase();
        var resultsBox = document.getElementById('search-results');
        resultsBox.innerHTML = '';

        if (val.length < 1) { resultsBox.classList.remove('active'); return; }

        var hits = [];
        var seenIDs = {};

        // dynmapmarkersetsから直接データ検索
        if (window.dynmapmarkersets) {
            for (var setKey in window.dynmapmarkersets) {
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

            if (label.toLowerCase().includes(val) || cleanDesc.toLowerCase().includes(val)) {
                var uniqueKey = type + "_" + label + "_" + (obj.x || 0);
                if (seenIDs[uniqueKey]) return;
                seenIDs[uniqueKey] = true;

                hits.push({
                    obj: obj,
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
                if (window.dynmap && window.dynmap.getPosition && item.obj.x !== undefined) {
                    var currentPos = window.dynmap.getPosition();
                    if (currentPos) {
                        var dx = currentPos.x - (item.obj.x.length ? item.obj.x[0] : item.obj.x);
                        var dz = currentPos.z - (item.obj.z.length ? item.obj.z[0] : item.obj.z);
                        var distance = Math.sqrt(dx * dx + dz * dz);
                        distanceText = '<div class="r-distance">' +
                            '<svg width="12" height="12" viewBox="0 0 24 24" fill="#70757a" style="vertical-align: middle; margin-right: 4px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>' +
                            ' 約 ' + Math.round(distance) + ' ブロック</div>';
                    }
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

        // 座標情報
        if (target.x !== undefined) {
            var x, y, z;
            if (target.x.length) {
                x = target.x[0];
                z = target.z[0];
                y = target.y ? target.y[0] : (target.ytop || target.ybottom || 64);
            } else {
                x = target.x;
                y = target.y || 64;
                z = target.z;
            }

            content += '<div class="detail-section">' +
                '<div class="detail-section-title">座標</div>' +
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
                    var distance = Math.round(nearestStation.distance);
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
                        '<span style="margin-top: 4px; display: inline-block;">約 ' + distance + ' ブロック</span>' +
                        '</div></div>';
                }
            }
        }

        // エリア固有情報
        if (item.type === 'area' && target.x && target.x.length) {
            content += '<div class="detail-section">' +
                '<div class="detail-section-title">エリア情報</div>' +
                '<div class="detail-section-content">' +
                '頂点数: ' + target.x.length + '<br>' +
                (target.ytop ? 'Y上限: ' + target.ytop + '<br>' : '') +
                (target.ybottom ? 'Y下限: ' + target.ybottom : '') +
                '</div></div>';
        }

        // ライン固有情報
        if (item.type === 'line' && target.x && target.x.length) {
            content += '<div class="detail-section">' +
                '<div class="detail-section-title">ライン情報</div>' +
                '<div class="detail-section-content">' +
                '地点数: ' + target.x.length +
                '</div></div>';
        }

        // URLコピーボタンを追加（座標がある場合のみ）
        if (typeof x !== 'undefined' && typeof y !== 'undefined' && typeof z !== 'undefined') {
            content += '<div class="url-copy-section">' +
                '<button class="url-copy-btn" onclick="window.copyTextToClipboard(window.generateMapUrl(' + x + ',' + y + ',' + z + '))">' +
                '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>' +
                'マップのURLをコピー</button></div>';
        }

        panel.querySelector('.detail-content').innerHTML = content;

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

        // 座標を取得
        if (target.x !== undefined && target.y !== undefined && target.z !== undefined) {
            var proj = d.getProjection();
            var p = proj.fromLocationToLatLng({ x: target.x, y: target.y, z: target.z });
            lat = p.lat;
            lng = p.lng;
        } else if (target.ytop !== undefined && target.x && target.z) {
            var proj = d.getProjection();
            var centerX = (target.x[0] + target.x[1]) / 2;
            var centerZ = (target.z[0] + target.z[1]) / 2;
            var p = proj.fromLocationToLatLng({ x: centerX, y: target.ytop, z: centerZ });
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
        }
    }

    function navigateToMarker(item) {
        var d = window.dynmap;
        if (!d) return;

        var target = item.obj;

        if (target.x !== undefined) {
            var x, y, z;

            // 市町村・字エリアの場合は中心座標を計算
            if (item.type === 'area' && (item.setKey === 'cities' || item.setKey === 'aza')) {
                var center = calculateAreaCenter(target);
                if (center) {
                    x = center.x;
                    y = center.y;
                    z = center.z;
                } else {
                    // フォールバック: 最初の頂点
                    x = target.x[0];
                    z = target.z[0];
                    y = target.ytop || target.ybottom || 64;
                }
            } else if (target.x.length) {
                // その他のエリアは最初の頂点
                x = target.x[0];
                z = target.z[0];
                y = target.y ? target.y[0] : (target.ytop || target.ybottom || 64);
            } else {
                x = target.x;
                y = target.y || 64;
                z = target.z;
            }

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
                setName: set.label || set.id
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
        var mapName = window.dynmap ? window.dynmap.map.name : (getUrlParameter('mapname') || 'flat');
        var zoom = 3; // ズームレベルを3に固定

        var url = location.protocol + '//' + location.host + location.pathname +
            '?worldname=' + worldName +
            '&mapname=' + mapName +
            '&zoom=' + zoom +
            '&x=' + Math.round(x) +
            '&y=' + Math.round(y) +
            '&z=' + Math.round(z);
        return url;
    };

})();
