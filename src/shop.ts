// 크레딧 상점: /상점구매, /상점내역, /상점설정
// 아이템을 바꾸거나 추가하려면 아래 ITEMS 만 고치면 돼요.
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type Role,
} from 'discord.js';
import { getDb, getSettings, setSetting, transaction } from './db';
import { CURRENCY, getMember, levelInfo, putMember, resetPoints } from './leveling';
import { syncTierRole } from './levelRoles';

const DAY = 24 * 60 * 60 * 1000;
const PASS_CHECK_INTERVAL_MS = 60_000;
const COLOR = '#F5C542';

interface Ctx {
  interaction: ChatInputCommandInteraction;
  guildId: string;
  member: GuildMember;
}

interface Item {
  id: string;
  name: string;
  price: number;
  description: string;
  /** 살 수 없는 상황이면 이유를, 살 수 있으면 null 을 돌려줘요. (크레딧 확인은 따로 해요) */
  check(ctx: Ctx): Promise<string | null>;
  /** 구매 후 효과를 적용하고, 채널에 공개로 보낼 안내 문구를 돌려줘요. 실패하면 throw → 환불돼요. */
  apply(ctx: Ctx): Promise<string>;
}

// ───────────────────────── 관리자 패스 ─────────────────────────
function activePass(guildId: string, userId: string, roleId: string): { expires_at: number } | undefined {
  return getDb()
    .prepare('SELECT expires_at FROM role_passes WHERE guild_id = ? AND user_id = ? AND role_id = ?')
    .get(guildId, userId, roleId) as unknown as { expires_at: number } | undefined;
}

async function passRole(ctx: Ctx): Promise<Role | string> {
  const roleId = getSettings(ctx.guildId).admin_role_id;
  if (!roleId) return '관리자 패스로 지급할 역할이 아직 지정되지 않았습니다. 관리자 선생님께 /상점설정 을 요청해 주십시오.';
  const role = await ctx.interaction.guild!.roles.fetch(roleId).catch(() => null);
  if (!role) return '관리자 패스 역할을 찾을 수 없습니다. 관리자 선생님께 /상점설정 을 다시 요청해 주십시오.';
  if (!role.editable) {
    return '아마네가 관리자 패스 역할을 지급할 수 없습니다. (아마네의 역할이 해당 역할보다 위에 있고, 역할 관리 권한이 있어야 합니다)';
  }
  return role;
}

function adminPass(days: number): Item {
  return {
    id: `admin_pass_${days}d`,
    name: `관리자 ${days}일패스`,
    price: days === 3 ? 50_000 : 100_000,
    description: `관리자 역할을 ${days}일 동안 받습니다. 이미 패스가 있으면 기간이 연장됩니다.`,
    async check(ctx) {
      const role = await passRole(ctx);
      if (typeof role === 'string') return role;
      if (ctx.member.roles.cache.has(role.id) && !activePass(ctx.guildId, ctx.member.id, role.id)) {
        return '선생님은 이미 해당 역할을 보유하고 계십니다.';
      }
      return null;
    },
    async apply(ctx) {
      const role = await passRole(ctx);
      if (typeof role === 'string') throw new Error(role);

      const now = Date.now();
      const current = activePass(ctx.guildId, ctx.member.id, role.id);
      const expiresAt = Math.max(now, current?.expires_at ?? now) + days * DAY;

      if (!ctx.member.roles.cache.has(role.id)) await ctx.member.roles.add(role, `상점: ${this.name} 구매`);
      getDb()
        .prepare(
          `INSERT INTO role_passes (guild_id, user_id, role_id, expires_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (guild_id, user_id, role_id) DO UPDATE SET expires_at = excluded.expires_at`,
        )
        .run(ctx.guildId, ctx.member.id, role.id, expiresAt);

      const sec = Math.floor(expiresAt / 1000);
      return `<@${ctx.member.id}>선생님이 **${this.name}** 을(를) 구매했습니다. <@&${role.id}> 역할은 <t:${sec}:F> (<t:${sec}:R>) 까지입니다.`;
    },
  };
}

