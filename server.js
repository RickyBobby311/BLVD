const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bodyParser = require('body-parser');
const session = require('express-session');
const bcrypt = require('bcrypt');
const app = express();
const port = process.env.PORT || 3000;

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(express.static('public'));
app.set('view engine', 'ejs');
app.use(session({
  secret: 'bar-tracker-secret-key',
  resave: false,
  saveUninitialized: true
}));

// Database Setup
const db = new sqlite3.Database('./bar_tracker.db');
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT,
    waiter TEXT,
    pos_sales INTEGER,
    card_items TEXT,
    comp_items TEXT,
    expense_items TEXT,
    card_sum INTEGER,
    comp_sum INTEGER,
    expense_sum INTEGER,
    actual_cash INTEGER,
    notes TEXT,
    created_by TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS waiters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    password TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS shared_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT,
    time TEXT,
    paid_by TEXT,
    amount INTEGER,
    description TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS shared_null_periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_date TEXT,
    end_date TEXT,
    nulled_by TEXT,
    nulled_date TEXT
  )`);

  // Preload waiters
  const initialWaiters = ['Kiko', 'Toni', 'Pance', 'Kiki', 'Petar'];
  initialWaiters.forEach(name => {
    db.run(`INSERT OR IGNORE INTO waiters (name) VALUES (?)`, [name]);
  });

  // Preload users
  const saltRounds = 10;
  const users = [
    { username: 'Despot', password: 'despot123' },
    { username: 'Leon', password: 'leon123' }
  ];
  users.forEach(user => {
    bcrypt.hash(user.password, saltRounds, (err, hash) => {
      if (err) return console.error(err);
      db.run(`INSERT OR IGNORE INTO users (username, password) VALUES (?, ?)`, [user.username, hash]);
    });
  });
});

// Authentication Middleware
function isAuthenticated(req, res, next) {
  if (req.session.user) {
    return next();
  }
  res.redirect('/login');
}

// Helpers
function getWaiters(callback) {
  db.all(`SELECT * FROM waiters ORDER BY name`, (err, rows) => {
    callback(rows || []);
  });
}

function parseSubItems(body, type) {
  let items = [];
  for (let i = 1; i <= 5; i++) {
    const amount = body[`${type}_amount_${i}`];
    if (amount && parseInt(amount) > 0) {
      items.push({ amount: parseInt(amount), desc: body[`${type}_desc_${i}`] || '' });
    }
  }
  return items;
}

function sumItems(items) {
  return items.reduce((sum, item) => sum + (item.amount || 0), 0);
}

function getDefaultDates() {
  const today = new Date();
  const endDate = today.toISOString().split('T')[0];
  const start = new Date(today);
  start.setDate(start.getDate() - 30);
  const startDate = start.toISOString().split('T')[0];
  return { startDate, endDate };
}

// Login Routes
app.get('/login', (req, res) => {
  res.render('login', { error: req.session.error });
  delete req.session.error;
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;
  db.get('SELECT * FROM users WHERE username = ?', [username], (err, user) => {
    if (err || !user) {
      req.session.error = 'Неправилно име или лозинка';
      return res.redirect('/login');
    }
    bcrypt.compare(password, user.password, (err, match) => {
      if (match) {
        req.session.user = username;
        res.redirect('/');
      } else {
        req.session.error = 'Неправилно име или лозинка';
        res.redirect('/login');
      }
    });
  });
});

app.get('/logout', isAuthenticated, (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

// Protected Routes
app.get('/', isAuthenticated, (req, res) => {
  const today = new Date();
  const dates = [];
  db.all(`SELECT DISTINCT date FROM entries ORDER BY date DESC LIMIT 30`, (err, rows) => {
    const calculatedDates = rows ? rows.map(row => row.date) : [];
    for (let i = 0; i < 30; i++) {
      const date = new Date(today);
      date.setDate(date.getDate() - i);
      const dateStr = date.toISOString().split('T')[0];
      dates.push({ date: dateStr, calculated: calculatedDates.includes(dateStr) });
    }
    res.render('home', { dates });
  });
});

app.get('/razduzi', isAuthenticated, (req, res) => {
  const { date } = req.query;
  getWaiters(waiters => {
    res.render('razduzi', { waiters, prefillDate: date || '' });
  });
});

app.post('/razduzi', isAuthenticated, (req, res) => {
  const { date, waiter, pos_sales, actual_cash, notes } = req.body;
  const card_items_arr = parseSubItems(req.body, 'card');
  const comp_items_arr = parseSubItems(req.body, 'comp');
  const expense_items_arr = parseSubItems(req.body, 'expense');
  const card_items = JSON.stringify(card_items_arr);
  const comp_items = JSON.stringify(comp_items_arr);
  const expense_items = JSON.stringify(expense_items_arr);
  const card_sum = sumItems(card_items_arr);
  const comp_sum = sumItems(comp_items_arr);
  const expense_sum = sumItems(expense_items_arr);
  const created_by = req.session.user;
  db.run(`INSERT INTO entries (date, waiter, pos_sales, card_items, comp_items, expense_items, card_sum, comp_sum, expense_sum, actual_cash, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [date, waiter, parseInt(pos_sales), card_items, comp_items, expense_items, card_sum, comp_sum, expense_sum, parseInt(actual_cash), notes, created_by],
    (err) => {
      if (err) return res.status(500).send('Грешка при додавање');
      res.redirect('/list');
    });
});

