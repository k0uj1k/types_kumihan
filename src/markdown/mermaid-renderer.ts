import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);

/**
 * Markdown内の ```mermaid コードブロックを検出し、ローカルブラウザと
 * ローカルの mermaid ライブラリを用いてベクターSVGへ事前レンダリングする関数
 * （Mermaidブロックが存在しない原稿では即座にそのまま返す）
 */
export async function prerenderMermaidBlocks(
  markdownContent: string,
  browserExecutableOrEnv?: { browsersPath: string; executablePath?: string }
): Promise<string> {
  const mermaidBlockRegex = /```mermaid\r?\n([\s\S]*?)```/g;
  const matches = [...markdownContent.matchAll(mermaidBlockRegex)];
  if (matches.length === 0) {
    return markdownContent;
  }

  const mermaidScriptPath = require.resolve("mermaid/dist/mermaid.min.js");
  const browser = await chromium.launch({
    headless: true,
    executablePath: browserExecutableOrEnv?.executablePath,
  });

  try {
    const page = await browser.newPage();
    await page.setContent(`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><div id="mount"></div></body></html>`);
    await page.addScriptTag({ path: mermaidScriptPath });
    await page.evaluate(() => {
      // @ts-expect-error ブラウザ内のグローバル mermaid オブジェクト初期化
      window.mermaid.initialize({
        startOnLoad: false,
        theme: "neutral",
        fontFamily: '"Inter Variable", "Noto Sans JP", "BIZ UDPGothic", sans-serif',
      });
    });

    let updatedMarkdown = markdownContent;
    for (let i = 0; i < matches.length; i++) {
      const fullBlock = matches[i][0];
      const diagramCode = matches[i][1].trim();
      const svgHtml = await page.evaluate(
        async ({ id, code }) => {
          // @ts-expect-error ブラウザ内のグローバル mermaid 描画呼び出し
          const { svg } = await window.mermaid.render(id, code);
          return svg as string;
        },
        { id: `mermaid-svg-${i}`, code: diagramCode }
      );

      const wrappedHtml = `<div class="mermaid-figure">\n${svgHtml}\n</div>`;
      updatedMarkdown = updatedMarkdown.replace(fullBlock, () => wrappedHtml);
    }

    return updatedMarkdown;
  } finally {
    await browser.close();
  }
}