// ───────────────────────── 아이템 목록 ─────────────────────────
export const ITEMS: Item[] = [
  {
    id: 'level_reset',
    name: '본인 레벨 초기화권',
    price: 200,
    description: '레벨과 포인트를 0으로 되돌립니다. 레벨업 크레딧도 1레벨부터 다시 지급됩니다. (잔액은 유지)',
    async check(ctx) {
      return getMember(ctx.guildId, ctx.member.id).points > 0 ? null : '선생님은 이미 레벨 0입니다.';
    },
    async apply(ctx) {
      const before = resetPoints(ctx.guildId, ctx.member.id);
      await syncTierRole(ctx.member, 0);
      return `<@${ctx.member.id}>선생님이 **${this.name}** 을(를) 사용했습니다. (레벨 ${levelInfo(before).level} → 0)`;
    },
  },
  {
    id: 'ryo_summon',
    name: '료 소환권',
    price: 50_000,
    description: '료 선생님을 이 채널로 호출합니다.',
    async check(ctx) {
      return getSettings(ctx.guildId).ryo_user_id
        ? null
        : '료 선생님이 아직 지정되지 않았습니다. 관리자 선생님께 /상점설정 을 요청해 주십시오.';
    },
    async apply(ctx) {
      const ryo = getSettings(ctx.guildId).ryo_user_id;
      if (!ryo) throw new Error('료 소환 대상이 없어요.');
      return `<@${ryo}> 료 선생님, <@${ctx.member.id}>선생님이 **${this.name}** 을(를) 사용하여 호출하셨습니다.`;
    },
  },
  adminPass(3),
  adminPass(7),
];

// ───────────────────────── 구매 처리 ─────────────────────────
/** 크레딧이 충분하면 차감하고 구매 기록을 남겨요. 부족하면 false. */
function charge(guildId: string, userId: string, item: Item): boolean {
  return transaction(() => {
    const m = getMember(guildId, userId);
    if (m.credits < item.price) return false;
    m.credits -= item.price;
    putMember(guildId, userId, m);
    getDb()
      .prepare('INSERT INTO purchases (guild_id, user_id, item_id, price, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(guildId, userId, item.id, item.price, Date.now());
    return true;
  });
}

function refund(guildId: string, userId: string, item: Item): void {
  transaction(() => {
    const m = getMember(guildId, userId);
    m.credits += item.price;
    putMember(guildId, userId, m);
    const last = getDb()
      .prepare(
        'SELECT id FROM purchases WHERE guild_id = ? AND user_id = ? AND item_id = ? ORDER BY id DESC LIMIT 1',
      )
      .get(guildId, userId, item.id) as { id: number } | undefined;
    if (last) getDb().prepare('DELETE FROM purchases WHERE id = ?').run(last.id);
  });
}

const fmt = (n: number): string => n.toLocaleString('ko-KR');

function shopEmbed(credits: number): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle('아마네 상점')
    .setDescription(
      [
        `보유 ${CURRENCY}: **${fmt(credits)}**`,
        '',
        ...ITEMS.map(
          (it) => `${credits >= it.price ? '🟢' : '⚪'} **${it.name}** · ${fmt(it.price)} ${CURRENCY}\n  ${it.description}`,
        ),
        '',
        '아래 메뉴에서 구매할 아이템을 선택해 주십시오. (1분 안에 선택하지 않으면 닫힙니다)',
      ].join('\n'),
    )
    .setColor(COLOR);
}

