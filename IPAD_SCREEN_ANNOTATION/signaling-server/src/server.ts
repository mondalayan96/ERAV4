import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ClientSignalingMessage,
  PeerRole,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ServerSignalingMessage,
  isValidRoomCode,
  normalizeRoomCode,
} from '@inkbridge/shared';

const PORT = Number(process.env.PORT ?? 8787);
const IPAD_DEV_PORT = Number(process.env.IPAD_DEV_PORT ?? 5173);
const ROOM_TTL_MS = 1000 * 60 * 15; // 15 minutes grace when empty

interface Room {
  code: string;
  laptop: WebSocket | null;
  ipad: WebSocket | null;
  createdAt: number;
  lastActiveAt: number;
}

interface ClientMeta {
  roomCode: string | null;
  role: PeerRole | null;
  isAlive: boolean;
}

interface UploadedImage {
  mime: string;
  data: Buffer;
  createdAt: number;
}

const uploadedImages = new Map<string, UploadedImage>();
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_UPLOADS = 100;

function storeUploadedImage(mime: string, data: Buffer): string {
  if (uploadedImages.size >= MAX_UPLOADS) {
    const oldestKey = uploadedImages.keys().next().value;
    if (oldestKey) uploadedImages.delete(oldestKey);
  }
  const id = `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  uploadedImages.set(id, { mime, data, createdAt: Date.now() });
  return id;
}

const rooms = new Map<string, Room>();
const clientMeta = new WeakMap<WebSocket, ClientMeta>();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IPAD_DIST_DIR = path.resolve(__dirname, '../../ipad-app/dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function getLanIPv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const preferred: string[] = [];
  const other: string[] = [];

  for (const [iface, entries] of Object.entries(nets)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        if (iface.startsWith('en') || iface.startsWith('wl') || iface.startsWith('eth')) {
          preferred.push(entry.address);
        } else {
          other.push(entry.address);
        }
      }
    }
  }
  return [...preferred, ...other];
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
      code += ROOM_CODE_ALPHABET[idx];
    }
    if (!rooms.has(code)) return code;
  }
  throw new Error('Failed to allocate unique room code');
}

function sendJson(ws: WebSocket | null | undefined, msg: ServerSignalingMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(msg));
}

function detachClient(ws: WebSocket): void {
  const meta = clientMeta.get(ws);
  if (!meta || !meta.roomCode || !meta.role) return;

  const room = rooms.get(meta.roomCode);
  if (room) {
    if (meta.role === 'laptop' && room.laptop === ws) {
      room.laptop = null;
      room.lastActiveAt = Date.now();
      sendJson(room.ipad, { type: 'peer_left', role: 'laptop' });
    } else if (meta.role === 'ipad' && room.ipad === ws) {
      room.ipad = null;
      room.lastActiveAt = Date.now();
      sendJson(room.laptop, { type: 'peer_left', role: 'ipad' });
    }
  }

  meta.roomCode = null;
  meta.role = null;
}

function getPeerSocket(room: Room, fromRole: PeerRole): WebSocket | null {
  return fromRole === 'laptop' ? room.ipad : room.laptop;
}

function handleMessage(ws: WebSocket, raw: string): void {
  let msg: ClientSignalingMessage;
  try {
    msg = JSON.parse(raw) as ClientSignalingMessage;
  } catch {
    sendJson(ws, { type: 'error', code: 'BAD_JSON', message: 'Invalid JSON payload' });
    return;
  }

  const meta = clientMeta.get(ws);
  if (!meta) return;

  switch (msg.type) {
    case 'ws_ping': {
      sendJson(ws, { type: 'ws_pong', ts: msg.ts });
      return;
    }

    case 'create_room': {
      detachClient(ws);

      const requested = msg.roomCode ? normalizeRoomCode(msg.roomCode) : '';
      let room: Room;

      if (requested && isValidRoomCode(requested) && rooms.has(requested)) {
        room = rooms.get(requested)!;
        if (room.laptop && room.laptop !== ws && room.laptop.readyState === WebSocket.OPEN) {
          room.laptop.close(1000, 'Replaced by new laptop session');
        }
        room.laptop = ws;
        room.lastActiveAt = Date.now();
      } else {
        const code =
          requested && isValidRoomCode(requested) ? requested : generateRoomCode();
        room = {
          code,
          laptop: ws,
          ipad: null,
          createdAt: Date.now(),
          lastActiveAt: Date.now(),
        };
        rooms.set(code, room);
      }

      meta.roomCode = room.code;
      meta.role = 'laptop';

      const ipadConnected = Boolean(room.ipad && room.ipad.readyState === WebSocket.OPEN);
      sendJson(ws, {
        type: 'room_created',
        roomCode: room.code,
        ipadPaired: ipadConnected,
      });

      if (ipadConnected) {
        sendJson(room.ipad, { type: 'peer_joined', role: 'laptop' });
      }
      return;
    }

    case 'join_room': {
      const code = normalizeRoomCode(msg.roomCode);
      if (!isValidRoomCode(code)) {
        sendJson(ws, {
          type: 'error',
          code: 'INVALID_ROOM_CODE',
          message: 'Room code must be 6 letters/numbers.',
        });
        return;
      }

      const room = rooms.get(code);
      if (!room) {
        sendJson(ws, {
          type: 'error',
          code: 'ROOM_NOT_FOUND',
          message: `Room ${code} was not found or expired.`,
        });
        return;
      }

      detachClient(ws);

      if (room.ipad && room.ipad !== ws && room.ipad.readyState === WebSocket.OPEN) {
        room.ipad.close(1000, 'Replaced by new iPad connection');
      }

      room.ipad = ws;
      room.lastActiveAt = Date.now();
      meta.roomCode = room.code;
      meta.role = 'ipad';

      const laptopConnected = Boolean(
        room.laptop && room.laptop.readyState === WebSocket.OPEN
      );

      sendJson(ws, {
        type: 'room_joined',
        roomCode: room.code,
        laptopConnected,
      });

      if (laptopConnected) {
        sendJson(room.laptop, { type: 'peer_joined', role: 'ipad' });
      }
      return;
    }

    case 'leave_room': {
      detachClient(ws);
      return;
    }

    case 'rtc_offer':
    case 'rtc_answer':
    case 'rtc_ice_candidate':
    case 'mirror_offer':
    case 'mirror_answer':
    case 'mirror_ice_candidate':
    case 'mirror_stop':
    case 'ipad_mirror_offer':
    case 'ipad_mirror_answer':
    case 'ipad_mirror_ice_candidate':
    case 'ipad_mirror_stop':
    case 'relay_data': {
      if (!meta.roomCode || !meta.role) {
        sendJson(ws, {
          type: 'error',
          code: 'NOT_IN_ROOM',
          message: 'Join or create a room first.',
        });
        return;
      }

      const room = rooms.get(meta.roomCode);
      if (!room) {
        sendJson(ws, {
          type: 'error',
          code: 'ROOM_NOT_FOUND',
          message: 'Active room no longer exists.',
        });
        return;
      }

      room.lastActiveAt = Date.now();
      const peer = getPeerSocket(room, meta.role);
      if (!peer || peer.readyState !== WebSocket.OPEN) {
        return;
      }

      if (msg.type === 'rtc_offer') {
        sendJson(peer, { type: 'rtc_offer', sdp: msg.sdp });
      } else if (msg.type === 'rtc_answer') {
        sendJson(peer, { type: 'rtc_answer', sdp: msg.sdp });
      } else if (msg.type === 'rtc_ice_candidate') {
        sendJson(peer, { type: 'rtc_ice_candidate', candidate: msg.candidate });
      } else if (msg.type === 'mirror_offer') {
        sendJson(peer, { type: 'mirror_offer', sdp: msg.sdp });
      } else if (msg.type === 'mirror_answer') {
        sendJson(peer, { type: 'mirror_answer', sdp: msg.sdp });
      } else if (msg.type === 'mirror_ice_candidate') {
        sendJson(peer, { type: 'mirror_ice_candidate', candidate: msg.candidate });
      } else if (msg.type === 'mirror_stop') {
        sendJson(peer, { type: 'mirror_stop' });
      } else if (msg.type === 'ipad_mirror_offer') {
        sendJson(peer, { type: 'ipad_mirror_offer', sdp: msg.sdp });
      } else if (msg.type === 'ipad_mirror_answer') {
        sendJson(peer, { type: 'ipad_mirror_answer', sdp: msg.sdp });
      } else if (msg.type === 'ipad_mirror_ice_candidate') {
        sendJson(peer, { type: 'ipad_mirror_ice_candidate', candidate: msg.candidate });
      } else if (msg.type === 'ipad_mirror_stop') {
        sendJson(peer, { type: 'ipad_mirror_stop' });
      } else if (msg.type === 'relay_data') {
        sendJson(peer, { type: 'relay_data', from: meta.role, payload: msg.payload });
      }
      return;
    }
  }
}

function serveStaticIpadApp(reqUrl: string, res: http.ServerResponse): boolean {
  if (!fs.existsSync(IPAD_DIST_DIR)) return false;

  const cleanPath = reqUrl.split('?')[0] || '/';
  const relPath = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  const resolved = path.resolve(IPAD_DIST_DIR, relPath);

  if (!resolved.startsWith(IPAD_DIST_DIR)) {
    return false;
  }

  let targetFile = resolved;
  if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
    targetFile = path.join(IPAD_DIST_DIR, 'index.html');
  }
  if (!fs.existsSync(targetFile)) return false;

  const ext = path.extname(targetFile);
  const headers: Record<string, string> = {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
  };
  if (ext === '.html') {
    headers['Cache-Control'] = 'no-store, must-revalidate';
  }
  res.writeHead(200, headers);
  fs.createReadStream(targetFile).pipe(res);
  return true;
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = req.url ?? '/';
  if (url.startsWith('/health')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        activeRooms: rooms.size,
        hasBuiltIpadApp: fs.existsSync(IPAD_DIST_DIR),
      })
    );
    return;
  }

  if (req.method === 'POST' && url.startsWith('/upload')) {
    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;

    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_UPLOAD_BYTES) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Image too large (max 5MB)' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      try {
        const body = Buffer.concat(chunks);
        const contentType = (req.headers['content-type'] ?? '').toLowerCase();
        let mime = 'image/jpeg';
        let imgBuf: Buffer;

        if (contentType.includes('application/json')) {
          const parsed = JSON.parse(body.toString('utf8')) as {
            mime?: string;
            dataBase64?: string;
            dataUrl?: string;
          };
          if (parsed.dataUrl && parsed.dataUrl.startsWith('data:')) {
            const match = parsed.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (!match) throw new Error('Invalid dataUrl');
            mime = match[1];
            imgBuf = Buffer.from(match[2], 'base64');
          } else if (parsed.dataBase64) {
            mime = parsed.mime || 'image/jpeg';
            imgBuf = Buffer.from(parsed.dataBase64, 'base64');
          } else {
            throw new Error('Missing image payload');
          }
        } else {
          mime = contentType.startsWith('image/') ? contentType : 'image/png';
          imgBuf = body;
        }

        const id = storeUploadedImage(mime, imgBuf);
        const primaryLan = getLanIPv4Addresses()[0] ?? 'localhost';
        const relUrl = `/uploads/${id}`;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id,
            url: relUrl,
            lanUrl: `http://${primaryLan}:${PORT}${relUrl}`,
          })
        );
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
    return;
  }

  if (req.method === 'GET' && url.startsWith('/uploads/')) {
    const id = url.slice('/uploads/'.length).split('?')[0];
    const item = uploadedImages.get(id);
    if (!item) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Upload not found' }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': item.mime,
      'Content-Length': String(item.data.length),
      'Cache-Control': 'public, max-age=3600',
    });
    res.end(item.data);
    return;
  }

  if (url.startsWith('/info')) {
    const lanAddresses = getLanIPv4Addresses();
    const primaryLan = lanAddresses[0] ?? 'localhost';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        port: PORT,
        lanAddresses,
        primaryLan,
        hasBuiltIpadApp: fs.existsSync(IPAD_DIST_DIR),
        suggestedIpadUrl: fs.existsSync(IPAD_DIST_DIR)
          ? `http://${primaryLan}:${PORT}`
          : `http://${primaryLan}:${IPAD_DEV_PORT}`,
        suggestedIpadDevUrl: `http://${primaryLan}:${IPAD_DEV_PORT}`,
        suggestedIpadProdUrl: `http://${primaryLan}:${PORT}`,
      })
    );
    return;
  }

  if (serveStaticIpadApp(url, res)) {
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('InkBridge Signaling Server running. Connect via WebSocket at /ws\n');
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const url = request.url ?? '/';
  if (url === '/' || url.startsWith('/ws')) {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws) => {
  clientMeta.set(ws, { roomCode: null, role: null, isAlive: true });

  ws.on('pong', () => {
    const meta = clientMeta.get(ws);
    if (meta) meta.isAlive = true;
  });

  ws.on('message', (data) => {
    handleMessage(ws, data.toString());
  });

  ws.on('close', () => {
    detachClient(ws);
  });

  ws.on('error', () => {
    detachClient(ws);
  });
});

// Heartbeat & stale room cleanup
const interval = setInterval(() => {
  const now = Date.now();

  for (const ws of wss.clients) {
    const meta = clientMeta.get(ws);
    if (!meta) continue;
    if (!meta.isAlive) {
      detachClient(ws);
      ws.terminate();
      continue;
    }
    meta.isAlive = false;
    ws.ping();
  }

  for (const [code, room] of rooms.entries()) {
    const laptopOpen = room.laptop && room.laptop.readyState === WebSocket.OPEN;
    const ipadOpen = room.ipad && room.ipad.readyState === WebSocket.OPEN;
    if (!laptopOpen && !ipadOpen && now - room.lastActiveAt > ROOM_TTL_MS) {
      rooms.delete(code);
    }
  }
}, 25_000);

wss.on('close', () => {
  clearInterval(interval);
});

server.listen(PORT, '0.0.0.0', () => {
  const lans = getLanIPv4Addresses();
  console.log(`[InkBridge] Signaling server listening on http://0.0.0.0:${PORT}`);
  if (lans.length > 0) {
    console.log(`[InkBridge] LAN IP(s): ${lans.join(', ')}`);
  }
  console.log(`[InkBridge] WebSocket endpoint: ws://localhost:${PORT}/ws`);
});
