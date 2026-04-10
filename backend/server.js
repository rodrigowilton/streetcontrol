const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = 3014;
const JWT_SECRET = 'StreetControl@SecretKey2024!';

// DB setup
const db = new Database('./streetcontrol.db');

// Multer for receipts
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = './uploads/receipts';
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static('./uploads'));

// ─── DB INIT ─────────────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT DEFAULT 'collector',
    active INTEGER DEFAULT 1,
    expires_at TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS quadras (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    letter TEXT UNIQUE NOT NULL
  );

  CREATE TABLE IF NOT EXISTS boxes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    quadra_id INTEGER,
    number TEXT NOT NULL,
    tenant_name TEXT,
    monthly_fee REAL DEFAULT 0,
    active INTEGER DEFAULT 1,
    FOREIGN KEY (quadra_id) REFERENCES quadras(id)
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    box_id INTEGER NOT NULL,
    collector_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    week_number INTEGER NOT NULL,
    month INTEGER NOT NULL,
    year INTEGER NOT NULL,
    reference_date TEXT NOT NULL,
    notes TEXT,
    receipt_file TEXT,
    whatsapp_sent INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (box_id) REFERENCES boxes(id),
    FOREIGN KEY (collector_id) REFERENCES users(id)
  );
`);

// Seed initial data
const adminExists = db.prepare('SELECT id FROM users WHERE email = ?').get('admin@streetonline.com.br');
if (!adminExists) {
  const hash = bcrypt.hashSync('Street@99100', 10);
  const expires = new Date();
  expires.setFullYear(expires.getFullYear() + 10);
  db.prepare(`INSERT INTO users (name, email, password, role, expires_at) VALUES (?, ?, ?, 'admin', ?)`)
    .run('Administrador', 'admin@streetonline.com.br', hash, expires.toISOString());
}

const quadrasCount = db.prepare('SELECT COUNT(*) as c FROM quadras').get();
if (quadrasCount.c === 0) {
  ['A','B','C','D'].forEach(l => {
    const qr = db.prepare('INSERT INTO quadras (name, letter) VALUES (?, ?)').run(`Quadra ${l}`, l);
    for (let i = 1; i <= 20; i++) {
      db.prepare('INSERT INTO boxes (quadra_id, number, tenant_name, monthly_fee) VALUES (?,?,?,?)')
        .run(qr.lastInsertRowid, String(i).padStart(2,'0'), `Locatário ${l}${i}`, 150.00);
    }
  });
}

// ─── MIDDLEWARE ───────────────────────────────────────────────────────────────
const auth = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token required' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.id);
    if (!user || !user.active) return res.status(401).json({ error: 'User inactive' });
    if (new Date(user.expires_at) < new Date()) return res.status(403).json({ error: 'License expired', expired: true });
    req.user = user;
    next();
  } catch { res.status(401).json({ error: 'Invalid token' }); }
};

const adminOnly = (req, res, next) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  next();
};

// ─── AUTH ROUTES ──────────────────────────────────────────────────────────────
app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !bcrypt.compareSync(password, user.password))
    return res.status(401).json({ error: 'Credenciais inválidas' });
  if (!user.active) return res.status(403).json({ error: 'Usuário bloqueado' });
  if (new Date(user.expires_at) < new Date())
    return res.status(403).json({ error: 'Licença expirada. Contate o administrador.', expired: true });
  const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '24h' });
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, expires_at: user.expires_at } });
});

app.get('/api/me', auth, (req, res) => {
  const { password, ...user } = req.user;
  res.json(user);
});

// ─── ADMIN: USERS ─────────────────────────────────────────────────────────────
app.get('/api/admin/users', auth, adminOnly, (req, res) => {
  const users = db.prepare('SELECT id, name, email, role, active, expires_at, created_at FROM users').all();
  res.json(users);
});

app.post('/api/admin/users', auth, adminOnly, (req, res) => {
  const { name, email, password, role } = req.body;
  const hash = bcrypt.hashSync(password, 10);
  const expires = new Date();
  expires.setDate(expires.getDate() + 30);
  try {
    const r = db.prepare('INSERT INTO users (name, email, password, role, expires_at) VALUES (?,?,?,?,?)')
      .run(name, email, hash, role || 'collector', expires.toISOString());
    res.json({ id: r.lastInsertRowid, message: 'Usuário criado com sucesso' });
  } catch (e) {
    res.status(400).json({ error: 'Email já cadastrado' });
  }
});

app.patch('/api/admin/users/:id', auth, adminOnly, (req, res) => {
  const { active, days_to_add, name, role } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });

  let updates = [];
  let params = [];

  if (active !== undefined) { updates.push('active = ?'); params.push(active ? 1 : 0); }
  if (name) { updates.push('name = ?'); params.push(name); }
  if (role) { updates.push('role = ?'); params.push(role); }
  if (days_to_add) {
    const base = new Date(user.expires_at) < new Date() ? new Date() : new Date(user.expires_at);
    base.setDate(base.getDate() + parseInt(days_to_add));
    updates.push('expires_at = ?');
    params.push(base.toISOString());
  }

  if (updates.length === 0) return res.status(400).json({ error: 'Nada para atualizar' });
  params.push(req.params.id);
  db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  res.json({ message: 'Usuário atualizado' });
});

app.delete('/api/admin/users/:id', auth, adminOnly, (req, res) => {
  db.prepare('DELETE FROM users WHERE id = ? AND role != "admin"').run(req.params.id);
  res.json({ message: 'Usuário removido' });
});

// ─── QUADRAS & BOXES ──────────────────────────────────────────────────────────
app.get('/api/quadras', auth, (req, res) => {
  const quadras = db.prepare('SELECT * FROM quadras ORDER BY letter').all();
  res.json(quadras);
});

app.get('/api/quadras/:id/boxes', auth, (req, res) => {
  const boxes = db.prepare('SELECT * FROM boxes WHERE quadra_id = ? ORDER BY number').all(req.params.id);
  res.json(boxes);
});

app.get('/api/boxes', auth, (req, res) => {
  const boxes = db.prepare(`
    SELECT b.*, q.name as quadra_name, q.letter as quadra_letter
    FROM boxes b JOIN quadras q ON b.quadra_id = q.id
    ORDER BY q.letter, b.number
  `).all();
  res.json(boxes);
});

app.post('/api/boxes', auth, adminOnly, (req, res) => {
  const { quadra_id, number, tenant_name, monthly_fee } = req.body;
  const r = db.prepare('INSERT INTO boxes (quadra_id, number, tenant_name, monthly_fee) VALUES (?,?,?,?)')
    .run(quadra_id, number, tenant_name, monthly_fee || 0);
  res.json({ id: r.lastInsertRowid });
});

app.patch('/api/boxes/:id', auth, adminOnly, (req, res) => {
  const { tenant_name, monthly_fee, active } = req.body;
  db.prepare('UPDATE boxes SET tenant_name=?, monthly_fee=?, active=? WHERE id=?')
    .run(tenant_name, monthly_fee, active ? 1 : 0, req.params.id);
  res.json({ message: 'Box atualizado' });
});

// ─── PAYMENTS ─────────────────────────────────────────────────────────────────
app.get('/api/payments', auth, (req, res) => {
  const { quadra_id, week, month, year, box_id } = req.query;
  let query = `
    SELECT p.*, b.number as box_number, b.tenant_name, q.letter as quadra_letter, q.name as quadra_name,
           u.name as collector_name
    FROM payments p
    JOIN boxes b ON p.box_id = b.id
    JOIN quadras q ON b.quadra_id = q.id
    JOIN users u ON p.collector_id = u.id
    WHERE 1=1
  `;
  const params = [];
  if (quadra_id) { query += ' AND b.quadra_id = ?'; params.push(quadra_id); }
  if (week) { query += ' AND p.week_number = ?'; params.push(week); }
  if (month) { query += ' AND p.month = ?'; params.push(month); }
  if (year) { query += ' AND p.year = ?'; params.push(year); }
  if (box_id) { query += ' AND p.box_id = ?'; params.push(box_id); }
  query += ' ORDER BY p.created_at DESC';
  const payments = db.prepare(query).all(...params);
  res.json(payments);
});

app.post('/api/payments', auth, upload.single('receipt'), (req, res) => {
  const { box_id, amount, week_number, month, year, reference_date, notes } = req.body;
  const receipt_file = req.file ? req.file.filename : null;
  const r = db.prepare(`
    INSERT INTO payments (box_id, collector_id, amount, week_number, month, year, reference_date, notes, receipt_file)
    VALUES (?,?,?,?,?,?,?,?,?)
  `).run(box_id, req.user.id, amount, week_number, month, year, reference_date, notes, receipt_file);
  res.json({ id: r.lastInsertRowid, message: 'Pagamento registrado!' });
});

app.patch('/api/payments/:id/whatsapp', auth, (req, res) => {
  db.prepare('UPDATE payments SET whatsapp_sent = 1 WHERE id = ?').run(req.params.id);
  res.json({ message: 'WhatsApp marcado como enviado' });
});

app.delete('/api/payments/:id', auth, adminOnly, (req, res) => {
  db.prepare('DELETE FROM payments WHERE id = ?').run(req.params.id);
  res.json({ message: 'Pagamento removido' });
});

// ─── REPORTS ──────────────────────────────────────────────────────────────────
app.get('/api/reports/weekly', auth, (req, res) => {
  const { month, year } = req.query;
  const now = new Date();
  const m = month || (now.getMonth() + 1);
  const y = year || now.getFullYear();

  const data = db.prepare(`
    SELECT q.letter, q.name as quadra_name,
           p.week_number,
           COUNT(p.id) as payment_count,
           SUM(p.amount) as total_amount
    FROM payments p
    JOIN boxes b ON p.box_id = b.id
    JOIN quadras q ON b.quadra_id = q.id
    WHERE p.month = ? AND p.year = ?
    GROUP BY q.id, p.week_number
    ORDER BY q.letter, p.week_number
  `).all(m, y);

  const summary = db.prepare(`
    SELECT SUM(amount) as grand_total, COUNT(*) as total_payments
    FROM payments WHERE month = ? AND year = ?
  `).get(m, y);

  res.json({ weekly: data, summary, month: m, year: y });
});

app.get('/api/reports/quadra/:letter', auth, (req, res) => {
  const { month, year } = req.query;
  const now = new Date();
  const m = month || (now.getMonth() + 1);
  const y = year || now.getFullYear();

  const payments = db.prepare(`
    SELECT p.*, b.number as box_number, b.tenant_name, b.monthly_fee,
           u.name as collector_name
    FROM payments p
    JOIN boxes b ON p.box_id = b.id
    JOIN quadras q ON b.quadra_id = q.id
    JOIN users u ON p.collector_id = u.id
    WHERE q.letter = ? AND p.month = ? AND p.year = ?
    ORDER BY p.week_number, b.number
  `).all(req.params.letter, m, y);

  const boxes = db.prepare(`
    SELECT b.* FROM boxes b
    JOIN quadras q ON b.quadra_id = q.id
    WHERE q.letter = ? AND b.active = 1
    ORDER BY b.number
  `).all(req.params.letter);

  res.json({ payments, boxes, month: m, year: y });
});

app.get('/api/reports/receipt/:payment_id', auth, (req, res) => {
  const p = db.prepare(`
    SELECT p.*, b.number as box_number, b.tenant_name, b.monthly_fee,
           q.letter as quadra_letter, q.name as quadra_name,
           u.name as collector_name
    FROM payments p
    JOIN boxes b ON p.box_id = b.id
    JOIN quadras q ON b.quadra_id = q.id
    JOIN users u ON p.collector_id = u.id
    WHERE p.id = ?
  `).get(req.params.payment_id);
  if (!p) return res.status(404).json({ error: 'Pagamento não encontrado' });
  res.json(p);
});

// ─── DASHBOARD STATS ──────────────────────────────────────────────────────────
app.get('/api/dashboard', auth, (req, res) => {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();

  const totalBoxes = db.prepare('SELECT COUNT(*) as c FROM boxes WHERE active=1').get().c;
  const paidThisMonth = db.prepare('SELECT COUNT(DISTINCT box_id) as c FROM payments WHERE month=? AND year=?').get(month, year).c;
  const totalMonth = db.prepare('SELECT SUM(amount) as t FROM payments WHERE month=? AND year=?').get(month, year).t || 0;
  const weekPayments = db.prepare(`
    SELECT week_number, COUNT(*) as count, SUM(amount) as total
    FROM payments WHERE month=? AND year=?
    GROUP BY week_number ORDER BY week_number
  `).all(month, year);
  const byQuadra = db.prepare(`
    SELECT q.letter, q.name, COUNT(p.id) as payments, SUM(p.amount) as total
    FROM quadras q LEFT JOIN boxes b ON b.quadra_id = q.id
    LEFT JOIN payments p ON p.box_id = b.id AND p.month=? AND p.year=?
    GROUP BY q.id ORDER BY q.letter
  `).all(month, year);

  res.json({ totalBoxes, paidThisMonth, totalMonth, weekPayments, byQuadra, month, year });
});

// Serve frontend
app.use(express.static(path.join(__dirname, '../frontend/www')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/www/index.html'));
});

app.listen(PORT, () => console.log(`StreetControl rodando na porta ${PORT}`));
