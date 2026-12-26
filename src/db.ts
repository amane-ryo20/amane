// SQLite 데이터베이스 (Node 내장 node:sqlite 사용, 따로 설치할 것 없음)
// 알람, 레벨 포인트, 크레딧을 프로젝트 루트의 amane.db 에 저장해요.
// 바뀐 내용은 그 자리에서 바로 한 줄씩 기록되기 때문에, 봇이 갑자기 꺼져도 잃어버리지 않아요.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(__dirname, '..');
const DB_FILE = path.join(ROOT, 'amane.db');
const LOCK_FILE = path.join(ROOT, 'amane.pid');
// 예전 이름으로 켜져 있는 봇도 중복 실행으로 잡아요.
const OLD_LOCK_FILES = ['arona.pid'].map((f) => path.join(ROOT, f));

// 예전 이름(arona.db, plana.db)으로 저장된 데이터가 남아 있으면 새 이름으로 옮겨요. (DB 를 처음 열 때 한 번)
const OLD_DB_FILES = ['arona.db', 'plana.db'].map((f) => path.join(ROOT, f));
function renameOldDb(): void {
  if (fs.existsSync(DB_FILE)) return;
  const old = OLD_DB_FILES.find((f) => fs.existsSync(f));
  if (!old) return;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(old + suffix)) fs.renameSync(old + suffix, DB_FILE + suffix);
  }
  console.log(`${path.basename(old)} 를 amane.db 로 이름을 바꿨어요.`);
}

// ───────────────────────── 중복 실행 방지 ─────────────────────────
// 봇이 두 개 동시에 켜져 있으면 알람이 두 번 울리거나, 지운 알람이 되살아나는 문제가 생겨요.
function acquireLock(): void {
  for (const file of [LOCK_FILE, ...OLD_LOCK_FILES]) {
    let pid = 0;
    try {
      pid = Number(fs.readFileSync(file, 'utf8'));
    } catch {
      continue; // 잠금 파일이 없어요.
    }
    if (!pid || pid === process.pid) continue;
    let alive = false;
    try {
      process.kill(pid, 0); // 살아 있는 프로세스인지 확인만 해요 (종료하지 않음)
      alive = true;
    } catch {
      // 이미 꺼진 프로세스의 흔적이에요.
    }
    if (alive) {
      console.error(
        `이미 다른 봇이 실행 중이에요 (PID ${pid}). 먼저 그 봇을 끈 뒤 다시 실행해 주세요.\n` +
          `실행 중인 봇이 없는데도 이 메시지가 나오면 ${file} 파일을 지워 주세요.`,
      );
      process.exit(1);
    }
    // 예전 이름의 흔적은 치워요.
    if (file !== LOCK_FILE) {
      try {
        fs.unlinkSync(file);
      } catch {
        /* 무시 */
      }
    }
  }
  fs.writeFileSync(LOCK_FILE, String(process.pid));
  // Ctrl+C 로 꺼도 아래 'exit' 정리가 실행되도록 해요.
  process.once('SIGINT', () => process.exit(0));
  process.once('SIGTERM', () => process.exit(0));
  process.once('exit', () => {
    try {
      db?.close();
    } catch {
      /* 무시 */
    }
    try {
      if (Number(fs.readFileSync(LOCK_FILE, 'utf8')) === process.pid) fs.unlinkSync(LOCK_FILE);
    } catch {
      /* 무시 */
    }
  });
}

// ───────────────────────── 연결과 테이블 ─────────────────────────
let db: DatabaseSync | null = null;

// 단어 오답 노트 (선생님마다, 언어마다 따로. 서버와 상관없이 공유)
const VOCA_WRONG_TABLE = `
    CREATE TABLE IF NOT EXISTS voca_wrong (
      user_id       TEXT NOT NULL,
      lang          TEXT NOT NULL,
      word          TEXT NOT NULL,
      meaning       TEXT NOT NULL,
      wrong_count   INTEGER NOT NULL,
      last_wrong_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, lang, word)
    );`;

/** 영단어만 있던 때의 오답 노트(lang 열 없음)를 새 구조로 옮겨요. 기존 기록은 모두 영단어(en)로 남아요. */
function migrateVocaWrong(): void {
  const cols = db!.prepare('PRAGMA table_info(voca_wrong)').all() as unknown as { name: string }[];
  if (cols.some((c) => c.name === 'lang')) return;
  transaction(() => {
    db!.exec(`
      ALTER TABLE voca_wrong RENAME TO voca_wrong_old;
      ${VOCA_WRONG_TABLE}
      INSERT INTO voca_wrong (user_id, lang, word, meaning, wrong_count, last_wrong_at)
        SELECT user_id, 'en', word, meaning, wrong_count, last_wrong_at FROM voca_wrong_old;
      DROP TABLE voca_wrong_old;
    `);
  });
}

