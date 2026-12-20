# Magazine Maker

ブラウザで雑誌・写真集を作成するWebアプリ（v0.2.0 / Phase 1）。

- 公開URL: https://zangimangi.github.io/magazine-maker/
- 仕様: [docs/SPEC.md](docs/SPEC.md) / 実装計画: [docs/PLAN.md](docs/PLAN.md)

## Phase 1 の範囲
- プロジェクト作成（サイズ A4/B5/A5/正方形/カスタム、向き、綴じ方向、中綴じ/無線綴じ）
- ページ管理（追加・複製・削除・並び替え、中綴じ4の倍数ルール、背幅自動計算）
- 自由配置エディタ（画像・テキスト・図形、ドラッグ/リサイズ/回転、レイヤー、整列、Undo/Redo）
- 見開き/単ページ切替、塗り足し・マージン・ノドのガイド表示、表紙プレビュー
- IndexedDB 自動保存

## v0.2.0 の追加（ノーコード／ローコード風UI）
- 左パレットからドラッグ＆ドロップで要素をページへ追加（画像ファイルのドロップにも対応）
- スマートガイド（ページ中心・端、マージン、他要素への吸着＋ガイド線表示、ON/OFF可）
- mmルーラー（上・左、ズーム追従）
- グリッド表示（初期OFF）と5mmグリッド吸着（切替可）
- レイヤーパネル（要素一覧から選択・前後移動）

## 開発
```
npm install
npm run dev
npm test        # ロジックテスト
npm run build   # docs/ へ出力（GitHub Pages）
```