app.get('/list', isAuthenticated, (req, res) => {
  const { startDate, endDate, waiter } = req.query;
  let query = 'SELECT * FROM entries';
  let params = [];
  if (startDate || endDate || waiter) {
    query += ' WHERE';
    let conditions = [];
    if (startDate) {
      conditions.push(' date >= ?');
      params.push(startDate);
    }
    if (endDate) {
      conditions.push(' date <= ?');
      params.push(endDate);
    }
    if (waiter) {
      conditions.push(' waiter = ?');
      params.push(waiter);
    }
    query += ' ' + conditions.join(' AND ');
  }
  query += ' ORDER BY date DESC';
  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).send('Грешка');
    const entries = rows.map(row => {
      const deductions = row.card_sum + row.comp_sum + row.expense_sum;
      const expected_cash = row.pos_sales - deductions;
      const difference = row.actual_cash - expected_cash;
      const despot_share = Math.floor(row.actual_cash / 2);
      const leon_share = row.actual_cash - despot_share;
      return { ...row, deductions, expected_cash, difference, despot_share, leon_share,
        card_items: JSON.parse(row.card_items || '[]'),
        comp_items: JSON.parse(row.comp_items || '[]'),
        expense_items: JSON.parse(row.expense_items || '[]')
      };
    });
    const totals = {
      pos_sales: entries.reduce((s, e) => s + e.pos_sales, 0),
      card_sum: entries.reduce((s, e) => s + e.card_sum, 0),
      comp_sum: entries.reduce((s, e) => s + e.comp_sum, 0),
      expense_sum: entries.reduce((s, e) => s + e.expense_sum, 0),
      actual_cash: entries.reduce((s, e) => s + e.actual_cash, 0),
      despot_shares: entries.reduce((s, e) => s + e.despot_share, 0),
      leon_shares: entries.reduce((s, e) => s + e.leon_share, 0),
      waiter_diffs: {}
    };
    entries.forEach(e => {
      totals.waiter_diffs[e.waiter] = (totals.waiter_diffs[e.waiter] || 0) + e.difference;
    });
    getWaiters(waiters => {
      res.render('list', { entries, totals, waiters });
    });
  });
});

app.get('/view-date', isAuthenticated, (req, res) => {
  const { date } = req.query;
  db.all('SELECT * FROM entries WHERE date = ? ORDER BY waiter', [date], (err, rows) => {
    if (err) return res.status(500).send('Грешка');
    const entries = rows.map(row => {
      const deductions = row.card_sum + row.comp_sum + row.expense_sum;
      const expected_cash = row.pos_sales - deductions;
      const difference = row.actual_cash - expected_cash;
      const despot_share = Math.floor(row.actual_cash / 2);
      const leon_share = row.actual_cash - despot_share;
      return { ...row, deductions, expected_cash, difference, despot_share, leon_share,
        card_items: JSON.parse(row.card_items || '[]'),
        comp_items: JSON.parse(row.comp_items || '[]'),
        expense_items: JSON.parse(row.expense_items || '[]')
      };
    });
    res.render('view_date', { entries, date });
  });
});

app.get('/summary', isAuthenticated, (req, res) => {
  getWaiters(waiters => {
    res.render('summary_menu', { waiters });
  });
});

app.post('/report-waiter-diffs', isAuthenticated, (req, res) => {
  let { startDate, endDate, waiters } = req.body;
  if (!startDate || !endDate) {
    const defaults = getDefaultDates();
    startDate = defaults.startDate;
    endDate = defaults.endDate;
  }
  const selectedWaiters = Array.isArray(waiters) ? waiters : (waiters ? [waiters] : []);
  let query = 'SELECT waiter, SUM(actual_cash - (pos_sales - (card_sum + comp_sum + expense_sum))) AS total_diff FROM entries WHERE date >= ? AND date <= ?';
  let params = [startDate, endDate];
  if (selectedWaiters.length > 0) {
    query += ' AND waiter IN (' + selectedWaiters.map(() => '?').join(',') + ')';
    params = params.concat(selectedWaiters);
  }
  query += ' GROUP BY waiter';
  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).send('Грешка');
    const totalDiff = rows.reduce((sum, row) => sum + row.total_diff, 0);
    res.render('report_waiter_diffs', { rows, totalDiff, startDate, endDate, selectedWaiters });
  });
});

