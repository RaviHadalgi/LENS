import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { dataDirectory, databaseNames } from "./database-paths";

const nonceLength = 12;
const tagLength = 16;
const hour = 60 * 60 * 1000;
const backupPrefix = "lens-backup-";
const manifestSchema = z.object({
  version: z.literal(1),
  createdAt: z.iso.datetime(),
  databases: z.array(z.enum(databaseNames)).min(1)
    .refine((names) => new Set(names).size === names.length),
});
type Manifest = z.infer<typeof manifestSchema>;

class BackupError extends Error {}

export function backupErrorMessage(error: unknown): string {
  return error instanceof BackupError ? error.message :
    "Could not complete the data backup operation. Check folder access, free space, and the backup files.";
}

export function readBackupKey(): Buffer {
  const key = process.env.LENS_BACKUP_KEY?.trim() ?? "";
  if (!/^[a-f0-9]{64}$/i.test(key)) {
    throw new BackupError("Set LENS_BACKUP_KEY in server/.env to a randomly generated 64-character hexadecimal key.");
  }
  return Buffer.from(key, "hex");
}

export function readBackupDirectory(): string | null {
  const directory = process.env.LENS_BACKUP_DIRECTORY?.trim();
  if (!directory) return null;
  if (!isAbsolute(directory)) {
    throw new BackupError("Use the full path to your backup folder in LENS_BACKUP_DIRECTORY.");
  }
  return directory;
}

function associatedData(manifest: Manifest, name: string): Buffer {
  return Buffer.from(JSON.stringify([manifest.version, manifest.createdAt, manifest.databases, name]));
}

async function encryptSnapshot(snapshot: string, destination: string, key: Buffer, context: Buffer): Promise<void> {
  const nonce = randomBytes(nonceLength);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: tagLength });
  cipher.setAAD(context);
  await pipeline(async function* () {
    yield nonce;
    for await (const chunk of createReadStream(snapshot)) yield cipher.update(chunk);
    yield cipher.final();
    yield cipher.getAuthTag();
  }, createWriteStream(destination, { flags: "wx", mode: 0o600 }));
}

async function decryptSnapshot(snapshot: string, destination: string, key: Buffer, context: Buffer): Promise<void> {
  const file = await open(snapshot, "r");
  try {
    const { size } = await file.stat();
    const nonce = Buffer.alloc(nonceLength);
    const tag = Buffer.alloc(tagLength);
    if (size <= nonceLength + tagLength ||
        (await file.read(nonce, 0, nonceLength, 0)).bytesRead !== nonceLength ||
        (await file.read(tag, 0, tagLength, size - tagLength)).bytesRead !== tagLength) {
      throw new BackupError("The backup is incomplete. Wait for Drive to finish syncing or try another copy.");
    }
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: tagLength });
    decipher.setAAD(context);
    decipher.setAuthTag(tag);
    try {
      await pipeline(
        file.createReadStream({ start: nonceLength, end: size - tagLength - 1, autoClose: false }),
        decipher,
        createWriteStream(destination, { flags: "wx", mode: 0o600 }),
      );
    } catch (error) {
      if (error instanceof Error && error.message.includes("authenticate")) {
        throw new BackupError("The backup could not be authenticated. Check the key and make sure the backup is complete.");
      }
      throw error;
    }
  } finally {
    await file.close();
  }
}

async function directoryPresent(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function createDataBackup(directory: string, key: Buffer, source = dataDirectory): Promise<string | null> {
  if (!await directoryPresent(directory)) {
    throw new BackupError("The configured backup folder is unavailable. Check Google Drive for desktop and the folder path.");
  }
  if (!await directoryPresent(source)) return null;
  const [backupRoot, sourceRoot] = await Promise.all([realpath(directory), realpath(source)]);
  const fromData = relative(sourceRoot, backupRoot);
  if (!fromData || (!isAbsolute(fromData) && fromData !== ".." && !fromData.startsWith(".." + sep))) {
    throw new BackupError("Choose a backup folder outside the live LENS data directory.");
  }

  const entries = new Set(await readdir(sourceRoot));
  const databases = Object.values(databaseNames).filter((name) => entries.has(name));
  if (!databases.length) return null;
  const manifest: Manifest = { version: 1, createdAt: new Date().toISOString(), databases };
  const destination = join(backupRoot, backupPrefix + manifest.createdAt.replaceAll(":", "-") + "-" + randomUUID());
  const local = await mkdtemp(join(tmpdir(), "lens-backup-work-"));
  let staging: string | undefined;
  try {
    staging = await mkdtemp(join(backupRoot, ".lens-backup-staging-"));
    for (const name of databases) {
      const snapshot = join(local, name);
      const database = new DatabaseSync(join(sourceRoot, name), { readOnly: true, timeout: 5000 });
      try {
        await backup(database, snapshot);
      } finally {
        database.close();
      }
      await encryptSnapshot(snapshot, join(staging, name + ".enc"), key, associatedData(manifest, name));
      await rm(snapshot);
    }
    await writeFile(join(staging, "manifest.json"), JSON.stringify(manifest), { mode: 0o600, flag: "wx" });
    await rename(staging, destination);
    staging = undefined;
    return destination;
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true });
    await rm(local, { recursive: true, force: true });
  }
}

export async function restoreDataBackup(backupFolder: string, key: Buffer, output = dataDirectory): Promise<void> {
  const target = resolve(output);
  if (await directoryPresent(target)) {
    throw new BackupError("The restore destination already exists. Choose a new directory to keep the current data.");
  }
  const metadata = await readFile(join(backupFolder, "manifest.json"), "utf8");
  const manifest = manifestSchema.parse(JSON.parse(metadata));
  const staging = await mkdtemp(join(dirname(target), ".lens-restore-"));
  try {
    for (const name of manifest.databases) {
      await decryptSnapshot(join(backupFolder, name + ".enc"), join(staging, name), key, associatedData(manifest, name));
      const database = new DatabaseSync(join(staging, name), { readOnly: true });
      try {
        if (database.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") {
          throw new BackupError("A restored database failed its integrity check.");
        }
      } finally {
        database.close();
      }
    }
    const published: string[] = [];
    await mkdir(target, { mode: 0o700 });
    try {
      for (const name of manifest.databases) {
        await rename(join(staging, name), join(target, name));
        published.push(name);
      }
    } catch (error) {
      for (const name of published) await rm(join(target, name), { force: true });
      await rmdir(target);
      throw error;
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export function startDataBackupSchedule(): void {
  let directory: string | null;
  let key: Buffer;
  try {
    directory = readBackupDirectory();
    if (!directory) return;
    key = readBackupKey();
  } catch (error) {
    console.error("LENS backups:", backupErrorMessage(error));
    return;
  }
  const target = directory;
  let running = false;
  const check = async () => {
    if (running) return;
    running = true;
    try {
      const entries = await readdir(target, { withFileTypes: true });
      const today = new Date().toISOString().slice(0, 10);
      if (entries.some((entry) => entry.isDirectory() && entry.name.startsWith(backupPrefix + today))) return;
      if (await createDataBackup(target, key)) console.log("LENS backup ready for Drive to sync.");
    } catch (error) {
      console.error("LENS backups:", backupErrorMessage(error));
    } finally {
      running = false;
    }
  };
  void check();
  setInterval(() => void check(), hour).unref();
}
