import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { KumihanOptions } from "./types.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, "..");
const MAX_CONCURRENCY = 4;
const WORKER_RESULT_PREFIX = "@@KUMIHAN_RESULT@@";
const WORKER_ERROR_PREFIX = "@@KUMIHAN_ERROR@@";

/**
 * ワークスペース内または指定ディレクトリから組版対象の Markdown ファイルを探索する関数
 */
function findMarkdownFiles(
  rootDir: string,
  options: { readableOnly: boolean; subdirectoriesOnly: boolean; recursive: boolean }
): string[] {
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
    // Google Drive マウント（G:ドライブ等）および Windows システム隠しフォルダ除外
    ".shortcut-targets-by-id",
    ".file-revisions-by-id",
    ".Trash",
    ".Trash-1000",
    "$RECYCLE.BIN",
    "System Volume Information",
  ]);

  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn(`[警告] フォルダの読み取りをスキップしました (${dir}): ${msg}`);
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name)) {
          // -R (--recursive) 指定時は全階層、-d (--directory) のみの場合は直下のサブフォルダ（depth=1）まで探索
          const shouldDescend = options.recursive || (depth === 0 && options.subdirectoriesOnly);
          if (shouldDescend) {
            walk(path.join(dir, entry.name), depth + 1);
          }
        }
      } else if (entry.isFile()) {
        // -d (--directory) 指定時は探索ルート直下（depth === 0）のファイルを除外
        if (options.subdirectoriesOnly && depth === 0) {
          continue;
        }
        if (options.readableOnly) {
          if (entry.name.endsWith("_読み物版.md")) {
            results.push(path.join(dir, entry.name));
          }
        } else {
          const isProjectReadme = dir === projectRoot && entry.name.toLowerCase() === "readme.md";
          if (!isProjectReadme && entry.name.toLowerCase().endsWith(".md")) {
            results.push(path.join(dir, entry.name));
          }
        }
      }
    }
  };

  walk(rootDir, 0);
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
  readableOnly: boolean;
  subdirectoriesOnly: boolean;
  recursive: boolean;
  jobs: number;
  isWorker: boolean;
  workerPort?: number;
} {
  const targets: string[] = [];
  let outputPath: string | undefined;
  let pageSize: "A5" | "A4" | "B5" = "A4";
  let keepHtml = false;
  let force = false;
  let readableOnly = false;
  let subdirectoriesOnly = false;
  let recursive = false;
  let jobs = MAX_CONCURRENCY;
  let isWorker = false;
  let workerPort: number | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    } else if (arg === "-o" || arg === "--output") {
      outputPath = argv[++i];
    } else if (arg === "-s" || arg === "--size") {
      const sizeVal = (argv[++i] || "A4").toUpperCase();
      if (sizeVal === "A5" || sizeVal === "A4" || sizeVal === "B5") {
        pageSize = sizeVal;
      } else {
        throw new Error(`未対応の判型サイズです: ${sizeVal}（A5 / A4 / B5 のいずれかを指定してください）`);
      }
    } else if (arg === "-j" || arg === "--jobs") {
      const rawJobs = Number.parseInt(argv[++i] || "", 10);
      if (!Number.isFinite(rawJobs) || rawJobs < 1) {
        throw new Error(`並列数 (-j/--jobs) には 1〜${MAX_CONCURRENCY} の整数を指定してください`);
      }
      jobs = Math.min(rawJobs, MAX_CONCURRENCY);
    } else if (arg === "--worker") {
      isWorker = true;
    } else if (arg === "--port") {
      const p = Number.parseInt(argv[++i] || "", 10);
      if (Number.isFinite(p) && p > 0) {
        workerPort = p;
      }
    } else if (arg === "-r" || arg === "--readable") {
      readableOnly = true;
    } else if (arg === "-d" || arg === "--directory") {
      subdirectoriesOnly = true;
    } else if (arg === "-R" || arg === "--recursive") {
      recursive = true;
    } else if (arg === "-a" || arg === "--all-md") {
      readableOnly = false;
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

  return {
    targets,
    outputPath,
    pageSize,
    keepHtml,
    force,
    readableOnly,
    subdirectoriesOnly,
    recursive,
    jobs,
    isWorker,
    workerPort,
  };
}

