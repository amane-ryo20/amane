// 서버 로그 기능: 서버 변경사항, 메시지 수정/삭제, 멤버/음성 활동 등을 서버마다 정한 채널에 기록합니다.
import {
  EmbedBuilder,
  AuditLogEvent,
  PermissionsBitField,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type GuildBasedChannel,
  type User,
  type PartialUser,
  type APIEmbedField,
} from 'discord.js';
import { getDb } from './db';

// 로그 채널은 서버마다 관리자가 /로그 채널 로 정해요. 정하지 않은 서버의 로그는 어디에도 올리지 않아요.
// 기본 서버만 예외로, 명령어로 정한 적이 없으면 .env 의 LOG_CHANNEL_ID 채널을 써요. (기본 서버 안의 채널일 때만)
// 봇에게 그 채널의 '채널 보기', '메시지 보내기', '링크 임베드' 권한이 필요하고,
// 누가 했는지 표시하려면 서버 권한 '감사 로그 보기'도 필요해요.
const HOME_GUILD_ID = '1558426664688418847';
const LOG_CHANNEL_ID = process.env.LOG_CHANNEL_ID ?? '';

// ───────────────────────── 내부 유틸 ─────────────────────────
type LogKind = 'create' | 'delete' | 'update' | 'info';
const COLOR: Record<LogKind, number> = { create: 0x57f287, delete: 0xed4245, update: 0xfee75c, info: 0x5865f2 };
const ID_PATTERN = /^\d{17,20}$/;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let defaultChannelId: string | null = null; // 기본 서버에서 쓰는 .env 의 채널 (init 에서 확인한 뒤 채워요)
let client: Client | null = null;
const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const cut = (text: unknown, max = 1000): string => {
  const s = String(text ?? '').trim();
  if (!s) return '(없음)';
  return s.length > max ? `${s.slice(0, max - 3)}...` : s;
};

type UserLike = User | PartialUser;
const userText = (u: UserLike | null | undefined): string => (u ? `<@${u.id}> (${u.tag ?? u.username ?? '알 수 없음'}, ${u.id})` : '알 수 없음');
const unixR = (ms: number): string => `<t:${Math.floor(ms / 1000)}:F> (<t:${Math.floor(ms / 1000)}:R>)`;
const chText = (c: { id: string; name?: string | null } | null | undefined): string => (c ? `<#${c.id}> (${c.name ?? c.id})` : '알 수 없음');

const CHANNEL_TYPE_NAME: Record<number, string> = {
  [ChannelType.GuildText]: '텍스트 채널',
  [ChannelType.GuildVoice]: '음성 채널',
  [ChannelType.GuildCategory]: '카테고리',
  [ChannelType.GuildAnnouncement]: '공지 채널',
  [ChannelType.GuildStageVoice]: '스테이지 채널',
  [ChannelType.GuildForum]: '포럼 채널',
  [ChannelType.GuildMedia]: '미디어 채널',
  [ChannelType.PublicThread]: '공개 스레드',
  [ChannelType.PrivateThread]: '비공개 스레드',
  [ChannelType.AnnouncementThread]: '공지 스레드',
};
const typeName = (t: number): string => CHANNEL_TYPE_NAME[t] ?? `기타(${t})`;

function makeEmbed(kind: LogKind, title: string): EmbedBuilder {
  return new EmbedBuilder().setColor(COLOR[kind]).setTitle(title).setTimestamp();
}

// 감사 로그에서 "누가 했는지" 찾기 (권한이 없거나 못 찾으면 null)
interface Executor {
  user: UserLike | null;
  reason: string | null;
}

async function executorOf(guild: Guild, type: AuditLogEvent, targetId?: string): Promise<Executor | null> {
  try {
    if (!guild.members.me?.permissions.has(PermissionsBitField.Flags.ViewAuditLog)) return null;
    await sleep(1200); // 감사 로그가 기록될 때까지 잠깐 대기
    const logs = await guild.fetchAuditLogs({ type, limit: 6 });
    const entry = logs.entries.find(
      (e) => (!targetId || e.targetId === targetId) && Date.now() - e.createdTimestamp < 15_000,
    );
    return entry ? { user: entry.executor, reason: entry.reason } : null;
  } catch {
    return null;
  }
}

