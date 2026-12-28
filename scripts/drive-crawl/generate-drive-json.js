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

// 🔐 Auth
//
// googleapis silently falls back to Application Default Credentials when the
// key file is missing or empty, which surfaces as "Method doesn't allow
// unregistered callers" from inside the first files.list() — a misleading
// error that looks like a Drive permission problem. Fail here instead, with
// the thing that is actually wrong.
const KEY_FILE = "service-account.json";
if (!fs.existsSync(KEY_FILE)) {
  console.error(
    `❌ ${KEY_FILE} not found in ${process.cwd()}. The crawl needs a Google ` +
      `service-account key with the Drive folders shared to its client_email.`
  );
  process.exit(1);
}
let serviceAccount;
try {
  serviceAccount = JSON.parse(fs.readFileSync(KEY_FILE, "utf8"));
} catch (err) {
  console.error(
    `❌ ${KEY_FILE} is not valid JSON (${err.message}). In CI this usually ` +
      `means the SERVICE_ACCOUNT secret is empty or truncated.`
  );
  process.exit(1);
}
if (!serviceAccount.client_email || !serviceAccount.private_key) {
  console.error(
    `❌ ${KEY_FILE} has no client_email / private_key. In CI this usually ` +
      `means the SERVICE_ACCOUNT secret holds something other than the key JSON.`
  );
  process.exit(1);
}

const auth = new google.auth.GoogleAuth({
  keyFile: KEY_FILE,
  scopes: ["https://www.googleapis.com/auth/drive.readonly"],
});

const drive = google.drive({ version: "v3", auth });

const FIELDS = "id, name, mimeType, createdTime, modifiedTime, size, md5Checksum, shortcutDetails";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
      if (attempt > MAX_RETRIES) {
        console.error(`❌ ${label} failed after ${MAX_RETRIES} retries:`, err.message);
        throw err;
      }
      const delay = Math.min(BASE_DELAY_MS * 2 ** (attempt - 1), MAX_DELAY_MS);
      console.warn(`⚠️ ${label} failed (attempt ${attempt}/${MAX_RETRIES}): ${err.message} — retrying in ${delay}ms`);
      await sleep(delay);
    }
  }
}

// 🔁 Prevent duplicates (for shortcuts)
const seen = new Set();

async function fetchFileMetadata(fileId) {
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
    if (!targetId) return null;
    try {
      const target = await fetchFileMetadata(targetId);
      if (!target || target.trashed) return null;
      current = target;
    } catch (err) {
      console.warn(`⚠️ Shortcut target ${targetId} ("${file.name}") could not be resolved: ${err.message}`);
      return null;
    }
  }
  return current.mimeType === DRIVE_SHORTCUT_MIME ? null : current;
}

async function buildFileNode(file, currentPath) {
  let record = file;
  if (needsMetadataBackfill(record)) {
    try {
      const fullMeta = await fetchFileMetadata(record.id);
      record = mergeDriveMetadata(record, fullMeta);
    } catch (err) {
      console.warn(`⚠️ Could not backfill metadata for "${record.name}" (${record.id}): ${err.message}`);
    }
  }
  return {
    name: record.name,
    type: "file",
    id: record.id,
    mimeType: record.mimeType,
    createdTime: record.createdTime ?? null,
    modifiedTime: record.modifiedTime ?? null,
    size: parseByteSize(record.size),
    md5Checksum: normalizeMd5Checksum(record.md5Checksum),
    path: currentPath,
  };
}

// 🔁 Recursive crawl
async function getFolder(folderId, currentPath = "") {
  let files = [];
  let pageToken = null;

  do {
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
      `files.list(${folderId})`
    );

    files = files.concat(res.data.files ?? []);
    pageToken = res.data.nextPageToken;
  } while (pageToken);

  const children = [];

  for (const file of files) {
    // 🔥 HANDLE SHORTCUT (including Shared Drive targets and chained shortcuts)
    if (file.mimeType === DRIVE_SHORTCUT_MIME) {
      const targetId = file.shortcutDetails?.targetId;
      const targetMime = file.shortcutDetails?.targetMimeType;

      if (!targetId) {
        console.warn(`⚠️ Skipping shortcut "${file.name}" with missing targetId`);
        continue;
      }

      // 📂 Shortcut → Folder
      if (targetMime === DRIVE_FOLDER_MIME) {
        const newPath = currentPath
          ? `${currentPath} / ${file.name}`
          : file.name;

        children.push({
          name: file.name,
          type: "folder",
          children: await getFolder(targetId, newPath),
        });
      }

      // 📄 Shortcut → File
      else {
        const resolved = await resolveShortcutTarget(file);
        if (!resolved) continue;
        if (resolved.mimeType === DRIVE_FOLDER_MIME) {
          const newPath = currentPath
            ? `${currentPath} / ${file.name}`
            : file.name;
          children.push({
            name: file.name,
            type: "folder",
            children: await getFolder(resolved.id, newPath),
          });
          continue;
        }
        if (seen.has(resolved.id)) continue;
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
        children: await getFolder(file.id, newPath),
      });
    }

    // 📄 Normal file (with automatic size/md5Checksum backfill if files.list omitted either)
    else {
      if (seen.has(file.id)) continue;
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
    const rootChildren = await getFolder(NEW_ROOT_FOLDER_ID, "Lambda Prep");

    const outDir = "./output";
    fs.mkdirSync(outDir, { recursive: true });

    for (const child of rootChildren) {
      if (child.type !== "folder") continue;
      const key = child.name.trim().toLowerCase();

      const slug = CLASS_FOLDER_TO_SLUG[key];
      if (!slug) {
        console.log(`⚠️ Unrecognized top-level folder, skipping: "${child.name}"`);
        continue;
      }

      const classOutDir = path.join(outDir, slug);
      fs.mkdirSync(classOutDir, { recursive: true });

      const cisce = child.children.find(f => f.type === "folder" && f.name.toLowerCase().includes("cisce"));
      const community = child.children.find(f => f.type === "folder" && f.name.toLowerCase().includes("community"));

      if (cisce) {
        fs.writeFileSync(path.join(classOutDir, "cisce.json"), JSON.stringify(cisce, null, 2));
        console.log(`✅ ${slug}/cisce.json created`);
      } else {
        console.log(`⚠️ "${child.name}": CISCE Resources folder not found`);
      }

      if (community) {
        fs.writeFileSync(path.join(classOutDir, "community.json"), JSON.stringify(community, null, 2));
        console.log(`✅ ${slug}/community.json created`);
      } else {
        console.log(`⚠️ "${child.name}": Community Resources folder not found`);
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
    console.log(
      `✅ search-index.json created (${stats.totalFiles} files · ` +
        `binary MD5 ${stats.binaryWithMd5}/${stats.binaryFiles} [${stats.binaryCoveragePct}%] · ` +
        `${stats.binaryMissingMd5} binary missing · ${stats.workspaceFiles} native Google Docs skipped · ` +
        `${stats.missingSize} missing size)`
    );
  } catch (err) {
    console.error("❌ Error:", err.message);
    process.exitCode = 1;
  }
})();
