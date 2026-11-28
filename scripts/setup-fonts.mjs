import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// プロジェクトローカルの fonts/ ディレクトリに SIL OFL ライセンスの単一TTFフォントを取得・配置するスクリプト
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fontsDir = path.join(rootDir, "fonts");

const FONT_DOWNLOADS = [
  {
    name: "ShipporiMincho-Regular.ttf",
    url: "https://raw.githubusercontent.com/google/fonts/main/ofl/shipporimincho/ShipporiMincho-Regular.ttf",
  },
  {
    name: "ShipporiMincho-Medium.ttf",
    url: "https://raw.githubusercontent.com/google/fonts/main/ofl/shipporimincho/ShipporiMincho-Medium.ttf",
  },
  {
    name: "ShipporiMincho-Bold.ttf",
    url: "https://raw.githubusercontent.com/google/fonts/main/ofl/shipporimincho/ShipporiMincho-Bold.ttf",
  },
  {
    name: "NotoSansJP-VF.ttf",
    url: "https://raw.githubusercontent.com/google/fonts/main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf",
  },
  {
    name: "BIZUDPGothic-Regular.ttf",
    url: "https://raw.githubusercontent.com/google/fonts/main/ofl/bizudpgothic/BIZUDPGothic-Regular.ttf",
  },
  {
    name: "BIZUDPGothic-Bold.ttf",
    url: "https://raw.githubusercontent.com/google/fonts/main/ofl/bizudpgothic/BIZUDPGothic-Bold.ttf",
  },
];

async function main() {
  if (!fs.existsSync(fontsDir)) {
    fs.mkdirSync(fontsDir, { recursive: true });
  }

  for (const item of FONT_DOWNLOADS) {
    const dest = path.join(fontsDir, item.name);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 100_000) {
      console.log(`[スキップ] 既に存在します: ${item.name}`);
      continue;
    }
    console.log(`[取得中] ${item.name} ...`);
    const res = await fetch(item.url);
    if (!res.ok) {
      throw new Error(`フォント取得失敗 (${res.status}): ${item.url}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
    console.log(`  -> 保存完了 (${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
  }
  console.log("全ローカルフォントのセットアップが完了しました。");
}

main().catch((err) => {
  console.error("フォントセットアップエラー:", err);
  process.exit(1);
});
