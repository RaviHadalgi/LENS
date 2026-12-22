import { resolve } from "node:path";
import {
  backupErrorMessage, createDataBackup, readBackupDirectory, readBackupKey, restoreDataBackup,
} from "./services/data-backup.service";

async function run(): Promise<void> {
  const [operation, folder, output] = process.argv.slice(2);
  if (operation === "create") {
    const directory = readBackupDirectory();
    if (!directory) {
      console.error("Set LENS_BACKUP_DIRECTORY in server/.env to enable backups.");
      process.exitCode = 1;
      return;
    }
    const saved = await createDataBackup(directory, readBackupKey());
    console.log(saved ? `Backup ready for Drive to sync: ${saved}` : "There are no LENS databases to back up yet.");
    return;
  }
  if (operation === "restore" && folder) {
    await restoreDataBackup(folder, readBackupKey(), output);
    console.log(`Recovered LENS data in ${resolve(output ?? "data")}.`);
    return;
  }
  console.error("Usage: npm run backup or npm run backup:restore -- <backup-folder> [new-data-directory]");
  process.exitCode = 1;
}

void run().catch((error: unknown) => {
  console.error(backupErrorMessage(error));
  process.exitCode = 1;
});
