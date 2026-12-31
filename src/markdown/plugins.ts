import fs from "node:fs";
import path from "node:path";
import type { Element, ElementContent, Root as HastRoot, RootContent, Text as HastText } from "hast";
import { toString as hastToString } from "hast-util-to-string";
import type { Blockquote, Heading, List, Paragraph, Root as MdastRoot } from "mdast";
import { visit } from "unist-util-visit";
import { parse as parseYaml } from "yaml";
import type { BookMetadata, TocItem } from "../types.js";

/**
 * コードブロック外の :::column / :::note / :::tip / :::warning コンテナ記法を
 * 安全に HTML の <aside class="callout-box"> ブロックへ事前変換する関数
 * （remark-directive による時刻表記 "17:00" 等の誤変換を防ぐため専用処理を行う）
 */
export function preprocessContainerBlocks(markdown: string): string {
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  return segments
    .map((seg, idx) => {
      // 奇数インデックスはコードブロックなので無変換で保護
      if (idx % 2 === 1) return seg;

      return seg.replace(
        /^:::(column|note|info|tip|warning|caution)(?:\[([^\]]+)\]|[ \t]+([^\r\n]+))?\r?\n([\s\S]*?)^:::[ \t]*$/gm,
        (_match, rawType: string, bracketTitle?: string, spaceTitle?: string, body = "") => {
          const kind = rawType.toLowerCase();
          const isWarning = kind === "warning" || kind === "caution";
          const defaultTitle =
            kind === "warning" || kind === "caution"
              ? "注意・警告"
              : kind === "tip"
                ? "ヒント"
                : "コラム・補足";
          const title = (bracketTitle || spaceTitle || defaultTitle).trim();
          const boxClass = isWarning ? "callout-box callout-warning" : "callout-box callout-info";
          return `<aside class="${boxClass}">\n<div class="callout-title">${title}</div>\n<div class="callout-body">\n\n${body.trim()}\n\n</div>\n</aside>`;
        }
      );
    })
    .join("");
}

/**
 * Markdown AST (MDAST) から表紙用メタデータ・リード文を抽出し、
 * 本文側と重複しないように先頭要素や不要な区切り線を整理するRemarkプラグイン
 */
