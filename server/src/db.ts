import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = DatabaseSync;

// Every tenant-owned table carries operator_id; lots additionally isolate
// zones/spots/tickets per lot. Every query in app.ts is scoped by both.
const MIGRATIONS: string[] = [`
CREATE TABLE operators (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
  city TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT 'ILS',
  grace_minutes INTEGER NOT NULL DEFAULT 15, hourly_rate_minor INTEGER NOT NULL DEFAULT 500,
  daily_cap_minor INTEGER NOT NULL DEFAULT 3000, lost_ticket_fee_minor INTEGER NOT NULL DEFAULT 5000,
  subscription_monthly_minor INTEGER NOT NULL DEFAULT 25000,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE lots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '', open_hours TEXT NOT NULL DEFAULT 'على مدار الساعة',
  grace_minutes INTEGER NOT NULL DEFAULT 15, hourly_rate_minor INTEGER NOT NULL DEFAULT 500,
  daily_cap_minor INTEGER NOT NULL DEFAULT 3000, lost_ticket_fee_minor INTEGER NOT NULL DEFAULT 5000,
  subscription_monthly_minor INTEGER NOT NULL DEFAULT 25000,
  max_stay_minutes INTEGER NOT NULL DEFAULT 0,
  overstay_fine_per_hour_minor INTEGER NOT NULL DEFAULT 1000,
  base_fine_minor INTEGER NOT NULL DEFAULT 5000,
  active INTEGER NOT NULL DEFAULT 1, search_key TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE zones (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  lot_id INTEGER NOT NULL REFERENCES lots(id), name TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0, search_key TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE spots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  lot_id INTEGER NOT NULL REFERENCES lots(id), zone_id INTEGER REFERENCES zones(id),
  code TEXT NOT NULL, vehicle_type TEXT NOT NULL DEFAULT 'car',
  status TEXT NOT NULL DEFAULT 'active', note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (lot_id, code)
);
CREATE TABLE subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  lot_id INTEGER REFERENCES lots(id), spot_id INTEGER REFERENCES spots(id),
  holder_name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
  plate TEXT NOT NULL, plate_key TEXT NOT NULL, vehicle_type TEXT NOT NULL DEFAULT 'car',
  months INTEGER NOT NULL DEFAULT 1, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  price_minor INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
  search_key TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  lot_id INTEGER NOT NULL REFERENCES lots(id), zone_id INTEGER REFERENCES zones(id),
  spot_id INTEGER REFERENCES spots(id), subscription_id INTEGER REFERENCES subscriptions(id),
  code TEXT NOT NULL, plate TEXT NOT NULL, plate_key TEXT NOT NULL,
  vehicle_type TEXT NOT NULL DEFAULT 'car', driver_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '', entry_at TEXT NOT NULL, exit_at TEXT,
  status TEXT NOT NULL DEFAULT 'active', covered INTEGER NOT NULL DEFAULT 0,
  lost_ticket INTEGER NOT NULL DEFAULT 0,
  fee_minor INTEGER NOT NULL DEFAULT 0, fine_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0, paid_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  search_key TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (operator_id, code)
);
CREATE TABLE shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  lot_id INTEGER REFERENCES lots(id), opened_by INTEGER, opened_by_name TEXT NOT NULL DEFAULT '',
  opened_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT,
  opening_cash_minor INTEGER NOT NULL DEFAULT 0, counted_cash_minor INTEGER,
  expected_cash_minor INTEGER, variance_minor INTEGER,
  status TEXT NOT NULL DEFAULT 'open', note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  lot_id INTEGER REFERENCES lots(id), ticket_id INTEGER REFERENCES tickets(id),
  subscription_id INTEGER REFERENCES subscriptions(id), violation_id INTEGER,
  shift_id INTEGER REFERENCES shifts(id),
  amount_minor INTEGER NOT NULL, method TEXT NOT NULL DEFAULT 'cash',
  kind TEXT NOT NULL DEFAULT 'parking', receipt_code TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (operator_id, receipt_code)
);
CREATE TABLE violations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  lot_id INTEGER NOT NULL REFERENCES lots(id), ticket_id INTEGER REFERENCES tickets(id),
  plate TEXT NOT NULL, plate_key TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'other',
  description TEXT NOT NULL DEFAULT '', fine_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL REFERENCES operators(id),
  channel TEXT NOT NULL DEFAULT 'log', recipient TEXT NOT NULL DEFAULT '',
  template TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'logged', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL, user_id INTEGER,
  action TEXT NOT NULL, entity TEXT NOT NULL DEFAULT '', entity_id INTEGER,
  detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_lots_operator ON lots(operator_id);
CREATE INDEX idx_zones_lot ON zones(operator_id, lot_id);
CREATE INDEX idx_spots_lot ON spots(operator_id, lot_id, zone_id, status);
CREATE INDEX idx_tickets_active ON tickets(operator_id, lot_id, status, plate_key);
CREATE INDEX idx_tickets_entry ON tickets(operator_id, entry_at);
CREATE INDEX idx_subs_plate ON subscriptions(operator_id, plate_key, end_date);
CREATE INDEX idx_payments_paid ON payments(operator_id, paid_at);
CREATE INDEX idx_violations_open ON violations(operator_id, status);
CREATE INDEX idx_shifts_open ON shifts(operator_id, status);
`];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))");
  const row = db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations').get() as { v: number };
  MIGRATIONS.forEach((sql, i) => {
    const version = i + 1;
    if (version > row.v) {
      db.exec('BEGIN');
      try { db.exec(sql); db.prepare('INSERT INTO schema_migrations(version) VALUES (?)').run(version); db.exec('COMMIT'); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  });
  return db;
}
