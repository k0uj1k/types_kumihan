import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, "../..");

/**
 * Mermaid v11 で構文エラーになりやすいクォートなし括弧付きノードラベル
 * （例: `KEM[鍵カプセル化機構 (KEM)]`）を安全に `KEM["鍵カプセル化機構 (KEM)"]` へ補正する関数
 */
export function sanitizeMermaidCode(code: string): string {
  const firstLine = code.trimStart().split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!/^(graph|flowchart)\b/i.test(firstLine)) {
    return code;
  }

  // 既に ["..."] でクォートされているノードは除外し、内部に () を含む角括弧ラベルをダブルクォートで囲む
  return code.replace(
    /([A-Za-z0-9_.-]+)\[(?!")([^\[\]\r\n]*?[()][^\[\]\r\n]*?)\]/g,
    (_match, nodeId: string, label: string) => {
      const escapedLabel = label.replace(/"/g, "#quot;");
      return `${nodeId}["${escapedLabel}"]`;
    }
  );
}

/**
 * Markdown内の ```mermaid コードブロックを検出し、ローカルブラウザと
 * ローカルの mermaid ライブラリを用いてベクターSVGへ事前レンダリングする関数
 */
export async function prerenderMermaidBlocks(
  markdownContent: string,
  browserExecutableOrEnv?: { browsersPath: string; executablePath?: string }
): Promise<string> {
  const mermaidBlockRegex = /```mermaid[ \t]*\r?\n([\s\S]*?)```/g;
  const matches = [...markdownContent.matchAll(mermaidBlockRegex)];
  if (matches.length === 0) {
    return markdownContent;
  }

  const mermaidScriptPath = require.resolve("mermaid/dist/mermaid.min.js");
  const notoSansPath = path.join(projectRoot, "fonts", "NotoSansJP-VF.ttf");
  const fontFaceCss = fs.existsSync(notoSansPath)
    ? `@font-face { font-family: "Noto Sans JP"; src: url("${pathToFileURL(notoSansPath).href}") format("truetype"); }`
    : "";

  const browser = await chromium.launch({
    headless: true,
    executablePath: browserExecutableOrEnv?.executablePath,
  });

  try {
    const renderedSvgs = new Array<string | null>(matches.length).fill(null);
    const maxMermaidConcurrency = Math.min(4, matches.length);
    let nextIdx = 0;

    // 同一ブラウザ内の複数タブで最大4並列までMermaid図を同時描画
    await Promise.all(
      Array.from({ length: maxMermaidConcurrency }, async () => {
        const workerPage = await browser.newPage();
        try {
          await workerPage.setContent(
            `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${fontFaceCss} body { font-family: "Noto Sans JP", sans-serif; }</style></head><body><div id="mount"></div></body></html>`
          );
          await workerPage.addScriptTag({ path: mermaidScriptPath });
          await workerPage.evaluate(async () => {
            await document.fonts.ready;
            // @ts-expect-error ブラウザ内のグローバル mermaid オブジェクト初期化
            window.mermaid.initialize({
              startOnLoad: false,
              theme: "neutral",
              fontFamily: '"Noto Sans JP", sans-serif',
              flowchart: {
                htmlLabels: true,
                curve: "basis",
              },
            });
          });

          while (nextIdx < matches.length) {
            const idx = nextIdx++;
            const rawCode = matches[idx][1].trim();
            const sanitizedCode = sanitizeMermaidCode(rawCode);
            try {
              const svgHtml = await workerPage.evaluate(
                async ({ id, code }) => {
                  // @ts-expect-error ブラウザ内のグローバル mermaid 描画呼び出し
                  const { svg } = await window.mermaid.render(id, code);
                  return svg as string;
                },
                { id: `mermaid-svg-${idx}`, code: sanitizedCode }
              );
              renderedSvgs[idx] = svgHtml;
            } catch (err) {
              console.warn(
                `  [警告] Mermaid図解 (#${idx + 1}) のSVG描画に失敗したためコード表示にフォールバックします:`,
                err instanceof Error ? err.message : err
              );
            }
          }
        } finally {
          await workerPage.close();
        }
      })
    );

    let updatedMarkdown = markdownContent;
    for (let i = 0; i < matches.length; i++) {
      const svgHtml = renderedSvgs[i];
      if (svgHtml) {
        const fullBlock = matches[i][0];
        const wrappedHtml = `<div class="mermaid-figure">\n${svgHtml}\n</div>`;
        updatedMarkdown = updatedMarkdown.replace(fullBlock, () => wrappedHtml);
      }
    }

    return updatedMarkdown;
  } finally {
    await browser.close();
  }
}