export function remarkExtractMetadata(options: {
  fallbackTitle: string;
  onMetadata: (meta: BookMetadata) => void;
}) {
  return (tree: MdastRoot) => {
    let frontmatter: Record<string, unknown> = {};
    let extractedTitle = "";
    let extractedSubtitle = "";
    let extractedLead = "";
    let extractedDate = "";
    const metaItems: BookMetadata["metaItems"] = [];

    const indicesToRemove = new Set<number>();

    // 1. YAML Frontmatter の確認
    for (let i = 0; i < tree.children.length; i++) {
      const node = tree.children[i];
      if (node.type === "yaml") {
        try {
          const parsed = parseYaml(node.value);
          if (parsed && typeof parsed === "object") {
            frontmatter = parsed as Record<string, unknown>;
          }
        } catch {
          // YAML構文エラー時は無視してフォールバックを使用
        }
        indicesToRemove.add(i);
        break;
      }
    }

    // 2. 本文先頭の H1 タイトル・導入段落・メタリスト・先頭区切り線を検出
    let foundH1 = false;
    for (let i = 0; i < tree.children.length; i++) {
      if (indicesToRemove.has(i)) continue;
      const node = tree.children[i];

      if (!foundH1 && node.type === "heading" && node.depth === 1) {
        extractedTitle = extractMdastPlainText(node);
        indicesToRemove.add(i);
        foundH1 = true;
        continue;
      }

      if (foundH1) {
        if (node.type === "heading" && node.depth >= 2) {
          break;
        }
        if (node.type === "paragraph" && !extractedLead) {
          extractedLead = extractMdastPlainText(node);
          indicesToRemove.add(i);
          continue;
        }
        if (node.type === "list") {
          const parsedList = extractMetaListItems(node);
          if (parsedList.length > 0) {
            metaItems.push(...parsedList);
            indicesToRemove.add(i);
            continue;
          }
        }
        if (node.type === "thematicBreak") {
          indicesToRemove.add(i);
          break;
        }
      } else {
        break;
      }
    }

    if (indicesToRemove.size > 0) {
      tree.children = tree.children.filter((_, idx) => !indicesToRemove.has(idx));
    }

    // 原稿内に手書きされた「## 目次」/「## Contents」/「## Table of Contents」セクションを自動除去
    // （自動生成される目次ページとの重複表示を防ぐ）
    tree.children = removeManualTocSections(tree.children);

    // 見出し（H2・H3）直前の不要な <hr> (thematicBreak) を除去して二重罫線・空白ページを防ぐ
    tree.children = tree.children.filter((node, idx, arr) => {
      if (node.type === "thematicBreak") {
        const nextNode = arr[idx + 1];
        if (nextNode && nextNode.type === "heading" && (nextNode.depth === 2 || nextNode.depth === 3)) {
          return false;
        }
      }
      return true;
    });

    // タイトル末尾の括弧書き日付（例：「…（2026年11月18日）」）を分離
    let rawTitle = String(frontmatter.title ?? (extractedTitle || options.fallbackTitle)).trim();
    const dateMatch = rawTitle.match(/[（(](\d{4}年\d{1,2}月\d{1,2}日|\d{4}-\d{2}-\d{2})[）)]$/);
    if (dateMatch) {
      extractedDate = dateMatch[1];
      rawTitle = rawTitle.slice(0, dateMatch.index).trim();
    }

    if (typeof frontmatter.subtitle === "string") {
      extractedSubtitle = frontmatter.subtitle;
    }
    if (typeof frontmatter.date === "string") {
      extractedDate = frontmatter.date;
    }
    if (extractedDate) {
      metaItems.unshift({ label: "開催・記録日", value: extractedDate });
    }
    if (typeof frontmatter.author === "string" && frontmatter.author.trim()) {
      metaItems.unshift({ label: "著者・編者", value: frontmatter.author.trim() });
    }

    const runningTitle = rawTitle.length > 38 ? `${rawTitle.slice(0, 38)}…` : rawTitle;

    options.onMetadata({
      title: rawTitle,
      subtitle: extractedSubtitle || undefined,
      lead: typeof frontmatter.description === "string" ? frontmatter.description : extractedLead || undefined,
      author: typeof frontmatter.author === "string" ? frontmatter.author : undefined,
      date: extractedDate || undefined,
      metaItems,
      runningTitle,
    });
  };
}

/**
 * GitHub Alerts（> [!NOTE] 等）を書籍用コラム枠に変換するRemarkプラグイン
 */
export function remarkCalloutBoxes() {
  return (tree: MdastRoot) => {
    visit(tree, "blockquote", (node: Blockquote, index, parent) => {
      if (!parent || index === undefined || node.children.length === 0) return;
      const firstChild = node.children[0];
      if (firstChild.type !== "paragraph" || firstChild.children.length === 0) return;
      const firstInline = firstChild.children[0];
      if (firstInline.type !== "text") return;

      const alertMatch = firstInline.value.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*\n?/i);
      if (!alertMatch) return;

      const alertType = alertMatch[1].toUpperCase();
      const labelMap: Record<string, string> = {
        NOTE: "補足（NOTE）",
        TIP: "ヒント（TIP）",
        IMPORTANT: "重要（IMPORTANT）",
        WARNING: "注意（WARNING）",
        CAUTION: "警告（CAUTION）",
      };
      const isWarning = alertType === "WARNING" || alertType === "CAUTION";

      firstInline.value = firstInline.value.slice(alertMatch[0].length);
      if (!firstInline.value && firstChild.children.length === 1) {
        node.children.shift();
      }

      const data = (node.data || (node.data = {})) as Record<string, unknown>;
      data.hName = "aside";
      data.hProperties = {
        className: ["callout-box", isWarning ? "callout-warning" : "callout-info"],
      };
      node.children = [
        {
          type: "paragraph",
          data: { hName: "div", hProperties: { className: ["callout-title"] } },
          children: [{ type: "text", value: labelMap[alertType] ?? "補足" }],
        } as unknown as Paragraph,
        {
          type: "blockquote",
          data: { hName: "div", hProperties: { className: ["callout-body"] } },
          children: [...node.children],
        } as unknown as Blockquote,
      ];
    });
  };
}

