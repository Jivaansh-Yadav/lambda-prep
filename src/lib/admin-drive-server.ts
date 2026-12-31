import { createServerFn } from "@tanstack/react-start";
import {
  getDriveFileMetadataReadOnly,
  getDriveIntegrationConfig,
  isDriveFolder,
  isDriveId,
  listDriveFolderFiles,
  listDriveFolderFilesReadOnly,
  uploadDriveFile,
  renameDriveFile,
  trashDriveFile,
  createDriveFolder,
  hasOAuthCredentials,
  type DriveFileEntry,
} from "./drive-integration-server";
import { getFullSyncCatalogFiles } from "./resource-lookup-server";
import {
  buildDriveFileUrl,
  normalizeSyncMd5,
  sanitizePathSegment,
  sanitizeRelativeFolderPath,
  type LiveDriveEntry,
  type SyncFileEntry,
} from "./resource-sync";
import { requirePasscode } from "./admin-auth-server";

export type ManageResourcesResult =
  | { configured: true; files: DriveFileEntry[]; rootFolderUrl: string }
  | { configured: false; reason: string };

export const getManageResources = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { folderId?: unknown };
    if (d.folderId !== undefined && typeof d.folderId !== "string") throw new Error("Invalid folderId");
    if (typeof d.folderId === "string" && !isDriveId(d.folderId)) {
      throw new Error("Invalid folderId: expected a Drive folder ID");
    }
    return { folderId: d.folderId as string | undefined };
  })
  .handler(async ({ data }): Promise<ManageResourcesResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return {
        configured: false,
        reason:
          "Drive integration isn't configured yet. The admin needs to seed the drive_integration row (service account JSON + folder ID) in Neon.",
      };
    }

    try {
      const files = await listDriveFolderFiles(config, data.folderId);
      return {
        configured: true,
        files,
        rootFolderUrl: `https://drive.google.com/drive/folders/${encodeURIComponent(config.folderId)}`,
      };
    } catch (error) {
      return {
        configured: false,
        reason: `Could not list the Drive folder: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

export type UploadResourceResult =
  | { ok: true; file: DriveFileEntry }
  | { ok: false; reason: string };

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export const uploadResource = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected FormData");
    const file = data.get("file");
    const folderId = data.get("folderId");
    if (!(file instanceof File)) throw new Error("Missing file");
    if (folderId !== null && typeof folderId !== "string") throw new Error("Invalid folderId");
    if (typeof folderId === "string" && folderId && !isDriveId(folderId)) {
      throw new Error("Invalid folderId: expected a Drive folder ID");
    }
    return { file, folderId: (folderId as string | null) || undefined };
  })
  .handler(async ({ data }): Promise<UploadResourceResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Drive integration isn't configured yet." };
    }

    if (data.file.size > MAX_UPLOAD_BYTES) {
      return { ok: false, reason: `File is too large (max ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB).` };
    }

    try {
      const arrayBuffer = await data.file.arrayBuffer();
      const file = await uploadDriveFile(
        config,
        { name: data.file.name, mimeType: data.file.type || "application/octet-stream", data: arrayBuffer },
        data.folderId
      );
      return { ok: true, file };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

export type RenameResourceResult = { ok: true; file: DriveFileEntry } | { ok: false; reason: string };

export const renameResource = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown; newName?: unknown };
    if (typeof d?.fileId !== "string" || !isDriveId(d.fileId)) throw new Error("Invalid fileId");
    if (typeof d?.newName !== "string" || !d.newName.trim()) throw new Error("Missing newName");
    return { fileId: d.fileId, newName: d.newName.trim() };
  })
  .handler(async ({ data }): Promise<RenameResourceResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Drive integration isn't configured yet." };
    }

    try {
      const file = await renameDriveFile(config, data.fileId, data.newName);
      return { ok: true, file };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

export type DeleteResourceResult = { ok: true } | { ok: false; reason: string };

export const deleteResource = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown };
    if (typeof d?.fileId !== "string" || !isDriveId(d.fileId)) throw new Error("Invalid fileId");
    return { fileId: d.fileId };
  })
  .handler(async ({ data }): Promise<DeleteResourceResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Drive integration isn't configured yet." };
    }

    try {
      await trashDriveFile(config, data.fileId);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

export type CreateFolderResult = { ok: true; folder: DriveFileEntry } | { ok: false; reason: string };

export const createResourceFolder = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { name?: unknown; parentId?: unknown };
    if (typeof d?.name !== "string" || !d.name.trim()) throw new Error("Missing folder name");
    if (d.parentId !== undefined && (typeof d.parentId !== "string" || !isDriveId(d.parentId))) {
      throw new Error("Invalid parentId: expected a Drive folder ID");
    }
    return { name: d.name.trim(), parentId: d.parentId as string | undefined };
  })
  .handler(async ({ data }): Promise<CreateFolderResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Drive integration isn't configured yet." };
    }

    try {
      const folder = await createDriveFolder(config, data.name, data.parentId);
      return { ok: true, folder };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

export const getDriveWriteCapability = createServerFn({ method: "POST" })
  .validator(() => ({}))
  .handler(async (): Promise<{ hasOAuth: boolean }> => {
    await requirePasscode();
    const config = await getDriveIntegrationConfig();
    return { hasOAuth: hasOAuthCredentials(config) };
  });

export type AdminSyncCatalogResult = {
  files: SyncFileEntry[];
  generatedAt: string;
};

export const getAdminSyncCatalog = createServerFn({ method: "POST" })
  .validator(() => ({}))
  .handler(async (): Promise<AdminSyncCatalogResult> => {
    await requirePasscode();
    const files = await getFullSyncCatalogFiles();
    return { files, generatedAt: new Date().toISOString() };
  });

export type ScanExtraDriveSourceResult =
  | {
      ok: true;
      files: SyncFileEntry[];
      foldersScanned: number;
      truncated: boolean;
    }
  | { ok: false; reason: string };

const MAX_EXTRA_SCAN_DEPTH = 8;
const MAX_EXTRA_SCAN_FILES = 5000;

export const scanAdminExtraDriveSource = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = (data ?? {}) as {
      folderId?: unknown;
      label?: unknown;
      targetSubfolderPath?: unknown;
      extraSourceId?: unknown;
    };
    const folderId = typeof d.folderId === "string" ? d.folderId.trim() : "";
    if (!folderId || !/^[A-Za-z0-9_-]{1,200}$/.test(folderId)) {
      throw new Error("Enter a valid Google Drive folder link or ID.");
    }
    const label =
      typeof d.label === "string" && d.label.trim()
        ? d.label.trim().slice(0, 80)
        : "Extra Drive Folder";
    const targetSubfolderPath =
      typeof d.targetSubfolderPath === "string" && d.targetSubfolderPath.trim()
        ? sanitizeRelativeFolderPath(d.targetSubfolderPath.trim())
        : `Extra Sources/${sanitizePathSegment(label, "Extra Drive Folder")}`;
    const extraSourceId =
      typeof d.extraSourceId === "string" && d.extraSourceId.trim()
        ? d.extraSourceId.trim().slice(0, 64)
        : undefined;
    return { folderId, label, targetSubfolderPath, extraSourceId };
  })
  .handler(async ({ data }): Promise<ScanExtraDriveSourceResult> => {
    await requirePasscode();
    if (!isDriveId(data.folderId)) {
      return { ok: false, reason: "Invalid Google Drive folder ID." };
    }
    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Google Drive integration is not configured yet." };
    }

    const visitedFolders = new Set<string>();
    const seenFileIds = new Set<string>();
    const collected: SyncFileEntry[] = [];
    let foldersScanned = 0;
    let truncated = false;

    const walk = async (folderId: string, relFolderPath: string, depth: number) => {
      if (depth > MAX_EXTRA_SCAN_DEPTH || visitedFolders.has(folderId)) return;
      if (collected.length >= MAX_EXTRA_SCAN_FILES) {
        truncated = true;
        return;
      }
      visitedFolders.add(folderId);
      foldersScanned += 1;

      const children = await listDriveFolderFilesReadOnly(config, folderId, true);
      for (const child of children) {
        if (collected.length >= MAX_EXTRA_SCAN_FILES) {
          truncated = true;
          return;
        }
        if (isDriveFolder(child)) {
          const nextPath = `${relFolderPath}/${sanitizePathSegment(child.name, "Folder")}`;
          await walk(child.id, nextPath, depth + 1);
          continue;
        }
        if (seenFileIds.has(child.id)) continue;
        seenFileIds.add(child.id);

        const sizeNum = child.size ? Number(child.size) : NaN;
        const size = Number.isFinite(sizeNum) && sizeNum > 0 ? Math.trunc(sizeNum) : null;
        const safeFolder = sanitizeRelativeFolderPath(relFolderPath) || "Extra Sources";
        const safeName = sanitizePathSegment(child.name, child.id);

        collected.push({
          id: child.id,
          name: child.name,
          folderPath: safeFolder,
          relativePath: `${safeFolder}/${safeName}`,
          source: "extra",
          md5Checksum: normalizeSyncMd5(child.md5Checksum),
          size,
          mimeType: child.mimeType ?? null,
          createdTime: child.createdTime ?? null,
          modifiedTime: child.modifiedTime ?? null,
          driveUrl: child.webViewLink || buildDriveFileUrl(child.id),
          extraSourceId: data.extraSourceId,
        });
      }
    };

    try {
      await walk(data.folderId, data.targetSubfolderPath, 0);
      return { ok: true, files: collected, foldersScanned, truncated };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  });

function mapDriveEntryToLiveEntry(entry: DriveFileEntry): LiveDriveEntry {
  const sizeNum = entry.size ? Number(entry.size) : NaN;
  const size = Number.isFinite(sizeNum) && sizeNum > 0 ? Math.trunc(sizeNum) : null;
  const folder = isDriveFolder(entry);
  return {
    id: entry.id,
    name: entry.name,
    mimeType: entry.mimeType ?? null,
    isFolder: folder,
    size: folder ? null : size,
    md5Checksum: folder ? null : normalizeSyncMd5(entry.md5Checksum),
    createdTime: entry.createdTime ?? null,
    modifiedTime: entry.modifiedTime ?? null,
    driveUrl: entry.webViewLink || buildDriveFileUrl(entry.id),
  };
}

export type AdminDriveSyncRootResult =
  | {
      configured: true;
      rootFolderId: string;
      rootFolderName: string;
      rootFolderUrl: string;
      children: LiveDriveEntry[];
      fetchedAt: string;
      authMode: "oauth" | "service-account";
    }
  | { configured: false; reason: string };

export const getAdminDriveSyncRoot = createServerFn({ method: "POST" })
  .validator(() => ({}))
  .handler(async (): Promise<AdminDriveSyncRootResult> => {
    await requirePasscode();
    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { configured: false, reason: "Google Drive integration is not configured yet." };
    }
    try {
      const [meta, rawChildren] = await Promise.all([
        getDriveFileMetadataReadOnly(config, config.folderId, true),
        listDriveFolderFilesReadOnly(config, config.folderId, true),
      ]);
      const rootName = meta?.name?.trim() || "Google Drive";
      return {
        configured: true,
        rootFolderId: config.folderId,
        rootFolderName: rootName,
        rootFolderUrl: `https://drive.google.com/drive/folders/${encodeURIComponent(config.folderId)}`,
        children: rawChildren.map(mapDriveEntryToLiveEntry),
        fetchedAt: new Date().toISOString(),
        authMode: config.oauth ? "oauth" : "service-account",
      };
    } catch (error) {
      return {
        configured: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  });

export type AdminDriveSyncChildrenResult =
  | {
      ok: true;
      folderId: string;
      children: LiveDriveEntry[];
      fetchedAt: string;
    }
  | { ok: false; reason: string };

export const listAdminDriveSyncChildren = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = (data ?? {}) as { folderId?: unknown };
    const folderId = typeof d.folderId === "string" ? d.folderId.trim() : "";
    if (!folderId || !isDriveId(folderId)) {
      throw new Error("Invalid Google Drive folder ID.");
    }
    return { folderId };
  })
  .handler(async ({ data }): Promise<AdminDriveSyncChildrenResult> => {
    await requirePasscode();
    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Google Drive integration is not configured yet." };
    }
    try {
      const rawChildren = await listDriveFolderFilesReadOnly(config, data.folderId, true);
      return {
        ok: true,
        folderId: data.folderId,
        children: rawChildren.map(mapDriveEntryToLiveEntry),
        fetchedAt: new Date().toISOString(),
      };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  });
