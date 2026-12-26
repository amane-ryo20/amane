// 슬롯머신: /게임 슬롯머신 크레딧:<SLOT_MIN_BET ~ SLOT_MAX_BET>
// 7칸에 레몬·문양 4종이 나오고, 족보에 따라 건 크레딧 × 배수(원금 포함)를 돌려받아요.
// 레몬 족보는 음수 배수라 잃는 총액이에요. LEMON(레몬 4~6개)은 판돈만, LEGEND LEMON(레몬 7개)은 판돈의 10배를 잃어요.
// (잔액은 0 아래로 내려가지 않아요)
// 족보·확률·배수·판정 순서·내림 규칙은 slotRules.ts 맨 위 주석에 정리돼 있어요.
import { EmbedBuilder, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { transaction } from './db';
import { CURRENCY, getMember, putMember } from './leveling';
import { REEL_COUNT, multText, netOf, spin, type Hand } from './slotRules';

export const SLOT_MIN_BET = 10;
export const SLOT_MAX_BET = 100_000;
const BLANK = '❔';
const FRAME_MS = 700;
/** 몇 칸씩 열어 보일지 (디스코드 메시지 수정 속도 제한 때문에 한 칸씩은 열지 않아요) */
const REVEAL_STEPS = [3, 5, REEL_COUNT];
const COLOR = '#FF6B9A';
const WIN_COLOR = '#FFC83D';
const LEGEND_COLOR = '#7A1F1F';

const fmt = (n: number): string => n.toLocaleString('ko-KR');
const signed = (n: number): string => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '±0');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 같은 서버에서 같은 사람이 슬롯을 겹쳐 돌리지 못하게 막아요.
 * (봇은 프로세스 하나로만 돌아서 메모리 잠금으로 충분해요. 크레딧 자체는 DB 트랜잭션이 지켜요.)
 */
const spinning = new Set<string>();

/**
 * 판돈 차감과 당첨금 지급(또는 추가 손실)을 한 트랜잭션에서 처리해요.
 * 판돈만큼도 없으면 null. 손실이 잔액보다 크면 0 까지만 빼요.
 */
function settle(guildId: string, userId: string, bet: number, net: number): { balance: number; change: number } | null {
  return transaction(() => {
    const m = getMember(guildId, userId);
    if (m.credits < bet) return null;
    const before = m.credits;
    m.credits = Math.max(0, before + net);
    putMember(guildId, userId, m);
    return { balance: m.credits, change: m.credits - before };
  });
}

export async function play(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const guildId = interaction.guildId!;
  const userId = interaction.user.id;
  const bet = interaction.options.getInteger('크레딧', true);
  const deny = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  if (!Number.isSafeInteger(bet) || bet < SLOT_MIN_BET || bet > SLOT_MAX_BET) {
    return deny(`슬롯머신은 ${fmt(SLOT_MIN_BET)} ~ ${fmt(SLOT_MAX_BET)} ${CURRENCY} 사이로 걸 수 있습니다.`);
  }

  const key = `${guildId}:${userId}`;
  if (spinning.has(key)) return deny('이미 슬롯머신이 돌아가고 있습니다. 결과가 나온 뒤에 다시 돌려 주세요.');
  spinning.add(key);

  try {
    // 결과와 정산은 먼저 끝내 두고, 화면은 연출만 해요. (중간에 메시지 수정이 실패해도 크레딧은 정확해요)
    const { hand, reels } = spin();
    const net = netOf(bet, hand.mult10);
    const settled = settle(guildId, userId, bet, net);
    if (settled === null) {
      const have = getMember(guildId, userId).credits;
      return await deny(`선생님의 ${CURRENCY}이(가) 부족합니다. (보유: ${fmt(have)} ${CURRENCY})`);
    }

    const view = (shown: number, footer: string, color: typeof COLOR | typeof WIN_COLOR | typeof LEGEND_COLOR = COLOR) =>
      new EmbedBuilder()
        .setTitle('🎰 슬롯머신')
        .setDescription(
          [
            `<@${userId}>선생님 · 건 ${CURRENCY}: **${fmt(bet)}**`,
            '',
            `## ${reels.map((s, i) => (i < shown ? s : BLANK)).join(' ')}`,
            '',
            footer,
          ].join('\n'),
        )
        .setColor(color);

    await interaction.reply({ embeds: [view(0, '돌리는 중입니다...')], allowedMentions: { parse: [] } });
    for (const shown of REVEAL_STEPS.slice(0, -1)) {
      await sleep(FRAME_MS);
      await interaction.editReply({ embeds: [view(shown, '돌리는 중입니다...')] }).catch(() => null);
    }
    await sleep(FRAME_MS);

    return await interaction
      .editReply({
        embeds: [view(REEL_COUNT, resultText(hand, bet, net, settled), net > 0 ? WIN_COLOR : net < -bet ? LEGEND_COLOR : COLOR)],
      })
      .catch(() => null);
  } finally {
    spinning.delete(key);
  }
}

function resultText(
  hand: Hand,
  bet: number,
  net: number,
  { balance, change }: { balance: number; change: number },
): string {
  const lines: string[] = [];
  if (hand.mult10 < 0) {
    lines.push(
      `🍋 **${hand.name}**... 건 ${CURRENCY}의 ${multText(-hand.mult10)}배를 잃으셨습니다.`,
      `배수: **×${multText(hand.mult10)}** · 변동: **${signed(change)} ${CURRENCY}**`,
    );
    if (change !== net) lines.push(`(보유 ${CURRENCY}이(가) 모자라 0까지만 차감했습니다.)`);
  } else {
    const payout = net + bet;
    lines.push(
      net > 0 ? `🎉 **${hand.name}**!` : net === 0 ? `**${hand.name}** · 본전입니다.` : `**${hand.name}** · 아쉽습니다.`,
      `배수: **×${multText(hand.mult10)}** · 지급: **${fmt(payout)} ${CURRENCY}** (${signed(change)})`,
    );
  }
  lines.push(`보유 ${CURRENCY}: **${fmt(balance)}**`);
  return lines.join('\n');
}
