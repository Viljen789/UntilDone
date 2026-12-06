import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildFirefoxManifest } from "../src/shared/browser-compat.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");

function parseArgs(argv) {
  let target = "all";
  let pack = false;

  for (const arg of argv) {
    if (arg === "--pack") {
      pack = true;
    } else if (arg.startsWith("--target=")) {
      target = arg.slice("--target=".length).trim().toLowerCase();
    }
  }

  if (!["chrome", "firefox", "all"].includes(target)) {
    throw new Error(`Invalid --target value "${target}". Expected chrome, firefox, or all.`);
  }

  return { target, pack };
}

function copyDirFiltered(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === ".DS_Store") continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirFiltered(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function buildTarget(targetName, chromeManifest, pack) {
  const targetDir = path.join(DIST_DIR, targetName);
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });

  copyDirFiltered(path.join(ROOT_DIR, "icons"), path.join(targetDir, "icons"));
  copyDirFiltered(path.join(ROOT_DIR, "src"), path.join(targetDir, "src"));

  const outManifest =
    targetName === "firefox" ? buildFirefoxManifest(chromeManifest) : chromeManifest;
  fs.writeFileSync(
    path.join(targetDir, "manifest.json"),
    `${JSON.stringify(outManifest, null, 2)}\n`,
    "utf8"
  );

  console.log(`Built ${targetName}: ${path.relative(ROOT_DIR, targetDir)}/`);

  if (pack) {
    const ext = targetName === "firefox" ? "xpi" : "zip";
    const version = chromeManifest.version || "0.0.0";
    const archiveName = `untildone-${targetName}-v${version}.${ext}`;
    const archivePath = path.join(DIST_DIR, archiveName);
    fs.rmSync(archivePath, { force: true });
    execFileSync("zip", ["-rq", archivePath, "."], { cwd: targetDir });
    const size = fs.statSync(archivePath).size;
    console.log(`Packed ${targetName}: ${path.relative(ROOT_DIR, archivePath)} (${formatBytes(size)})`);
  }
}

function main() {
  const { target, pack } = parseArgs(process.argv.slice(2));
  const manifestRaw = fs.readFileSync(path.join(ROOT_DIR, "manifest.json"), "utf8");
  const chromeManifest = JSON.parse(manifestRaw);

  fs.mkdirSync(DIST_DIR, { recursive: true });

  const targets = target === "all" ? ["chrome", "firefox"] : [target];
  for (const t of targets) {
    buildTarget(t, chromeManifest, pack);
  }
}

main();
