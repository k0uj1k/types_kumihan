import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as vivliostyleBuild } from "@vivliostyle/cli";
import { PDFDocument } from "pdf-lib";
import { buildLocalFontsCss } from "../fonts/font-loader.js";
import { compileMarkdownToBookHtml } from "../markdown/processor.js";
import type { BookMetadata, KumihanOptions } from "../types.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, "../..");

/**
 * 別ドライブ（G:等のGoogle Driveマウント）や深い階層でも安全に出力先ディレクトリを作成する関数
 */
function ensureDirectoryExists(targetDir: string): void {
  const normalized = path.resolve(targetDir);
  if (fs.existsSync(normalized)) {
    return;
  }
  try {
    fs.mkdirSync(normalized, { recursive: true });
    return;
  } catch {
    // サンドボックス等での再帰作成競合時は1階層ずつ作成へフォールバック
  }

  const parts = normalized.split(path.sep);
  let current = parts[0].endsWith(":") ? `${parts[0]}${path.sep}` : parts[0];

  for (let i = 1; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    if (!fs.existsSync(current)) {
      fs.mkdirSync(current);
    }
  }
}

/**
 * 判型に応じた余白・タイポグラフィ・奥付高さ・図版最大サイズの上書きCSSを生成する関数
 */
function buildPageSizeOverrideCss(pageSize: "A5" | "A4" | "B5"): string {
  const layoutBySize: Record<
    "A5" | "A4" | "B5",
    {
      pageMargin: string;
      coverMargin: string;
      runningFontSize: string;
      pageNumFontSize: string;
      bodyFontSize: string;
      bodyLineHeight: string;
      coverKickerSize: string;
      coverTitleSize: string;
      coverSubtitleSize: string;
      coverLeadSize: string;
      coverMetaSize: string;
      tocHeadingSize: string;
      tocLevel2Size: string;
      tocLevel3Size: string;
      h2Size: string;
      h3Size: string;
      h4Size: string;
      h4MarkerSize: string;
      preFontSize: string;
      blockquoteSize: string;
      calloutTitleSize: string;
      calloutBodySize: string;
      tableFontSize: string;
      captionSize: string;
      footnoteSize: string;
      colophonHeight: string;
      colophonTitleSize: string;
      colophonMetaSize: string;
      singleImageMaxHeight: string;
      mermaidMaxHeight: string;
      slide1MaxHeight: string;
      slide2MaxHeight: string;
      slideMultiMaxHeight: string;
    }
  > = {
    A5: {
      pageMargin: "18mm 15mm 18mm 15mm",
      coverMargin: "20mm 16mm 18mm 20mm",
      runningFontSize: "6.8pt",
      pageNumFontSize: "7.5pt",
      bodyFontSize: "9.2pt",
      bodyLineHeight: "1.82",
      coverKickerSize: "7.5pt",
      coverTitleSize: "19pt",
      coverSubtitleSize: "10.5pt",
      coverLeadSize: "8.6pt",
      coverMetaSize: "7.8pt",
      tocHeadingSize: "14pt",
      tocLevel2Size: "9pt",
      tocLevel3Size: "8.3pt",
      h2Size: "13.5pt",
      h3Size: "10.6pt",
      h4Size: "9.4pt",
      h4MarkerSize: "8.5pt",
      preFontSize: "7.8pt",
      blockquoteSize: "8.8pt",
      calloutTitleSize: "8.4pt",
      calloutBodySize: "8.7pt",
      tableFontSize: "8.2pt",
      captionSize: "7.6pt",
      footnoteSize: "7.8pt",
      colophonHeight: "168mm",
      colophonTitleSize: "10pt",
      colophonMetaSize: "7.4pt",
      singleImageMaxHeight: "85mm",
      mermaidMaxHeight: "85mm",
      slide1MaxHeight: "68mm",
      slide2MaxHeight: "52mm",
      slideMultiMaxHeight: "40mm",
    },
    B5: {
      pageMargin: "19mm 17mm 19mm 17mm",
      coverMargin: "22mm 18mm 20mm 22mm",
      runningFontSize: "7.2pt",
      pageNumFontSize: "8pt",
      bodyFontSize: "9.8pt",
      bodyLineHeight: "1.8",
      coverKickerSize: "8pt",
      coverTitleSize: "22pt",
      coverSubtitleSize: "11.5pt",
      coverLeadSize: "9.2pt",
      coverMetaSize: "8.4pt",
      tocHeadingSize: "15.5pt",
      tocLevel2Size: "9.8pt",
      tocLevel3Size: "9pt",
      h2Size: "15pt",
      h3Size: "11.6pt",
      h4Size: "10.2pt",
      h4MarkerSize: "9.2pt",
      preFontSize: "8.4pt",
      blockquoteSize: "9.3pt",
      calloutTitleSize: "9pt",
      calloutBodySize: "9.2pt",
      tableFontSize: "8.8pt",
      captionSize: "8.1pt",
      footnoteSize: "8.3pt",
      colophonHeight: "206mm",
      colophonTitleSize: "11pt",
      colophonMetaSize: "8pt",
      singleImageMaxHeight: "120mm",
      mermaidMaxHeight: "120mm",
      slide1MaxHeight: "85mm",
      slide2MaxHeight: "72mm",
      slideMultiMaxHeight: "50mm",
    },
    A4: {
      pageMargin: "20mm 19mm 20mm 19mm",
      coverMargin: "24mm 20mm 22mm 24mm",
      runningFontSize: "7.6pt",
      pageNumFontSize: "8.5pt",
      bodyFontSize: "10.5pt",
      bodyLineHeight: "1.78",
      coverKickerSize: "8.5pt",
      coverTitleSize: "25pt",
      coverSubtitleSize: "12.5pt",
      coverLeadSize: "10pt",
      coverMetaSize: "9pt",
      tocHeadingSize: "17pt",
      tocLevel2Size: "10.6pt",
      tocLevel3Size: "9.6pt",
      h2Size: "16.5pt",
      h3Size: "12.5pt",
      h4Size: "11pt",
      h4MarkerSize: "9.8pt",
      preFontSize: "8.8pt",
      blockquoteSize: "9.8pt",
      calloutTitleSize: "9.6pt",
      calloutBodySize: "9.8pt",
      tableFontSize: "9.2pt",
      captionSize: "8.6pt",
      footnoteSize: "8.8pt",
      colophonHeight: "250mm",
      colophonTitleSize: "12pt",
      colophonMetaSize: "8.6pt",
      singleImageMaxHeight: "150mm",
      mermaidMaxHeight: "150mm",
      slide1MaxHeight: "105mm",
      slide2MaxHeight: "98mm",
      slideMultiMaxHeight: "62mm",
    },
  };
  const layout = layoutBySize[pageSize];
  return `
@page {
  size: ${pageSize} portrait;
  margin: ${layout.pageMargin};
  @bottom-center {
    font-size: ${layout.pageNumFontSize};
  }
}
@page :left {
  @top-left {
    font-size: ${layout.runningFontSize};
  }
}
@page :right {
  @top-right {
    font-size: ${layout.runningFontSize};
  }
}
@page cover {
  margin: ${layout.coverMargin};
}
html {
  font-size: ${layout.bodyFontSize};
  line-height: ${layout.bodyLineHeight};
}
.cover-kicker {
  font-size: ${layout.coverKickerSize};
}
.cover-title {
  font-size: ${layout.coverTitleSize};
}
.cover-subtitle {
  font-size: ${layout.coverSubtitleSize};
}
.cover-lead {
  font-size: ${layout.coverLeadSize};
}
.cover-footer {
  font-size: ${layout.coverMetaSize};
}
.toc-heading {
  font-size: ${layout.tocHeadingSize};
}
.toc-level-2 a {
  font-size: ${layout.tocLevel2Size};
}
.toc-level-3 a {
  font-size: ${layout.tocLevel3Size};
}
.book-body h2 {
  font-size: ${layout.h2Size};
}
.book-body h3 {
  font-size: ${layout.h3Size};
}
.book-body h4 {
  font-size: ${layout.h4Size};
}
.book-body h4::before {
  font-size: ${layout.h4MarkerSize};
}
.book-body pre {
  font-size: ${layout.preFontSize};
}
.book-body blockquote {
  font-size: ${layout.blockquoteSize};
}
.callout-title {
  font-size: ${layout.calloutTitleSize};
}
.callout-body {
  font-size: ${layout.calloutBodySize};
}
.book-body table {
  font-size: ${layout.tableFontSize};
}
figure.slide-figure figcaption {
  font-size: ${layout.captionSize};
}
.footnotes {
  font-size: ${layout.footnoteSize};
}
.book-colophon {
  height: ${layout.colophonHeight};
}
.colophon-title {
  font-size: ${layout.colophonTitleSize};
}
.colophon-dl {
  font-size: ${layout.colophonMetaSize};
}
.book-body img:not(.slide-figure img) {
  max-height: ${layout.singleImageMaxHeight};
}
.mermaid-figure svg {
  max-height: ${layout.mermaidMaxHeight};
}
figure.slide-figure img {
  max-height: ${layout.slide1MaxHeight};
}
figure.slide-figure.slide-count-2 img {
  max-height: ${layout.slide2MaxHeight};
}
figure.slide-figure.slide-count-multi img {
  max-height: ${layout.slideMultiMaxHeight};
}
`;
}

