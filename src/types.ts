/**
 * 書籍メタデータの型定義
 */
export interface BookMetadata {
  /** 書籍のメインタイトル */
  title: string;
  /** サブタイトル（任意） */
  subtitle?: string;
  /** リード文・概要説明 */
  lead?: string;
  /** 著者・編集者名 */
  author?: string;
  /** 開催日・発行日などの日付表記 */
  date?: string;
  /** 原資料URLなどの補足メタ情報リスト */
  metaItems: Array<{ label: string; value: string; isUrl?: boolean }>;
  /** 柱（ヘッダー）に表示する短縮タイトル */
  runningTitle: string;
}

/**
 * 目次（Table of Contents）項目の型定義
 */
export interface TocItem {
  /** 見出しレベル（2 = 章, 3 = 節） */
  level: 2 | 3;
  /** 見出しのアンカーID */
  id: string;
  /** 見出しテキスト */
  text: string;
}

/**
 * 組版ビルド設定の型定義
 */
export interface KumihanOptions {
  /** 入力Markdownファイルの絶対パス */
  inputPath: string;
  /** 出力PDFファイルの絶対パス */
  outputPath: string;
  /** ページサイズ（既定: A4） */
  pageSize?: "A5" | "A4" | "B5";
  /** 中間HTMLを保持するかどうか（デバッグ用） */
  keepHtml?: boolean;
  /** Vivliostyleローカルサーバーのポート番号（並列実行時の競合回避用） */
  port?: number;
  /** Vivliostyleの標準出力ログを抑制するかどうか */
  quiet?: boolean;
}
