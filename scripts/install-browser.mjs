import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// プロジェクト直下の .browsers ディレクトリに Chromium を隔離インストールするスクリプト
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const browsersPath = path.join(rootDir, ".browsers");
const cliPath = path.join(rootDir, "node_modules", "playwright", "cli.js");

console.log(`ローカルブラウザ環境を構築中: ${browsersPath}`);
execFileSync(process.execPath, [cliPath, "install", "chromium"], {
  cwd: rootDir,
  stdio: "inherit",
  env: {
    ...process.env,
    PLAYWRIGHT_BROWSERS_PATH: browsersPath,
  },
});
console.log("ローカルブラウザ環境の構築が完了しました。");
