import { createApp } from './app';
import { startDataBackupSchedule } from './services/data-backup.service';

const PORT = 3000;
createApp().listen(PORT, '127.0.0.1', () => {
  console.log(
    `LENS server running at http://localhost:${PORT}`,
  );
  startDataBackupSchedule();
});