/**
 * プロジェクトローカル（.browsers）に配置された Chromium バイナリのパスを直接走査して解決する関数
 */
export function resolveLocalBrowserExecutable(): string {
  const browsersPath = path.join(projectRoot, ".browsers");
  if (fs.existsSync(browsersPath)) {
    const entries = fs.readdirSync(browsersPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.startsWith("chromium-")) {
        const candidates = [
          path.join(browsersPath, entry.name, "chrome-win64", "chrome.exe"),
          path.join(browsersPath, entry.name, "chrome-win", "chrome.exe"),
          path.join(browsersPath, entry.name, "chrome-linux", "chrome"),
        ];
        for (const candidate of candidates) {
          if (fs.existsSync(candidate)) {
            return candidate;
          }
        }
      }
    }
  }

  throw new Error(
    `ローカルブラウザが見つかりません（探索先: ${browsersPath}）。\n` +
      `先に「pnpm.cmd run setup:browser」を実行してローカル環境にブラウザを導入してください。`
  );
}

/**
 * 生成されたPDFファイルに書籍メタデータ（タイトル・著者・作成ツール情報）を埋め込み、総ページ数を返す関数
 */
async function enrichPdfMetadata(pdfPath: string, metadata: BookMetadata): Promise<number> {
  const pdfBytes = fs.readFileSync(pdfPath);
  const pdfDoc = await PDFDocument.load(pdfBytes);

  pdfDoc.setTitle(metadata.title);
  if (metadata.author) {
    pdfDoc.setAuthor(metadata.author);
  }
  if (metadata.lead) {
    pdfDoc.setSubject(metadata.lead.slice(0, 240));
  }
  pdfDoc.setCreator("types-kumihan (TypeScript + Unified + Vivliostyle)");
  pdfDoc.setProducer("Vivliostyle CLI & Chromium Local Typesetting Engine");

  const updatedBytes = await pdfDoc.save();
  fs.writeFileSync(pdfPath, updatedBytes);

  return pdfDoc.getPageCount();
}

