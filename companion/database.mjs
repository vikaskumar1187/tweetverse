import {chmodSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

export function openDatabase(path) {
  const db = new DatabaseSync(path);
  if (process.platform !== 'win32' && path !== ':memory:') {
    try {
      chmodSync(path, 0o600);
    } catch (error) {
      db.close();
      throw error;
    }
  }
  db.exec(`
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS timelines (
      handle TEXT PRIMARY KEY, expires INTEGER NOT NULL, posts TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS series (
      id TEXT PRIMARY KEY, updated TEXT NOT NULL, draft TEXT NOT NULL
    );
  `);
  const readTimeline = db.prepare('SELECT posts FROM timelines WHERE handle = ? AND expires > ?');
  const writeTimeline = db.prepare('INSERT OR REPLACE INTO timelines VALUES (?, ?, ?)');
  const prune = db.prepare('DELETE FROM timelines WHERE expires <= ?');
  const listDrafts = db.prepare('SELECT draft FROM series ORDER BY updated DESC');
  const writeDraft = db.prepare('INSERT INTO series VALUES (?, ?, ?)');
  const updateDraft = db.prepare('UPDATE series SET updated = ?, draft = ? WHERE id = ? AND updated = ?');
  const removeDraft = db.prepare('DELETE FROM series WHERE id = ?');
  return {
    getTimeline(handle, now = Date.now()) {
      const row = readTimeline.get(handle, now);
      return row ? JSON.parse(row.posts) : undefined;
    },
    saveTimeline(handle, posts, now = Date.now()) {
      prune.run(now);
      writeTimeline.run(handle, now + 120000, JSON.stringify(posts));
    },
    listSeries: () => listDrafts.all().map(row => JSON.parse(row.draft)),
    saveSeries(draft) {
      const saved = {...draft, id: crypto.randomUUID(), updated: new Date().toISOString()};
      writeDraft.run(saved.id, saved.updated, JSON.stringify(saved));
      return saved;
    },
    updateSeries(id, version, draft) {
      const updated = new Date(Math.max(Date.now(), Date.parse(version) + 1)).toISOString();
      const saved = {...draft, id, updated};
      return updateDraft.run(updated, JSON.stringify(saved), id, version).changes ? saved : null;
    },
    deleteSeries: id => removeDraft.run(id).changes > 0,
    close: () => db.close()
  };
}
