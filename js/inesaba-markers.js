/*
 * いねさばマップのマーカー表示（Dynmap クライアントコンポーネント）
 *
 * configuration.txt の MarkersComponent を type: inesaba-markers にすると、
 * Dynmap は標準の js/markers.js の代わりにこのファイルを読み込む。
 * 中身は inesaba/markers.js にあり、ここはそれを読み込んで起動するだけ。
 * （このファイルは jar に入っていないので、Dynmap を更新しても上書きされない）
 */
componentconstructors['inesaba-markers'] = function (dynmap, configuration) {
	var me = this;
	loadjs('inesaba/markers.js?_=' + new Date().getTime(), function () {
		if (typeof window.InesabaMarkers === 'function') {
			window.InesabaMarkers.call(me, dynmap, configuration);
		}
	});
};