/**
 * ヘルプメッセージを表示する関数
 */
function printUsage(): void {
  console.log(`
使い方:
  pnpm run kumihan -- [入力ファイルまたはフォルダ] [オプション]

説明:
  指定したフォルダ（省略時はワークスペースルート）の「*.md」を検出して組版・PDF化します。
  既定では対象ディレクトリ直下のみを検索します（サブフォルダも含める場合は -d や -R を指定してください）。
  「*_読み物版.md」のみを対象にしたい場合は -r (--readable) を指定してください。
  既に該当のPDFファイルが存在する場合は自動的にスキップされます（上書きする場合は --force を指定）。
  複数ファイルが対象の場合は最大 ${MAX_CONCURRENCY} 並列で高速処理します。

オプション:
  -r, --readable        「*_読み物版.md」のみを対象にする（省略時はすべての .md ファイルが対象）
  -d, --directory       サブディレクトリ内の .md ファイルのみを対象にする（探索ルート直下の .md は除外）
  -R, --recursive       サブフォルダを再帰的に探索して対象にする
  -j, --jobs <1-4>      同時並列実行数（既定・上限: ${MAX_CONCURRENCY}）
  -o, --output <path>   出力先PDFパス（省略時は原稿と同じフォルダに同名.pdfを出力）
  -s, --size <A5|A4|B5> 出力判型サイズ（既定: A4）
  -f, --force           既に該当PDFが存在する場合でもスキップせず強制的に再出力する
  --keep-html           デバッグ用に組版中間HTMLをカレントディレクトリの .build-temp に残す
  -h, --help            このヘルプを表示
`);
}

/**
 * OSから未使用のローカルTCPポート番号を1つ取得する関数（並列実行時のポート競合回避用）
 */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("空きポートの取得に失敗しました")));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

/**
 * 失敗時に生成された0バイトの不完全PDFを削除するヘルパー関数
 */
function cleanupEmptyPdf(pdfPath: string, hadExistingPdf: boolean): void {
  if (!hadExistingPdf && fs.existsSync(pdfPath)) {
    try {
      if (fs.statSync(pdfPath).size === 0) {
        fs.rmSync(pdfPath, { force: true });
      }
    } catch {
      // クリーンアップ失敗時は無視して継続
    }
  }
}

interface WorkerBuildSummary {
  title: string;
  tocCount: number;
  pageCount: number;
  outputPath: string;
}

/**
 * 独立した子プロセスで単一ファイルの組版・PDF出力を実行するワーカー起動関数
 */
function runWorkerProcess(params: {
  inputPath: string;
  outputPath: string;
  pageSize: "A5" | "A4" | "B5";
  keepHtml: boolean;
  port: number;
}): Promise<WorkerBuildSummary> {
  return new Promise((resolve, reject) => {
    const scriptPath = process.argv[1];
    const workerArgs = [
      ...process.execArgv,
      scriptPath,
      params.inputPath,
      "--worker",
      "-o",
      params.outputPath,
      "-s",
      params.pageSize,
      "--port",
      String(params.port),
    ];
    if (params.keepHtml) {
      workerArgs.push("--keep-html");
    }

    const child = spawn(process.execPath, workerArgs, {
      cwd: process.cwd(),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdoutBuf = "";
    let stderrBuf = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf-8");
    });

    child.on("error", (err) => {
      reject(err);
    });

    child.on("close", (code) => {
      const lines = stdoutBuf.split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (line.startsWith(WORKER_RESULT_PREFIX)) {
          try {
            const summary = JSON.parse(line.slice(WORKER_RESULT_PREFIX.length)) as WorkerBuildSummary;
            resolve(summary);
            return;
          } catch {
            // パース失敗時はフォールバックエラー処理へ
          }
        }
        if (line.startsWith(WORKER_ERROR_PREFIX)) {
          try {
            const errObj = JSON.parse(line.slice(WORKER_ERROR_PREFIX.length)) as { message?: string };
            reject(new Error(errObj.message || "ワーカー組版エラー"));
            return;
          } catch {
            // パース失敗時はフォールバックエラー処理へ
          }
        }
      }

      const fallbackMsg = stderrBuf.trim() || stdoutBuf.trim() || `ワーカープロセスが終了コード ${code} で終了しました`;
      reject(new Error(fallbackMsg));
    });
  });
}