/** /상점구매 — 아이템 목록 → 고르기 → 확인 → 구매 */
export async function openShop(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const guildId = interaction.guildId!;
  const userId = interaction.user.id;
  const member = await interaction.guild!.members.fetch(userId);
  const ctx: Ctx = { interaction, guildId, member };

  const select = new StringSelectMenuBuilder()
    .setCustomId('shop-select')
    .setPlaceholder('구매할 아이템을 선택해 주십시오')
    .addOptions(
      ITEMS.map((it) => ({ label: it.name, description: `${fmt(it.price)} ${CURRENCY}`, value: it.id })),
    );

  const response = await interaction.reply({
    embeds: [shopEmbed(getMember(guildId, userId).credits)],
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
    flags: MessageFlags.Ephemeral,
  });

  // 1) 아이템 고르기
  const picked = await response
    .awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000 })
    .catch(() => null);
  if (!picked) {
    return interaction.editReply({ content: '상점을 닫았습니다. 다음에 다시 이용해 주십시오, 선생님.', embeds: [], components: [] });
  }

  const item = ITEMS.find((it) => it.id === picked.values[0])!;
  const credits = getMember(guildId, userId).credits;
  const reason = credits < item.price ? `${CURRENCY}이(가) ${fmt(item.price - credits)} 부족합니다.` : await item.check(ctx);

  if (reason) {
    return picked.update({ content: `선생님, **${item.name}** 은(는) 현재 구매할 수 없습니다. ${reason}`, embeds: [], components: [] });
  }

  // 2) 확인
  const confirmRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('shop-confirm').setLabel('구매').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('shop-cancel').setLabel('취소').setStyle(ButtonStyle.Secondary),
  );
  const confirmMsg = await picked.update({
    content: '',
    embeds: [
      new EmbedBuilder()
        .setTitle(`${item.name} 을(를) 구매하시겠습니까?`)
        .setDescription(
          `${item.description}\n\n가격: **${fmt(item.price)} ${CURRENCY}**\n` +
            `구매 후 남는 ${CURRENCY}: **${fmt(credits - item.price)}**`,
        )
        .setColor(COLOR),
    ],
    components: [confirmRow],
  });

  const pressed = await confirmMsg
    .awaitMessageComponent({ componentType: ComponentType.Button, time: 60_000 })
    .catch(() => null);
  if (!pressed || pressed.customId === 'shop-cancel') {
    const done = { content: '구매를 취소했습니다.', embeds: [], components: [] };
    return pressed ? pressed.update(done) : interaction.editReply(done);
  }

  // 3) 구매 (기다리는 동안 상황이 바뀌었을 수 있어서 한 번 더 확인해요)
  await pressed.deferUpdate();
  const recheck = await item.check(ctx);
  if (recheck) return interaction.editReply({ content: `구매하지 못했습니다. ${recheck}`, embeds: [], components: [] });
  if (!charge(guildId, userId, item)) {
    return interaction.editReply({ content: `${CURRENCY}이(가) 부족하여 구매하지 못했습니다.`, embeds: [], components: [] });
  }

  let announcement: string;
  try {
    announcement = await item.apply(ctx);
  } catch (err) {
    console.error(`상점 ${item.id} 적용 실패:`, err);
    refund(guildId, userId, item);
    return interaction.editReply({
      content: `**${item.name}** 효과를 적용하지 못하여 ${CURRENCY}을(를) 환불했습니다. 관리자 선생님께 알려 주십시오.`,
      embeds: [],
      components: [],
    });
  }

  await interaction.editReply({
    content: `구매가 완료되었습니다. 남은 ${CURRENCY}: **${fmt(getMember(guildId, userId).credits)}**`,
    embeds: [],
    components: [],
  });

  // 모두에게 보이는 안내
  const ryo = getSettings(guildId).ryo_user_id;
  if (interaction.channel?.isSendable()) {
    await interaction.channel
      .send({
        content: announcement,
        allowedMentions: { parse: [], users: item.id === 'ryo_summon' && ryo ? [ryo, userId] : [userId] },
      })
      .catch(console.error);
  }
  return undefined;
}

