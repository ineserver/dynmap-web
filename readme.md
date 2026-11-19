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
| `inesaba/webmap.js` | ゲームとの連携・保存・現在地・場所の登録・リアクション、PC の左の縦の列とスマホの下のタブ（「経路」を含む。`custom-search.js` が読み込む） |
| `inesaba/ui-refresh.css`<br>`inesaba/mobile-app.css` | 追加の見た目（`custom-search.js` が `dynmap_style.css` の後ろに読み込む）。`mobile-app.css` はスマホを Google マップのアプリの形にする（下のタブ・下からの一覧・詳細のシート） |
| `inesaba/railway.js`<br>`inesaba/railway.css`<br>`inesaba/railway.yaml` | 鉄道。`railway.yaml` が路線の定義。駅の詳細の「路線」（駅番号・停まる種別・方面・停車駅）、最寄り駅の駅番号、地図の詳細「路線」（`custom-search.js` が読み込む。下の「鉄道（路線）」） |
| `inesaba/route.js` | 経路（Google マップの経路の画面と同じ形の別の画面）。左の列・下のタブ・場所の詳細の「経路」から開く（`railway.js` が読み込む。見た目は `railway.css`） |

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

## 鉄道（路線）

鉄道のことは、地図と `inesaba/railway.yaml` の 2 か所だけで完結します。

- **駅そのもの**（名前・座標・写真・リアクション）：地図で足す「交通」の場所（駅・バス停・空港・港）
- **路線**（駅の順番・駅番号・種別と停車駅・線路の通り道）：`inesaba/railway.yaml`。駅は**駅名**で指す

駅を足すときは、① 地図で場所を足す（交通 › 駅）→ ② `railway.yaml` の `stops` に駅名と駅番号を足す、の 2 つだけです。書き方は `railway.yaml` の先頭に書いてあります。地図にまだ場所がない駅も書いておけます（停車駅の一覧では薄い字になり、線はその駅の手前で切れる。場所を足すとつながる）。

地図に出るもの（`inesaba/railway.js`）

- **駅の詳細**（駅・バス停・空港・港）：その駅を通る路線を、駅番号・停まる種別・方面と一緒に出す。押すと停車駅の一覧が開き、駅を押すとその駅の詳細へ。駅コードがあれば「路線」の横に出す
- **最寄り駅の行**：駅名の下に、その駅の駅番号
- **地図**：地図の詳細「路線」（Google マップのレイヤの「交通機関」にあたるタイル。PC はマップの種類の並びの右、スマホはレイヤのシートの「地図の詳細」。初めはオフで、オン・オフはブラウザに覚えさせる）。同じ線路を走る路線は横に並べる。近づくと地図の線路そのものが見えるので薄くする。経済ワールドだけ
- **「路線」をオンにしている間のピン**：空港・駅・バス停のピンを最重要にします（`railway.js` の `inesabaPinRank` → `markers.js`）。順番は空港 → 駅 → バス停で、ほかのピンより上に重ね、引いていても出し、まわりのピンに押されて消えることはありません（名前は、ほかの駅名と重なるときだけ隠す）。ピンの見た目と地図の色はそのまま

### 経路（`inesaba/route.js`）

Google マップの経路の画面と同じ形の、別の画面です（経済ワールドだけ）。

- 開き方：PC は左の縦の列の「経路」、スマホは下のタブの「経路」。場所の詳細の「経路」から開くと、その場所が目的地に入ります
- PC は検索・詳細のパネルの代わりに経路のパネル、スマホは上に入力・地図の下にルートの候補のシートを出します。閉じると開く前の画面（場所の詳細など）に戻ります
- 上に出発地・目的地の入力（⇅ で入れかえ）。駅・場所・現在地（ゲームに入っているとき）から選びます。手段は電車だけです（道路のデータがないので、徒歩・車は出さない）
- ルートの候補は最大 3 つ（いちばんよいもの・乗り換えの少ないもの・使う路線を変えたもの）。候補には路線のチップ・乗る駅・乗り換えの回数・歩く距離・全部で何駅かを出し、「詳細」で乗る路線（種別・方面・何駅）・乗り換え・歩く距離の縦の並びを出します
- 歩く部分はブロック数だけで、時間は出しません。電車より歩いた方が近いときは、歩くだけのルートを候補の先頭に出します（その下に電車での行き方も）
- 地図には、選んでいるルートを路線の色で太く、ほかの候補を灰色で引きます（灰色を押すとそのルートを選ぶ）。ほかの路線は薄くします
- ルートの選び方は、歩く距離・乗る距離・乗る回数・乗り換えの回数に重みを付けた合計が小さい順（`route.js` の先頭の `*_COST`）。同じ名前の路線どうしの乗り継ぎは直通として、乗り換えに数えません
- **ナビ**：出発地が「現在地」のとき、ルートに「開始」が出ます。上に今やること（プレイヤーの向きから見た向きと残りのブロック数／乗る路線と方面・あと何駅・次の駅）、下に目的地までの残りと「終了」。ゲームの中の位置（アカウント連携が必要。ナビの間は 1 秒おきに聞く）で、駅や目的地に近づいたら次の案内へ進み、ルートから大きく外れたら今いる場所から探し直します。地図はプレイヤーについていき、手で動かすと止まって「現在地に戻る」が出ます。現在地の青い点・向き・ナビの矢印は、位置が届く間（1〜5 秒）を補って滑らかに動かします（届いた位置より 1 回分あとを追う形）。スマホでは、ナビの間は画面が消えないようにします（できるブラウザだけ）

### 線路の通り道（`tracks`）

駅と駅の間は、ふつうはまっすぐ引きます。線路が大きく曲がる区間は、`tracks` に「駅名-駅名」と通る点（ゲーム内座標の `[x, z]`）を書きます。区間ごとに 1 回書けば、そこを走るどの路線も同じ道を通ります。座標は地図の右クリック →「座標をコピー」で取れます。

```yaml
tracks:
  稲松-桜川: [[-624, -326]]
  桜川-白椿: [[250, -326], [250, 194]]
```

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
