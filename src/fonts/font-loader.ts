import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, "../..");

/**
 * 欧文プロポーショナル・等幅の軽量 Variable Font パッケージ一覧
 */
const LATIN_FONT_SPECS = [
  "@fontsource-variable/source-serif-4/wght.css",
  "@fontsource-variable/inter/wght.css",
  "@fontsource-variable/jetbrains-mono/wght.css",
];

/**
 * プロジェクトローカルの fonts/ に配置された単一日本語 OpenType/TrueType フォント定義一覧
 */
const LOCAL_JP_FONTS = [
  { family: "Shippori Mincho", weight: "400", file: "ShipporiMincho-Regular.ttf" },
  { family: "Shippori Mincho", weight: "500", file: "ShipporiMincho-Medium.ttf" },
  { family: "Shippori Mincho", weight: "700", file: "ShipporiMincho-Bold.ttf" },
  { family: "Noto Sans JP", weight: "100 900", file: "NotoSansJP-VF.ttf" },
  { family: "BIZ UDPGothic", weight: "400", file: "BIZUDPGothic-Regular.ttf" },
  { family: "BIZ UDPGothic", weight: "700", file: "BIZUDPGothic-Bold.ttf" },
];

/**
 * ファイルパスを指定ディレクトリからの相対URL（または file:// URL）に変換するヘルパー関数
 */
function toCssUrl(absAssetPath: string, targetHtmlDir?: string, suffix = ""): string {
  if (targetHtmlDir) {
    const relFromHtml = path.relative(targetHtmlDir, absAssetPath).split(path.sep).join("/");
    return `url("${relFromHtml}${suffix}")`;
  }
  return `url("${pathToFileURL(absAssetPath).href}${suffix}")`;
}

/**
 * CSSファイル内の相対 url(...) を書き換える関数
 */
function rewriteCssAssetUrls(cssContent: string, cssFilePath: string, targetHtmlDir?: string): string {
  const cssDir = path.dirname(cssFilePath);
  return cssContent.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (fullMatch, _quote, rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (/^(data:|https?:|file:|#)/i.test(trimmed)) {
      return fullMatch;
    }
    const [cleanRelPath, suffix = ""] = trimmed.split(/(?=[?#])/);
    const absAssetPath = path.resolve(cssDir, cleanRelPath);
    return toCssUrl(absAssetPath, targetHtmlDir, suffix);
  });
}

/**
 * ローカルに配置された日本語単一TTFフォントと欧文フォント（必要に応じてKaTeX）の
 * 軽量・高速な @font-face CSS を生成する関数
 */
export function buildLocalFontsCss(targetHtmlDir?: string, options?: { includeKatex?: boolean }): string {
  const chunks: string[] = ["/* 自動生成: プロジェクトローカル隔離フォント定義 */"];

  // 1. 日本語単一TTFフォントの @font-face 生成（CSSルール数を最小化しOpenType機能を完全維持）
  const fontsDir = path.join(projectRoot, "fonts");
  for (const jp of LOCAL_JP_FONTS) {
    const fontPath = path.join(fontsDir, jp.file);
    if (fs.existsSync(fontPath)) {
      chunks.push(`@font-face {
  font-family: "${jp.family}";
  font-style: normal;
  font-weight: ${jp.weight};
  font-display: block;
  src: ${toCssUrl(fontPath, targetHtmlDir)} format("truetype");
}`);
    }
  }

  // 2. 欧文 Variable Font（和欧混植用）の読み込み
  for (const spec of LATIN_FONT_SPECS) {
    try {
      const resolvedCssPath = require.resolve(spec);
      const rawCss = fs.readFileSync(resolvedCssPath, "utf-8");
      let rewritten = rewriteCssAssetUrls(rawCss, resolvedCssPath, targetHtmlDir);

      // Source Serif 4 としっぽり明朝の字面比率を調和させる微調整
      if (spec.includes("source-serif-4")) {
        rewritten = rewritten.replace(
          /font-family:\s*['"]Source Serif 4 Variable['"];/g,
          (m) => `${m}\n  size-adjust: 103%;`
        );
      }
      chunks.push(`/* Source: ${spec} */\n${rewritten}`);
    } catch {
      // wght.css が無い場合は index.css にフォールバック
      try {
        const fallbackSpec = spec.replace(/\/wght\.css$/, "/index.css");
        const resolvedCssPath = require.resolve(fallbackSpec);
        const rawCss = fs.readFileSync(resolvedCssPath, "utf-8");
        chunks.push(rewriteCssAssetUrls(rawCss, resolvedCssPath, targetHtmlDir));
      } catch (err) {
        console.warn(`警告: 欧文フォント "${spec}" の読み込みをスキップしました:`, err);
      }
    }
  }

  // 3. 数式が含まれる原稿の場合のみ KaTeX スタイルを追加
  if (options?.includeKatex) {
    try {
      const katexCssPath = require.resolve("katex/dist/katex.min.css");
      const rawKatex = fs.readFileSync(katexCssPath, "utf-8");
      chunks.push(`/* KaTeX Math */\n${rewriteCssAssetUrls(rawKatex, katexCssPath, targetHtmlDir)}`);
    } catch (err) {
      console.warn("警告: KaTeX CSSの読み込みをスキップしました:", err);
    }
  }

  return chunks.join("\n\n");
}
