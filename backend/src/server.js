import 'dotenv/config';
import { createServer } from 'http';
import app from './app.js';
import { setupOrderTrackingSocket } from './realtime/orderTracking.js';
import { setupChatSocket } from './realtime/chatPresence.js';
import { getAllowedOrigins } from './lib/appUrls.js';
import { startInactivitySuspensionJob } from './lib/accountInactivity.js';
import { invalidateAuthCacheForUser } from './middleware/requireAuth.js';
import { startReceiptEmailJob } from './lib/receiptEmails.js';
import { startDonationExpiryJob } from './lib/donationExpiry.js';

const port = process.env.PORT || 4000;



const allowedOrigins = getAllowedOrigins();





const httpServer = createServer(app);
const io = setupOrderTrackingSocket(httpServer, allowedOrigins);
setupChatSocket(io);





async function tryListen(startPort, attempts = 5) {
  let p = Number(startPort) || 4000;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await new Promise((resolve, reject) => {
        const onError = (err) => {
          httpServer.removeListener('listening', onListen);
          reject(err);
        };
        const onListen = () => {
          httpServer.removeListener('error', onError);
          resolve();
        };
        httpServer.once('error', onError);
        httpServer.once('listening', onListen);




        httpServer.listen(p, '0.0.0.0');
      });
      console.log(`HarvestLink API listening on port ${p}`);
      return p;
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        console.warn(`Port ${p} is in use, trying port ${p + 1}...`);
        p += 1;

        await new Promise((r) => setTimeout(r, 250));
        continue;
      }

      throw err;
    }
  }
  throw new Error(`Unable to bind to a port starting at ${startPort} after ${attempts} attempts.`);
}

tryListen(port).then(() => {
  const stopReceiptJob = startReceiptEmailJob({ initialDelayMs: 1000 });
  httpServer.once('close', stopReceiptJob);
  const stopDonationExpiryJob = startDonationExpiryJob({ initialDelayMs: 3000 });
  httpServer.once('close', stopDonationExpiryJob);
  const stopInactivityJob = startInactivitySuspensionJob({
    initialDelayMs: 5000,
    onSuspended: (userId) => {
      invalidateAuthCacheForUser(userId);
      for (const socket of io.sockets.sockets.values()) {
        if (socket.data.userId === userId) socket.disconnect(true);
      }
    },
  });
  httpServer.once('close', stopInactivityJob);
}).catch((err) => {


  console.error('Failed to start server:', err);
  process.exit(1);
});
