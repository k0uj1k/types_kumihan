import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { KumihanOptions } from "./types.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, "..");

/**
 * ワークスペース内から `*_読み物版.md` を再帰的に探索する関数
 */
function findReadingMarkdownFiles(rootDir: string): string[] {
  const results: string[] = [];
  const ignoredDirs = new Set([
    ".agy",
    "node_modules",
    ".pnpm-store",
    ".pnpm-cache",
    ".browsers",
    ".build-temp",
    "fonts",
    ".git",
    "dist",
    "output",
  ]);

  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name)) {
          walk(path.join(dir, entry.name));
        }
      } else if (entry.isFile() && entry.name.endsWith("_読み物版.md")) {
        results.push(path.join(dir, entry.name));
      }
    }
  };

  walk(rootDir);
  return results.sort();
}

/**
 * CLI引数を解析する関数
 */
function parseCliArgs(argv: string[]): {
  targets: string[];
  outputPath?: string;
  pageSize: "A5" | "A4" | "B5";
  keepHtml: boolean;
  force: boolean;
} {
  const targets: string[] = [];
  let outputPath: string | undefined;
  let pageSize: "A5" | "A4" | "B5" = "A5";
  let keepHtml = false;
  let force = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    } else if (arg === "-o" || arg === "--output") {
      outputPath = argv[++i];
    } else if (arg === "-s" || arg === "--size") {
      const sizeVal = (argv[++i] || "A5").toUpperCase();
      if (sizeVal === "A5" || sizeVal === "A4" || sizeVal === "B5") {
        pageSize = sizeVal;
      } else {
        throw new Error(`未対応の判型サイズです: ${sizeVal}（A5 / A4 / B5 のいずれかを指定してください）`);
      }
    } else if (arg === "-f" || arg === "--force") {
      force = true;
    } else if (arg === "--keep-html") {
      keepHtml = true;
    } else if (arg === "-h" || arg === "--help") {
      printUsage();
      process.exit(0);
    } else if (!arg.startsWith("-")) {
      targets.push(arg);
    }
  }

  return { targets, outputPath, pageSize, keepHtml, force };
}

/**
 * ヘルプメッセージを表示する関数
 */
function printUsage(): void {
  console.log(`
使い方:
  pnpm run kumihan -- [入力ファイルまたはフォルダ] [オプション]

説明:
  引数を省略した場合、ワークスペース内の「*_読み物版.md」を自動検出して組版・PDF化します。
  既に該当のPDFファイルが存在するフォルダは自動的にスキップされます（上書きする場合は --force を指定）。

オプション:
  -o, --output <path>   出力先PDFパス（省略時は原稿と同じフォルダに同名.pdfを出力）
  -s, --size <A5|A4|B5> 出力判型サイズ（既定: A5）
  -f, --force           既に該当PDFが存在する場合でもスキップせず強制的に再出力する
  --keep-html           デバッグ用に組版中間HTMLを .build-temp に残す
  -h, --help            このヘルプを表示
`);
}

/**
 * メイン実行処理
 */
async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));
  let inputFiles: string[] = [];

  if (parsed.targets.length === 0) {
    inputFiles = findReadingMarkdownFiles(projectRoot);
    if (inputFiles.length === 0) {
      console.error("エラー: ワークスペース内に「*_読み物版.md」が見つかりませんでした。ファイルパスを指定してください。");
      printUsage();
      process.exit(1);
    }
  } else {
    for (const target of parsed.targets) {
      const absTarget = path.resolve(process.cwd(), target);
      if (!fs.existsSync(absTarget)) {
        throw new Error(`指定されたパスが存在しません: ${absTarget}`);
      }
      const stat = fs.statSync(absTarget);
      if (stat.isDirectory()) {
        const found = findReadingMarkdownFiles(absTarget);
        if (found.length === 0) {
          throw new Error(`指定されたフォルダ内に「*_読み物版.md」が見つかりませんでした: ${absTarget}`);
        }
        inputFiles.push(...found);
      } else {
        inputFiles.push(absTarget);
      }
    }
  }

  if (parsed.outputPath && inputFiles.length > 1) {
    throw new Error("--output オプションは単一ファイルを変換する場合のみ指定できます。");
  }

  console.log(`============================================================`);
  console.log(`  types-kumihan: TypeScript 書籍組版システム（判型: ${parsed.pageSize}）`);
  console.log(`============================================================`);

  let builtCount = 0;
  let skippedCount = 0;
  const skippedDirs = new Set<string>();

  for (const inputPath of inputFiles) {
    const inputDir = path.dirname(inputPath);
    const defaultOut = path.join(
      inputDir,
      `${path.basename(inputPath, path.extname(inputPath))}.pdf`
    );
    const finalOutputPath = parsed.outputPath
      ? path.resolve(process.cwd(), parsed.outputPath)
      : defaultOut;

    // 既に該当のPDFが存在する場合はそのフォルダの処理をスキップ（--force 指定時を除く）
    if (!parsed.force && fs.existsSync(finalOutputPath) && fs.statSync(finalOutputPath).size > 0) {
      skippedCount += 1;
      if (!skippedDirs.has(inputDir)) {
        skippedDirs.add(inputDir);
        const relDir = path.relative(projectRoot, inputDir) || ".";
        console.log(`\n[スキップ] ${relDir}`);
        console.log(`  └─ 既に該当PDFが存在します: ${path.basename(finalOutputPath)}（再出力する場合は --force を指定）`);
      }
      continue;
    }

    const options: KumihanOptions = {
      inputPath,
      outputPath: finalOutputPath,
      pageSize: parsed.pageSize,
      keepHtml: parsed.keepHtml,
    };

    console.log(`\n[組版開始] ${path.relative(projectRoot, inputPath) || path.basename(inputPath)}`);
    const startTime = Date.now();
    const { renderMarkdownToPdf } = await import("./pdf/renderer.js");
    const result = await renderMarkdownToPdf(options);
    const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
    builtCount += 1;

    console.log(`  ├─ タイトル : ${result.metadata.title}`);
    console.log(`  ├─ 目次項目 : ${result.tocCount} 件`);
    console.log(`  ├─ 総ページ : ${result.pageCount} ページ（表紙・目次・奥付含む）`);
    console.log(`  ├─ 所要時間 : ${elapsedSec} 秒`);
    console.log(`  └─ 出力完了 : ${result.outputPath}`);
  }

  console.log(`\n------------------------------------------------------------`);
  console.log(`  完了サマリー : 新規・更新出力 ${builtCount} 件 / スキップ ${skippedCount} 件`);
  console.log(`------------------------------------------------------------`);
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n[組版エラー]", error instanceof Error ? error.message : error);
    process.exit(1);
  });
