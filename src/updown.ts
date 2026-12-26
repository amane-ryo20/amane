// 업다운: 다른 선생님과 크레딧을 걸고 하는 1:1 승부 (/게임 업다운 상대 크레딧)
//
// 1) 승부를 건 선생님이 상대와 판돈을 정해 신청 → 상대가 수락하면 두 사람의 판돈을 먼저 걷어 둬요.
// 2) 1~20 중 기준 숫자를 공개해요.
// 3) 상대(도전자)가 먼저 업/언더를 고르고, 그다음 승부를 건 선생님이 골라요. (고른 쪽은 결과 전까지 비공개)
// 4) 숫자를 하나 더 뽑아요. 기준 숫자와 같으면 다를 때까지 다시 뽑아요.
// 5) 한 사람만 맞히면 그 사람이 판돈 전부를 가져가요. 둘 다 맞히거나 둘 다 틀리면 판돈을 돌려줘요.
//    중간에 시간이 지나면 걷어 둔 판돈은 모두 돌려줘요.
import { randomInt } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { transaction } from './db';
import { CURRENCY, getMember, putMember } from './leveling';

export const MIN_BET = 10;
const TURN_TIMEOUT_MS = 60_000; // 차례마다 1분
const COLOR = '#7C5CFF';

type Side = 'up' | 'under';
const SIDE_NAME: Record<Side, string> = { up: '업 ▲', under: '언더 ▼' };

const fmt = (n: number): string => n.toLocaleString('ko-KR');
const roll = (): number => randomInt(1, 21); // 1~20

/** 두 사람의 판돈을 한꺼번에 걷어요. 크레딧이 모자란 사람이 있으면 아무것도 걷지 않고 그 사람 ID 를 돌려줘요. */
function collectBets(guildId: string, a: string, b: string, bet: number): string | null {
  return transaction(() => {
    const ma = getMember(guildId, a);
    const mb = getMember(guildId, b);
    if (ma.credits < bet) return a;
    if (mb.credits < bet) return b;
    ma.credits -= bet;
    mb.credits -= bet;
    putMember(guildId, a, ma);
    putMember(guildId, b, mb);
    return null;
  });
}

function give(guildId: string, userId: string, amount: number): void {
  transaction(() => {
    const m = getMember(guildId, userId);
    m.credits += amount;
    putMember(guildId, userId, m);
  });
}

