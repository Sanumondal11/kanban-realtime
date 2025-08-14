import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createServer } from 'http';
import { Server } from 'socket.io';
import pkg from 'pg';
const { Pool } = pkg;

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: process.env.CORS_ORIGIN || 'http://localhost:5173' } });
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function migrate() {
  const sql = await (await import('fs/promises')).readFile(new URL('./migrations.sql', import.meta.url));
  await pool.query(sql.toString());
  // Ensure columns for social login exist
  await pool.query("ALTER TABLE IF NOT EXISTS users ADD COLUMN IF NOT EXISTS avatar_url TEXT;");
  await pool.query("ALTER TABLE IF NOT EXISTS users ADD COLUMN IF NOT EXISTS google_sub TEXT UNIQUE;");
}
migrate().catch(err => { console.error('Migration error:', err); process.exit(1); });

app.use(cors({ origin: process.env.CORS_ORIGIN || 'http://localhost:5173' }));
app.use(express.json());

const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';

function signToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
}
function auth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token' });
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch { return res.status(401).json({ error: 'Invalid token' }); }
}

io.on('connection', (socket) => {
  socket.on('join-board', (id) => socket.join(`board-${id}`));
  socket.on('leave-board', (id) => socket.leave(`board-${id}`));
});

async function logActivity(board_id, user_id, action) {
  await pool.query('INSERT INTO activities(board_id, user_id, action) VALUES ($1,$2,$3)', [board_id, user_id, action]);
  io.to(`board-${board_id}`).emit('board-updated', { type: 'activity' });
}

// Auth
app.post('/auth/register', async (req, res) => {
  const { username, email, password } = req.body;
  if (!username || !email || !password) return res.status(400).json({ error: 'Missing fields' });
  const hash = await bcrypt.hash(password, 10);
  try {
    const { rows } = await pool.query(
      'INSERT INTO users(username, email, password_hash) VALUES ($1,$2,$3) RETURNING id, username, email',
      [username, email, hash]
    );
    const token = signToken(rows[0]);
    res.json({ user: rows[0], token });
  } catch (e) {
    res.status(400).json({ error: 'User exists or invalid data' });
  }
});
app.post('/auth/login', async (req, res) => {
  const { email, password } = req.body;
  const { rows } = await pool.query('SELECT * FROM users WHERE email=$1', [email]);
  const user = rows[0];
  if (!user) return res.status(400).json({ error: 'Invalid credentials' });
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(400).json({ error: 'Invalid credentials' });
  const token = signToken(user);
  res.json({ user: { id: user.id, username: user.username, email: user.email, avatar_url: user.avatar_url || null }, token });
});

