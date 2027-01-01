-- Optional: tables are also created automatically by the Worker on first request.
CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, filename TEXT NOT NULL, title TEXT NOT NULL, object_key TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS admin_sessions (token TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS viewers (visitor TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);
