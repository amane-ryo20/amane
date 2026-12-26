import 'dotenv/config';
import { Client, GatewayIntentBits, Partials } from 'discord.js';
import * as db from './db';
import * as store from './store';
import type { Alarm } from './store';
import { parseKst, DAY } from './time';
import * as logger from './logger';
import * as leveling from './leveling';
import * as shop from './shop';
import { handleMusicCommand } from './music/registry';
import { initLavalink } from './music/lavalink';
import * as tts from './tts';
import { handleRtt } from './rtt';
import { ban } from './ban';
import * as online from './online';
import * as profile from './profile';
import * as welcome from './welcome';
import * as quotes from './quotes';
import * as updown from './updown';
import * as slot from './slot';
import * as roulette from './roulette';
import * as reactionRoles from './reactionRoles';
import * as voca from './voca';
import * as bible from './bible';
import { fullCommandName } from './commandName';

const MAX_ALARMS_PER_USER = 100;
const CHECK_INTERVAL_MS = 5_000;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    // ── 아래는 로그 기능에 필요한 인텐트 ──
    // 개발자 포털 > Bot > Privileged Gateway Intents 에서
    // 'SERVER MEMBERS INTENT' 와 'MESSAGE CONTENT INTENT' 를 반드시 켜야 합니다.
    GatewayIntentBits.GuildMembers, // 입장/퇴장, 닉네임/역할 변경
    GatewayIntentBits.GuildMessages, // 메시지 수정/삭제
    GatewayIntentBits.MessageContent, // 수정/삭제된 메시지의 내용
    GatewayIntentBits.GuildModeration, // 차단/차단 해제
    GatewayIntentBits.GuildExpressions, // 이모지 변경
    GatewayIntentBits.GuildVoiceStates, // 음성 채널 입장/퇴장/이동
    GatewayIntentBits.GuildInvites, // 초대 링크 생성/삭제
    // 접속 시간 추적 (온라인/방해금지 상태). 개발자 포털에서 'PRESENCE INTENT' 도 켜야 해요.
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.GuildMessageReactions, // 반응 역할 (이모지 반응으로 역할 지급)
  ],
  // 봇이 켜지기 전에 올라온 메시지가 수정/삭제되어도 이벤트를 받기 위한 설정
  partials: [Partials.Message, Partials.Channel, Partials.GuildMember, Partials.User, Partials.Reaction],
});
initLavalink(client); // 노래 재생 서버 (로그인할 때 같이 접속해요)
db.init(); // DB 열기 + 봇 중복 실행 방지
store.load();

const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const ts = (ms: number): string => `<t:${Math.floor(ms / 1000)}:F> (<t:${Math.floor(ms / 1000)}:R>)`;
const noMention = { parse: [] as [] };

// ───────────────────────── 알람 발송 ─────────────────────────
async function fire(alarm: Alarm): Promise<void> {
  // 알람을 만든 유저만 멘션 (@everyone, 역할 멘션 등은 차단)
  const content = ` <@${alarm.userId}>선생님, ${alarm.message}할 시간입니다.`;
  const allowedMentions = { parse: [] as [], users: [alarm.userId] };

  try {
    const channel = await client.channels.fetch(alarm.channelId);
    if (!channel?.isSendable()) throw new Error('메시지를 보낼 수 없는 채널이에요.');
    await channel.send({ content, allowedMentions });
  } catch (err) {
    console.error(`[${alarm.id}] 채널 전송 실패, DM으로 대체:`, errMsg(err));
    try {
      const user = await client.users.fetch(alarm.userId);
      await user.send(`선생님, ${alarm.message}할 시간입니다.\n(채널에 메시지를 보낼 수 없어 DM으로 전송했습니다.)`);
    } catch (e) {
      console.error(`[${alarm.id}] DM 전송도 실패:`, errMsg(e));
    }
  }
}

let checking = false;
async function tick(): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    const now = Date.now();
    for (const alarm of store.due(now)) {
      // 먼저 다음 상태를 DB 에 기록한 뒤 발송 (중복 발송 방지)
      if (alarm.repeat) {
        let next = alarm.time;
        while (next <= now) next += DAY;
        store.reschedule(alarm.id, next);
      } else {
        store.removeFired(alarm.id);
      }
      await fire(alarm);
    }
  } finally {
    checking = false;
  }
}

