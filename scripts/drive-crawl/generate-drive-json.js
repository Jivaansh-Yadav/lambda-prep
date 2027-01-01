import fs from "fs";
import path from "path";
import { google } from "googleapis";
import {
  DRIVE_FOLDER_MIME,
  DRIVE_SHORTCUT_MIME,
  mergeDriveMetadata,
  needsMetadataBackfill,
  normalizeMd5Checksum,
  parseByteSize,
  summarizeMd5Coverage,
} from "./metadata-utils.js";

const SCRIPT_START_MS = Date.now();
const MAX_STORED_WARNINGS = 25;

function elapsedLabel() {
  const s = ((Date.now() - SCRIPT_START_MS) / 1000).toFixed(1).padStart(6, " ");
  return `[+${s}s]`;
}

function logInfo(message) {
  console.log(`${elapsedLabel()} ${message}`);
}

const warnings = [];
let warningsCount = 0;

function logWarn(message) {
  warningsCount += 1;
  if (warnings.length < MAX_STORED_WARNINGS) {
    warnings.push(message);
  }
  console.warn(`${elapsedLabel()} ⚠️ ${message}`);
}

function logError(message) {
  console.error(`${elapsedLabel()} ❌ ${message}`);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 100 || idx === 0 ? 0 : 2)} ${units[idx]}`;
}

function formatDurationMs(ms) {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

// 🔐 Auth
//
// googleapis silently falls back to Application Default Credentials when the
// key file is missing or empty, which surfaces as "Method doesn't allow
// unregistered callers" from inside the first files.list() — a misleading
// error that looks like a Drive permission problem. Fail here instead, with
// the thing that is actually wrong.
const KEY_FILE = "service-account.json";
if (!fs.existsSync(KEY_FILE)) {
  logError(
    `${KEY_FILE} not found in ${process.cwd()}. The crawl needs a Google ` +
      `service-account key with the Drive folders shared to its client_email.`
  );
  process.exit(1);
}
let serviceAccount;
try {
  serviceAccount = JSON.parse(fs.readFileSync(KEY_FILE, "utf8"));
} catch (err) {
  logError(
    `${KEY_FILE} is not valid JSON (${err.message}). In CI this usually ` +
      `means the SERVICE_ACCOUNT secret is empty or truncated.`
  );
  process.exit(1);
}
if (!serviceAccount.client_email || !serviceAccount.private_key) {
  logError(
    `${KEY_FILE} has no client_email / private_key. In CI this usually ` +
      `means the SERVICE_ACCOUNT secret holds something other than the key JSON.`
  );
  process.exit(1);
}

logInfo(`🔐 Authenticated service account: ${serviceAccount.client_email}`);

const auth = new google.auth.GoogleAuth({
  keyFile: KEY_FILE,
  scopes: ["https://www.googleapis.com/auth/drive.readonly"],
});

const drive = google.drive({ version: "v3", auth });

const FIELDS = "id, name, mimeType, createdTime, modifiedTime, size, md5Checksum, shortcutDetails";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 📊 Verbose crawl metrics (written to output/crawl-report.json at end of job)
const metrics = {
  foldersVisited: 0,
  filesDiscovered: 0,
  filesUnique: 0,
  duplicatesSkipped: 0,
  apiListCalls: 0,
  apiGetCalls: 0,
  retries: 0,
  rateLimitHits: 0,
  shortcutsTotal: 0,
  folderShortcuts: 0,
  fileShortcuts: 0,
  brokenShortcuts: 0,
  md5BackfillAttempted: 0,
  md5BackfillRecovered: 0,
  md5BackfillFailed: 0,
  totalBytes: 0,
  mimeCounts: new Map(),
};

let lastHeartbeatFolders = 0;
let lastHeartbeatFiles = 0;

function maybeLogHeartbeat() {
  if (
    metrics.foldersVisited - lastHeartbeatFolders >= 25 ||
    metrics.filesUnique - lastHeartbeatFiles >= 500
  ) {
    lastHeartbeatFolders = metrics.foldersVisited;
    lastHeartbeatFiles = metrics.filesUnique;
    const elapsedSec = Math.max(0.1, (Date.now() - SCRIPT_START_MS) / 1000);
    const rate = (metrics.filesUnique / elapsedSec).toFixed(1);
    logInfo(
      `⏳ Progress: ${metrics.foldersVisited} folders · ${metrics.filesUnique} unique files (${rate}/s) · ` +
        `API list=${metrics.apiListCalls} get=${metrics.apiGetCalls} retries=${metrics.retries} · ` +
        `MD5 backfilled=${metrics.md5BackfillRecovered}/${metrics.md5BackfillAttempted} · ` +
        `size=${formatBytes(metrics.totalBytes)}`
    );
  }
}

// 🔁 Retry wrapper: every Drive API call goes through this so transient
// errors (rate limits, network blips, 5xx) get retried instead of aborting
// the whole crawl. Delay starts at 50ms and doubles each attempt
// (50ms, 100ms, 200ms, 400ms, ...), capped at MAX_DELAY_MS, up to
// MAX_RETRIES attempts before giving up and rethrowing.
const BASE_DELAY_MS = 50;
const MAX_DELAY_MS = 10_000;
const MAX_RETRIES = 6;

async function withRetry(fn, label = "request") {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      metrics.retries += 1;
      const msg = String(err?.message ?? err);
      if (/429|rate.?limit|quota|userRateLimitExceeded/i.test(msg)) {
        metrics.rateLimitHits += 1;
      }
      if (attempt > MAX_RETRIES) {
        logError(`${label} failed after ${MAX_RETRIES} retries: ${msg}`);
        throw err;
      }
      const delay = Math.min(BASE_DELAY_MS * 2 ** (attempt - 1), MAX_DELAY_MS);
      logWarn(`${label} failed (attempt ${attempt}/${MAX_RETRIES}): ${msg} — retrying in ${delay}ms`);
      await sleep(delay);
    }
  }
}

// 🔁 Prevent duplicates (for shortcuts)
const seen = new Set();

async function fetchFileMetadata(fileId) {
  metrics.apiGetCalls += 1;
  const res = await withRetry(
    () =>
      drive.files.get({
        fileId,
        fields: FIELDS,
        supportsAllDrives: true,
      }),
    `files.get(${fileId})`
  );
  return res.data;
}

async function resolveShortcutTarget(file, maxHops = 3) {
  let current = file;
  for (let hop = 0; hop < maxHops; hop += 1) {
    if (current.mimeType !== DRIVE_SHORTCUT_MIME) return current;
    const targetId = current.shortcutDetails?.targetId;
    if (!targetId) {
      metrics.brokenShortcuts += 1;
      logWarn(`Shortcut "${file.name}" missing targetId`);
      return null;
    }
    try {
      const target = await fetchFileMetadata(targetId);
      if (!target || target.trashed) {
        metrics.brokenShortcuts += 1;
        logWarn(`Shortcut "${file.name}" points to missing or trashed target ${targetId}`);
        return null;
      }
      current = target;
    } catch (err) {
      metrics.brokenShortcuts += 1;
      logWarn(`Shortcut target ${targetId} ("${file.name}") could not be resolved: ${err.message}`);
      return null;
    }
  }
  if (current.mimeType === DRIVE_SHORTCUT_MIME) {
    metrics.brokenShortcuts += 1;
    logWarn(`Shortcut "${file.name}" exceeded max hop depth (${maxHops})`);
    return null;
  }
  return current;
}

async function buildFileNode(file, currentPath) {
  let record = file;
  if (needsMetadataBackfill(record)) {
    metrics.md5BackfillAttempted += 1;
    try {
      const fullMeta = await fetchFileMetadata(record.id);
      const beforeMd5 = normalizeMd5Checksum(record.md5Checksum);
      const beforeSize = parseByteSize(record.size);
      record = mergeDriveMetadata(record, fullMeta);
      const afterMd5 = normalizeMd5Checksum(record.md5Checksum);
      const afterSize = parseByteSize(record.size);
      if ((beforeMd5 === null && afterMd5 !== null) || (beforeSize === null && afterSize !== null)) {
        metrics.md5BackfillRecovered += 1;
      }
    } catch (err) {
      metrics.md5BackfillFailed += 1;
      logWarn(`Could not backfill metadata for "${record.name}" (${record.id}): ${err.message}`);
    }
  }

  const size = parseByteSize(record.size);
  if (size !== null) {
    metrics.totalBytes += size;
  }
  const mime = record.mimeType || "unknown";
  metrics.mimeCounts.set(mime, (metrics.mimeCounts.get(mime) ?? 0) + 1);
  metrics.filesUnique += 1;
  maybeLogHeartbeat();

  return {
    name: record.name,
    type: "file",
    id: record.id,
    mimeType: record.mimeType,
    createdTime: record.createdTime ?? null,
    modifiedTime: record.modifiedTime ?? null,
    size,
    md5Checksum: normalizeMd5Checksum(record.md5Checksum),
    path: currentPath,
  };
}

// 🔁 Recursive crawl
async function getFolder(folderId, currentPath = "", depth = 0) {
  metrics.foldersVisited += 1;
  let files = [];
  let pageToken = null;
  let pages = 0;

  do {
    metrics.apiListCalls += 1;
    pages += 1;
    const res = await withRetry(
      () =>
        drive.files.list({
          q: `'${folderId}' in parents and trashed=false`,
          fields: `nextPageToken, files(${FIELDS})`,
          pageToken,
          pageSize: 1000,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
        }),
      `files.list(${folderId}, page=${pages})`
    );

    files = files.concat(res.data.files ?? []);
    pageToken = res.data.nextPageToken;
  } while (pageToken);

  if (depth <= 2) {
    logInfo(`📂 [d${depth}] ${currentPath || "(root)"} — ${files.length} items (${pages} page${pages === 1 ? "" : "s"})`);
  }
  maybeLogHeartbeat();

  const children = [];

  for (const file of files) {
    // 🔥 HANDLE SHORTCUT (including Shared Drive targets and chained shortcuts)
    if (file.mimeType === DRIVE_SHORTCUT_MIME) {
      metrics.shortcutsTotal += 1;
      const targetId = file.shortcutDetails?.targetId;
      const targetMime = file.shortcutDetails?.targetMimeType;

      if (!targetId) {
        metrics.brokenShortcuts += 1;
        logWarn(`Skipping shortcut "${file.name}" with missing targetId`);
        continue;
      }

      // 📂 Shortcut → Folder
      if (targetMime === DRIVE_FOLDER_MIME) {
        metrics.folderShortcuts += 1;
        const newPath = currentPath
          ? `${currentPath} / ${file.name}`
          : file.name;

        children.push({
          name: file.name,
          type: "folder",
          children: await getFolder(targetId, newPath, depth + 1),
        });
      }

      // 📄 Shortcut → File
      else {
        const resolved = await resolveShortcutTarget(file);
        if (!resolved) continue;
        if (resolved.mimeType === DRIVE_FOLDER_MIME) {
          metrics.folderShortcuts += 1;
          const newPath = currentPath
            ? `${currentPath} / ${file.name}`
            : file.name;
          children.push({
            name: file.name,
            type: "folder",
            children: await getFolder(resolved.id, newPath, depth + 1),
          });
          continue;
        }
        metrics.fileShortcuts += 1;
        metrics.filesDiscovered += 1;
        if (seen.has(resolved.id)) {
          metrics.duplicatesSkipped += 1;
          continue;
        }
        seen.add(resolved.id);
        children.push(await buildFileNode(resolved, currentPath));
      }

      continue;
    }

    // 📂 Normal folder
    if (file.mimeType === DRIVE_FOLDER_MIME) {
      const newPath = currentPath
        ? `${currentPath} / ${file.name}`
        : file.name;

      children.push({
        name: file.name,
        type: "folder",
        children: await getFolder(file.id, newPath, depth + 1),
      });
    }

    // 📄 Normal file (with automatic size/md5Checksum backfill if files.list omitted either)
    else {
      metrics.filesDiscovered += 1;
      if (seen.has(file.id)) {
        metrics.duplicatesSkipped += 1;
        continue;
      }
      seen.add(file.id);

      children.push(await buildFileNode(file, currentPath));
    }
  }

  // sort folders first
  children.sort((a, b) => {
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return children;
}

function summarizeTree(node) {
  let folders = 0;
  let files = 0;
  let bytes = 0;
  let binaryFiles = 0;
  let binaryWithMd5 = 0;
  const walk = (item) => {
    if (!item) return;
    if (item.type === "folder") {
      folders += 1;
      for (const child of item.children ?? []) walk(child);
      return;
    }
    if (item.type === "file") {
      files += 1;
      if (Number.isFinite(item.size)) bytes += item.size;
      const mime = typeof item.mimeType === "string" ? item.mimeType : "";
      if (!mime.startsWith("application/vnd.google-apps.")) {
        binaryFiles += 1;
        if (normalizeMd5Checksum(item.md5Checksum)) binaryWithMd5 += 1;
      }
    }
  };
  walk(node);
  return {
    folders,
    files,
    bytes,
    binaryFiles,
    binaryWithMd5,
    binaryCoveragePct: binaryFiles > 0 ? Number(((binaryWithMd5 / binaryFiles) * 100).toFixed(2)) : 100,
  };
}

// 🏁 Main: crawl the unified Lambda Prep Drive root. Its direct children are
// one folder per class ("ICSE - IX", "ICSE - X", "ISC - XI", "ISC - XII").
// Each class folder contains "CISCE Resources" (board publications:
// APF/CFQ/PYQP/SQP/Syllabus type-folders) and "Community Resources"
// (subject-named folders directly). Any other top-level folder is skipped.
const NEW_ROOT_FOLDER_ID = "1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc";

const CLASS_FOLDER_TO_SLUG = {
  "icse - ix": "icse-9",
  "icse - x": "icse-10",
  "isc - xi": "isc-11",
  "isc - xii": "isc-12",
};

(async () => {
  try {
    logInfo("============================================================");
    logInfo("🚀 Starting Lambda Prep Google Drive Crawl");
    logInfo(`📁 Root folder ID: ${NEW_ROOT_FOLDER_ID}`);
    logInfo("============================================================");

    const rootChildren = await getFolder(NEW_ROOT_FOLDER_ID, "Lambda Prep", 0);

    const outDir = "./output";
    fs.mkdirSync(outDir, { recursive: true });

    const byClass = {};

    for (const child of rootChildren) {
      if (child.type !== "folder") continue;
      const key = child.name.trim().toLowerCase();

      const slug = CLASS_FOLDER_TO_SLUG[key];
      if (!slug) {
        logWarn(`Unrecognized top-level folder, skipping: "${child.name}"`);
        continue;
      }

      const classOutDir = path.join(outDir, slug);
      fs.mkdirSync(classOutDir, { recursive: true });

      const cisce = child.children.find((f) => f.type === "folder" && f.name.toLowerCase().includes("cisce"));
      const community = child.children.find((f) => f.type === "folder" && f.name.toLowerCase().includes("community"));

      byClass[slug] = { cisce: null, community: null };

      if (cisce) {
        const s = summarizeTree(cisce);
        byClass[slug].cisce = s;
        fs.writeFileSync(path.join(classOutDir, "cisce.json"), JSON.stringify(cisce, null, 2));
        logInfo(
          `✅ ${slug}/cisce.json — ${s.files.toLocaleString()} files, ${s.folders} folders, ` +
            `${formatBytes(s.bytes)}, MD5 ${s.binaryWithMd5}/${s.binaryFiles} (${s.binaryCoveragePct}%)`
        );
      } else {
        logWarn(`"${child.name}": CISCE Resources folder not found`);
      }

      if (community) {
        const s = summarizeTree(community);
        byClass[slug].community = s;
        fs.writeFileSync(path.join(classOutDir, "community.json"), JSON.stringify(community, null, 2));
        logInfo(
          `✅ ${slug}/community.json — ${s.files.toLocaleString()} files, ${s.folders} folders, ` +
            `${formatBytes(s.bytes)}, MD5 ${s.binaryWithMd5}/${s.binaryFiles} (${s.binaryCoveragePct}%)`
        );
      } else {
        logWarn(`"${child.name}": Community Resources folder not found`);
      }
    }

    // 🔥 CREATE FLATTENED SEARCH INDEX (kept from the previous crawler, now
    // covering the whole new root in one flat list)
    function flattenTree(node, result = []) {
      if (node.type === "file") {
        result.push({
          name: node.name,
          id: node.id,
          path: node.path,
          mimeType: node.mimeType,
          createdTime: node.createdTime,
          modifiedTime: node.modifiedTime,
          size: parseByteSize(node.size),
          md5Checksum: normalizeMd5Checksum(node.md5Checksum),
        });
      }
      if (node.type === "folder" && node.children) {
        for (const child of node.children) {
          flattenTree(child, result);
        }
      }
      return result;
    }

    const flat = flattenTree({ type: "folder", children: rootChildren });
    fs.writeFileSync(path.join(outDir, "search-index.json"), JSON.stringify(flat, null, 2));
    const stats = summarizeMd5Coverage(flat);
    const durationMs = Date.now() - SCRIPT_START_MS;
    const throughputPerSec = Number((stats.totalFiles / Math.max(0.1, durationMs / 1000)).toFixed(1));
    const topMimeTypes = Array.from(metrics.mimeCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([mimeType, count]) => ({ mimeType, count }));

    const report = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      rootFolderId: NEW_ROOT_FOLDER_ID,
      durationMs,
      throughputFilesPerSec: throughputPerSec,
      foldersVisited: metrics.foldersVisited,
      filesDiscovered: metrics.filesDiscovered,
      filesTotal: stats.totalFiles,
      duplicatesSkipped: metrics.duplicatesSkipped,
      totalBytes: metrics.totalBytes,
      apiCalls: {
        list: metrics.apiListCalls,
        get: metrics.apiGetCalls,
        retries: metrics.retries,
        rateLimitHits: metrics.rateLimitHits,
      },
      shortcuts: {
        total: metrics.shortcutsTotal,
        folders: metrics.folderShortcuts,
        files: metrics.fileShortcuts,
        broken: metrics.brokenShortcuts,
      },
      md5: {
        ...stats,
        backfillAttempted: metrics.md5BackfillAttempted,
        backfillRecovered: metrics.md5BackfillRecovered,
        backfillFailed: metrics.md5BackfillFailed,
      },
      byClass,
      topMimeTypes,
      warningsCount,
      warnings,
    };

    fs.writeFileSync(path.join(outDir, "crawl-report.json"), JSON.stringify(report, null, 2));

    logInfo("============================================================");
    logInfo("📋 END-OF-CRAWL SUMMARY");
    logInfo("------------------------------------------------------------");
    logInfo(`  Duration:        ${formatDurationMs(durationMs)} (${throughputPerSec} files/s)`);
    logInfo(`  Folders crawled: ${metrics.foldersVisited.toLocaleString()}`);
    logInfo(`  Files crawled:   ${stats.totalFiles.toLocaleString()} unique (${metrics.filesDiscovered.toLocaleString()} seen, ${metrics.duplicatesSkipped} duplicates skipped)`);
    logInfo(`  Total size:      ${formatBytes(metrics.totalBytes)}`);
    logInfo(`  MD5 scanned:     ${stats.binaryWithMd5.toLocaleString()} / ${stats.binaryFiles.toLocaleString()} binary (${stats.binaryCoveragePct}%) · ${stats.binaryMissingMd5} missing`);
    logInfo(`  MD5 backfill:    attempted=${metrics.md5BackfillAttempted} · recovered=${metrics.md5BackfillRecovered} · failed=${metrics.md5BackfillFailed}`);
    logInfo(`  Google Docs:     ${stats.workspaceFiles} native Workspace items skipped`);
    logInfo(`  Missing size:    ${stats.missingSize}`);
    logInfo(`  API calls:       files.list=${metrics.apiListCalls} · files.get=${metrics.apiGetCalls} · retries=${metrics.retries} · rateLimits=${metrics.rateLimitHits}`);
    logInfo(`  Shortcuts:       total=${metrics.shortcutsTotal} (folders=${metrics.folderShortcuts}, files=${metrics.fileShortcuts}, broken=${metrics.brokenShortcuts})`);
    logInfo(`  Warnings:        ${warningsCount}`);
    logInfo(`  Top MIME types:  ${topMimeTypes.map((m) => `${m.mimeType}=${m.count}`).join(", ")}`);
    logInfo(`  Outputs:         output/search-index.json, output/crawl-report.json`);
    logInfo("============================================================");
  } catch (err) {
    logError(`Crawl aborted: ${err.message}`);
    process.exitCode = 1;
  }
})();