/**
 * Markdownファイルから組版を実施してPDFファイルを生成するメインパイプライン関数
 */
export async function renderMarkdownToPdf(options: KumihanOptions): Promise<{
  outputPath: string;
  pageCount: number;
  tocCount: number;
  metadata: BookMetadata;
}> {
  const pageSize = options.pageSize ?? "A4";
  const browsersPath = path.join(projectRoot, ".browsers");
  const browserExecutable = resolveLocalBrowserExecutable();

  // 一時ビルドディレクトリの作成（並列実行時の衝突を防ぐため一意IDを生成）
  const buildId = `job_${Date.now()}_${process.pid}_${crypto.randomUUID().slice(0, 8)}`;
  const tempDir = path.join(projectRoot, ".build-temp", buildId);
  const assetsDir = path.join(tempDir, "assets");
  ensureDirectoryExists(assetsDir);
  let hasMath = false;

  try {
    // 1. Markdown から組版用 HTML へのコンパイル
    const compiled = await compileMarkdownToBookHtml({
      inputPath: options.inputPath,
      assetsDir,
      fontsCssHref: "./fonts.css",
      themeCssHref: "./theme.css",
      browsersPath,
      browserExecutable,
      pageSize,
    });
    const { html, metadata, toc } = compiled;
    hasMath = compiled.hasMath;

    // 2. 軽量ローカルフォントCSSと書籍テーマCSSの書き出し
    const fontsCssContent = buildLocalFontsCss(tempDir, { includeKatex: hasMath });
    const fontsCssPath = path.join(tempDir, "fonts.css");
    fs.writeFileSync(fontsCssPath, fontsCssContent, "utf-8");

    const baseThemePath = path.join(projectRoot, "src", "styles", "book-theme.css");
    const baseThemeCss = fs.readFileSync(baseThemePath, "utf-8");
    const fullThemeCss = `${baseThemeCss}\n${buildPageSizeOverrideCss(pageSize)}`;
    const themeCssPath = path.join(tempDir, "theme.css");
    fs.writeFileSync(themeCssPath, fullThemeCss, "utf-8");

    const htmlPath = path.join(tempDir, "book.html");
    fs.writeFileSync(htmlPath, html, "utf-8");

    // 出力先フォルダを確実に作成
    ensureDirectoryExists(path.dirname(options.outputPath));

    // 別ドライブ（G:ドライブ等）指定時のパス解決問題やGoogle Drive同期ロックを防ぐため、
    // 一度ローカル一時ディレクトリ内にPDFを生成・メタデータ付与してから最終出力先へコピーする
    const stagedPdfPath = path.join(tempDir, "staged_output.pdf");

    // 3. Vivliostyle + ローカル Chromium による CSS Paged Media 組版・PDF出力
    await vivliostyleBuild({
      input: htmlPath,
      output: [
        {
          path: stagedPdfPath,
          format: "pdf",
          renderMode: "local",
        },
      ],
      singleDoc: true,
      size: pageSize,
      executableBrowser: browserExecutable,
      port: options.port,
      logLevel: options.quiet ? "silent" : "info",
      viteConfigFile: false,
      vite: {
        server: {
          fs: {
            allow: [projectRoot, tempDir],
          },
        },
      },
    });

    // 4. ローカル一時PDFへメタデータを付与し、完成したPDFを最終出力先へコピー
    const pageCount = await enrichPdfMetadata(stagedPdfPath, metadata);
    fs.copyFileSync(stagedPdfPath, options.outputPath);

    return {
      outputPath: options.outputPath,
      pageCount,
      tocCount: toc.length,
      metadata,
    };
  } finally {
    if (!options.keepHtml) {
      fs.rmSync(tempDir, { force: true, recursive: true });
    } else {
      const cwdBuildDir = path.join(process.cwd(), ".build-temp", buildId);
      if (path.resolve(cwdBuildDir) !== path.resolve(tempDir)) {
        ensureDirectoryExists(path.dirname(cwdBuildDir));
        fs.cpSync(tempDir, cwdBuildDir, { recursive: true });
        // カレントディレクトリが別場所でもフォントを参照できるよう file:// URL 版に差し替え
        const standaloneFontsCss = buildLocalFontsCss(undefined, { includeKatex: hasMath });
        fs.writeFileSync(path.join(cwdBuildDir, "fonts.css"), standaloneFontsCss, "utf-8");
        fs.rmSync(tempDir, { force: true, recursive: true });
      }
      console.log(`  [情報] デバッグ用中間HTMLを保持しました: ${cwdBuildDir}`);
    }
  }
}
