// 러시안룰렛: /게임 러시안룰렛 크레딧:<10 이상>
//
// 1) 방을 연 선생님이 판돈을 정하면, 다른 선생님들이 [참가] 버튼으로 들어와요. (2~6명, 참가할 때 판돈을 걷어요)
// 2) 방장이 [시작]을 누르면 순서를 섞고, 6칸 중 한 칸에만 총알을 넣어요.
// 3) 차례대로 [방아쇠 당기기]를 눌러요. 총알이 나온 선생님이 패배하고 판돈을 잃어요.
// 4) 살아남은 선생님들이 모인 판돈 전부를 똑같이 나눠 가져요. (나누고 남은 자투리는 순서상 첫 생존자에게)
// · 차례에서 1분 동안 누르지 않으면 도망친 것으로 보고 패배 처리해요.
// · 대기 중에 1분 동안 아무도 움직이지 않거나 방장이 취소하면 판돈을 모두 돌려줘요.
import { randomInt } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { CURRENCY, addCredits, getMember } from './leveling';

export const ROULETTE_MIN_BET = 10;
const MAX_PLAYERS = 6;
const CHAMBERS = 6;
const IDLE_MS = 60_000;
const COLOR = '#C0392B';

const fmt = (n: number): string => n.toLocaleString('ko-KR');

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function start(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const guildId = interaction.guildId!;
  const hostId = interaction.user.id;
  const bet = interaction.options.getInteger('크레딧', true);

  if (bet < ROULETTE_MIN_BET) {
    return interaction.reply({ content: `판돈은 ${ROULETTE_MIN_BET} ${CURRENCY}부터 걸 수 있습니다.`, flags: MessageFlags.Ephemeral });
  }
  if (!addCredits(guildId, hostId, -bet)) {
    return interaction.reply({
      content: `선생님의 ${CURRENCY}이(가) 부족합니다. (보유: ${fmt(getMember(guildId, hostId).credits)} ${CURRENCY})`,
      flags: MessageFlags.Ephemeral,
    });
  }

  const id = interaction.id;
  let players: string[] = [hostId]; // 판돈을 낸 선생님들 (게임이 시작되면 차례 순서)
  let stage: 'lobby' | 'playing' | 'done' = 'lobby';
  let bullet = 0; // 총알이 든 칸 (0부터)
  let shot = 0; // 지금까지 당긴 횟수
  let turn = 0;
  const log: string[] = [];

  const button = (action: string, label: string, style: ButtonStyle, disabled = false) =>
    new ButtonBuilder().setCustomId(`roulette:${id}:${action}`).setLabel(label).setStyle(style).setDisabled(disabled);
  const mention = (u: string) => `<@${u}>`;
  const pot = () => bet * players.length;
  const embed = (lines: string[]) =>
    new EmbedBuilder().setTitle('🔫 러시안룰렛').setDescription(lines.join('\n')).setColor(COLOR);

  const lobbyView = () => ({
    content: '',
    embeds: [
      embed([
        `방장: ${mention(hostId)} · 판돈: 각자 **${fmt(bet)} ${CURRENCY}**`,
        `참가자 (${players.length}/${MAX_PLAYERS}): ${players.map(mention).join(', ')}`,
        `모인 판돈: **${fmt(pot())} ${CURRENCY}**`,
        '',
        `6칸 중 한 칸에 총알이 들어 있습니다. 걸린 선생님은 판돈을 잃고, 살아남은 선생님들이 판돈을 나눠 가집니다.`,
        '[참가]를 눌러 들어오십시오. 방장은 2명 이상이 모이면 [시작]할 수 있습니다.',
      ]),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button('join', '참가', ButtonStyle.Success, players.length >= MAX_PLAYERS),
        button('leave', '나가기', ButtonStyle.Secondary),
        button('start', '시작', ButtonStyle.Primary, players.length < 2),
        button('cancel', '취소', ButtonStyle.Danger),
      ),
    ],
  });

  const playView = () => ({
    embeds: [
      embed([
        `판돈: **${fmt(pot())} ${CURRENCY}** · 순서: ${players.map(mention).join(' → ')}`,
        `탄창: ${'⚪'.repeat(shot)}${'⚫'.repeat(CHAMBERS - shot)} (남은 칸 ${CHAMBERS - shot})`,
        '',
        ...log.slice(-5),
        '',
        `${mention(players[turn])}선생님의 차례입니다. 1분 안에 방아쇠를 당겨 주십시오.`,
      ]),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(button('pull', '방아쇠 당기기', ButtonStyle.Danger)),
    ],
  });

  /** loser 가 패배. 생존자에게 판돈을 나눠 주고 결과 화면을 돌려줘요. */
  const settle = (loser: string, how: string) => {
    stage = 'done';
    const survivors = players.filter((p) => p !== loser);
    const share = Math.floor(pot() / survivors.length);
    const extra = pot() - share * survivors.length;
    survivors.forEach((p, i) => addCredits(guildId, p, share + (i === 0 ? extra : 0)));
    return {
      embeds: [
        embed([
          `판돈: **${fmt(pot())} ${CURRENCY}** · 순서: ${players.map(mention).join(' → ')}`,
          '',
          ...log.slice(-5),
          how,
          '',
          `💀 패배: ${mention(loser)} (−${fmt(bet)} ${CURRENCY})`,
          `🎉 생존: ${survivors.map((p, i) => `${mention(p)} (+${fmt(share + (i === 0 ? extra : 0) - bet)})`).join(', ')}`,
        ]),
      ],
      components: [],
    };
  };

  const response = await interaction.reply({ ...lobbyView(), allowedMentions: { parse: [] } });
  const collector = response.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: IDLE_MS,
    filter: (i) => i.customId.startsWith(`roulette:${id}:`),
  });

  const whisper = (i: ButtonInteraction, content: string) =>
    i.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

  collector.on('collect', async (i) => {
    try {
      if (stage === 'done') return;
      const action = i.customId.split(':')[2];
      const userId = i.user.id;

      if (stage === 'lobby') {
        if (action === 'join') {
          if (players.includes(userId)) return void (await whisper(i, '선생님은 이미 참가하셨습니다.'));
          if (players.length >= MAX_PLAYERS) return void (await whisper(i, '자리가 모두 찼습니다.'));
          if (!addCredits(guildId, userId, -bet)) {
            return void (await whisper(i, `${CURRENCY}이(가) 부족합니다. (보유: ${fmt(getMember(guildId, userId).credits)})`));
          }
          players.push(userId);
          return void (await i.update(lobbyView()));
        }
        if (action === 'leave') {
          if (userId === hostId) return void (await whisper(i, '방장은 나갈 수 없습니다. 그만하려면 [취소]를 눌러 주십시오.'));
          if (!players.includes(userId)) return void (await whisper(i, '선생님은 참가하지 않으셨습니다.'));
          players = players.filter((p) => p !== userId);
          addCredits(guildId, userId, bet);
          return void (await i.update(lobbyView()));
        }
        if (userId !== hostId) return void (await whisper(i, '방장만 누를 수 있습니다.'));
        if (action === 'cancel') {
          stage = 'done';
          collector.stop('cancelled');
          players.forEach((p) => addCredits(guildId, p, bet));
          return void (await i.update({
            embeds: [embed(['방장이 게임을 취소했습니다. 판돈을 모두 돌려드렸습니다.'])],
            components: [],
          }));
        }
        if (action === 'start') {
          if (players.length < 2) return void (await whisper(i, '2명 이상 모여야 시작할 수 있습니다.'));
          players = shuffle(players);
          bullet = randomInt(CHAMBERS);
          stage = 'playing';
          return void (await i.update(playView()));
        }
        return;
      }

      // playing
      if (action !== 'pull') return;
      const current = players[turn];
      if (userId !== current) return void (await whisper(i, `지금은 ${mention(current)}선생님의 차례입니다.`));

      if (shot === bullet) {
        collector.stop('finished');
        return void (await i.update(settle(current, `💥 **탕!** ${mention(current)}선생님이 총알을 맞았습니다.`)));
      }
      log.push(`찰칵. ${mention(current)}선생님은 살아남았습니다.`);
      shot++;
      turn = (turn + 1) % players.length;
      return void (await i.update(playView()));
    } catch (err) {
      console.error('러시안룰렛 처리 실패:', err);
    }
  });

  collector.on('end', async (_c, reason) => {
    if (stage === 'done') return;
    let view;
    if (stage === 'lobby') {
      stage = 'done';
      players.forEach((p) => addCredits(guildId, p, bet));
      view = { embeds: [embed(['1분 동안 시작하지 않아 게임이 취소되었습니다. 판돈을 모두 돌려드렸습니다.'])], components: [] };
    } else {
      const runner = players[turn];
      view = settle(runner, `🏃 ${mention(runner)}선생님이 1분 동안 방아쇠를 당기지 않아 도망친 것으로 처리했습니다.`);
    }
    if (reason !== 'finished') await interaction.editReply(view).catch(() => null);
  });

  return undefined;
}
