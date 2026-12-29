import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project } from "./model";

const bucket = "ductledger-drawings";
const maxCompressed = 50_000_000;
const maxExpanded = 256_000_000;
const pageSize = 50;

export class BackupLimitError extends Error {}
export const isAutomatic = (key: string) => key.startsWith("auto_");
export const isBackfill = (key: string) => key.startsWith("auto_import_");

// Each upload is immutable. A second device can never silently replace a copy.
// An encoded label lets the list show Unicode names without fetching PDFs.
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const projectPrefix = new RegExp("^auto_(?:import_)?v2_(" + uuid + ")_", "i");
export function projectIdForKey(key: string) {
  return projectPrefix.exec(key)?.[1];
}

function fileName(project: Project, ticket?: string, backfill = false) {
  const { name, id: projectId } = project;
  const label = Array.from(name).slice(0, 85).join("");
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(label)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  // New keys carry the stable project ID so checking for changes only
  // downloads a listing. Old backups keep their existing names.
  const prefix = backfill ? "auto_import_" : "auto_";
  const tag = new RegExp("^" + uuid + "$", "i").test(projectId)
    ? "v2_" + projectId + "_"
    : "";
  const id = ticket ? prefix + tag + ticket : crypto.randomUUID();
  return id + "_" + encoded + ".gz";
}

function displayName(name: string) {
  try {
    const bytes = atob(
      name
        .replace(projectPrefix, "")
        .replace(/^auto_(?:import_)?/, "")
        .slice(37, -3)
        .replaceAll("-", "+")
        .replaceAll("_", "/"),
    );
    return (
      new TextDecoder().decode(
        Uint8Array.from(bytes, (c) => c.charCodeAt(0)),
      ) || name
    );
  } catch {
    return name;
  }
}

export function cloudBackups(client: SupabaseClient, userId: string) {
  if (!userId || userId.includes("/"))
    throw Error("Sign in to access cloud backups.");
  const files = client.storage.from(bucket);
  function path(name: string) {
    if (!/^[a-zA-Z0-9_-]+\.gz$/.test(name)) throw Error("Invalid backup name.");
    return userId + "/" + name;
  }

  return {
    async list(offset = 0, automaticOnly = false) {
      const { data, error } = await files.list(userId, {
        limit: pageSize + 1,
        ...(automaticOnly ? { search: "auto_" } : {}),
        offset,
        sortBy: { column: "created_at", order: "desc" },
      });
      if (error) throw error;
      return {
        more: data.length > pageSize,
        items: data.slice(0, pageSize).map((file) => ({
          key: file.name,
          name: displayName(file.name),
          created: file.created_at,
          bytes: Number(file.metadata?.size || 0),
        })),
      };
    },

    async upload(project: Project, ticket?: string, backfill = false) {
      const raw = new Blob([JSON.stringify(project)]);
      if (raw.size > maxExpanded)
        throw new BackupLimitError(
          "This project exceeds the 256 MB unpacked limit. Use a local backup.",
        );
      const compressed = await new Response(
        raw.stream().pipeThrough(new CompressionStream("gzip")),
      ).arrayBuffer();
      if (compressed.byteLength > maxCompressed)
        throw new BackupLimitError(
          "This backup exceeds 50 MB compressed. Use a local backup.",
        );
      const key = fileName(project, ticket, backfill);
      const { error } = await files.upload(path(key), compressed, {
        contentType: "application/gzip",
        cacheControl: "0",
        upsert: false,
      });
      if (error) {
        // The tab may have closed after Storage accepted this exact ticket.
        // Confirm the contents before treating a duplicate as a success.
        if (!ticket || (error.statusCode !== "409" && error.status !== 409))
          throw error;
        if (
          JSON.stringify(await this.download(key)) !== JSON.stringify(project)
        )
          throw error;
      }
      return key;
    },

    async download(key: string): Promise<unknown> {
      const { data, error } = await files.download(path(key));
      if (error) throw error;
      if (data.size > maxCompressed)
        throw Error("Backup exceeds the download limit.");
      let total = 0;
      const limited = data
        .stream()
        .pipeThrough(new DecompressionStream("gzip"))
        .pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              total += chunk.byteLength;
              if (total > maxExpanded)
                throw Error("Backup exceeds the unpacked limit.");
              controller.enqueue(chunk);
            },
          }),
        );
      return new Response(limited).json();
    },

    async remove(key: string, allowMissing = false) {
      const { data, error } = await files.remove([path(key)]);
      if (error) throw error;
      if (!data.length && !allowMissing)
        throw Error("Backup not found. Refresh the list.");
    },
  };
}

export type CloudBackups = ReturnType<typeof cloudBackups>;
export type BackupItem = Awaited<
  ReturnType<CloudBackups["list"]>
>["items"][number];