/**
 * メイン実行処理
 */
async function main(): Promise<number> {
  const parsed = parseCliArgs(process.argv.slice(2));

  // 子プロセスワーカーモード：単一ファイルを組版し、構造化結果を標準出力に返却
  if (parsed.isWorker) {
    const inputPath = path.resolve(process.cwd(), parsed.targets[0]);
    const outputPath = parsed.outputPath
      ? path.resolve(process.cwd(), parsed.outputPath)
      : path.join(path.dirname(inputPath), `${path.basename(inputPath, path.extname(inputPath))}.pdf`);
    try {
      const { renderMarkdownToPdf } = await import("./pdf/renderer.js");
      const result = await renderMarkdownToPdf({
        inputPath,
        outputPath,
        pageSize: parsed.pageSize,
        keepHtml: parsed.keepHtml,
        port: parsed.workerPort,
        quiet: true,
      });
      const summary: WorkerBuildSummary = {
        title: result.metadata.title,
        tocCount: result.tocCount,
        pageCount: result.pageCount,
        outputPath: result.outputPath,
      };
      console.log(`${WORKER_RESULT_PREFIX}${JSON.stringify(summary)}`);
      return 0;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log(`${WORKER_ERROR_PREFIX}${JSON.stringify({ message })}`);
      return 1;
    }
  }

  let inputFiles: string[] = [];
  const failedItems: Array<{ target: string; reason: string }> = [];

  console.log(`============================================================`);
  console.log(`  types-kumihan: TypeScript 書籍組版システム（判型: ${parsed.pageSize}）`);
  console.log(`============================================================`);

  const targetPatternLabel = parsed.readableOnly ? "*_読み物版.md" : "*.md";
  const searchOptions = {
    readableOnly: parsed.readableOnly,
    subdirectoriesOnly: parsed.subdirectoriesOnly,
    recursive: parsed.recursive,
  };

  if (parsed.targets.length === 0) {
    inputFiles = findMarkdownFiles(projectRoot, searchOptions);
    if (inputFiles.length === 0) {
      console.error(`エラー: ワークスペース内に「${targetPatternLabel}」が見つかりませんでした。ファイルパスを指定してください。`);
      printUsage();
      return 1;
    }
  } else {
    for (const target of parsed.targets) {
      const absTarget = path.resolve(process.cwd(), target);
      if (!fs.existsSync(absTarget)) {
        const reason = `指定されたパスが存在しません: ${absTarget}`;
        console.error(`\n[エラー] ${target}\n  └─ ${reason}（次の対象へ進みます）`);
        failedItems.push({ target, reason });
        continue;
      }
      const stat = fs.statSync(absTarget);
      if (stat.isDirectory()) {
        const found = findMarkdownFiles(absTarget, searchOptions);
        if (found.length === 0) {
          const reason = `指定されたフォルダ内に「${targetPatternLabel}」が見つかりませんでした`;
          console.error(`\n[エラー] ${target}\n  └─ ${reason}（次の対象へ進みます）`);
          failedItems.push({ target, reason });
          continue;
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

  let builtCount = 0;
  let skippedCount = 0;

  interface BuildTaskItem {
    inputPath: string;
    relFile: string;
    finalOutputPath: string;
    hadExistingPdf: boolean;
  }
  const pendingTasks: BuildTaskItem[] = [];

  for (const inputPath of inputFiles) {
    const inputDir = path.dirname(inputPath);
    const relFile = path.relative(projectRoot, inputPath) || path.basename(inputPath);

    const defaultOut = path.join(
      inputDir,
      `${path.basename(inputPath, path.extname(inputPath))}.pdf`
    );
    const finalOutputPath = parsed.outputPath
      ? path.resolve(process.cwd(), parsed.outputPath)
      : defaultOut;

    const hadExistingPdf = fs.existsSync(finalOutputPath) && fs.statSync(finalOutputPath).size > 0;

    // 既に該当のPDFが存在する場合はスキップ（--force 指定時を除く）
    if (!parsed.force && hadExistingPdf) {
      skippedCount += 1;
      console.log(`\n[スキップ] ${relFile}`);
      console.log(`  └─ 既に該当PDFが存在します: ${path.basename(finalOutputPath)}（再出力する場合は --force を指定）`);
      continue;
    }

    pendingTasks.push({
      inputPath,
      relFile,
      finalOutputPath,
      hadExistingPdf,
    });
  }

  if (pendingTasks.length === 1 || parsed.jobs === 1) {
    // 単一タスクまたは並列数1の場合は同一プロセス内で直接実行
    for (const task of pendingTasks) {
      console.log(`\n[組版開始] ${task.relFile}`);
      const startTime = Date.now();
      try {
        const { renderMarkdownToPdf } = await import("./pdf/renderer.js");
        const result = await renderMarkdownToPdf({
          inputPath: task.inputPath,
          outputPath: task.finalOutputPath,
          pageSize: parsed.pageSize,
          keepHtml: parsed.keepHtml,
        });
        const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
        builtCount += 1;

        console.log(`  ├─ タイトル : ${result.metadata.title}`);
        console.log(`  ├─ 目次項目 : ${result.tocCount} 件`);
        console.log(`  ├─ 総ページ : ${result.pageCount} ページ（表紙・目次・奥付含む）`);
        console.log(`  ├─ 所要時間 : ${elapsedSec} 秒`);
        console.log(`  └─ 出力完了 : ${result.outputPath}`);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        failedItems.push({ target: task.relFile, reason });
        console.error(`  └─ [エラー] 組版に失敗しました（次の対象へ進みます）: ${reason}`);
        cleanupEmptyPdf(task.finalOutputPath, task.hadExistingPdf);
      }
    }
  } else if (pendingTasks.length > 1) {
    // 複数タスクは最大4並列のワーカープールで並列処理
    const workerCount = Math.min(parsed.jobs, MAX_CONCURRENCY, pendingTasks.length);
    console.log(`\n[並列実行] ${pendingTasks.length} 件を最大 ${workerCount} 並列で組版します...`);

    let nextTaskIndex = 0;
    const totalTasks = pendingTasks.length;

    const runWorkerSlot = async () => {
      while (nextTaskIndex < totalTasks) {
        const taskIdx = nextTaskIndex++;
        const task = pendingTasks[taskIdx];
        const seqLabel = `${taskIdx + 1}/${totalTasks}`;

        console.log(`\n[組版開始 ${seqLabel}] ${task.relFile}`);
        const startTime = Date.now();

        try {
          const port = await findFreePort();
          const summary = await runWorkerProcess({
            inputPath: task.inputPath,
            outputPath: task.finalOutputPath,
            pageSize: parsed.pageSize,
            keepHtml: parsed.keepHtml,
            port,
          });
          const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
          builtCount += 1;

          console.log(
            `\n[完了 ${seqLabel}] ${task.relFile}\n` +
              `  ├─ タイトル : ${summary.title}\n` +
              `  ├─ 目次項目 : ${summary.tocCount} 件\n` +
              `  ├─ 総ページ : ${summary.pageCount} ページ（表紙・目次・奥付含む）\n` +
              `  ├─ 所要時間 : ${elapsedSec} 秒\n` +
              `  └─ 出力完了 : ${summary.outputPath}`
          );
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          failedItems.push({ target: task.relFile, reason });
          console.error(
            `\n[エラー ${seqLabel}] ${task.relFile}\n` +
              `  └─ 組版に失敗しました（次の対象へ進みます）: ${reason}`
          );
          cleanupEmptyPdf(task.finalOutputPath, task.hadExistingPdf);
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorkerSlot()));
  }

  console.log(`\n------------------------------------------------------------`);
  console.log(
    `  完了サマリー : 新規・更新出力 ${builtCount} 件 / スキップ ${skippedCount} 件 / エラー ${failedItems.length} 件`
  );
  if (failedItems.length > 0) {
    console.log(`  エラー発生対象一覧:`);
    for (const item of failedItems) {
      console.log(`    - ${item.target}: ${item.reason.split(/\r?\n/)[0]}`);
    }
  }
  console.log(`------------------------------------------------------------`);

  return failedItems.length > 0 ? 1 : 0;
}

main()
  .then((exitCode) => {
    process.exit(exitCode);
  })
  .catch((error) => {
    console.error("\n[組版エラー]", error instanceof Error ? error.message : error);
    process.exit(1);
  });
