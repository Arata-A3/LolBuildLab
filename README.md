# LolBuildLab

League of Legends のビルド探索アプリ。計算（瞬間火力・DPS・実効体力・金銭効率）でビルドを総当たりし、実戦データにないオフメタのビルド候補を探す。パワースパイク（購入の途中の強さ）はグラフで見せ、全項目のバランスも点検できるようにする。

## 決まっていること

- 評価は計算だけ（Riot API のキーは使わない）
- 対象はまずベルヴェス・リリア・ルル。スキルの計算式は1体ずつ正確に書き、あとで広げる
- データは CommunityDragon（https://raw.communitydragon.org/latest/ 、現在パッチ 16.24）を Python のスクリプトで取り込み、JSON にしてアプリに同梱する（Meraki Analytics は 2025 年 4 月で更新が止まっているので使わない）
- 形はブラウザのアプリ。GitHub Pages で公開する