export function getDb(): DatabaseSync {
  if (db) return db;
  renameOldDb();
  db = new DatabaseSync(DB_FILE);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS alarms (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL,
      guild_id   TEXT,
      channel_id TEXT NOT NULL,
      message    TEXT NOT NULL,
      time       INTEGER NOT NULL,
      repeat     INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS alarms_time ON alarms (time);

    CREATE TABLE IF NOT EXISTS members (
      guild_id       TEXT NOT NULL,
      user_id        TEXT NOT NULL,
      points         INTEGER NOT NULL DEFAULT 0,
      credits        INTEGER NOT NULL DEFAULT 0,
      -- 크레딧을 이미 받은 가장 높은 레벨. 같은 레벨 보상을 두 번 받지 않게 해요. (레벨 초기화 때 0으로)
      rewarded_level INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, user_id)
    );

    -- 서버별 설정 (레벨업 안내 채널, 관리자 패스로 줄 역할, 설탕 소환권 대상)
    CREATE TABLE IF NOT EXISTS guild_settings (
      guild_id         TEXT PRIMARY KEY,
      level_channel_id TEXT,
      admin_role_id    TEXT,
      ryo_user_id      TEXT
    );

    -- 상점 구매 내역
    CREATE TABLE IF NOT EXISTS purchases (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id   TEXT NOT NULL,
      user_id    TEXT NOT NULL,
      item_id    TEXT NOT NULL,
      price      INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS purchases_user ON purchases (guild_id, user_id);

    -- 관리자 패스로 준 역할. 기한이 지나면 자동으로 회수해요.
    CREATE TABLE IF NOT EXISTS role_passes (
      guild_id   TEXT NOT NULL,
      user_id    TEXT NOT NULL,
      role_id    TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id, role_id)
    );

    -- 상점에서 만든 개인역할 (선생님마다 하나)
    CREATE TABLE IF NOT EXISTS personal_roles (
      guild_id TEXT NOT NULL,
      user_id  TEXT NOT NULL,
      role_id  TEXT NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );

    -- 어록 (메시지 우클릭 > 앱 > 어록 저장)
    CREATE TABLE IF NOT EXISTS quotes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id   TEXT NOT NULL,
      author_id  TEXT NOT NULL,  -- 어록을 말한(메시지를 보낸) 선생님
      saved_by   TEXT NOT NULL,  -- 어록으로 저장한 선생님
      content    TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      created_at INTEGER NOT NULL, -- 원래 메시지를 보낸 시각
      saved_at   INTEGER NOT NULL,
      UNIQUE (guild_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS quotes_author ON quotes (guild_id, author_id);

    ${VOCA_WRONG_TABLE}
  `);
  migrateVocaWrong();
  addColumn('members', 'notify', 'INTEGER NOT NULL DEFAULT 1'); // 레벨업 개인 알림 (1 켜짐, 0 꺼짐)
  return db;
}

/** 예전 DB 에 없는 열을 추가해요. (이미 있으면 그대로) */
function addColumn(table: string, column: string, definition: string): void {
  const cols = db!.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
  if (!cols.some((c) => c.name === column)) db!.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

// ───────────────────────── 서버 설정 ─────────────────────────
export interface GuildSettings {
  level_channel_id: string | null;
  admin_role_id: string | null;
  ryo_user_id: string | null;
}

export function getSettings(guildId: string): GuildSettings {
  const row = getDb()
    .prepare('SELECT level_channel_id, admin_role_id, ryo_user_id FROM guild_settings WHERE guild_id = ?')
    .get(guildId) as unknown as GuildSettings | undefined;
  return row ?? { level_channel_id: null, admin_role_id: null, ryo_user_id: null };
}

export function setSetting(guildId: string, key: keyof GuildSettings, value: string | null): void {
  getDb().prepare('INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)').run(guildId);
  // key 는 위 타입의 세 값 중 하나라서 SQL 에 직접 넣어도 안전해요.
  getDb().prepare(`UPDATE guild_settings SET ${key} = ? WHERE guild_id = ?`).run(value, guildId);
}

/** 여러 작업을 한 번에(전부 성공하거나 전부 취소) 실행해요. */
export function transaction<T>(fn: () => T): T {
  const d = getDb();
  d.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    d.exec('COMMIT');
    return result;
  } catch (err) {
    d.exec('ROLLBACK');
    throw err;
  }
}

/** 예전 JSON 파일이 있으면 한 번만 DB 로 옮기고, 파일 이름을 .migrated 로 바꿔 둬요. */
export function migrateJson<T>(fileName: string, importFn: (data: T) => void): void {
  const file = path.join(ROOT, fileName);
  if (!fs.existsSync(file)) return;
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    transaction(() => importFn(data));
    fs.renameSync(file, file + '.migrated');
    console.log(`${fileName} 을(를) amane.db 로 옮겼어요. (원본은 ${fileName}.migrated)`);
  } catch (err) {
    console.error(`${fileName} 옮기기 실패:`, err instanceof Error ? err.message : err);
  }
}

export function init(): void {
  acquireLock();
  getDb();
}
