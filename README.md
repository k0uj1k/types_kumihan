# types-kumihan — TypeScript 書籍組版・PDF出力環境

`*_読み物版.md` を対象に、書籍王道の明朝体・ゴシック体・欧文フォントによる**和欧混植**と **CSS Paged Media（Vivliostyle）** を用いて A5判書籍品質の PDF を生成するプロジェクトローカル完結型の組版環境です。

## 特徴

- **プロジェクトローカル完全隔離（仮想環境）**
  - パッケージストア（`.pnpm-store/`）、Nodeモジュール（`node_modules/`）、組版用ヘッドレスブラウザ（`.browsers/`）、オープンフォント一式がすべて本ディレクトリ内に閉じて管理され、OSグローバル環境を汚しません。
- **こだわりの和欧混植フォント構成（PDFサブセット埋め込み）**
  - **本文**: `Source Serif 4`（欧文プロポーショナル）＋ **しっぽり明朝（Shippori Mincho）** ／ 源ノ明朝
  - **見出し・柱・アンチック太字**: `Inter` ＋ **源ノ角ゴシック（Noto Sans JP）** ／ BIZ UDPGothic
  - **コード・識別子**: `JetBrains Mono` ＋ **BIZ UDPGothic**
- **自動書籍レイアウト**
  - 表紙ページ（H1・リード文・開催日・原資料情報から自動構成、または YAML Frontmatter 対応）
  - 目次ページ（章・節のページ番号自動計算＆クリックジャンプ対応）
  - 左右ページの柱（偶数ページ左：書籍タイトル、奇数ページ右：章タイトル）とノンブル
  - 原資料スライド参照ブロック（`> **原資料参照...**` ＋ 画像）の専用図版フレーム化（改ページ分断防止）
  - シンタックスハイライト（Shiki）、数式（KaTeX）、Mermaid図解、ルビ（`{漢字|かんじ}` / `｜漢字《かんじ》`）、傍点（`《《強調》》`）、コラム枠（`:::column` / GitHub Alerts）、GFM脚注・表組み対応
  - 巻末の奥付ページ自動生成・PDFしおりメタデータ付与

## セットアップ（初回のみ）

```powershell
pnpm.cmd install
pnpm.cmd run setup
```
（`pnpm.cmd run setup` により、単一TTFのオープン日本語フォント一式が `fonts/` に、組版用ヘッドレス Chromium が `.browsers/` にローカル配置されます）

## 使い方

### 1. ワークスペース内の `*.md` を自動検出して一括PDF出力

```powershell
pnpm.cmd run kumihan
```
※ 既に該当の `.pdf` が存在するファイルは自動的にスキップされます（リポジトリルートの `README.md` も除外）。また、特定ファイルの組版中にエラーが発生した場合でも処理は中断せず次のファイルへ進み、最後にエラー一覧を集約表示します。

### 2. 特定のMarkdownファイルまたはフォルダを指定して出力

```powershell
pnpm.cmd run kumihan -- "IETF 127 Automated Certificate Management Environment (ACME) 2026-11-18 1700"
```

### オプション

- `-r, --readable`: `*_読み物版.md` のみを対象にする（省略時はすべての `.md` ファイルが対象）
- `-d, --directory`: サブディレクトリ内の `.md` ファイルのみを対象にする（探索ルート直下の `.md` ファイルは除外）
- `-f, --force`: 既に該当の `.pdf` ファイルが存在する場合でもスキップせず強制的に再生成・上書き出力
- `-o, --output <path>`: 出力先のPDFパスを明示指定（省略時は入力 `.md` と同じフォルダに同名 `.pdf` を出力）
- `-s, --size <A5|A4|B5>`: 判型サイズの切り替え（デフォルト: `A4`）
- `--keep-html`: デバッグ用に組版中間HTML一式をカレントディレクトリの `.build-temp/` に保持