/** /게임 업다운 상대:<선생님> 크레딧:<10 이상> */
export async function start(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const guildId = interaction.guildId!;
  const host = interaction.user; // 승부를 건 선생님
  const rival = interaction.options.getUser('상대', true); // 도전자 (먼저 고름)
  const bet = interaction.options.getInteger('크레딧', true);

  const deny = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  if (rival.bot) return deny('선생님, 아마네를 포함한 봇과는 승부할 수 없습니다.');
  if (rival.id === host.id) return deny('선생님, 자기 자신과는 승부할 수 없습니다.');
  if (bet < MIN_BET) return deny(`판돈은 ${MIN_BET} ${CURRENCY}부터 걸 수 있습니다.`);
  const mine = getMember(guildId, host.id).credits;
  if (mine < bet) return deny(`선생님의 ${CURRENCY}이(가) 부족합니다. (보유: ${fmt(mine)} ${CURRENCY})`);

  const id = interaction.id;
  const button = (action: string, label: string, style: ButtonStyle) =>
    new ButtonBuilder().setCustomId(`updown:${id}:${action}`).setLabel(label).setStyle(style);
  const inviteRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    button('accept', '수락', ButtonStyle.Success),
    button('decline', '거절', ButtonStyle.Secondary),
  );
  const pickRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    button('up', SIDE_NAME.up, ButtonStyle.Primary),
    button('under', SIDE_NAME.under, ButtonStyle.Danger),
  );

  const embed = (lines: string[]) =>
    new EmbedBuilder().setTitle('업다운 승부').setDescription(lines.join('\n')).setColor(COLOR);
  const header = [`<@${host.id}> vs <@${rival.id}>`, `판돈: 각자 **${fmt(bet)} ${CURRENCY}**`, ''];

  const response = await interaction.reply({
    content: `<@${rival.id}>선생님, <@${host.id}>선생님이 업다운 승부를 신청했습니다.`,
    embeds: [
      embed([
        ...header,
        '1~20 중 기준 숫자를 공개한 뒤, 숫자를 하나 더 뽑아 기준보다 큰지(업) 작은지(언더) 맞히는 승부입니다.',
        `<@${rival.id}>선생님이 먼저 고르고, 그다음 <@${host.id}>선생님이 고릅니다.`,
        '',
        `<@${rival.id}>선생님, 1분 안에 수락 여부를 선택해 주십시오.`,
      ]),
    ],
    components: [inviteRow],
    allowedMentions: { users: [rival.id] },
  });

  let stage: 'invite' | 'rivalPick' | 'hostPick' | 'done' = 'invite';
  let betsTaken = false;
  let base = 0;
  let rivalSide: Side | null = null;

  const collector = response.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: TURN_TIMEOUT_MS,
    filter: (i) => i.customId.startsWith(`updown:${id}:`),
  });

  collector.on('collect', async (i) => {
    try {
      const action = i.customId.split(':')[2];
      const turn = stage === 'hostPick' ? host.id : rival.id;
      if (stage === 'done') return;
      if (i.user.id !== turn) {
        return void (await i.reply({
          content: `지금은 <@${turn}>선생님의 차례입니다.`,
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        }));
      }

      // 1) 수락 / 거절
      if (stage === 'invite') {
        if (action === 'decline') {
          stage = 'done';
          collector.stop('declined');
          return void (await i.update({
            content: '',
            embeds: [embed([...header, `<@${rival.id}>선생님이 승부를 거절했습니다.`])],
            components: [],
          }));
        }
        if (action !== 'accept') return;
        const short = collectBets(guildId, host.id, rival.id, bet);
        if (short) {
          stage = 'done';
          collector.stop('short');
          return void (await i.update({
            content: '',
            embeds: [embed([...header, `<@${short}>선생님의 ${CURRENCY}이(가) 부족하여 승부가 취소되었습니다.`])],
            components: [],
          }));
        }
        betsTaken = true;
        base = roll();
        stage = 'rivalPick';
        return void (await i.update({
          content: '',
          embeds: [
            embed([
              ...header,
              `기준 숫자: **${base}**`,
              '',
              `<@${rival.id}>선생님, 다음 숫자가 ${base}보다 클지(업) 작을지(언더) 골라 주십시오.`,
            ]),
          ],
          components: [pickRow],
        }));
      }

      if (action !== 'up' && action !== 'under') return;

      // 2) 도전자 선택 (결과 전까지 비공개)
      if (stage === 'rivalPick') {
        rivalSide = action;
        stage = 'hostPick';
        await i.update({
          embeds: [
            embed([
              ...header,
              `기준 숫자: **${base}**`,
              '',
              `<@${rival.id}>선생님이 선택을 마쳤습니다. (결과 공개 전까지 비공개)`,
              `<@${host.id}>선생님, 업과 언더 중 하나를 골라 주십시오.`,
            ]),
          ],
          components: [pickRow],
        });
        await i.followUp({ content: `**${SIDE_NAME[action]}** 을(를) 선택하셨습니다.`, flags: MessageFlags.Ephemeral });
        return;
      }

      // 3) 승부를 건 선생님 선택 → 결과
      const hostSide: Side = action;
      stage = 'done';
      collector.stop('finished');

      let next = roll();
      while (next === base) next = roll();
      const answer: Side = next > base ? 'up' : 'under';
      const rivalWin = rivalSide === answer;
      const hostWin = hostSide === answer;

      let result: string;
      if (rivalWin !== hostWin) {
        const winner = rivalWin ? rival.id : host.id;
        give(guildId, winner, bet * 2);
        result = `<@${winner}>선생님이 승리하여 **${fmt(bet * 2)} ${CURRENCY}** 을(를) 가져갑니다.`;
      } else {
        give(guildId, host.id, bet);
        give(guildId, rival.id, bet);
        result = `두 분 모두 ${hostWin ? '맞히셨으므로' : '틀리셨으므로'} 무승부입니다. 판돈을 돌려드렸습니다.`;
      }

      await i.update({
        embeds: [
          embed([
            ...header,
            `기준 숫자: **${base}** → 뽑은 숫자: **${next}** (${SIDE_NAME[answer]})`,
            '',
            `<@${rival.id}>: ${SIDE_NAME[rivalSide!]} ${rivalWin ? '⭕' : '❌'}`,
            `<@${host.id}>: ${SIDE_NAME[hostSide]} ${hostWin ? '⭕' : '❌'}`,
            '',
            result,
          ]),
        ],
        components: [],
      });
    } catch (err) {
      console.error('업다운 처리 실패:', err);
    }
  });

  collector.on('end', async (_collected, reason) => {
    if (reason === 'finished' || reason === 'declined' || reason === 'short') return;
    stage = 'done';
    // 시간 초과: 걷어 둔 판돈을 돌려줘요.
    if (betsTaken) {
      give(guildId, host.id, bet);
      give(guildId, rival.id, bet);
    }
    await interaction
      .editReply({
        content: '',
        embeds: [
          embed([
            ...header,
            betsTaken
              ? '선택 시간이 지나 승부가 취소되었습니다. 판돈을 돌려드렸습니다.'
              : '수락 시간이 지나 승부가 취소되었습니다.',
          ]),
        ],
        components: [],
      })
      .catch(() => null);
  });

  return undefined;
}
