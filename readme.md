# いねさばマップ（Dynmap 用カスタムUI）

いねさばの平面/俯瞰マップ（Dynmap）に、Google マップ風の検索・詳細パネル・右クリックメニューなどを足すためのファイル一式です。

**Dynmap 本体のファイルには一切手を入れていません。** 自前のファイルを Dynmap の「部品（クライアントコンポーネント）」として読み込ませる形なので、Dynmap を更新しても上書きされず、手作業での取り込みも要りません。

---

## 仕組み

Dynmap は `configuration.txt` の `components` に書かれた `type` ごとに、`web/js/<type>.js` を読み込みます。これを使って、自前のファイルを読み込ませています。

| ファイル | 役割 |
|---|---|
| `js/inesaba.js` | 読み込み口（`type: inesaba`）。標準のCSSを止めて `inesaba/` のCSSに差し替え、ファビコンなどを整え、UIスクリプトを読み込む |
| `js/inesaba-markers.js` | マーカー表示の読み込み口（`type: inesaba-markers`）。標準の `js/markers.js` の代わりに `inesaba/markers.js` を使わせる |
| `inesaba/custom-search.js` | 検索（表記ゆれ吸収・カテゴリのチップ）、詳細パネル（住所・最寄り駅と徒歩時間・面積や長さ・場所ごとのリンク）、マップタイプ・レイヤー切替、コンパス、スマホ操作 |
| `inesaba/map-tweaks.js` | ズームの細かさ、縮尺バー、右クリックメニュー（ピン・共有・座標コピー・距離を測る）、距離の計測 |
| `inesaba/markers.js` | SVGアイコン、広告の2行ラベル、市町村・字の点線とラベル、クリックで詳細パネル |
| `inesaba/standalone.css`<br>`inesaba/dynmap_style.css` | 見た目。標準の `css/standalone.css` / `css/dynmap_style.css` の代わりに使う |
| `inesaba/webmap.js` | ゲームとの連携・保存・現在地・場所の登録・リアクション、PC の左の縦の列とスマホの下のタブ（`custom-search.js` が読み込む） |
| `inesaba/ui-refresh.css`<br>`inesaba/mobile-app.css` | 追加の見た目（`custom-search.js` が `dynmap_style.css` の後ろに読み込む）。`mobile-app.css` はスマホを Google マップのアプリの形にする（下のタブ・下からの一覧・詳細のシート） |
| `inesaba/railway.js`<br>`inesaba/railway.css` | 鉄道。駅の詳細の「路線」（駅ナンバリング・停まる種別・方面・停車駅）、最寄り駅の駅ナンバリング、オーバーレイ「鉄道路線」（`custom-search.js` が読み込む。下の「鉄道（路線図）」） |

`js/inesaba.js` と `js/inesaba-markers.js` は小さな読み込み口なので、ほぼ触る必要はありません。普段の修正は `inesaba/` の中だけで済みます（毎回最新版が読み込まれるようにしてあります）。

---

## configuration.txt の設定

`plugins/dynmap/configuration.txt` を次のように変えます。

```yaml
components:
  # （略）

  # ① type を markers から inesaba-markers に変える
  - class: org.dynmap.MarkersComponent
    type: inesaba-markers
    showlabel: true
    # （以下の設定はそのまま）

  # （略）

  # ② この2行を components の中に足す（場所はどこでもよい）
  - class: org.dynmap.ClientComponent
    type: inesaba

# ③ true に戻す（Dynmap が自分のファイルを自動で更新するようになる）
update-webpath-files: true
```

### 任意：使っていない標準部品を外す

画面には出していない（CSSで隠している）標準の部品です。外すと、ページを開いた直後に標準のボタンが一瞬見えるのが減り、読み込みも少し軽くなります。

```yaml
# 座標表示・リンクボタン・時計（いずれも非表示にしている）
#  - class: org.dynmap.ClientComponent
#    type: link
#  - class: org.dynmap.ClientComponent
#    type: timeofdayclock
#    ...
#  - class: org.dynmap.ClientComponent
#    type: coord
#    ...

# 標準のレイヤー切替（統合コントロールで代わりにやっている）
showlayercontrol: false
```

---

## web フォルダへの置き方

このリポジトリを `plugins/dynmap/web` にそのまま clone して使います。web フォルダには Dynmap 本体のファイル（`index.html`、`js/map.js`、`tiles/` など）も並びますが、`.gitignore` でいねさば用のファイル以外は無視しているので、Dynmap がそれらを更新しても git には影響しません。

### 旧構成（Dynmap 本体を書き換えていた版）からの移行手順

メンテナンス中など、サーバーを止められるときに行います。