// 이벤트 처리 중 잡지 못한 오류는 'error' 이벤트로 와요. 듣는 곳이 없으면 봇이 꺼지기 때문에 여기서 기록만 해요.
client.on('error', (err) => console.error('처리하지 못한 오류:', err));

// ───────────────────────── 명령어 처리 ─────────────────────────
// 모든 응답은 채널의 모두에게 보이는 일반 메시지로 전송됩니다.
// 아래에서는 return await 로 끝까지 기다려야 catch 에서 오류를 잡을 수 있어요.
client.on('interactionCreate', async (interaction) => {
  try {
    // 자동완성: /어록 의 "어록"
    if (interaction.isAutocomplete() && interaction.commandName === '어록') {
      return await quotes.autocomplete(interaction);
    }

    // 메시지 우클릭 > 앱 > 어록 저장
    if (interaction.isMessageContextMenuCommand() && interaction.commandName === quotes.SAVE_MENU_NAME) {
      await quotes.save(interaction);
      return;
    }

    // 자동완성: 알람 삭제의 "알람" 항목
    if (interaction.isAutocomplete()) {
      const focused = interaction.options.getFocused().toLowerCase();
      const mine = store.listByUser(interaction.user.id);
      const choices = mine
        .map((a) => ({
          name: `[${a.id}] ${a.repeat ? '매일 ' : ''}${new Date(a.time + 9 * 3600e3)
            .toISOString()
            .slice(0, 16)
            .replace('T', ' ')} - ${a.message}`.slice(0, 100),
          value: a.id,
        }))
        .filter((c) => c.name.toLowerCase().includes(focused))
        .slice(0, 25);
      if (choices.length === 0) {
        return await interaction.respond([
          {
            name: mine.length === 0 ? '등록된 알람이 없습니다' : '일치하는 알람이 없습니다',
            value: '__none__',
          },
        ]);
      }
      return await interaction.respond(choices);
    }

    if (!interaction.isChatInputCommand()) return;
    const name = fullCommandName(interaction); // 예: "알람 설정"

    // 음악 명령어 (/재생, /대기열 등)
    if (await handleMusicCommand(interaction)) return;

    // TTS 명령어 (/음성모델 설정 등)
    if (await tts.handleCommand(interaction)) return;

    if (name === 'rtt') {
      return await handleRtt(interaction);
    }
    if (name === '핑') {
      await interaction.reply({ content: '확인 중입니다. 잠시 기다려 주십시오, 선생님.' });
      const sent = await interaction.fetchReply();
      const roundTrip = sent.createdTimestamp - interaction.createdTimestamp;
      const ws = client.ws.ping;
      return await interaction.editReply({
        content:
          `<@${interaction.user.id}>선생님, 확인했습니다. ` +
          `명령어 응답 속도는 ${roundTrip}ms, ` +
          `디스코드 서버와의 연결 지연은 ${ws >= 0 ? `${ws}ms` : '아직 측정 중'}입니다.`,
        allowedMentions: noMention,
      });
    }

    if (name === '레벨 보기') {
      return await leveling.showLevel(interaction);
    }

    if (name === '크레딧 보기') {
      return await leveling.showCredits(interaction);
    }

    if (name === '크레딧 지급') {
      return await leveling.giveCredits(interaction);
    }

    if (name === '레벨 알림') {
      return await leveling.setNotify(interaction);
    }

    if (name === '레벨 채널') {
      return await leveling.setLevelChannel(interaction);
    }

    if (name === '게임 업다운') {
      return await updown.start(interaction);
    }

    if (name === '게임 슬롯머신') {
      return await slot.play(interaction);
    }

    if (name === '게임 러시안룰렛') {
      return await roulette.start(interaction);
    }

    if (name === '상점 구매') {
      return await shop.openShop(interaction);
    }

    if (name === '상점 내역') {
      return await shop.showHistory(interaction);
    }

    if (name === '상점 설정') {
      return await shop.configure(interaction);
    }

    if (name.startsWith('레벨 초기화 ')) {
      return await leveling.resetLevels(interaction);
    }

    if (name === '프로필') {
      return await profile.showProfile(interaction);
    }

    if (name === '후기 작성') {
      return await profile.writeReview(interaction);
    }

    if (name === '후기 삭제') {
      return await profile.removeReview(interaction);
    }

    if (name === '입퇴장 채널') {
      return await welcome.setChannel(interaction);
    }

    if (name === '로그 채널') {
      return await logger.setChannel(interaction);
    }

    if (name === '접속시간 채널') {
      return await online.setChannel(interaction);
    }

    if (name === '차단') {
      return await ban(interaction);
    }

    if (name === '순위') {
      return await leveling.showRanking(interaction);
    }

    if (name === '어록') {
      return await quotes.show(interaction);
    }

    if (interaction.commandName === voca.VOCA_COMMAND) {
      return await voca.handle(interaction);
    }

    if (name === '성경') {
      return await bible.show(interaction);
    }

    if (name === '성경채널') {
      return await bible.setChannel(interaction);
    }

    if (name === '역할지급 메세지') {
      return await reactionRoles.setMessage(interaction);
    }

    if (name === '역할지급 이모지') {
      return await reactionRoles.setEmoji(interaction);
    }

    if (name === '역할지급 설정') {
      return await reactionRoles.configure(interaction);
    }

    if (name === '알람 설정') {
      const timeInput = interaction.options.getString('시각', true);
      const message = interaction.options.getString('메시지', true);
      const repeat = interaction.options.getBoolean('매일반복') ?? false;

      const time = parseKst(timeInput);
      if (time === null) {
        return await interaction.reply({
          content:
            '선생님, 시각 형식이 올바르지 않거나 이미 지난 시각입니다. 다음과 같이 입력해 주십시오.\n' +
            '예) `14:30` 또는 `2026-12-25 09:00`',
        });
      }
      if (store.listByUser(interaction.user.id).length >= MAX_ALARMS_PER_USER) {
        return await interaction.reply({
          content: `선생님, 알람은 최대 ${MAX_ALARMS_PER_USER}개까지 등록할 수 있습니다.`,
        });
      }

      store.add({
        userId: interaction.user.id,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        message,
        time,
        repeat,
      });

      return await interaction.reply({
        content: `알람을 등록했습니다, <@${interaction.user.id}>선생님. 지정하신 시각에 아마네가 알려드리겠습니다.`,
        allowedMentions: noMention,
      });
    }

    if (name === '알람 목록') {
      const list = store.listByUser(interaction.user.id);
      if (list.length === 0) {
        return await interaction.reply({ content: '설정된 알람이 없습니다, 선생님.' });
      }
      const lines = list.map(
        (a) =>
          `• \`${a.id}\` ${ts(a.time)}${a.repeat ? ' (매일 반복)' : ''}\n  <#${a.channelId}> · ${a.message}`,
      );
      return await interaction.reply({
        content: `<@${interaction.user.id}>선생님의 알람은 ${list.length}개입니다.\n${lines.join('\n')}`.slice(0, 2000),
        allowedMentions: noMention,
      });
    }

    if (name === '알람 삭제') {
      const id = interaction.options.getString('알람', true).trim();
      const removed = id === '__none__' ? null : store.remove(id, interaction.user.id);
      return await interaction.reply({
        content: removed
          ? `알람 \`${removed.id}\` 을(를) 삭제했습니다, 선생님. (${removed.message})`
          : '해당 알람을 찾을 수 없습니다. 선생님이 등록한 알람만 삭제할 수 있습니다.',
        allowedMentions: noMention,
      });
    }
  } catch (err) {
    console.error(err);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      interaction
        .reply({ content: '오류가 발생했습니다. 잠시 후 다시 시도해 주십시오, 선생님.' })
        .catch(() => {});
    }
  }
});

logger.register(client); // 로그 채널 기능
leveling.register(client); // 레벨링 (채팅/음성 포인트)
shop.register(client); // 상점 (관리자 패스 만료 처리)
tts.register(client); // TTS 채팅 읽기
online.register(client); // 접속 시간 추적 + 매일 00시 보고
bible.register(client); // 매일 00시 성경 구절 게시
welcome.register(client); // 입장/퇴장 안내 (@everyone + 프로필)
reactionRoles.register(client); // 반응 역할 (이모지 반응 → 역할 지급)

client.once('clientReady', async (c) => {
  console.log(`로그인: ${c.user.tag} / 저장된 알람 ${store.count()}개`);
  await logger.init(client);
  setInterval(tick, CHECK_INTERVAL_MS);
  void tick(); // 꺼져 있던 동안 지난 알람 처리
});

void client.login(process.env.DISCORD_TOKEN);