app.post('/report-comps', isAuthenticated, (req, res) => {
  let { startDate, endDate } = req.body;
  if (!startDate || !endDate) {
    const defaults = getDefaultDates();
    startDate = defaults.startDate;
    endDate = defaults.endDate;
  }
  db.get('SELECT SUM(comp_sum) AS total_comps FROM entries WHERE date >= ? AND date <= ?', [startDate, endDate], (err, row) => {
    if (err) return res.status(500).send('Грешка');
    res.render('report_comps', { total: row.total_comps || 0, startDate, endDate });
  });
});

app.post('/report-expenses', isAuthenticated, (req, res) => {
  let { startDate, endDate } = req.body;
  if (!startDate || !endDate) {
    const defaults = getDefaultDates();
    startDate = defaults.startDate;
    endDate = defaults.endDate;
  }
  db.get('SELECT SUM(expense_sum) AS total_expenses FROM entries WHERE date >= ? AND date <= ?', [startDate, endDate], (err, row) => {
    if (err) return res.status(500).send('Грешка');
    res.render('report_expenses', { total: row.total_expenses || 0, startDate, endDate });
  });
});

app.post('/report-cash', isAuthenticated, (req, res) => {
  let { startDate, endDate } = req.body;
  if (!startDate || !endDate) {
    const defaults = getDefaultDates();
    startDate = defaults.startDate;
    endDate = defaults.endDate;
  }
  db.get('SELECT SUM(actual_cash) AS total_cash FROM entries WHERE date >= ? AND date <= ?', [startDate, endDate], (err, row) => {
    if (err) return res.status(500).send('Грешка');
    const total = row.total_cash || 0;
    const despot = Math.floor(total / 2);
    const leon = total - despot;
    res.render('report_cash', { total, despot, leon, startDate, endDate });
  });
});

app.post('/report-total', isAuthenticated, (req, res) => {
  let { startDate, endDate } = req.body;
  if (!startDate || !endDate) {
    const defaults = getDefaultDates();
    startDate = defaults.startDate;
    endDate = defaults.endDate;
  }
  db.get('SELECT SUM(pos_sales) AS total_sales, SUM(card_sum) AS total_cards, SUM(comp_sum + expense_sum) AS total_deducts FROM entries WHERE date >= ? AND date <= ?', [startDate, endDate], (err, row) => {
    if (err) return res.status(500).send('Грешка');
    const gross = (row.total_sales || 0) + (row.total_cards || 0);
    const net = gross - (row.total_deducts || 0);
    res.render('report_total', { gross, net, startDate, endDate });
  });
});

app.get('/manage-waiters', isAuthenticated, (req, res) => {
  getWaiters(waiters => {
    res.render('manage_waiters', { waiters });
  });
});

app.post('/add-waiter', isAuthenticated, (req, res) => {
  const { name } = req.body;
  db.run(`INSERT OR IGNORE INTO waiters (name) VALUES (?)`, [name], () => res.redirect('/manage-waiters'));
});

app.post('/edit-waiter', isAuthenticated, (req, res) => {
  const { id, name } = req.body;
  db.run(`UPDATE waiters SET name = ? WHERE id = ?`, [name, id], () => res.redirect('/manage-waiters'));
});

app.post('/delete-waiter', isAuthenticated, (req, res) => {
  const { id } = req.body;
  db.run(`DELETE FROM waiters WHERE id = ?`, [id], () => res.redirect('/manage-waiters'));
});