/**
 * 指定された画像ファイルが見つからない場合、同一ディレクトリ内の `slide_<番号>_*` から
 * 対応するスライド画像を自動探索して補完するヘルパー関数
 */
function resolveSlideImageWithFallback(baseDir: string, rawPath: string): string | null {
  const directPath = path.isAbsolute(rawPath) ? rawPath : path.resolve(baseDir, rawPath);
  if (fs.existsSync(directPath)) {
    return directPath;
  }

  const baseName = path.basename(directPath);
  const slideMatch = baseName.match(/^(slide_\d+)_\d+(\.[a-z0-9]+)$/i);
  if (!slideMatch) {
    return null;
  }

  const targetDir = path.dirname(directPath);
  if (!fs.existsSync(targetDir)) {
    return null;
  }

  const prefix = `${slideMatch[1].toLowerCase()}_`;
  const ext = slideMatch[2].toLowerCase();
  const candidates = fs
    .readdirSync(targetDir)
    .filter((f) => f.toLowerCase().startsWith(prefix) && f.toLowerCase().endsWith(ext));

  if (candidates.length === 1) {
    console.log(`  [情報] 画像ファイル名を自動補完しました: ${baseName} -> ${candidates[0]}`);
    return path.join(targetDir, candidates[0]);
  }
  return null;
}

/**
 * HAST (HTML AST) 上で以下を一括処理するRehypeプラグイン：
 * 1. スライド参照用の blockquote（画像1枚〜複数枚）を <figure class="slide-figure"> に昇格
 * 2. CJK括弧付きの未解決 **太字**、ルビ記法（{漢字|かんじ} / ｜漢字《かんじ》）、傍点記法（《《強調》》）をHTML化
 * 3. ローカル画像をビルドディレクトリ内の assets/ へステージング（タイムスタンプずれの自動補完付き）
 * 4. ローカル別文書への相対リンクを無効化してVivliostyleの誤クロールを防止
 * 5. 目次（H2 / H3）の抽出
 */
