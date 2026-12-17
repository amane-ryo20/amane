// 슬롯머신: /게임슬롯머신 크레딧:<100 이상>
// 릴 3개가 모두 같은 그림이면 성공 → 건 크레딧의 2배를 받아요. (아니면 건 크레딧을 잃어요)
// 그림이 SYMBOLS.length 개라서 성공 확률은 1 / (개수²) 예요. 4개면 1/16 = 6.25%.
import { randomInt } from 'node:crypto';
import { EmbedBuilder, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { CURRENCY, addCredits, getMember } from './leveling';

export const SLOT_MIN_BET = 100;
const PAYOUT = 2; // 성공하면 건 크레딧의 몇 배를 주는지
const SYMBOLS = ['🍒', '🍋', '🔔', '💎'];
const BLANK = '❔';
const FRAME_MS = 700;
const COLOR = '#FF6B9A';

const fmt = (n: number): string => n.toLocaleString('ko-KR');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function play(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const guildId = interaction.guildId!;
  const userId = interaction.user.id;
  const bet = interaction.options.getInteger('크레딧', true);

  if (bet < SLOT_MIN_BET) {
    return interaction.reply({ content: `슬롯머신은 ${SLOT_MIN_BET} ${CURRENCY}부터 걸 수 있습니다.`, flags: MessageFlags.Ephemeral });
  }
  if (!addCredits(guildId, userId, -bet)) {
    const have = getMember(guildId, userId).credits;
    return interaction.reply({
      content: `선생님의 ${CURRENCY}이(가) 부족합니다. (보유: ${fmt(have)} ${CURRENCY})`,
      flags: MessageFlags.Ephemeral,
    });
  }

  // 결과와 정산은 먼저 끝내 두고, 화면은 연출만 해요. (중간에 메시지 수정이 실패해도 크레딧은 정확해요)
  const reels = Array.from({ length: 3 }, () => SYMBOLS[randomInt(SYMBOLS.length)]);
  const win = reels.every((s) => s === reels[0]);
  if (win) addCredits(guildId, userId, bet * PAYOUT);
  const balance = getMember(guildId, userId).credits;

  const view = (shown: number, footer: string) =>
    new EmbedBuilder()
      .setTitle('🎰 슬롯머신')
      .setDescription(
        [
          `<@${userId}>선생님 · 건 ${CURRENCY}: **${fmt(bet)}**`,
          '',
          `## | ${reels.map((s, i) => (i < shown ? s : BLANK)).join(' | ')} |`,
          '',
          footer,
        ].join('\n'),
      )
      .setColor(COLOR);

  await interaction.reply({ embeds: [view(0, '돌리는 중입니다...')], allowedMentions: { parse: [] } });
  for (let shown = 1; shown < 3; shown++) {
    await sleep(FRAME_MS);
    await interaction.editReply({ embeds: [view(shown, '돌리는 중입니다...')] }).catch(() => null);
  }
  await sleep(FRAME_MS);

  const result = win
    ? `🎉 성공입니다! **${fmt(bet * PAYOUT)} ${CURRENCY}** 을(를) 받으셨습니다.`
    : `아쉽습니다. ${fmt(bet)} ${CURRENCY}을(를) 잃으셨습니다.`;
  return interaction
    .editReply({ embeds: [view(3, `${result}\n보유 ${CURRENCY}: **${fmt(balance)}**`)] })
    .catch(() => null);
}
