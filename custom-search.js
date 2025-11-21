// Dynmap Custom Search Addon v4 (Google Maps Style with Detail Panel)
(function() {
    var selectedMarker = null;
    var highlightMarker = null; // 選択中マーカーの赤いピン

    // 最寄り駅を探す関数
    function findNearestStation(x, z) {
        if(!window.dynmapmarkersets) {
            return null;
        }
        
        var markersets = window.dynmapmarkersets;
        var nearestStation = null;
        var minDistance = Infinity;
        
        // 全てのマーカーセットをチェック
        for(var setKey in markersets) {
            var set = markersets[setKey];
            
            // 'station'または駅を含むセット名を探す
            if((setKey === 'station' || setKey.includes('station') || (set.label && set.label.includes('駅'))) && set.markers) {
                for(var mKey in set.markers) {
                    var marker = set.markers[mKey];
                    if(marker.x !== undefined && marker.z !== undefined) {
                        var dx = x - marker.x;
                        var dz = z - marker.z;
                        var distance = Math.sqrt(dx*dx + dz*dz);
                        
                        if(distance < minDistance) {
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

    // ■ 1. 画面を作る部分
    function injectUI() {
        var style = document.createElement('style');
        style.innerHTML = `
            /* Noto Sans JP フォント読み込み */
            @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;600&display=swap');
            
            /* Leafletのポップアップを完全に無効化 */
            .leaflet-popup {
                display: none !important;
            }
            .leaflet-popup-pane {
                display: none !important;
            }
            
            #custom-sidebar {
                position: absolute; top: 10px; left: 10px; width: 360px; max-height: 85vh;
                background: white; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.15);
                z-index: 9999; display: flex; flex-direction: column; font-family: 'Noto Sans JP', sans-serif;
                transition: all 0.3s ease;
            }
            
            /* スマホ対応 - 検索窓と検索結果は上のまま */
            @media (max-width: 768px) {
                #custom-sidebar {
                    left: 10px; right: 10px; width: auto; max-height: 70vh;
                }
            }
            
            .search-container { 
                padding: 12px 15px;
                display: flex; align-items: center; background: #f8f9fa; 
                border-radius: 12px 12px 0 0;
            }
            
            /* 検索結果がない時は検索窓の角丸を完全に */
            #custom-sidebar:has(#search-results:not(.active)) .search-container {
                border-radius: 12px;
            }
            
            #search-input { 
                flex: 1; border: none; font-size: 15px; outline: none; 
                background: transparent; color: #333; font-family: 'Noto Sans JP', sans-serif;
            }
            #search-input::placeholder { color: #999; font-family: 'Noto Sans JP', sans-serif; }
            
            /* 検索結果パネル - 検索窓の下に表示 */
            #search-results { 
                overflow-y: auto; background: #fff; display: none; max-height: 50vh;
                border-radius: 0 0 12px 12px;
            }
            #search-results.active { 
                display: block;
            }
            
            /* 検索窓の下部の境界線を検索結果がある時だけ表示 */
            #custom-sidebar:has(#search-results.active) .search-container {
                border-bottom: 1px solid #e0e0e0;
            }
            
            .result-item { 
                padding: 12px 15px; border-bottom: 1px solid #f0f0f0; 
                cursor: pointer; display: flex; align-items: center; 
                transition: background 0.2s;
            }
            .result-item:last-child {
                border-bottom: none;
                border-radius: 0 0 12px 12px;
            }
            .result-item:hover { background-color: #e8f4f8; }
            .r-icon { 
                width: 36px; height: 36px; display: flex; align-items: center; 
                justify-content: center; border-radius: 50%; background: #e3f2fd;
                margin-right: 12px; flex-shrink: 0;
            }
            .r-icon i { color: #1976d2; font-size: 16px; }
            .r-info { flex: 1; min-width: 0; }
            .r-title { 
                font-weight: 600; font-size: 14px; color: #202124; 
                margin-bottom: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            .r-desc { 
                font-size: 12px; color: #5f6368; margin-top: 2px; 
                display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; 
                overflow: hidden;
            }
            .r-setname { 
                font-size: 10px; color: #fff; background: #1976d2; 
                padding: 2px 6px; border-radius: 3px; margin-left: 6px; display: inline-block;
            }
            .r-distance { font-size: 11px; color: #70757a; margin-top: 2px; }
            #close-search { 
                padding: 5px 10px; color: #70757a; cursor: pointer; font-size: 14px; 
                transition: color 0.2s;
            }
            #close-search:hover { color: #202124; }
            
            /* 詳細パネル */
            #detail-panel {
                display: none; flex-direction: column; background: white; 
                max-height: 60vh;
                border-top: 1px solid #e0e0e0;
            }
            
            #detail-panel.active { display: flex; }
            
            /* スマホでは詳細パネルだけを下から表示 */
            @media (max-width: 768px) {
                #detail-panel {
                    position: fixed;
                    top: auto; bottom: 0; left: 0; right: 0;
                    width: auto; max-height: 70vh;
                    border-radius: 16px 16px 0 0;
                    box-shadow: 0 -4px 20px rgba(0,0,0,0.2);
                    border-top: none;
                    z-index: 10000;
                    transition: max-height 0.3s ease, transform 0.3s ease;
                }
                
                /* 折りたたみ状態 */
                #detail-panel.collapsed {
                    max-height: 80px;
                }
                
                #detail-panel.collapsed .detail-content,
                #detail-panel.collapsed .detail-actions {
                    display: none;
                }
                
                /* ヘッダーをタップ可能に */
                #detail-panel .detail-header {
                    cursor: pointer;
                    user-select: none;
                }
            }
            
            .detail-header {
                padding: 15px; border-bottom: 1px solid #e0e0e0; background: #fafafa;
            }
            
            @media (max-width: 768px) {
                .detail-header {
                    border-radius: 16px 16px 0 0;
                }
            }
            .detail-title { 
                font-size: 16px; font-weight: 600; color: #202124; 
                margin-bottom: 6px; display: flex; align-items: center;
            }
            .detail-title i { margin-right: 8px; color: #1976d2; }
            .detail-subtitle { font-size: 12px; color: #5f6368; }
            .detail-content {
                padding: 15px; overflow-y: auto; flex: 1;
            }
            .detail-section { margin-bottom: 16px; }
            .detail-section-title { 
                font-size: 12px; font-weight: 600; color: #70757a; 
                text-transform: uppercase; margin-bottom: 8px; letter-spacing: 0.5px;
            }
            .detail-section-content { 
                font-size: 14px; color: #202124; line-height: 1.6;
            }
            .detail-actions {
                padding: 12px 15px; border-top: 1px solid #e0e0e0; 
                display: flex; gap: 8px; background: #fafafa;
            }
            
            /* PC版では詳細パネルの最下部を角丸に */
            @media (min-width: 769px) {
                .detail-actions {
                    border-radius: 0 0 12px 12px;
                }
            }
            
            /* スマホでボタンを縦並びに */
            @media (max-width: 480px) {
                .detail-actions {
                    flex-direction: column;
                }
            }
            
            .detail-btn {
                flex: 1; padding: 8px; border: none; border-radius: 6px; 
                font-size: 13px; font-weight: 600; cursor: pointer; 
                transition: all 0.2s; text-align: center;
            }
            .detail-btn-primary {
                background: #1976d2; color: white;
            }
            .detail-btn-primary:hover { background: #1565c0; }
            .detail-btn-secondary {
                background: #e0e0e0; color: #202124;
            }
            .detail-btn-secondary:hover { background: #d0d0d0; }
            .coord-info {
                display: inline-block; background: #e8f4f8; padding: 4px 8px; 
                border-radius: 4px; font-family: monospace; font-size: 12px;
                margin-right: 8px; margin-top: 4px;
            }
            
            /* Dynmapのコントロールを右下にコンパクトにまとめる */
            .leaflet-top.leaflet-left,
            .leaflet-bottom.leaflet-left {
                left: auto !important;
                right: 20px !important;
            }
            
            .leaflet-top.leaflet-left {
                top: auto !important;
                bottom: 20px !important;
            }
            
            /* コントロールを縦に並べて右揃え、間隔を狭く */
            .leaflet-top.leaflet-left .leaflet-control,
            .leaflet-bottom.leaflet-left .leaflet-control {
                margin-bottom: 5px !important;
                margin-left: 0 !important;
                margin-right: 0 !important;
                clear: both !important;
                float: right !important;
                background: rgba(0, 0, 0, 0.6) !important;
                border: none !important;
            }
            
            /* 最後のコントロールのマージンを削除 */
            .leaflet-top.leaflet-left .leaflet-control:last-child,
            .leaflet-bottom.leaflet-left .leaflet-control:last-child {
                margin-bottom: 0 !important;
            }
            
            /* ズームボタンとその他のボタンの間隔を調整 */
            .leaflet-control-zoom {
                margin-bottom: 5px !important;
            }
            
            /* コントロールボタンのスタイル調整 - 小さいボタン */
            .leaflet-control-zoom a,
            .leaflet-control-layers-toggle {
                width: 34px !important;
                height: 34px !important;
                line-height: 34px !important;
                display: flex !important;
                align-items: center !important;
                justify-content: center !important;
                background: transparent !important;
                color: white !important;
                border: none !important;
                font-size: 18px !important;
            }
            
            .leaflet-control-zoom a:hover,
            .leaflet-control-layers-toggle:hover {
                background: rgba(255, 255, 255, 0.1) !important;
            }
            
            /* レイヤーコントロールの背景 */
            .leaflet-control-layers {
                background: rgba(0, 0, 0, 0.6) !important;
                color: white !important;
            }
            
            .leaflet-control-layers-expanded {
                background: rgba(0, 0, 0, 0.8) !important;
                color: white !important;
            }
            
            .leaflet-control-layers-base label,
            .leaflet-control-layers-overlays label {
                color: white !important;
            }
            
            /* レイヤートグルボタンにSVGアイコンを追加 */
            .leaflet-control-layers-toggle {
                background-image: none !important;
            }
            
            .leaflet-control-layers-toggle::before {
                content: '';
                display: block;
                width: 20px;
                height: 20px;
                background-image: url('data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAiIGhlaWdodD0iMjAiIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cGF0aCBkPSJNMTIgMkwzIDdMMTIgMTJMMjEgN0wxMiAyWiIgZmlsbD0id2hpdGUiIGZpbGwtb3BhY2l0eT0iMC44Ii8+PHBhdGggZD0iTTMgMTdMMTIgMjJMMjEgMTdNMyAxMkwxMiAxN0wyMSAxMiIgc3Ryb2tlPSJ3aGl0ZSIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48L3N2Zz4=') !important;
                background-size: contain;
                background-repeat: no-repeat;
                background-position: center;
            }
            
            /* Locationとリンク生成を非表示 */
            .leaflet-control-coordinates,
            .leaflet-control-link,
            .dynmap .leaflet-control-coordinates,
            .dynmap .leaflet-control-link,
            .leaflet-bottom .leaflet-control-coordinates,
            .leaflet-bottom .leaflet-control-link,
            div[style*="position: absolute"][style*="bottom"],
            .mapcontrols .coord-control,
            .coord-control,
            #coord-control,
            .link-control,
            #link-control {
                display: none !important;
                visibility: hidden !important;
                opacity: 0 !important;
                pointer-events: none !important;
            }
            
            /* 左下のコントロールコンテナも非表示 */
            .leaflet-bottom.leaflet-left,
            .leaflet-bottom.leaflet-right {
                display: none !important;
            }
            
            /* コントロールの順序を調整：下からズーム→レイヤー */
            .leaflet-control-zoom {
                order: 2 !important;
                flex-shrink: 0 !important;
            }
            
            .leaflet-control-layers {
                order: 1 !important;
                flex-shrink: 0 !important;
            }
            
            .leaflet-top.leaflet-left {
                display: flex !important;
                flex-direction: column !important;
                align-items: flex-end !important;
            }
            
            /* レイヤーが展開されても他のコントロールに影響させない */
            .leaflet-control-layers-expanded {
                width: auto !important;
                min-width: 200px !important;
            }
        `;
        document.head.appendChild(style);

        var sidebar = document.createElement('div');
        sidebar.id = 'custom-sidebar';
        sidebar.innerHTML = `
            <div class="search-container">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#70757a" stroke-width="2" style="margin-right:10px;">
                    <circle cx="11" cy="11" r="8"/>
                    <path d="m21 21-4.35-4.35"/>
                </svg>
                <input type="text" id="search-input" placeholder="マーカー、エリア、ラインを検索..." autocomplete="off">
                <div id="close-search" title="閉じる">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M18 6L6 18M6 6l12 12"/>
                    </svg>
                </div>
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
                        ここへ移動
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

        document.getElementById('search-input').addEventListener('keyup', performHybridSearch);
        document.getElementById('search-input').addEventListener('focus', function() {
            if(this.value.length > 0) {
                document.getElementById('search-results').classList.add('active');
            }
        });
        document.getElementById('close-search').addEventListener('click', function() {
            document.getElementById('search-input').value = '';
            document.getElementById('search-results').classList.remove('active');
            closeDetailPanel();
        });
        document.getElementById('detail-close').addEventListener('click', closeDetailPanel);
        document.getElementById('detail-goto').addEventListener('click', function() {
            if(selectedMarker) {
                navigateToMarker(selectedMarker);
            }
        });
        
        // スマホでヘッダータップで折りたたみトグル
        var detailHeader = document.querySelector('#detail-panel .detail-header');
        if(detailHeader) {
            detailHeader.addEventListener('click', function() {
                if(window.innerWidth <= 768) {
                    var panel = document.getElementById('detail-panel');
                    if(panel.classList.contains('collapsed')) {
                        panel.classList.remove('collapsed');
                    } else {
                        panel.classList.add('collapsed');
                    }
                }
            });
        }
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
        if(window.dynmapmarkersets) {
            for(var setKey in window.dynmapmarkersets) {
                var set = window.dynmapmarkersets[setKey];
                var setName = set.label || setKey;

                // マーカー
                if(set.markers) {
                    for(var mKey in set.markers) {
                        checkAndAdd(set.markers[mKey], 'marker', setName, mKey, setKey);
                    }
                }
                // エリア
                if(set.areas) {
                    for(var aKey in set.areas) {
                        checkAndAdd(set.areas[aKey], 'area', setName, aKey, setKey);
                    }
                }
                // ライン
                if(set.lines) {
                    for(var lKey in set.lines) {
                        checkAndAdd(set.lines[lKey], 'line', setName, lKey, setKey);
                    }
                }
                // サークル
                if(set.circles) {
                    for(var cKey in set.circles) {
                        checkAndAdd(set.circles[cKey], 'circle', setName, cKey, setKey);
                    }
                }
            }
        }

        function checkAndAdd(obj, type, setName, id, setKey) {
            var label = obj.label || "";
            var desc = obj.desc || "";
            var cleanDesc = desc.replace(/<[^>]*>?/gm, '');
            
            if (label.toLowerCase().includes(val) || cleanDesc.toLowerCase().includes(val)) {
                var uniqueKey = type + "_" + label + "_" + (obj.x || 0);
                if(seenIDs[uniqueKey]) return;
                seenIDs[uniqueKey] = true;

                hits.push({
                    obj: obj,
                    type: type,
                    label: label || "名称なし",
                    desc: cleanDesc,
                    setName: setName,
                    setKey: setKey,
                    setId: setKey,
                    icon: obj.icon
                });
            }
        }

        // 結果表示
        if (hits.length > 0) {
            resultsBox.classList.add('active');
            hits.forEach(function(item) {
                var div = document.createElement('div');
                div.className = 'result-item';
                
                // アイコン表示の準備
                var iconHtml = '';
                if(item.type === 'marker') {
                    // マーカーの場合はSVGアイコンを使用
                    var setId = item.setId || 'default';
                    if(window.createMarkerSVGIcon) {
                        var iconUrl = window.createMarkerSVGIcon(setId, 20);
                        iconHtml = '<img src="' + iconUrl + '" style="width: 20px; height: 20px;">';
                    } else {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="#E74C3C"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>';
                    }
                } else {
                    // エリア、ライン、サークルの場合もSVG
                    if(item.type === 'area') {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1976d2" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>';
                    } else if(item.type === 'line') {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1976d2" stroke-width="2"><path d="M3 12h18M12 3l9 9-9 9"/></svg>';
                    } else if(item.type === 'circle') {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1976d2" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>';
                    } else {
                        iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="#1976d2"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>';
                    }
                }
                
                var distanceText = '';
                if(window.dynmap && window.dynmap.getPosition && item.obj.x !== undefined) {
                    var currentPos = window.dynmap.getPosition();
                    if(currentPos) {
                        var dx = currentPos.x - (item.obj.x.length ? item.obj.x[0] : item.obj.x);
                        var dz = currentPos.z - (item.obj.z.length ? item.obj.z[0] : item.obj.z);
                        var distance = Math.sqrt(dx*dx + dz*dz);
                        distanceText = '<div class="r-distance">' +
                                      '<svg width="12" height="12" viewBox="0 0 24 24" fill="#70757a" style="vertical-align: middle; margin-right: 4px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>' +
                                      ' 約 ' + Math.round(distance) + ' ブロック</div>';
                    }
                }
                
                div.innerHTML = `
                    <div class="r-icon">${iconHtml}</div>
                    <div class="r-info">
                        <div class="r-title">${item.label}<span class="r-setname">${item.setName}</span></div>
                        <div class="r-desc">${item.desc.substring(0, 80)}</div>
                        ${distanceText}
                    </div>
                `;
                
                div.onclick = function() {
                    showDetailPanel(item);
                    navigateToMarker(item);
                };
                resultsBox.appendChild(div);
            });
        } else {
            resultsBox.innerHTML = '<div style="padding: 20px; text-align: center; color: #70757a;">' +
                                   '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="opacity: 0.5; margin-bottom: 8px;"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>' +
                                   '<div>該当する結果が見つかりませんでした</div></div>';
            resultsBox.classList.add('active');
        }
    }

    // ■ 3. 詳細パネル表示
    function showDetailPanel(item) {
        selectedMarker = item;
        var panel = document.getElementById('detail-panel');
        if(!panel) {
            return;
        }
        var target = item.obj;
        
        var iconHtml = '';
        if(item.type === 'marker') {
            var setId = item.setId || 'default';
            if(window.createMarkerSVGIcon) {
                var iconUrl = window.createMarkerSVGIcon(setId, 20);
                iconHtml = '<img src="' + iconUrl + '" style="width: 20px; height: 20px; vertical-align: middle; margin-right: 8px;">';
            } else {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="#E74C3C" style="vertical-align: middle; margin-right: 8px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>';
            }
        } else {
            if(item.type === 'area') {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1976d2" stroke-width="2" style="vertical-align: middle; margin-right: 8px;"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>';
            } else if(item.type === 'line') {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1976d2" stroke-width="2" style="vertical-align: middle; margin-right: 8px;"><path d="M3 12h18M12 3l9 9-9 9"/></svg>';
            } else if(item.type === 'circle') {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1976d2" stroke-width="2" style="vertical-align: middle; margin-right: 8px;"><circle cx="12" cy="12" r="9"/></svg>';
            } else {
                iconHtml = '<svg width="20" height="20" viewBox="0 0 24 24" fill="#1976d2" style="vertical-align: middle; margin-right: 8px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/></svg>';
            }
        }
        
        panel.querySelector('.detail-title').innerHTML = iconHtml + item.label;
        panel.querySelector('.detail-subtitle').textContent = 
            item.setName + ' - ' + getTypeLabel(item.type);
        
        var content = '';
        
        // 説明
        if(target.desc && target.desc.trim()) {
            content += '<div class="detail-section">' +
                      '<div class="detail-section-title">説明</div>' +
                      '<div class="detail-section-content">' + target.desc + '</div>' +
                      '</div>';
        }
        
        // 座標情報
        if(target.x !== undefined) {
            var x, y, z;
            if(target.x.length) {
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
                      '<span class="coord-info">X: ' + Math.round(x) + '</span>' +
                      '<span class="coord-info">Y: ' + Math.round(y) + '</span>' +
                      '<span class="coord-info">Z: ' + Math.round(z) + '</span>' +
                      '</div></div>';
            
            // 駅以外の場合は最寄り駅を表示
            var isStation = (item.setKey === 'station' || item.setKey === 'seiti' || 
                            (item.setName && item.setName.includes('駅')));
            
            if(!isStation) {
                var nearestStation = findNearestStation(x, z);
                if(nearestStation) {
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
                              '<strong>' + nearestStation.label + '</strong><br>' +
                              '<span style="margin-top: 4px; display: inline-block;">約 ' + distance + ' ブロック</span>' +
                              '</div></div>';
                }
            }
        }
        
        // エリア固有情報
        if(item.type === 'area' && target.x && target.x.length) {
            content += '<div class="detail-section">' +
                      '<div class="detail-section-title">エリア情報</div>' +
                      '<div class="detail-section-content">' +
                      '頂点数: ' + target.x.length + '<br>' +
                      (target.ytop ? 'Y上限: ' + target.ytop + '<br>' : '') +
                      (target.ybottom ? 'Y下限: ' + target.ybottom : '') +
                      '</div></div>';
        }
        
        // ライン固有情報
        if(item.type === 'line' && target.x && target.x.length) {
            content += '<div class="detail-section">' +
                      '<div class="detail-section-title">ライン情報</div>' +
                      '<div class="detail-section-content">' +
                      '地点数: ' + target.x.length +
                      '</div></div>';
        }
        
        panel.querySelector('.detail-content').innerHTML = content;
        panel.classList.add('active');
        
        // スマホでは最初は折りたたみ状態で表示
        if(window.innerWidth <= 768) {
            panel.classList.add('collapsed');
        } else {
            panel.classList.remove('collapsed');
        }
        
        // 検索結果を非表示
        document.getElementById('search-results').classList.remove('active');
        
        // 赤いピンマーカーを表示
        addHighlightMarker(item);
    }
    
    // 選択中のマーカーに赤いピンを表示
    function addHighlightMarker(item) {
        removeHighlightMarker();
        
        var d = window.dynmap;
        if(!d || !d.map) return;
        
        var target = item.obj;
        var lat, lng;
        
        // 座標を取得
        if(target.x !== undefined && target.y !== undefined && target.z !== undefined) {
            var proj = d.getProjection();
            var p = proj.fromLocationToLatLng({x: target.x, y: target.y, z: target.z});
            lat = p.lat;
            lng = p.lng;
        } else if(target.ytop !== undefined && target.x && target.z) {
            var proj = d.getProjection();
            var centerX = (target.x[0] + target.x[1]) / 2;
            var centerZ = (target.z[0] + target.z[1]) / 2;
            var p = proj.fromLocationToLatLng({x: centerX, y: target.ytop, z: centerZ});
            lat = p.lat;
            lng = p.lng;
        }
        
        if(lat !== undefined && lng !== undefined) {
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
            if(highlightMarker._icon) {
                highlightMarker._icon.style.zIndex = 10000;
            }
        }
    }
    
    function removeHighlightMarker() {
        if(highlightMarker) {
            var d = window.dynmap;
            if(d && d.map) {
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
        
        panel.classList.remove('active');
        selectedMarker = null;
        
        // 赤いピンを削除
        removeHighlightMarker();
        
        // 検索ボックスに値があれば、検索結果を再表示
        if(searchInput && searchInput.value.length > 0) {
            document.getElementById('search-results').classList.add('active');
        }
    }

    function navigateToMarker(item) {
        var d = window.dynmap;
        if(!d) return;
        
        var target = item.obj;
        
        if(target.x !== undefined) {
            var x, y, z;
            if(target.x.length) {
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
            if(d.panToLocation && location.world) {
                d.panToLocation(location);
                // 移動後に拡大
                setTimeout(function() {
                    if(d.map && d.map.getZoom) {
                        var currentZoom = d.map.getZoom();
                        var targetZoom = Math.max(currentZoom, 3); // 最低でもズームレベル3
                        if(currentZoom < targetZoom) {
                            d.map.setZoom(targetZoom);
                        }
                    }
                }, 500);
            } else {
                // worldが取得できない場合は座標から直接移動
                var proj = d.getProjection();
                if(proj) {
                    var latlng = proj.fromLocationToLatLng(location);
                    if(d.map) {
                        if(d.map.setView) {
                            // setViewで移動とズームを同時に実行
                            var targetZoom = Math.max(d.map.getZoom ? d.map.getZoom() : 1, 3);
                            d.map.setView(latlng, targetZoom);
                        } else if(d.map.panTo) {
                            d.map.panTo(latlng);
                            setTimeout(function() {
                                if(d.map.setZoom) {
                                    var currentZoom = d.map.getZoom();
                                    var targetZoom = Math.max(currentZoom, 3);
                                    if(currentZoom < targetZoom) {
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
        switch(type) {
            case 'marker': return 'マーカー';
            case 'area': return 'エリア';
            case 'line': return 'ライン';
            case 'circle': return 'サークル';
            default: return type;
        }
    }

    // ■ 4. 起動待機とキーボードショートカット
    function setupKeyboardShortcuts() {
        document.addEventListener('keydown', function(e) {
            if((e.ctrlKey || e.metaKey) && e.key === 'k') {
                e.preventDefault();
                var searchInput = document.getElementById('search-input');
                if(searchInput) searchInput.focus();
            }
            if(e.key === 'Escape') {
                var searchResults = document.getElementById('search-results');
                if(searchResults) searchResults.classList.remove('active');
                closeDetailPanel();
            }
        });
    }

    // ページ読み込み後すぐにUIを表示
    if(document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function() {
            injectUI();
            setupKeyboardShortcuts();
            window.showMarkerDetailInSidebar = showDetailPanel;
        });
    } else {
        injectUI();
        setupKeyboardShortcuts();
        window.showMarkerDetailInSidebar = showDetailPanel;
    }

    // データ読み込み完了時に既存マーカーにイベントを追加
    var checkInt = setInterval(function() {
        if(window.dynmapmarkersets && Object.keys(window.dynmapmarkersets).length > 0) {
            clearInterval(checkInt);
            attachClickEventsToExistingMarkers();
        }
    }, 1000);
    
    // 既存のマーカーにクリックイベントを追加する関数
    function attachClickEventsToExistingMarkers() {
        if(window.dynmapmarkersets) {
            for(var setKey in window.dynmapmarkersets) {
                var set = window.dynmapmarkersets[setKey];
                
                // マーカー
                if(set.markers) {
                    for(var mKey in set.markers) {
                        var marker = set.markers[mKey];
                        if(marker.our_layer) {
                            attachMarkerClickEvent(marker, set, 'marker');
                        }
                    }
                }
                
                // エリア
                if(set.areas) {
                    for(var aKey in set.areas) {
                        var area = set.areas[aKey];
                        if(area.our_layer) {
                            attachMarkerClickEvent(area, set, 'area');
                        }
                    }
                }
                
                // ライン
                if(set.lines) {
                    for(var lKey in set.lines) {
                        var line = set.lines[lKey];
                        if(line.our_layer) {
                            attachMarkerClickEvent(line, set, 'line');
                        }
                    }
                }
                
                // サークル
                if(set.circles) {
                    for(var cKey in set.circles) {
                        var circle = set.circles[cKey];
                        if(circle.our_layer) {
                            attachMarkerClickEvent(circle, set, 'circle');
                        }
                    }
                }
            }
        }
    }
    
    // マーカーにクリックイベントを追加
    function attachMarkerClickEvent(obj, set, type) {
        if(!obj.our_layer || obj._clickAttached) return;
        
        obj.our_layer.off('click');
        obj.our_layer.on('click', function(e) {
            showDetailPanel({
                obj: obj,
                type: type,
                label: obj.label || '名称なし',
                desc: (obj.desc || '').replace(/<[^>]*>?/gm, ''),
                setName: set.label || set.id
            });
            if(e && e.originalEvent) {
                e.originalEvent.stopPropagation();
                e.originalEvent.preventDefault();
            }
            return false;
        });
        
        obj._clickAttached = true;
    }

})();