export function rehypeKumihanEnhancer(options: {
  baseDir: string;
  assetsDir: string;
  onToc: (items: TocItem[]) => void;
}) {
  return (tree: HastRoot) => {
    const tocItems: TocItem[] = [];
    let imageCounter = 0;

    // 1. スライド参照 blockquote を <figure class="slide-figure"> に変換（複数枚スライド対応）
    visit(tree, "element", (node: Element, index, parent) => {
      if (!parent || index === undefined || node.tagName !== "blockquote") return;

      const images: Element[] = [];
      visit(node, "element", (child: Element) => {
        if (child.tagName === "img") {
          images.push(child);
        }
      });

      if (images.length >= 1) {
        const captionText = extractCaptionWithoutImages(node).trim();
        if (captionText) {
          const countClass =
            images.length === 1
              ? "slide-count-1"
              : images.length === 2
                ? "slide-count-2"
                : "slide-count-multi";

          const figureNode: Element = {
            type: "element",
            tagName: "figure",
            properties: { className: ["slide-figure", countClass] },
            children: [
              {
                type: "element",
                tagName: "div",
                properties: { className: ["slide-image-grid", countClass] },
                children: images.map((img) => ({
                  type: "element",
                  tagName: "div",
                  properties: { className: ["slide-image-wrapper"] },
                  children: [img],
                })),
              },
              {
                type: "element",
                tagName: "figcaption",
                properties: {},
                children: [{ type: "text", value: captionText }],
              },
            ],
          };
          parent.children[index] = figureNode;
        }
      }
    });

    // 2. ローカル画像をビルド用アセットディレクトリへステージングし、安全な相対URLに解決
    if (!fs.existsSync(options.assetsDir)) {
      fs.mkdirSync(options.assetsDir, { recursive: true });
    }
    visit(tree, "element", (node: Element) => {
      if (node.tagName === "img" && typeof node.properties?.src === "string") {
        const src = node.properties.src;
        if (!/^(https?:|data:)/i.test(src)) {
          const cleanSrc = decodeURIComponent(src.replace(/^file:\/\/\/?/i, ""));
          const resolvedPath = resolveSlideImageWithFallback(options.baseDir, cleanSrc);
          if (resolvedPath) {
            imageCounter += 1;
            const ext = path.extname(resolvedPath) || ".png";
            const safeFileName = `img_${String(imageCounter).padStart(3, "0")}${ext}`;
            const destPath = path.join(options.assetsDir, safeFileName);
            fs.copyFileSync(resolvedPath, destPath);
            node.properties.src = `./assets/${safeFileName}`;
          } else {
            console.warn(`  [警告] 画像ファイルが見つかりません: ${cleanSrc}`);
          }
        }
      }

      // ローカル別ファイル（.md等）への相対リンクはPDF単体閲覧時のエラーを防ぐためプレーン表示に変換
      if (node.tagName === "a" && typeof node.properties?.href === "string") {
        const href = node.properties.href.trim();
        if (!/^(#|https?:|mailto:|tel:)/i.test(href)) {
          node.tagName = "span";
          delete node.properties.href;
          node.properties.className = ["local-file-ref"];
        }
      }
    });

    // 3. CJK太字補完・ルビ・傍点のインライン変換（pre / code 内は除外）
    transformInlineTypography(tree);

    // 4. 目次（H2・H3）の収集
    visit(tree, "element", (node: Element) => {
      if (node.tagName === "h2" || node.tagName === "h3") {
        const id = String(node.properties?.id || "");
        const text = hastToString(node).trim();
        if (id && text) {
          tocItems.push({
            level: node.tagName === "h2" ? 2 : 3,
            id,
            text,
          });
        }
      }
    });

    options.onToc(tocItems);
  };
}

/**
 * 原稿本文内に手書きされた目次セクション（`## 目次` / `## Contents` 等＋直後のリスト）を除去するヘルパー関数
 * （types-kumihan が自動生成する目次ページとの二重表示を防ぐ）
 */
function removeManualTocSections(children: MdastRoot["children"]): MdastRoot["children"] {
  const tocHeadingPattern = /^(?:目次|table\s+of\s+contents|contents|toc)$/i;
  const result: MdastRoot["children"] = [];

  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node.type === "heading" && (node.depth === 2 || node.depth === 3)) {
      const headingText = extractMdastPlainText(node).trim();
      if (tocHeadingPattern.test(headingText)) {
        // 直後にリスト（目次項目）が続く場合のみ安全にセクションごと除去する
        let j = i + 1;
        let sawList = false;
        while (j < children.length) {
          const next = children[j];
          if (next.type === "list") {
            sawList = true;
            j++;
            continue;
          }
          if (next.type === "thematicBreak") {
            j++;
            break;
          }
          break;
        }
        if (sawList) {
          i = j - 1;
          continue;
        }
      }
    }
    result.push(node);
  }

  return result;
}

function extractMdastPlainText(node: Heading | Paragraph | any): string {
  let result = "";
  visit(node, (child: any) => {
    if (child.type === "text" || child.type === "inlineCode") {
      result += child.value;
    }
  });
  return result.trim();
}

