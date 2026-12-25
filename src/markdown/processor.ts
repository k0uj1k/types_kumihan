import fs from "node:fs";
import path from "node:path";
import rehypeShiki from "@shikijs/rehype";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import type { BookMetadata, TocItem } from "../types.js";
import { prerenderMermaidBlocks } from "./mermaid-renderer.js";
import {
  preprocessContainerBlocks,
  rehypeKumihanEnhancer,
  remarkCalloutBoxes,
  remarkExtractMetadata,
} from "./plugins.js";

/**
 * HTMLエスケープを行うユーティリティ関数
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * 判型ごとの奥付表記ラベル定義
 */
const PAGE_SIZE_LABELS: Record<"A5" | "A4" | "B5", string> = {
  A4: "A4判（210 × 297 mm）・横組和欧混植",
  B5: "B5判（176 × 250 mm）・横組和欧混植",
  A5: "A5判（148 × 210 mm）・横組和欧混植",
};

/**
 * Markdownファイルを解析し、表紙・目次・本文・奥付を備えた書籍HTMLドキュメントを生成する関数
 */
export async function compileMarkdownToBookHtml(options: {
  inputPath: string;
  assetsDir: string;
  fontsCssHref: string;
  themeCssHref: string;
  browsersPath: string;
  browserExecutable?: string;
  pageSize?: "A5" | "A4" | "B5";
}): Promise<{ html: string; metadata: BookMetadata; toc: TocItem[]; hasMath: boolean }> {
  const rawMarkdown = fs.readFileSync(options.inputPath, "utf-8");
  const baseDir = path.dirname(options.inputPath);
  const fileStem = path.basename(options.inputPath, path.extname(options.inputPath)).replace(/_読み物版$/, "");

  // Mermaid コードブロックがあれば事前に SVG へ変換し、さらに :::column 等のブロック記法を展開
  const mermaidProcessed = await prerenderMermaidBlocks(rawMarkdown, {
    browsersPath: options.browsersPath,
    executablePath: options.browserExecutable,
  });
  const preprocessedMarkdown = preprocessContainerBlocks(mermaidProcessed);

  let metadata: BookMetadata = {
    title: fileStem,
    metaItems: [],
    runningTitle: fileStem,
  };
  let tocItems: TocItem[] = [];

  const processor = unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ["yaml"])
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkExtractMetadata, {
      fallbackTitle: fileStem,
      onMetadata: (meta) => {
        metadata = meta;
      },
    })
    .use(remarkCalloutBoxes)
    .use(remarkRehype, {
      allowDangerousHtml: true,
      footnoteLabel: "脚注",
      footnoteBackLabel: "本文へ戻る",
    })
    .use(rehypeRaw)
    .use(rehypeSlug)
    .use(rehypeKatex)
    .use(rehypeShiki, {
      theme: "github-light",
    })
    .use(rehypeKumihanEnhancer, {
      baseDir,
      assetsDir: options.assetsDir,
      onToc: (items) => {
        tocItems = items;
      },
    })
    .use(rehypeStringify, { allowDangerousHtml: true });

  const processed = await processor.process(preprocessedMarkdown);
  // KaTeX 0.16系の lfloor / rfloor で生成される不正な SVG パスコマンド "MM" を "M" に補正
  const bodyHtml = String(processed).replace(
    /(<path\b[^>]*\bd=")([^"]*)(")/g,
    (_match, prefix: string, pathData: string, suffix: string) =>
      `${prefix}${pathData.replace(/\bMM(?=\s*[-+\d])/g, "M")}${suffix}`
  );
  const hasMath = bodyHtml.includes('class="katex');

  const generatedDate = new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date());

  const pageSize = options.pageSize ?? "A4";
  const html = renderBookTemplate({
    metadata,
    tocItems,
    bodyHtml,
    generatedDate,
    fontsCssHref: options.fontsCssHref,
    themeCssHref: options.themeCssHref,
    pageSize,
  });

  return { html, metadata, toc: tocItems, hasMath };
}