1. サーバーを止める
2. `configuration.txt` を上の「configuration.txt の設定」のとおりに変える
3. web フォルダで `git pull`（この時点で、書き換えてあった `index.html` などの旧ファイルが消える）
4. サーバーを起動する。`web/version.txt` も消えているので、Dynmap が元の `index.html` や `js/*.js` を自動で展開し直す
5. 地図を開いて、検索・詳細パネル・右クリックメニューが出ることを確認する

元に戻すときは、web フォルダで旧コミットに戻し（`git checkout <旧コミット>`）、`configuration.txt` の3か所も戻してから再起動します。

---

## Dynmap を更新するとき

何もしなくて大丈夫です。Dynmap が自分のファイル（`index.html`、`js/map.js` など）を更新し、いねさば用のファイルはそのまま残ります。

ただし次の2つは Dynmap の元ファイルを丸ごと写して改造したものなので、Dynmap 側で大きな変更があったときだけ、その変更を取り込みます。

- `inesaba/markers.js`（元は `js/markers.js`）：マーカーの仕組みが変わったとき（新しい種類のマーカーが増えた等）
- `inesaba/dynmap_style.css`（元は `css/dynmap_style.css`）：標準の画面部品に新しいものが増え、見た目が崩れたとき

---

## 鉄道（路線図）

路線と駅のデータは、公式 HP の路線図と**同じファイル**（[ineserver_hp の `public/data/route_map.yaml`](https://github.com/ineserver/ineserver_hp/blob/master/public/data/route_map.yaml)）を、GitHub から直接読んでいます。HP の路線図を直せば、地図も同じ内容になります（GitHub 側で 5 分ほどキャッシュされるので、反映はそのくらい後）。地図側で別にデータを持つことはありません。

- **駅の詳細**：その駅に走っている路線を、駅ナンバリング（HP と同じ形）・停まる種別（`services`）・方面と一緒に出します。押すと停車駅の一覧が開き、駅を押すとその駅の詳細へ移ります
- **最寄り駅の行**：駅名の下に、その駅の路線の駅ナンバリング
- **地図**：オーバーレイ「鉄道路線」（初めは表示。切り替えはブラウザに覚えさせる）。駅と駅を路線の色の線でつなぎ、同じ線路を走る路線は横に並べて引きます。経済ワールドだけ

地図の駅（Web マップの「交通 › 駅」）と YAML の駅は**駅名**で結びつけます（名前が合わないときは、`gameCoords` が 48 ブロック以内の駅）。YAML にない駅には路線が出ず、`gameCoords` が `null` の駅は地図の線から外れます。

### 線路どおりに曲げる（任意）：`mapVia`

駅と駅の間は、ふつうはまっすぐ引きます。線路が大きく曲がっている区間は、YAML のいちばん下に `mapVia`（経由点）を書くと、その点を通って引きます。HP の路線図はこの項目を使わないので、書いても HP の見た目は変わりません。

```yaml
# いねさばマップで線を引くときの、駅と駅の間の経由点（ゲーム内座標の [x, z]）。HP の路線図には使わない
mapVia:
  - between: [inematsu, sakuragawa]     # 駅 ID 2 つ（どちら向きに書いてもよい。点はここに書いた向きに並べる）
    points: [[-624, -326]]
  - between: [sakuragawa, shiratsuba]
    points: [[250, -326], [250, 194]]
```

区間ごとに書くので、どの路線がその区間を走っていても同じ経由点を使います。路線を延ばしたときは、YAML の `stations` に駅を足すだけで地図にも線が伸びます（曲げたい区間だけ、あとから `mapVia` を足す）。座標は地図の右クリック →「座標をコピー」で取れます。

---

## 修正するときの注意

### プレイヤーが書いた文字は必ずエスケープする

店名・説明・PR文（DynmapAdsPlugin）などはプレイヤーが自由に書けます。`innerHTML` に入れるときは、`custom-search.js` の `escapeHtml()`（Dynmap のラベルなら `labelHtml()`）を必ず通してください。通さずに入れると、PR文に仕込んだスクリプトが地図を開いた人のブラウザで動いてしまいます。

### 画面に要素を足すときは `document.body` に追加する

Leaflet のコントロール（`L.Control`）は `L.CRS.Simple` との相性問題があるため、`document.body` に直接追加する方法が安定しています。

```javascript
var myElement = document.createElement('div');
myElement.id = 'my-custom-element';
myElement.style.cssText = 'position: fixed; bottom: 10px; left: 10px; z-index: 9999;';
myElement.textContent = 'Hello!';
document.body.appendChild(myElement);
```

- `position: fixed` で画面に固定
- `z-index: 9999` で他の要素より前面に表示
