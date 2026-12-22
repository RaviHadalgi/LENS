import cors from 'cors';
import express from 'express';

import sourceRoutes from './routes/source.routes';
import conversationRoutes from './routes/conversation.routes';
import lifeRoutes from './routes/life.routes';
import trackerRoutes from './routes/tracker.routes';
import { startDataBackupSchedule } from './services/data-backup.service';

const app = express();
const PORT = 3000;

app.use(cors());

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'lens-server',
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/sources', sourceRoutes);
app.use('/api/conversations', express.json(), conversationRoutes);
app.use('/api/life', lifeRoutes);
app.use('/api/tracker', trackerRoutes);

app.listen(PORT, () => {
  console.log(
    `LENS server running at http://localhost:${PORT}`,
  );
  startDataBackupSchedule();
});
