// 레벨 등급 역할: 레벨에 맞는 등급 역할(아이언/브론즈/실버/골드 ...)을 하나만 달아 줘요.
// .env 의 LEVEL_ROLES 로 바꿀 수 있어요. 형식: "이 레벨 이하:역할ID" 를 쉼표로 이어서
//   LEVEL_ROLES=9:1580089751120117841,19:1580089791100489748,29:1580089836201578627,39:1580089741825810524
// 마지막 구간보다 레벨이 높으면 마지막 역할(골드)을 그대로 유지해요.
import 'dotenv/config';
import type { GuildMember } from 'discord.js';

const DEFAULT = '9:1580089751120117841,19:1580089791100489748,29:1580089836201578627,39:1580089741825810524';

interface Tier {
  maxLevel: number;
  roleId: string;
}

function parseTiers(raw: string): Tier[] {
  const tiers: Tier[] = [];
  for (const part of raw.split(',')) {
    const m = part.trim().match(/^(\d+)\s*:\s*(\d{15,25})$/);
    if (m) tiers.push({ maxLevel: Number(m[1]), roleId: m[2] });
    else if (part.trim()) console.error(`[등급 역할] LEVEL_ROLES 의 "${part.trim()}" 을(를) 읽지 못했어요. (형식: 레벨:역할ID)`);
  }
  return tiers.sort((a, b) => a.maxLevel - b.maxLevel);
}

// LEVEL_ROLES 를 비워 두면(LEVEL_ROLES=) 등급 역할 기능을 꺼요.
const TIERS = parseTiers(process.env.LEVEL_ROLES ?? DEFAULT);
const ALL_ROLE_IDS = new Set(TIERS.map((t) => t.roleId));

/** 이 레벨에 맞는 등급 역할 ID */
export function tierRoleFor(level: number): string | null {
  if (!TIERS.length) return null;
  return (TIERS.find((t) => level <= t.maxLevel) ?? TIERS[TIERS.length - 1]).roleId;
}

// 권한 문제로 실패하면 채팅마다 다시 시도하지 않도록 그 서버는 10분 동안 쉬어요. (오류도 한 번만 찍어요)
const RETRY_MS = 10 * 60_000;
const pausedUntil = new Map<string, number>();

/** 맞는 등급 역할을 주고, 다른 등급 역할은 회수해요. 이미 맞으면 아무것도 하지 않아요. */
export async function syncTierRole(member: GuildMember, level: number): Promise<void> {
  const want = tierRoleFor(level);
  if (!want || !member.guild.roles.cache.has(want)) return; // 이 서버에 없는 역할이면 건너뛰어요.
  if ((pausedUntil.get(member.guild.id) ?? 0) > Date.now()) return;

  const has = member.roles.cache;
  const remove = [...ALL_ROLE_IDS].filter((id) => id !== want && has.has(id));
  const add = has.has(want) ? null : want;
  if (!add && !remove.length) return;

  try {
    if (remove.length) await member.roles.remove(remove, `등급 역할: 레벨 ${level}`);
    if (add) await member.roles.add(add, `등급 역할: 레벨 ${level}`);
  } catch (err) {
    const first = !pausedUntil.has(member.guild.id);
    pausedUntil.set(member.guild.id, Date.now() + RETRY_MS);
    if (first) {
      console.error(
        `[등급 역할] ${member.guild.name} 에서 역할을 바꾸지 못했어요. 역할 ID, 아마네의 역할 순서와 역할 관리 권한을 확인해 주세요:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}
