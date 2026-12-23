const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(process.cwd(), 'bot-data.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id TEXT PRIMARY KEY,
    mod_log_channel TEXT,
    welcome_channel TEXT,
    welcome_role TEXT,
    welcome_message TEXT DEFAULT 'Selamat datang {user} di **{server}**! Total member: {memberCount}.',
    goodbye_channel TEXT,
    goodbye_message TEXT DEFAULT '{user} telah meninggalkan **{server}**.',
    ticket_category TEXT,
    ticket_support_role TEXT,
    ticket_counter INTEGER DEFAULT 0,
    automod_enabled INTEGER DEFAULT 1,
    automod_links INTEGER DEFAULT 1,
    automod_invites INTEGER DEFAULT 1,
    automod_mentions INTEGER DEFAULT 1,
    automod_mention_limit INTEGER DEFAULT 5,
    automod_spam INTEGER DEFAULT 1,
    automod_punishment TEXT DEFAULT 'timeout',
    automod_timeout_minutes INTEGER DEFAULT 10,
    warn_timeout_threshold INTEGER DEFAULT 3,
    warn_kick_threshold INTEGER DEFAULT 5,
    warn_ban_threshold INTEGER DEFAULT 7,
    honeypot_enabled INTEGER DEFAULT 0,
    honeypot_channel TEXT,
    honeypot_log_channel TEXT,
    honeypot_punishment TEXT DEFAULT 'ban',
    honeypot_timeout_minutes INTEGER DEFAULT 1440,
    honeypot_delete_msg_seconds INTEGER DEFAULT 86400
  );

  CREATE TABLE IF NOT EXISTS command_store (
    guild_id TEXT NOT NULL,
    command_name TEXT NOT NULL,
    subcommand TEXT NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, command_name, subcommand)
  );

  CREATE TABLE IF NOT EXISTS warnings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    moderator_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS custom_filters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    filter_type TEXT NOT NULL, -- 'word' | 'domain' | 'whitelist_domain'
    pattern TEXT NOT NULL,
    UNIQUE(guild_id, filter_type, pattern)
  );

  CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    log_channel_id TEXT,
    message_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    title TEXT,
    content TEXT,
    use_embed INTEGER DEFAULT 1,
    color TEXT DEFAULT '#2b2d31',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ticket_panels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    log_channel_id TEXT,
    message_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    button_label TEXT DEFAULT 'Buat Tiket',
    color TEXT DEFAULT '#0ea5e9',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    panel_id INTEGER,
    channel_id TEXT UNIQUE NOT NULL,
    owner_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    created_at INTEGER NOT NULL
  );
`);

function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('guild_settings', 'honeypot_log_channel', 'TEXT');
ensureColumn('announcements', 'log_channel_id', 'TEXT');
ensureColumn('tickets', 'panel_id', 'INTEGER');

function getGuildSettings(guildId) {
  let row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId);
  if (!row) {
    db.prepare('INSERT INTO guild_settings (guild_id) VALUES (?)').run(guildId);
    row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId);
  }
  return row;
}

function updateGuildSetting(guildId, column, value) {
  const allowedColumns = new Set([
    'mod_log_channel', 'welcome_channel', 'welcome_role', 'welcome_message',
    'goodbye_channel', 'goodbye_message', 'ticket_category', 'ticket_support_role',
    'ticket_counter', 'automod_enabled', 'automod_links', 'automod_invites',
    'automod_mentions', 'automod_mention_limit', 'automod_spam',
    'automod_punishment', 'automod_timeout_minutes', 'warn_timeout_threshold',
    'warn_kick_threshold', 'warn_ban_threshold', 'honeypot_enabled',
    'honeypot_channel', 'honeypot_log_channel', 'honeypot_punishment',
    'honeypot_timeout_minutes', 'honeypot_delete_msg_seconds'
  ]);
  if (!allowedColumns.has(column)) {
    throw new Error(`Kolom pengaturan tidak diizinkan: ${column}`);
  }
  getGuildSettings(guildId);
  db.prepare(`UPDATE guild_settings SET ${column} = ? WHERE guild_id = ?`).run(value, guildId);
  return getGuildSettings(guildId);
}

function setCommandSubcommandData(guildId, commandName, subcommand, payload) {
  const subKey = subcommand || '_default';
  const now = Math.floor(Date.now() / 1000);
  const existing = getCommandSubcommandData(guildId, commandName, subKey);
  const merged = { ...existing, ...payload };
  db.prepare(
    `INSERT INTO command_store (guild_id, command_name, subcommand, data_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guild_id, command_name, subcommand)
     DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`
  ).run(guildId, commandName, subKey, JSON.stringify(merged), now);
  return merged;
}

function getCommandSubcommandData(guildId, commandName, subcommand = '_default') {
  const row = db
    .prepare('SELECT data_json FROM command_store WHERE guild_id = ? AND command_name = ? AND subcommand = ?')
    .get(guildId, commandName, subcommand || '_default');
  if (!row) return {};
  try {
    return JSON.parse(row.data_json);
  } catch {
    return {};
  }
}

function getGuildCommandTree(guildId) {
  const rows = db
    .prepare('SELECT command_name, subcommand, data_json, updated_at FROM command_store WHERE guild_id = ?')
    .all(guildId);
  const tree = {};
  for (const r of rows) {
    if (!tree[r.command_name]) tree[r.command_name] = {};
    let parsed = {};
    try {
      parsed = JSON.parse(r.data_json);
    } catch {
      parsed = {};
    }
    tree[r.command_name][r.subcommand] = { ...parsed, updated_at: r.updated_at };
  }
  return tree;
}

module.exports = {
  db,
  getGuildSettings,
  updateGuildSetting,
  setCommandSubcommandData,
  getCommandSubcommandData,
  getGuildCommandTree,
};