app.get('/export-csv', isAuthenticated, (req, res) => {
  const { type, startDate, endDate } = req.query;
  let csv = '';
  if (type === 'list') {
    csv = 'Датум,Конобар,Промет по програма,Картичка слипови,Сметки/Частено,Сметки/трошоци,Дедукции,Очекувани пари,Кеш Пари,Разлика,Дел од Деспот,Дел од Леон,Внесено од,Белешки\n';
    db.all(`SELECT * FROM entries WHERE date >= ? AND date <= ?`, [startDate, endDate], (err, rows) => {
      rows.forEach(row => {
        const deductions = row.card_sum + row.comp_sum + row.expense_sum;
        const expected_cash = row.pos_sales - deductions;
        const difference = row.actual_cash - expected_cash;
        const despot_share = Math.floor(row.actual_cash / 2);
        const leon_share = row.actual_cash - despot_share;
        csv += `${row.date},${row.waiter},${row.pos_sales},${row.card_sum},${row.comp_sum},${row.expense_sum},${deductions},${expected_cash},${row.actual_cash},${difference},${despot_share},${leon_share},${row.created_by},${row.notes}\n`;
      });
      res.header('Content-Type', 'text/csv');
      res.attachment('export.csv');
      res.send(csv);
    });
  } else if (type === 'summary') {
    csv = 'Конобар,Вкупна разлика\n';
    db.all(`SELECT waiter, SUM(actual_cash - (pos_sales - (card_sum + comp_sum + expense_sum))) AS total_diff FROM entries WHERE date >= ? AND date <= ? GROUP BY waiter`, [startDate, endDate], (err, rows) => {
      rows.forEach(row => {
        csv += `${row.waiter},${row.total_diff}\n`;
      });
      res.header('Content-Type', 'text/csv');
      res.attachment('export_summary.csv');
      res.send(csv);
    });
  } else {
    res.send('Непознат тип');
  }
});

// Shared Expenses Routes
app.get('/add-shared-expense', isAuthenticated, (req, res) => {
  res.render('add_shared_expense');
});

app.post('/add-shared-expense', isAuthenticated, (req, res) => {
  const { amount, description } = req.body;
  const now = new Date();
  const date = now.toISOString().split('T')[0];
  const time = now.toLocaleTimeString('mk-MK');
  const paid_by = req.session.user;
  db.run(`INSERT INTO shared_expenses (date, time, paid_by, amount, description) VALUES (?, ?, ?, ?, ?)`,
    [date, time, paid_by, parseInt(amount), description],
    (err) => {
      if (err) return res.status(500).send('Грешка');
      res.redirect('/shared-expense-history');
    });
});

app.get('/shared-expense-history', isAuthenticated, (req, res) => {
  db.all('SELECT * FROM shared_expenses ORDER BY date DESC, time DESC', (err, rows) => {
    if (err) return res.status(500).send('Грешка');
    res.render('shared_expense_history', { rows });
  });
});

app.get('/null-shared-expenses', isAuthenticated, (req, res) => {
  res.render('null_shared_expenses');
});

app.post('/null-shared-expenses', isAuthenticated, (req, res) => {
  let { startDate, endDate } = req.body;
  if (!startDate || !endDate) {
    const defaults = getDefaultDates();
    startDate = defaults.startDate;
    endDate = defaults.endDate;
  }
  const nulled_by = req.session.user;
  const nulled_date = new Date().toISOString().split('T')[0];
  db.run(`INSERT INTO shared_null_periods (start_date, end_date, nulled_by, nulled_date) VALUES (?, ?, ?, ?)`,
    [startDate, endDate, nulled_by, nulled_date],
    (err) => {
      if (err) return res.status(500).send('Грешка');
      res.redirect('/shared-expense-report?startDate=' + startDate + '&endDate=' + endDate);
    });
});

app.get('/shared-expense-report', isAuthenticated, (req, res) => {
  let { startDate, endDate } = req.query;
  if (!startDate || !endDate) {
    const defaults = getDefaultDates();
    startDate = defaults.startDate;
    endDate = defaults.endDate;
  }
  db.all('SELECT * FROM shared_null_periods WHERE (start_date <= ? AND end_date >= ?) OR (start_date <= ? AND end_date >= ?)', [endDate, startDate, startDate, endDate], (err, nullRows) => {
    if (err) return res.status(500).send('Грешка');
    db.all('SELECT * FROM shared_expenses WHERE date >= ? AND date <= ?', [startDate, endDate], (err, rows) => {
      if (err) return res.status(500).send('Грешка');
      const nonNulledRows = rows.filter(row => {
        return !nullRows.some(n => row.date >= n.start_date && row.date <= n.end_date);
      });
      const despotSpent = nonNulledRows.filter(r => r.paid_by === 'Despot').reduce((sum, r) => sum + r.amount, 0);
      const leonSpent = nonNulledRows.filter(r => r.paid_by === 'Leon').reduce((sum, r) => sum + r.amount, 0);
      const totalSpent = despotSpent + leonSpent;
      const eachShare = totalSpent / 2;
      const settlement = despotSpent > eachShare ? `Leon owes Despot ${despotSpent - eachShare}` : `Despot owes Leon ${eachShare - despotSpent}`;
      res.render('shared_expense_report', { nonNulledRows, despotSpent, leonSpent, totalSpent, settlement, startDate, endDate, nullRows });
    });
  });
});

// Add your other routes like /razduzi, /post /razduzi, /list, /view-date, /summary, /report-waiter-diffs, etc. from your previous code.

app.listen(port, () => {
  console.log(`Работи на порт ${port}`);
});