// Google Sign-In
app.post('/auth/google', async (req, res) => {
  try {
    const { id_token } = req.body || {};
    if (!id_token) return res.status(400).json({ error: 'Missing id_token' });
    const clientId = process.env.GOOGLE_CLIENT_ID || '';
    if (!clientId) return res.status(500).json({ error: 'Server missing GOOGLE_CLIENT_ID' });

    // Verify with Google tokeninfo endpoint
    const resp = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(id_token)}`);
    if (!resp.ok) {
      return res.status(401).json({ error: 'Invalid Google token' });
    }
    const info = await resp.json();
    // Validate audience
    if (info.aud !== clientId) return res.status(401).json({ error: 'Invalid audience' });
    if (info.email_verified !== 'true') return res.status(401).json({ error: 'Email not verified' });

    const email = info.email;
    const username = info.name || email.split('@')[0];
    const avatar = info.picture || null;
    const sub = info.sub;

    // Upsert user by email
    const existing = await pool.query('SELECT * FROM users WHERE email=$1', [email]);
    let user;
    if (existing.rowCount) {
      user = existing.rows[0];
      await pool.query('UPDATE users SET username=COALESCE($1,username), avatar_url=$2, google_sub=$3 WHERE id=$4', [username, avatar, sub, user.id]);
      user.username = username || user.username; user.avatar_url = avatar; user.google_sub = sub;
    } else {
      const pwd = await bcrypt.hash(cryptoRandomString(32), 10);
      const inserted = await pool.query(
        'INSERT INTO users(username, email, password_hash, avatar_url, google_sub) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [username, email, pwd, avatar, sub]
      );
      user = inserted.rows[0];
    }
    const token = signToken(user);
    res.json({ user: { id: user.id, username: user.username, email: user.email, avatar_url: user.avatar_url || null }, token });
  } catch (e) {
    console.error('Google auth error', e);
    res.status(500).json({ error: 'Auth failed' });
  }
});

function cryptoRandomString(len) {
  const { randomBytes } = require('node:crypto');
  return randomBytes(len).toString('hex');
}

// Boards
app.get('/boards', auth, async (req, res) => {
  const { rows } = await pool.query(`
    SELECT b.* FROM boards b
    LEFT JOIN board_members m ON m.board_id=b.id AND m.user_id=$1
    WHERE b.owner_id=$1 OR m.user_id=$1
    ORDER BY b.id DESC`, [req.user.id]);
  res.json(rows);
});
app.post('/boards', auth, async (req, res) => {
  const { title } = req.body;
  const { rows } = await pool.query('INSERT INTO boards(title, owner_id) VALUES ($1,$2) RETURNING *', [title, req.user.id]);
  await logActivity(rows[0].id, req.user.id, `created board "${title}"`);
  res.status(201).json(rows[0]);
});

// Delete board (owner only)
app.delete('/boards/:id', auth, async (req, res) => {
  const id = +req.params.id;
  const board = (await pool.query('SELECT * FROM boards WHERE id=$1', [id])).rows[0];
  if (!board) return res.status(404).json({ error: 'Not found' });
  if (board.owner_id !== req.user.id) return res.status(403).json({ error: 'Only owner can delete' });
  await pool.query('DELETE FROM boards WHERE id=$1', [id]);
  io.to(`board-${id}`).emit('board-updated', { type: 'board-deleted', id });
  res.json({ ok: true });
});
app.get('/boards/:id', auth, async (req, res) => {
  const boardId = +req.params.id;
  const board = (await pool.query('SELECT * FROM boards WHERE id=$1', [boardId])).rows[0];
  if (!board) return res.status(404).json({ error: 'Not found' });
  const member = await pool.query('SELECT 1 FROM board_members WHERE board_id=$1 AND user_id=$2', [boardId, req.user.id]);
  if (board.owner_id !== req.user.id && member.rowCount === 0) return res.status(403).json({ error: 'Forbidden' });
  const lists = (await pool.query('SELECT * FROM lists WHERE board_id=$1 ORDER BY position', [boardId])).rows;
  const listIds = lists.map(l => l.id);
  let cards = [];
  if (listIds.length) {
    const { rows } = await pool.query('SELECT * FROM cards WHERE list_id = ANY($1) ORDER BY position', [listIds]);
    cards = rows;
  }
  const activities = (await pool.query('SELECT a.*, u.username FROM activities a LEFT JOIN users u ON u.id=a.user_id WHERE a.board_id=$1 ORDER BY a.created_at DESC LIMIT 50', [boardId])).rows;
  const members = (await pool.query('SELECT u.id, u.username, m.role FROM board_members m JOIN users u ON u.id=m.user_id WHERE m.board_id=$1', [boardId])).rows;
  res.json({ board, lists, cards, activities, members });
});
app.get('/boards/:id/activities', auth, async (req, res) => {
  const boardId = +req.params.id;
  const activities = (await pool.query('SELECT a.*, u.username FROM activities a LEFT JOIN users u ON u.id=a.user_id WHERE a.board_id=$1 ORDER BY a.created_at DESC LIMIT 100', [boardId])).rows;
  res.json(activities);
});
app.post('/boards/:id/members', auth, async (req, res) => {
  const boardId = +req.params.id;
  const { userId, role='member' } = req.body;
  const board = (await pool.query('SELECT * FROM boards WHERE id=$1', [boardId])).rows[0];
  if (!board) return res.status(404).json({ error: 'Not found' });
  if (board.owner_id !== req.user.id) return res.status(403).json({ error: 'Only owner can invite' });
  await pool.query('INSERT INTO board_members(board_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [boardId, userId, role]);
  await logActivity(boardId, req.user.id, `added user ${userId} as ${role}`);
  io.to(`board-${boardId}`).emit('board-updated', { type: 'members' });
  res.json({ ok: true });
});

// Lists
app.post('/boards/:id/lists', auth, async (req, res) => {
  const boardId = +req.params.id;
  const { title } = req.body;
  const { rows } = await pool.query('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM lists WHERE board_id=$1', [boardId]);
  const pos = rows[0].pos || 0;
  const created = (await pool.query('INSERT INTO lists(title, board_id, position) VALUES ($1,$2,$3) RETURNING *', [title, boardId, pos])).rows[0];
  await logActivity(boardId, req.user.id, `created list "${title}"`);
  io.to(`board-${boardId}`).emit('board-updated', { type: 'lists' });
  res.status(201).json(created);
});
app.patch('/lists/:id', auth, async (req, res) => {
  const id = +req.params.id;
  const { title, position } = req.body;
  const current = (await pool.query('SELECT * FROM lists WHERE id=$1', [id])).rows[0];
  if (!current) return res.status(404).json({ error: 'Not found' });
  const updated = (await pool.query('UPDATE lists SET title=COALESCE($1,title), position=COALESCE($2,position) WHERE id=$3 RETURNING *',
    [title, position, id])).rows[0];
  await logActivity(current.board_id, req.user.id, `updated list "${updated.title}"`);
  io.to(`board-${current.board_id}`).emit('board-updated', { type: 'lists' });
  res.json(updated);
});

// Cards
app.post('/lists/:id/cards', auth, async (req, res) => {
  const listId = +req.params.id;
  const { title } = req.body;
  const { rows } = await pool.query('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE list_id=$1', [listId]);
  const pos = rows[0].pos || 0;
  const created = (await pool.query('INSERT INTO cards(title, list_id, position) VALUES ($1,$2,$3) RETURNING *', [title, listId, pos])).rows[0];
  const boardId = (await pool.query('SELECT board_id FROM lists WHERE id=$1', [listId])).rows[0].board_id;
  await logActivity(boardId, req.user.id, `created card "${title}"`);
  io.to(`board-${boardId}`).emit('board-updated', { type: 'cards' });
  res.status(201).json(created);
});
app.patch('/cards/:id', auth, async (req, res) => {
  const id = +req.params.id;
  const { title, description, list_id, position } = req.body;
  const before = (await pool.query('SELECT * FROM cards WHERE id=$1', [id])).rows[0];
  if (!before) return res.status(404).json({ error: 'Not found' });
  const updated = (await pool.query(
    'UPDATE cards SET title=COALESCE($1,title), description=COALESCE($2,description), list_id=COALESCE($3,list_id), position=COALESCE($4,position) WHERE id=$5 RETURNING *',
    [title, description, list_id, position, id]
  )).rows[0];
  const boardId = (await pool.query('SELECT board_id FROM lists WHERE id=$1', [updated.list_id])).rows[0].board_id;
  await logActivity(boardId, req.user.id, `updated card "${updated.title}"`);
  io.to(`board-${boardId}`).emit('board-updated', { type: 'cards' });
  res.json(updated);
});
app.post('/cards/reorder', auth, async (req, res) => {
  const { updates } = req.body; // [{id, list_id, position}]
  if (!Array.isArray(updates)) return res.status(400).json({ error: 'Invalid payload' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const u of updates) {
      await client.query('UPDATE cards SET list_id=$1, position=$2 WHERE id=$3', [u.list_id, u.position, u.id]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK'); throw e;
  } finally {
    client.release();
  }
  const first = updates[0];
  const boardId = (await pool.query('SELECT board_id FROM lists WHERE id=$1', [first.list_id])).rows[0].board_id;
  await logActivity(boardId, req.user.id, `reordered cards`);
  io.to(`board-${boardId}`).emit('board-updated', { type: 'cards' });
  res.json({ ok: true });
});

httpServer.listen(PORT, () => console.log('Server listening on :' + PORT));