/** /상점내역 — 내 크레딧, 남은 패스, 최근 구매 */
export async function showHistory(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const guildId = interaction.guildId!;
  const userId = interaction.user.id;
  const db = getDb();

  const passes = db
    .prepare('SELECT role_id, expires_at FROM role_passes WHERE guild_id = ? AND user_id = ? ORDER BY expires_at')
    .all(guildId, userId) as unknown as { role_id: string; expires_at: number }[];
  const recent = db
    .prepare(
      'SELECT item_id, price, created_at FROM purchases WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 10',
    )
    .all(guildId, userId) as unknown as { item_id: string; price: number; created_at: number }[];

  const name = (id: string) => ITEMS.find((it) => it.id === id)?.name ?? id;
  const t = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

  const embed = new EmbedBuilder()
    .setTitle('상점 이용 내역')
    .setDescription(
      [
        `보유 ${CURRENCY}: **${fmt(getMember(guildId, userId).credits)}**`,
        '',
        '__사용 중인 패스__',
        ...(passes.length ? passes.map((p) => `<@&${p.role_id}> · ${t(p.expires_at)} 만료`) : ['없습니다']),
        '',
        '__최근 구매 (최대 10개)__',
        ...(recent.length
          ? recent.map((r) => `${name(r.item_id)} · ${fmt(r.price)} ${CURRENCY} · ${t(r.created_at)}`)
          : ['아직 구매한 아이템이 없습니다']),
      ].join('\n'),
    )
    .setColor(COLOR);

  return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

/** /상점설정 [관리자역할] [료] — 관리자 전용 */
export async function configure(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({ content: '선생님, 이 명령어는 관리자만 사용할 수 있습니다.', flags: MessageFlags.Ephemeral });
  }
  const guildId = interaction.guildId!;
  const role = interaction.options.getRole('관리자역할');
  const ryo = interaction.options.getUser('료');

  if (role) setSetting(guildId, 'admin_role_id', role.id);
  if (ryo) setSetting(guildId, 'ryo_user_id', ryo.id);

  const s = getSettings(guildId);
  const warn =
    role && interaction.guild!.roles.cache.get(role.id)?.editable === false
      ? '\n⚠️ 아마네가 이 역할을 지급할 수 없습니다. 서버 설정 > 역할에서 아마네의 역할을 해당 역할보다 위로 올리고, 역할 관리 권한을 부여해 주십시오.'
      : '';

  return interaction.reply({
    content:
      `${role || ryo ? '설정을 저장했습니다.' : '현재 상점 설정입니다.'}\n` +
      `관리자 패스 역할: ${s.admin_role_id ? `<@&${s.admin_role_id}>` : '없음'}\n` +
      `료 소환권 대상: ${s.ryo_user_id ? `<@${s.ryo_user_id}>` : '없음'}${warn}`,
    allowedMentions: { parse: [] },
    flags: MessageFlags.Ephemeral,
  });
}

// ───────────────────────── 패스 만료 처리 ─────────────────────────
async function expirePasses(client: Client): Promise<void> {
  const db = getDb();
  const expired = db
    .prepare('SELECT guild_id, user_id, role_id FROM role_passes WHERE expires_at <= ?')
    .all(Date.now()) as unknown as { guild_id: string; user_id: string; role_id: string }[];

  for (const p of expired) {
    const remove = () =>
      db.prepare('DELETE FROM role_passes WHERE guild_id = ? AND user_id = ? AND role_id = ?').run(p.guild_id, p.user_id, p.role_id);

    const guild = client.guilds.cache.get(p.guild_id);
    if (!guild) continue; // 서버 정보를 아직 못 받았으면 다음에 다시 시도
    const member = await guild.members.fetch(p.user_id).catch(() => null);
    if (!member) {
      remove(); // 서버를 나간 경우
      continue;
    }
    try {
      await member.roles.remove(p.role_id, '상점: 관리자 패스 기간 만료');
      remove();
      console.log(`관리자 패스 만료: ${member.user.tag} 에게서 역할 ${p.role_id} 회수`);
    } catch (err) {
      console.error(`관리자 패스 회수 실패 (${p.user_id}):`, err instanceof Error ? err.message : err);
    }
  }
}

export function register(client: Client): void {
  client.once('clientReady', () => {
    void expirePasses(client); // 꺼져 있던 동안 끝난 패스도 바로 회수
    setInterval(() => void expirePasses(client), PASS_CHECK_INTERVAL_MS);
  });
}
