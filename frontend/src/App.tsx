import { useEffect, useState } from 'react';
import { getHealth, type Health } from './api';
import { ConflictPanel } from './conflicts/ConflictPanel';
import { socket } from './socket';
import { RecordsTable } from './records/RecordsTable';
import { UploadPanel } from './upload/UploadPanel';

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [connected, setConnected] = useState(false);
  const [clients, setClients] = useState(0);

  useEffect(() => {
    getHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('clients:count', setClients);
    socket.connect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('clients:count', setClients);
      socket.disconnect();
    };
  }, []);

  return (
    <main>
      <h1>CSV Collab</h1>
      <section className="status">
        <p>
          Backend: <strong>{health ? health.status : 'unreachable'}</strong>
          {health && <> · Database: <strong>{health.db}</strong></>}
        </p>
        <p>
          Live connection: <strong>{connected ? 'connected' : 'disconnected'}</strong>
          {connected && <> · {clients} session(s) online</>}
        </p>
      </section>
      <UploadPanel />
      <ConflictPanel />
      <RecordsTable />
    </main>
  );
}
