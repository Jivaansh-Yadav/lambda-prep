import { createServerFn } from "@tanstack/react-start";
import { resolveDuplicateFiles, type FileDuplicateReport } from "./resource-lookup-server";

/**
 * Returns duplicate MD5 sibling files and key provenance (`md5` | `alt_fingerprint` | `file_id`)
 * for a given resource ID directly from the in-memory catalog index (0 D1 reads/writes).
 */
export const getFileDuplicates = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown };
    if (typeof d?.fileId !== "string" || !d.fileId.trim()) {
      throw new Error("Missing fileId");
    }
    const fileId = d.fileId.trim();
    if (fileId.length > 128) throw new Error("Invalid fileId");
    return { fileId };
  })
  .handler(async ({ data }): Promise<FileDuplicateReport> => {
    return resolveDuplicateFiles(data.fileId);
  });
