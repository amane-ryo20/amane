// 알람을 amane.db (SQLite) 에 저장합니다. (봇을 재시작해도 알람 유지)
// 메모리에 따로 복사본을 두지 않고 매번 DB 에서 읽고 써요.
// 예전에는 alarms.json 전체를 메모리 복사본으로 덮어써서, 봇이 두 개 켜져 있거나 저장이 실패하면
// 지운 알람이 재시작 후 되살아나는 문제가 있었어요.
import crypto from 'node:crypto';
import { getDb, migrateJson } from './db';

export interface Alarm {
  id: string;
  userId: string;
  guildId: string | null;
  channelId: string;
  message: string;
  /** 다음 울릴 시각 (ms, epoch) */
  time: number;
  repeat: boolean;
}

export type NewAlarm = Omit<Alarm, 'id'>;

interface Row {
  id: string;
  user_id: string;
  guild_id: string | null;
  channel_id: string;
  message: string;
  time: number;
  repeat: number;
}

const toAlarm = (r: Row): Alarm => ({
  id: r.id,
  userId: r.user_id,
  guildId: r.guild_id,
  channelId: r.channel_id,
  message: r.message,
  time: r.time,
  repeat: r.repeat === 1,
});

const SELECT = 'SELECT id, user_id, guild_id, channel_id, message, time, repeat FROM alarms';

function insert(a: Alarm): void {
  getDb()
    .prepare(
      'INSERT OR IGNORE INTO alarms (id, user_id, guild_id, channel_id, message, time, repeat) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(a.id, a.userId, a.guildId, a.channelId, a.message, a.time, a.repeat ? 1 : 0);
}

/** DB 를 열고, 예전 alarms.json 이 있으면 한 번만 옮겨 와요. */
export function load(): void {
  getDb();
  migrateJson<Alarm[]>('alarms.json', (list) => {
    for (const a of list) insert(a);
  });
}

function newId(): string {
  const db = getDb();
  for (;;) {
    const id = crypto.randomBytes(3).toString('hex');
    if (!db.prepare('SELECT 1 FROM alarms WHERE id = ?').get(id)) return id;
  }
}

export function add(alarm: NewAlarm): Alarm {
  const created: Alarm = { id: newId(), ...alarm };
  insert(created);
  return created;
}

export const listByUser = (userId: string): Alarm[] =>
  (getDb().prepare(`${SELECT} WHERE user_id = ? ORDER BY time`).all(userId) as unknown as Row[]).map(toAlarm);

export function remove(id: string, userId: string): Alarm | null {
  const row = getDb().prepare(`${SELECT} WHERE id = ? AND user_id = ?`).get(id, userId) as unknown as Row | undefined;
  if (!row) return null;
  getDb().prepare('DELETE FROM alarms WHERE id = ?').run(id);
  return toAlarm(row);
}

/** 반복 알람의 다음 울릴 시각을 바꿔요. */
export function reschedule(id: string, time: number): void {
  getDb().prepare('UPDATE alarms SET time = ? WHERE id = ?').run(time, id);
}

/** 울린 알람을 지워요. (만든 사람 확인 없이) */
export function removeFired(id: string): void {
  getDb().prepare('DELETE FROM alarms WHERE id = ?').run(id);
}

export const due = (now: number): Alarm[] =>
  (getDb().prepare(`${SELECT} WHERE time <= ? ORDER BY time`).all(now) as unknown as Row[]).map(toAlarm);

export const count = (): number =>
  (getDb().prepare('SELECT COUNT(*) AS n FROM alarms').get() as { n: number }).n;