/**
 * 表紙・目次・本文・奥付を統合した完全なHTML5文書を組み立てる関数
 */
function renderBookTemplate(params: {
  metadata: BookMetadata;
  tocItems: TocItem[];
  bodyHtml: string;
  generatedDate: string;
  fontsCssHref: string;
  themeCssHref: string;
  pageSize: "A5" | "A4" | "B5";
}): string {
  const { metadata, tocItems, bodyHtml, generatedDate, fontsCssHref, themeCssHref, pageSize } = params;

  const metaListHtml = metadata.metaItems
    .map((item) => {
      const valHtml = item.isUrl
        ? `<a href="${escapeHtml(item.value)}">${escapeHtml(item.value)}</a>`
        : escapeHtml(item.value);
      return `<li><span class="cover-meta-label">${escapeHtml(item.label)}</span><span class="cover-meta-value">${valHtml}</span></li>`;
    })
    .join("\n          ");

  const tocListHtml = tocItems
    .map((item) => {
      return `<li class="toc-item toc-level-${item.level}"><a href="#${escapeHtml(item.id)}"><span class="toc-text">${escapeHtml(item.text)}</span></a></li>`;
    })
    .join("\n        ");

  const colophonMetaRows = metadata.metaItems
    .map((item) => `<dt>${escapeHtml(item.label)}</dt><dd>${escapeHtml(item.value)}</dd>`)
    .join("\n        ");

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(metadata.title)}</title>
  <link rel="stylesheet" href="${escapeHtml(fontsCssHref)}" />
  <link rel="stylesheet" href="${escapeHtml(themeCssHref)}" />
</head>
<body>
  <!-- 柱（Running Header）用の短縮書籍タイトル定義 -->
  <div class="running-book-title">${escapeHtml(metadata.runningTitle)}</div>

  <!-- 1. 表紙ページ -->
  <section class="book-cover">
    <div class="cover-header">
      <p class="cover-kicker">Technical Document &amp; Session Reading Edition</p>
      <div class="cover-rule-top"></div>
      <h1 class="cover-title">${escapeHtml(metadata.title)}</h1>
      ${metadata.subtitle ? `<p class="cover-subtitle">${escapeHtml(metadata.subtitle)}</p>` : ""}
      ${
        metadata.lead
          ? `<div class="cover-lead-box"><p class="cover-lead">${escapeHtml(metadata.lead)}</p></div>`
          : ""
      }
    </div>
    <div class="cover-footer">
      <ul class="cover-meta-list">
        ${metaListHtml}
        <li><span class="cover-meta-label">組版発行日</span><span class="cover-meta-value">${escapeHtml(generatedDate)}</span></li>
      </ul>
    </div>
  </section>

  <!-- 2. 目次ページ -->
  ${
    tocItems.length > 0
      ? `<nav class="book-toc" role="doc-toc">
    <p class="toc-heading-en">CONTENTS</p>
    <h2 class="toc-heading">目次</h2>
    <ol class="toc-list">
      ${tocListHtml}
    </ol>
  </nav>`
      : ""
  }

  <!-- 3. 本文領域 -->
  <main class="book-body">
${bodyHtml}
  </main>

  <!-- 4. 奥付ページ -->
  <section class="book-colophon">
    <div class="colophon-box">
      <p class="colophon-title">${escapeHtml(metadata.title)}</p>
      <dl class="colophon-dl">
        ${colophonMetaRows}
        <dt>組版・出力日</dt><dd>${escapeHtml(generatedDate)}</dd>
        <dt>判型・文字組</dt><dd>${escapeHtml(PAGE_SIZE_LABELS[pageSize])}</dd>
        <dt>使用書体</dt><dd>本文：しっぽり明朝 / Source Serif 4　見出し：源ノ角ゴシック / Inter　等幅：JetBrains Mono / BIZ UDPGothic</dd>
        <dt>組版システム</dt><dd>types-kumihan (TypeScript + Unified + Vivliostyle CSS Paged Media)</dd>
      </dl>
    </div>
  </section>
</body>
</html>
`;
}