function addExecutor(embed: EmbedBuilder, ex: Executor | null, fallback?: string): void {
  if (ex?.user) embed.addFields({ name: '실행한 사람', value: userText(ex.user) });
  else if (fallback) embed.addFields({ name: '실행한 사람', value: fallback });
  if (ex?.reason) embed.addFields({ name: '사유', value: cut(ex.reason) });
}

// ───────────────────────── 서버별 로그 채널 ─────────────────────────
let tableReady = false;
function db() {
  const d = getDb();
  if (!tableReady) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS log_channels (
        guild_id   TEXT PRIMARY KEY,
        channel_id TEXT  -- NULL 이면 '해제'한 서버 (기본 서버도 .env 의 채널을 쓰지 않아요)
      );
    `);
    tableReady = true;
  }
  return d;
}

function getChannelId(guildId: string): string | null {
  const row = db().prepare('SELECT channel_id FROM log_channels WHERE guild_id = ?').get(guildId) as
    | { channel_id: string | null }
    | undefined;
  if (row) return row.channel_id;
  return guildId === HOME_GUILD_ID ? defaultChannelId : null;
}

// 로그 전송 (그 일이 일어난 서버의 로그 채널에만 보내요)
async function send(guild: { id: string } | null | undefined, embed: EmbedBuilder): Promise<void> {
  if (!guild || !client) return;
  try {
    const channelId = getChannelId(guild.id);
    if (!channelId) return;
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isSendable() || channel.isDMBased() || channel.guildId !== guild.id) {
      throw new Error(`${guild.id} 서버의 채널 ${channelId} 에 보낼 수 없어요.`);
    }
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (err) {
    console.error('[로그] 전송 실패:', errMsg(err));
  }
}

/** /로그 채널 채널아이디:<ID 또는 '해제'> (관리자 전용) */
export async function setChannel(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({ content: '관리자만 사용할 수 있는 명령어입니다, 선생님.', flags: MessageFlags.Ephemeral });
  }

  const guildId = interaction.guildId!;
  const save = (channelId: string | null) =>
    db()
      .prepare(
        `INSERT INTO log_channels (guild_id, channel_id) VALUES (?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id`,
      )
      .run(guildId, channelId);

  const input = interaction.options.getString('채널아이디', true).trim();
  if (input === '해제') {
    save(null);
    return interaction.reply({ content: '이제 이 서버의 로그를 기록하지 않겠습니다.' });
  }

  const id = input.replace(/[<#>]/g, '');
  const channel = ID_PATTERN.test(id) ? await interaction.guild!.channels.fetch(id).catch(() => null) : null;
  if (!channel || channel.type === ChannelType.GuildCategory || !channel.isSendable()) {
    return interaction.reply({
      content: '선생님, 이 서버에서 해당 ID의 채팅 채널을 찾지 못했습니다. 채널 우클릭 > ID 복사로 다시 입력해 주십시오.',
      flags: MessageFlags.Ephemeral,
    });
  }
  const me = interaction.guild!.members.me;
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
  if (me && !channel.permissionsFor(me).has(needed)) {
    return interaction.reply({
      content: `선생님, 아마네에게 <#${channel.id}> 에 메시지(임베드)를 보낼 권한이 없습니다. 권한을 먼저 확인해 주십시오.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  save(channel.id);
  return interaction.reply({ content: `앞으로 이 서버의 로그를 <#${channel.id}> 에 기록하겠습니다.` });
}

const bitNames = (bits: bigint): string => new PermissionsBitField(bits).toArray().join(', ');

// 채널 권한 덮어쓰기 변경점 비교
function diffOverwrites(oldCh: GuildBasedChannel, newCh: GuildBasedChannel): string[] {
  const lines: string[] = [];
  const oldMap = 'permissionOverwrites' in oldCh ? oldCh.permissionOverwrites?.cache : undefined;
  const newMap = 'permissionOverwrites' in newCh ? newCh.permissionOverwrites?.cache : undefined;
  if (!oldMap || !newMap) return lines;
  const ids = new Set([...oldMap.keys(), ...newMap.keys()]);
  for (const id of ids) {
    const o = oldMap.get(id);
    const n = newMap.get(id);
    const target = (n ?? o)!.type === 0 ? `<@&${id}>` : `<@${id}>`;
    const oa = o?.allow.bitfield ?? 0n;
    const od = o?.deny.bitfield ?? 0n;
    const na = n?.allow.bitfield ?? 0n;
    const nd = n?.deny.bitfield ?? 0n;
    if (oa === na && od === nd) continue;
    const parts: string[] = [];
    if (na & ~oa) parts.push(`허용 추가: ${bitNames(na & ~oa)}`);
    if (oa & ~na) parts.push(`허용 해제: ${bitNames(oa & ~na)}`);
    if (nd & ~od) parts.push(`거부 추가: ${bitNames(nd & ~od)}`);
    if (od & ~nd) parts.push(`거부 해제: ${bitNames(od & ~nd)}`);
    lines.push(`${target}\n${parts.join('\n')}`);
  }
  return lines;
}

// channelUpdate 비교에 쓰는 속성 (채널 종류에 따라 없을 수 있음)
interface ChannelFields {
  name: string;
  topic?: string | null;
  nsfw?: boolean;
  rateLimitPerUser?: number | null;
  parentId: string | null;
  parent: { name: string } | null;
  bitrate?: number;
  userLimit?: number;
}

// ───────────────────────── 이벤트 등록 ─────────────────────────
export function register(c: Client): void {
  client = c;
  // ── 메시지 삭제 ──
  c.on('messageDelete', async (msg) => {
    if (!msg.guild || msg.author?.bot) return;
    const embed = makeEmbed('delete', '메시지 삭제');
    embed.addFields(
      { name: '작성자', value: msg.author ? userText(msg.author) : '알 수 없음 (캐시에 없는 메시지)' },
      { name: '채널', value: chText(msg.channel ?? { id: msg.channelId }) },
      {
        name: '내용',
        value: msg.partial || msg.content == null
          ? '(봇이 켜지기 전의 메시지이므로 내용을 확인할 수 없습니다)'
          : cut(msg.content),
      },
    );
    if (msg.attachments?.size) {
      embed.addFields({
        name: '첨부 파일',
        value: cut([...msg.attachments.values()].map((a) => `${a.name}: ${a.url}`).join('\n')),
      });
    }
    embed.setFooter({ text: `메시지 ID: ${msg.id}` });
    const ex = msg.author ? await executorOf(msg.guild, AuditLogEvent.MessageDelete, msg.author.id) : null;
    addExecutor(embed, ex, '작성자 본인이거나 확인할 수 없음');
    await send(msg.guild, embed);
  });

  // ── 메시지 일괄 삭제 ──
  c.on('messageDeleteBulk', async (messages, channel) => {
    const guild = channel.guild;
    if (!guild) return;
    const lines = [...messages.values()]
      .reverse()
      .map((m) => `[${m.author?.tag ?? '알 수 없음'}] ${m.partial ? '(내용 알 수 없음)' : cut(m.content, 150)}`);
    const embed = makeEmbed('delete', `메시지 ${messages.size}개 일괄 삭제`)
      .addFields({ name: '채널', value: chText(channel) });
    embed.setDescription(cut(lines.join('\n'), 3900));
    const ex = await executorOf(guild, AuditLogEvent.MessageBulkDelete, channel.id);
    addExecutor(embed, ex);
    await send(guild, embed);
  });

  // ── 메시지 수정 ──
  c.on('messageUpdate', async (oldMsg, newMsg) => {
    if (!newMsg.guild) return;
    try {
      if (newMsg.partial) await newMsg.fetch();
    } catch {
      return;
    }
    if (newMsg.author?.bot) return;
    if (!oldMsg.partial && oldMsg.content === newMsg.content) return; // 임베드/고정 등 내용 변화 없음
    const embed = makeEmbed('update', '메시지 수정').addFields(
      { name: '작성자', value: userText(newMsg.author) },
      { name: '채널', value: chText(newMsg.channel) },
      {
        name: '수정 전',
        value: oldMsg.partial || oldMsg.content == null
          ? '(봇이 켜지기 전의 메시지이므로 확인할 수 없습니다)'
          : cut(oldMsg.content),
      },
      { name: '수정 후', value: cut(newMsg.content) },
      { name: '메시지 바로가기', value: `[이동](${newMsg.url})` },
    );
    embed.setFooter({ text: `메시지 ID: ${newMsg.id}` });
    await send(newMsg.guild, embed);
  });

  // ── 멤버 입장/퇴장 ──
  c.on('guildMemberAdd', async (m) => {
    const embed = makeEmbed('create', '멤버 입장').addFields(
      { name: '유저', value: userText(m.user) },
      { name: '계정 생성일', value: unixR(m.user.createdTimestamp) },
      { name: '현재 멤버 수', value: String(m.guild.memberCount) },
    );
    await send(m.guild, embed);
  });

  c.on('guildMemberRemove', async (m) => {
    const embed = makeEmbed('delete', '멤버 퇴장').addFields(
      { name: '유저', value: userText(m.user) },
      { name: '현재 멤버 수', value: String(m.guild.memberCount) },
    );
    if (m.joinedTimestamp) embed.addFields({ name: '입장일', value: unixR(m.joinedTimestamp) });
    const roles = m.roles?.cache?.filter((r) => r.id !== m.guild.id).map((r) => `<@&${r.id}>`);
    if (roles?.length) embed.addFields({ name: '보유 역할', value: cut(roles.join(' ')) });
    const ex = await executorOf(m.guild, AuditLogEvent.MemberKick, m.id);
    if (ex) {
      embed.setTitle('멤버 추방');
      addExecutor(embed, ex);
    }
    await send(m.guild, embed);
  });

  // ── 차단 ──
  c.on('guildBanAdd', async (ban) => {
    const embed = makeEmbed('delete', '멤버 차단').addFields({ name: '유저', value: userText(ban.user) });
    const ex = await executorOf(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
    addExecutor(embed, ex);
    if (!ex?.reason && ban.reason) embed.addFields({ name: '사유', value: cut(ban.reason) });
    await send(ban.guild, embed);
  });

  c.on('guildBanRemove', async (ban) => {
    const embed = makeEmbed('create', '차단 해제').addFields({ name: '유저', value: userText(ban.user) });
    const ex = await executorOf(ban.guild, AuditLogEvent.MemberBanRemove, ban.user.id);
    addExecutor(embed, ex);
    await send(ban.guild, embed);
  });

  // ── 멤버 정보 변경 (닉네임, 역할, 타임아웃) ──
  c.on('guildMemberUpdate', async (oldM, newM) => {
    if (oldM.partial) return; // 이전 정보를 몰라서 비교 불가
    const fields = [];
    let evType = AuditLogEvent.MemberUpdate;

    if (oldM.nickname !== newM.nickname) {
      fields.push({
        name: '닉네임 변경',
        value: `${oldM.nickname ?? '(없음)'}  →  ${newM.nickname ?? '(없음)'}`,
      });
    }
    const added = newM.roles.cache.filter((r) => !oldM.roles.cache.has(r.id));
    const removed = oldM.roles.cache.filter((r) => !newM.roles.cache.has(r.id));
    if (added.size) {
      fields.push({ name: '역할 추가', value: added.map((r) => `<@&${r.id}>`).join(' ') });
      evType = AuditLogEvent.MemberRoleUpdate;
    }
    if (removed.size) {
      fields.push({ name: '역할 제거', value: removed.map((r) => `<@&${r.id}>`).join(' ') });
      evType = AuditLogEvent.MemberRoleUpdate;
    }
    if (oldM.communicationDisabledUntilTimestamp !== newM.communicationDisabledUntilTimestamp) {
      const until = newM.communicationDisabledUntilTimestamp;
      fields.push({
        name: '타임아웃',
        value: until && until > Date.now() ? `해제 예정: ${unixR(until)}` : '해제됨',
      });
    }
    if (!fields.length) return;

    const embed = makeEmbed('update', '멤버 정보 변경').addFields(
      { name: '유저', value: userText(newM.user) },
      ...fields,
    );
    const ex = await executorOf(newM.guild, evType, newM.id);
    addExecutor(embed, ex);
    await send(newM.guild, embed);
  });

  // ── 채널 생성/삭제/수정 ──
  c.on('channelCreate', async (ch) => {
    if (!ch.guild) return;
    const embed = makeEmbed('create', '채널 생성').addFields(
      { name: '채널', value: chText(ch) },
      { name: '종류', value: typeName(ch.type) },
    );
    if (ch.parent) embed.addFields({ name: '카테고리', value: ch.parent.name });
    addExecutor(embed, await executorOf(ch.guild, AuditLogEvent.ChannelCreate, ch.id));
    await send(ch.guild, embed);
  });

  c.on('channelDelete', async (ch) => {
    if (ch.isDMBased()) return;
    const embed = makeEmbed('delete', '채널 삭제').addFields(
      { name: '채널 이름', value: `${ch.name} (${ch.id})` },
      { name: '종류', value: typeName(ch.type) },
    );
    if (ch.parent) embed.addFields({ name: '카테고리', value: ch.parent.name });
    addExecutor(embed, await executorOf(ch.guild, AuditLogEvent.ChannelDelete, ch.id));
    await send(ch.guild, embed);
  });

  c.on('channelUpdate', async (oldCh, newCh) => {
    if (oldCh.isDMBased() || newCh.isDMBased()) return;
    // 채널 종류마다 가진 속성이 달라서, 비교에 쓰는 속성을 선택적 필드로 묶어 다룹니다.
    const o = oldCh as ChannelFields;
    const n = newCh as ChannelFields;
    const f: APIEmbedField[] = [];
    if (o.name !== n.name) f.push({ name: '이름', value: `${o.name}  →  ${n.name}` });
    if (o.topic !== n.topic) f.push({ name: '주제', value: `${cut(o.topic, 400)}  →  ${cut(n.topic, 400)}` });
    if (o.nsfw !== n.nsfw) f.push({ name: '연령 제한', value: `${o.nsfw}  →  ${n.nsfw}` });
    if (o.rateLimitPerUser !== n.rateLimitPerUser) {
      f.push({ name: '슬로우 모드(초)', value: `${o.rateLimitPerUser}  →  ${n.rateLimitPerUser}` });
    }
    if (o.parentId !== n.parentId) {
      f.push({ name: '카테고리 이동', value: `${o.parent?.name ?? '(없음)'}  →  ${n.parent?.name ?? '(없음)'}` });
    }
    if (o.bitrate !== n.bitrate) f.push({ name: '비트레이트', value: `${o.bitrate}  →  ${n.bitrate}` });
    if (o.userLimit !== n.userLimit) f.push({ name: '인원 제한', value: `${o.userLimit}  →  ${n.userLimit}` });
    const ow = diffOverwrites(oldCh, newCh);
    if (ow.length) f.push({ name: '권한 설정 변경', value: cut(ow.join('\n\n')) });
    if (!f.length) return; // 위치(정렬)만 바뀐 경우 등은 기록하지 않음

    const embed = makeEmbed('update', '채널 수정').addFields({ name: '채널', value: chText(newCh) }, ...f);
    addExecutor(embed, await executorOf(newCh.guild, AuditLogEvent.ChannelUpdate, newCh.id));
    await send(newCh.guild, embed);
  });

  // ── 스레드 ──
  c.on('threadCreate', async (t) => {
    const embed = makeEmbed('create', '스레드 생성').addFields(
      { name: '스레드', value: chText(t) },
      { name: '상위 채널', value: t.parent ? chText(t.parent) : '알 수 없음' },
    );
    if (t.ownerId) embed.addFields({ name: '만든 사람', value: `<@${t.ownerId}>` });
    await send(t.guild, embed);
  });

  c.on('threadDelete', async (t) => {
    const embed = makeEmbed('delete', '스레드 삭제').addFields(
      { name: '스레드 이름', value: `${t.name} (${t.id})` },
      { name: '상위 채널', value: t.parent ? chText(t.parent) : '알 수 없음' },
    );
    await send(t.guild, embed);
  });

  // ── 역할 ──
  c.on('roleCreate', async (r) => {
    const embed = makeEmbed('create', '역할 생성').addFields({ name: '역할', value: `<@&${r.id}> (${r.name})` });
    addExecutor(embed, await executorOf(r.guild, AuditLogEvent.RoleCreate, r.id));
    await send(r.guild, embed);
  });

  c.on('roleDelete', async (r) => {
    const embed = makeEmbed('delete', '역할 삭제').addFields({ name: '역할 이름', value: `${r.name} (${r.id})` });
    addExecutor(embed, await executorOf(r.guild, AuditLogEvent.RoleDelete, r.id));
    await send(r.guild, embed);
  });

  c.on('roleUpdate', async (o, n) => {
    const f = [];
    if (o.name !== n.name) f.push({ name: '이름', value: `${o.name}  →  ${n.name}` });
    if (o.color !== n.color) {
      f.push({ name: '색상', value: `#${o.color.toString(16).padStart(6, '0')}  →  #${n.color.toString(16).padStart(6, '0')}` });
    }
    if (o.hoist !== n.hoist) f.push({ name: '멤버 목록 분리 표시', value: `${o.hoist}  →  ${n.hoist}` });
    if (o.mentionable !== n.mentionable) f.push({ name: '멘션 허용', value: `${o.mentionable}  →  ${n.mentionable}` });
    const added = o.permissions.missing(n.permissions); // 새로 생긴 권한
    const removed = n.permissions.missing(o.permissions); // 사라진 권한
    if (added.length) f.push({ name: '권한 추가', value: cut(added.join(', ')) });
    if (removed.length) f.push({ name: '권한 제거', value: cut(removed.join(', ')) });
    if (!f.length) return; // 순서 변경만 있는 경우는 기록하지 않음

    const embed = makeEmbed('update', '역할 수정').addFields({ name: '역할', value: `<@&${n.id}> (${n.name})` }, ...f);
    addExecutor(embed, await executorOf(n.guild, AuditLogEvent.RoleUpdate, n.id));
    await send(n.guild, embed);
  });

  // ── 서버 설정 ──
  c.on('guildUpdate', async (o, n) => {
    const f = [];
    if (o.name !== n.name) f.push({ name: '서버 이름', value: `${o.name}  →  ${n.name}` });
    if (o.icon !== n.icon) f.push({ name: '서버 아이콘', value: '변경됨' });
    if (o.banner !== n.banner) f.push({ name: '서버 배너', value: '변경됨' });
    if (o.description !== n.description) {
      f.push({ name: '서버 설명', value: `${cut(o.description, 400)}  →  ${cut(n.description, 400)}` });
    }
    if (o.ownerId !== n.ownerId) f.push({ name: '서버 소유자', value: `<@${o.ownerId}>  →  <@${n.ownerId}>` });
    if (o.verificationLevel !== n.verificationLevel) {
      f.push({ name: '인증 레벨', value: `${o.verificationLevel}  →  ${n.verificationLevel}` });
    }
    if (o.afkChannelId !== n.afkChannelId) {
      f.push({ name: '잠수 채널', value: `${o.afkChannelId ? `<#${o.afkChannelId}>` : '(없음)'}  →  ${n.afkChannelId ? `<#${n.afkChannelId}>` : '(없음)'}` });
    }
    if (o.systemChannelId !== n.systemChannelId) {
      f.push({ name: '시스템 메시지 채널', value: `${o.systemChannelId ? `<#${o.systemChannelId}>` : '(없음)'}  →  ${n.systemChannelId ? `<#${n.systemChannelId}>` : '(없음)'}` });
    }
    if (o.vanityURLCode !== n.vanityURLCode) {
      f.push({ name: '커스텀 초대 주소', value: `${o.vanityURLCode ?? '(없음)'}  →  ${n.vanityURLCode ?? '(없음)'}` });
    }
    if (!f.length) return;
    const embed = makeEmbed('update', '서버 설정 변경').addFields(...f);
    addExecutor(embed, await executorOf(n, AuditLogEvent.GuildUpdate));
    await send(n, embed);
  });

  // ── 이모지 ──
  c.on('emojiCreate', async (e) => {
    const embed = makeEmbed('create', '이모지 추가').addFields({ name: '이름', value: `${e.name} (${e.id})` });
    embed.setThumbnail(e.imageURL());
    addExecutor(embed, await executorOf(e.guild, AuditLogEvent.EmojiCreate, e.id));
    await send(e.guild, embed);
  });

  c.on('emojiDelete', async (e) => {
    const embed = makeEmbed('delete', '이모지 삭제').addFields({ name: '이름', value: `${e.name} (${e.id})` });
    embed.setThumbnail(e.imageURL());
    addExecutor(embed, await executorOf(e.guild, AuditLogEvent.EmojiDelete, e.id));
    await send(e.guild, embed);
  });

  c.on('emojiUpdate', async (o, n) => {
    if (o.name === n.name) return;
    const embed = makeEmbed('update', '이모지 이름 변경').addFields({ name: '변경', value: `${o.name}  →  ${n.name}` });
    embed.setThumbnail(n.imageURL());
    addExecutor(embed, await executorOf(n.guild, AuditLogEvent.EmojiUpdate, n.id));
    await send(n.guild, embed);
  });

  // ── 음성 채널 ──
  c.on('voiceStateUpdate', async (o, n) => {
    if (o.channelId === n.channelId) return; // 입장/퇴장/이동만 기록
    const member = n.member ?? o.member;
    if (!member || member.user.bot) return;
    let embed;
    if (!o.channelId) {
      embed = makeEmbed('create', '음성 채널 입장').addFields({ name: '채널', value: chText(n.channel) });
    } else if (!n.channelId) {
      embed = makeEmbed('delete', '음성 채널 퇴장').addFields({ name: '채널', value: chText(o.channel) });
    } else {
      embed = makeEmbed('update', '음성 채널 이동').addFields({
        name: '이동',
        value: `${chText(o.channel)}  →  ${chText(n.channel)}`,
      });
    }
    embed.addFields({ name: '유저', value: userText(member.user) });
    await send(member.guild, embed);
  });

  // ── 초대 링크 ──
  c.on('inviteCreate', async (inv) => {
    if (!inv.guild) return;
    const embed = makeEmbed('create', '초대 링크 생성').addFields(
      { name: '코드', value: inv.code },
      { name: '채널', value: inv.channel ? chText(inv.channel) : '알 수 없음' },
      { name: '만든 사람', value: inv.inviter ? userText(inv.inviter) : '알 수 없음' },
      { name: '최대 사용 횟수', value: inv.maxUses ? String(inv.maxUses) : '무제한', inline: true },
      { name: '유효 기간', value: inv.maxAge ? `${Math.round(inv.maxAge / 3600)}시간` : '무제한', inline: true },
    );
    await send(inv.guild, embed);
  });

  c.on('inviteDelete', async (inv) => {
    if (!inv.guild) return;
    const embed = makeEmbed('delete', '초대 링크 삭제').addFields(
      { name: '코드', value: inv.code },
      { name: '채널', value: inv.channel ? chText(inv.channel) : '알 수 없음' },
    );
    await send(inv.guild, embed);
  });
}

// 봇이 준비되면 .env 의 로그 채널이 기본 서버의 채널인지 확인해요.
export async function init(client: Client): Promise<void> {
  if (!ID_PATTERN.test(LOG_CHANNEL_ID)) return; // 비워 두면 /로그 채널 로 정한 채널만 써요.
  try {
    const ch = await client.channels.fetch(LOG_CHANNEL_ID);
    if (!ch?.isTextBased() || ch.isDMBased()) throw new Error('서버의 텍스트 채널이 아니에요.');
    if (ch.guildId !== HOME_GUILD_ID) {
      console.warn(`[로그] LOG_CHANNEL_ID 가 기본 서버의 채널이 아니라서 쓰지 않아요. (${ch.guild.name})`);
      return;
    }
    defaultChannelId = ch.id;
    console.log(`[로그] 기본 서버 로그 채널: #${ch.name} (${ch.guild.name})`);
  } catch (err) {
    console.error('[로그] 로그 채널을 불러오지 못했어요. ID와 봇 권한을 확인하세요:', errMsg(err));
  }
}
