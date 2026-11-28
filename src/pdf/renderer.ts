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
 * Windows環境等での一時的なハンドル競合を避けつつ階層ディレクトリを確実に作成する関数
 */
function ensureDirectoryExists(targetDir: string): void {
  const normalized = path.resolve(targetDir);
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
 * 判型に応じた表紙ページの寸法上書きCSSを生成する関数
 */
function buildPageSizeOverrideCss(pageSize: "A5" | "A4" | "B5"): string {
  const colophonPadding: Record<"A5" | "A4" | "B5", string> = {
    A5: "105mm",
    A4: "185mm",
    B5: "145mm",
  };
  return `
@page {
  size: ${pageSize} portrait;
}
.book-colophon {
  padding-top: ${colophonPadding[pageSize]};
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
  const pageSize = options.pageSize ?? "A5";
  const browsersPath = path.join(projectRoot, ".browsers");
  const browserExecutable = resolveLocalBrowserExecutable();

  // 一時ビルドディレクトリの作成
  const buildId = `job_${Date.now()}`;
  const tempDir = path.join(projectRoot, ".build-temp", buildId);
  const assetsDir = path.join(tempDir, "assets");
  ensureDirectoryExists(assetsDir);

  try {
    // 1. Markdown から組版用 HTML へのコンパイル
    const { html, metadata, toc, hasMath } = await compileMarkdownToBookHtml({
      inputPath: options.inputPath,
      assetsDir,
      fontsCssHref: "./fonts.css",
      themeCssHref: "./theme.css",
      browsersPath,
      browserExecutable,
    });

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

    // 3. Vivliostyle + ローカル Chromium による CSS Paged Media 組版・PDF出力
    await vivliostyleBuild({
      input: htmlPath,
      output: [
        {
          path: options.outputPath,
          format: "pdf",
          renderMode: "local",
        },
      ],
      singleDoc: true,
      size: pageSize,
      executableBrowser: browserExecutable,
      logLevel: "info",
      viteConfigFile: false,
      vite: {
        server: {
          fs: {
            allow: [projectRoot, tempDir],
          },
        },
      },
    });

    // 4. PDFメタデータの付与とページ数取得
    const pageCount = await enrichPdfMetadata(options.outputPath, metadata);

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
      console.log(`  [情報] デバッグ用中間HTMLを保持しました: ${tempDir}`);
    }
  }
}
