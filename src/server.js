import http from 'http';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { initSocketServer } from './sockets/index.js';

async function startServer() {
  await connectDatabase();

  const app = createApp();
  app.get('/', (req, res) => {
    res.status(200).json({
      success: true,
      message: 'Backend API is running successfully!'
    });
  });

  const httpServer = http.createServer(app);
  const io = initSocketServer(httpServer);
  app.set('io', io);

  httpServer.listen(env.port, () => {
    logger.info(`PulseWorks AI backend running on http://localhost:${env.port} (${env.nodeEnv})`);
  });

  const shutdown = async (signal) => {
    logger.info(`Received ${signal}. Shutting down gracefully...`);
    httpServer.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  logger.error('Fatal server startup error', { error: err.message, stack: err.stack });
  process.exit(1);
});