function extractMetaListItems(listNode: List): BookMetadata["metaItems"] {
  const items: BookMetadata["metaItems"] = [];
  for (const item of listNode.children) {
    const raw = extractMdastPlainText(item);
    const match = raw.match(/^([^:：]{1,20})[:：]\s*(.+)$/);
    if (!match) {
      return [];
    }
    const label = match[1].trim();
    const value = match[2].trim();
    items.push({
      label,
      value,
      isUrl: /^https?:\/\//i.test(value),
    });
  }
  return items;
}

function extractCaptionWithoutImages(node: Element): string {
  const chunks: string[] = [];
  const walk = (el: ElementContent) => {
    if (el.type === "text") {
      chunks.push(el.value);
    } else if (el.type === "element" && el.tagName !== "img") {
      for (const child of el.children) {
        walk(child);
      }
    }
  };
  for (const child of node.children) {
    walk(child);
  }
  return chunks.join(" ").replace(/\s+/g, " ");
}

/**
 * テキストノード内の以下の記法をHTMLタグへ展開する再帰関数：
 * - **全角括弧等を含む太字** -> <strong>...</strong>（CommonMarkのCJK境界問題の補完）
 * - 《《傍点テキスト》》    -> <em class="sesame-emphasis">傍点テキスト</em>
 * - {親文字|ルビ}           -> <ruby>親文字<rt>ルビ</rt></ruby>
 * - ｜親文字《ルビ》        -> <ruby>親文字<rt>ルビ</rt></ruby>
 */
function transformInlineTypography(node: HastRoot | Element): void {
  if (
    node.type === "element" &&
    (node.tagName === "pre" || node.tagName === "code" || node.tagName === "script" || node.tagName === "style")
  ) {
    return;
  }

  if (!("children" in node) || !Array.isArray(node.children)) return;

  const nextChildren: RootContent[] = [];
  const pattern = /\*\*([^*\n]+?)\*\*|《《([^》\n]+)》》|\{([^|{}\n]+)\|([^{}\n]+)\}|[｜|]([^《\n]+)《([^》\n]+)》/g;

  for (const child of node.children) {
    if (child.type === "text") {
      const text = (child as HastText).value;
      pattern.lastIndex = 0;
      let lastIdx = 0;
      let match: RegExpExecArray | null;

      while ((match = pattern.exec(text)) !== null) {
        if (match.index > lastIdx) {
          nextChildren.push({ type: "text", value: text.slice(lastIdx, match.index) });
        }

        if (match[1] !== undefined) {
          // CommonMarkで残存した日本語括弧隣接の **太字**
          const strongElem: Element = {
            type: "element",
            tagName: "strong",
            properties: {},
            children: [{ type: "text", value: match[1] }],
          };
          transformInlineTypography(strongElem);
          nextChildren.push(strongElem);
        } else if (match[2] !== undefined) {
          // 傍点記法: 《《強調》》
          nextChildren.push({
            type: "element",
            tagName: "em",
            properties: { className: ["sesame-emphasis"] },
            children: [{ type: "text", value: match[2] }],
          });
        } else {
          // ルビ記法: {親|ルビ} または ｜親《ルビ》
          const baseText = match[3] ?? match[5] ?? "";
          const rubyText = match[4] ?? match[6] ?? "";
          nextChildren.push({
            type: "element",
            tagName: "ruby",
            properties: {},
            children: [
              { type: "text", value: baseText },
              {
                type: "element",
                tagName: "rt",
                properties: {},
                children: [{ type: "text", value: rubyText }],
              },
            ],
          });
        }
        lastIdx = pattern.lastIndex;
      }

      if (lastIdx === 0) {
        nextChildren.push(child);
      } else if (lastIdx < text.length) {
        nextChildren.push({ type: "text", value: text.slice(lastIdx) });
      }
    } else if (child.type === "element") {
      transformInlineTypography(child);
      nextChildren.push(child);
    } else {
      nextChildren.push(child);
    }
  }

  node.children = nextChildren as any;
}
