# LolBuildLab

League of Legends のビルド探索アプリ。計算（瞬間火力・DPS・実効体力・金銭効率）でビルドを総当たりし、実戦データにないオフメタのビルド候補を探す。パワースパイク（購入の途中の強さ）はグラフで見せ、全項目のバランスも点検できるようにする。

## 決まっていること

- 評価は計算だけ（Riot API のキーは使わない）
- 対象はまずベルヴェス・リリア・ルル。スキルの計算式は1体ずつ正確に書き、あとで広げる
- データは CommunityDragon（https://raw.communitydragon.org/latest/ 、現在パッチ 16.24）を Python のスクリプトで取り込み、JSON にしてアプリに同梱する（Meraki Analytics は 2025 年 4 月で更新が止まっているので使わない）
- 形はブラウザのアプリ。GitHub Pages で公開する
## 使い方

- データの取り込み: `PYTHONIOENCODING=utf-8 python tools/fetch_data.py`（取り込み直すときは `--refresh`）。`data/` に JSON とアイコンができる
- 手元で開く: リポジトリの直下で `python -m http.server 8931` を動かし、`http://localhost:8931/` を開く（Web Worker と ES モジュールを使うので、ファイルを直接開いても動かない）
- 開発用: `node tools/sanity.mjs`（いくつかのビルドの計算結果を表示）、`node tools/bench.mjs`（速さの計測）、`node tools/shot.mjs`（ヘッドレス Chrome で画面を撮る）

## 計算の前提

- 比べる時点は、アイテムの金額から時間とレベルを見積もる（1.5 分から 1 分あたり 380 ゴールド）か、レベルを直接決める
- 相手の体力・防御は、役割ごとの平均的な値から選ぶか、手で入れる
- 固有の効果のうち、まだ式を書いていないアイテムの効果は計算に入れていない（画面に注記を出す）
