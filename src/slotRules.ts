// 슬롯머신 규칙: 족보 판정, 확률, 배수, 결과 생성
// 디스코드나 DB 에 의존하지 않는 순수 로직만 둬서, 따로 검사(전수 판정·시뮬레이션)할 수 있어요.
//
// ── 슬롯 구조 ─────────────────────────────────────────────
// 7칸(7릴), 심볼 5종: 레몬(🍋) + 문양 4종(♠ ♥ ♦ ♣)
// "일치"는 **문양끼리만** 셉니다. 레몬은 짝을 이루지 않는 꽝 심볼이에요.
//   → 그래서 레몬 4개 이상은 QUAD PLUS·JACKPOT 이 아니라 LEMON 족보에서 다뤄요. (레몬 7개는 LEGEND LEMON)
//   → 레몬(최대 7칸)과 문양 4개 이상(4칸)은 합이 7을 넘어서 동시에 4개 이상일 수 없어요.
//     (레몬 4개 + 문양 4개 = 8칸 > 7칸) 즉 LEMON 과 QUAD PLUS 는 원래 겹칠 수 없어요.
//
// ── 판정 순서 (위에서부터 처음 맞는 족보 하나) ──────────────────
// 문양별 개수 중 2개 이상인 것만 모아 큰 순서로 정렬한 것을 groups 라고 할 때,
//   1. JACKPOT              groups[0] = 7               (7칸 모두 같은 문양)
//   2. QUAD PLUS            4 ≤ groups[0] ≤ 6           (예: ♠♠♠♠, ♠♠♠♠♥♥♥ 도 여기)
//   3. FULL HOUSE+TWO PAIR  groups = [3, 2, 2]          (3+2+2 가 동시에 성립하면 FH·TP 가 아니라 이것)
//   4. FULL HOUSE           groups[0] = 3 이고 다른 그룹이 1개 (3+2, 그리고 3+3 도 여기)
//   5. PARTIAL 3            groups = [3]
//   6. TWO PAIR             groups[0] = 2 이고 그룹이 2개 이상 (2+2, 그리고 2+2+2 도 여기)
//   7. PARTIAL 2            groups = [2]
//   8. LEGEND LEMON         7칸 모두 레몬               (총 10배 손실)
//   9. LEMON                문양 일치 없음 & 4 ≤ 레몬 ≤ 6
//  10. LOW                  문양 일치 없음 & 레몬 ≤ 3
// 문양 일치가 하나라도 있으면 레몬 개수와 관계없이 1~7 중 하나예요.
// (예: 🍋🍋🍋🍋♠♠♥ 는 LEMON 이 아니라 PARTIAL 2)
// 문양이 4종뿐이라 일치가 없으면 문양은 최대 4칸 → 레몬은 항상 3개 이상이에요.
// 그래서 LOW 는 정확히 "문양 4종 1개씩 + 레몬 3개" 하나의 모양뿐이에요.
//
// ── 확률 배분 ───────────────────────────────────────────
// 기대 환급률(RTP) 정확히 109% 인 표예요.
// 문양 족보는 모두 1배보다 커서, 나오면 항상 돈이 불어나요.
// 잃는 건 LOW(꽝)·LEMON(-1배, 판돈만 잃음 = 꽝과 같은 결과)·LEGEND LEMON(-10배) 이에요.
//   족보                 확률    배수    RTP 기여
//   JACKPOT              0.77%   ×100    77.0%
//   FULL HOUSE+TWO PAIR  0.50%   ×8       4.0%
//   QUAD PLUS            0.80%   ×5       4.0%
//   FULL HOUSE           2.40%   ×3       7.2%
//   TWO PAIR             7.74%   ×2      15.48%
//   PARTIAL 3            8.31%   ×1.2     9.972%
//   PARTIAL 2           16.68%   ×1.1    18.348%
//   LEMON               10.00%   ×-1      0.0%   (총 1배 손실 = 판돈만 잃음)
//   LEGEND LEMON         3.00%   ×-10   -27.0%   (총 10배 손실 = 돌려받는 돈 −9배)
//   LOW                 49.80%   ×0       0.0%
//   합계               100.00%          109.0%
// 환급률이 100% 를 넘어서, 슬롯을 많이 돌릴수록 서버 전체 크레딧은 늘어나요.
// 배수가 높을수록 드물게 나오도록 순서를 맞췄어요.
// 실제 환급률은 소수점 내림 때문에 조금 낮고, LEGEND LEMON 의 0 하한 때문에 조금 높을 수 있어요.
// 합계가 정확히 1.0000 이 되도록 만분율 정수(weight)로 적어 두고, randomInt(10000) 으로 추첨해요.
//
// ── 결과 생성 (역산 방식) ───────────────────────────────────
// 1) 위 확률로 족보를 먼저 뽑고
// 2) 7칸을 5종 중 무작위로 채운 뒤 판정해서, 뽑은 족보와 같아질 때까지 다시 채워요.
//    판정 함수와 생성이 같은 규칙을 쓰니까, 화면에 보이는 7칸은 항상 그 족보 조건을 만족해요.
//    JACKPOT(4 가지)·LEGEND LEMON(1 가지)은 다시 채우기엔 너무 드물어서 7칸을 바로 채워요.
//    나머지 중 가장 드문 모양(LOW)도 840 가지(약 1.1%)라 평균 수십 번이면 끝나요.
//
// ── 정산 ───────────────────────────────────────────────
// 0 이상인 배수는 "돌려받는 총액" 기준이에요. (원금 포함)
//   지급액 = floor(건 크레딧 × 배수)   ← 소수점은 내림
//   순이익 = 지급액 − 건 크레딧        (1.2배 = 20% 이익, 0배 = 전부 잃음)
// 음수 배수는 "잃는 총액" 기준이에요. (판돈 포함)
//   순이익 = 건 크레딧 × 배수          (-10배 = 건 크레딧의 10배를 잃음, 100 걸면 −1,000 / -1배 = 판돈만 잃음)
//   잔액이 모자라면 0 까지만 빼요. (slot.ts 의 settle)
// 배수는 부동소수점 오차가 없도록 10배 한 정수(MULT10)로 계산해요.
import { randomInt } from 'node:crypto';

export const LEMON = '🍋';
export const SUITS = ['♠️', '♥️', '♦️', '♣️'] as const;
export const SYMBOLS = [LEMON, ...SUITS] as const;
export const REEL_COUNT = 7;

export type HandId =
  | 'LOW'
  | 'LEMON'
  | 'PARTIAL2'
  | 'TWO_PAIR'
  | 'PARTIAL3'
  | 'FULL_HOUSE'
  | 'FULL_HOUSE_TWO_PAIR'
  | 'QUAD_PLUS'
  | 'JACKPOT'
  | 'LEGEND_LEMON';

export interface Hand {
  id: HandId;
  name: string;
  /** 만분율 확률 (모두 더하면 10000) */
  weight: number;
  /** 배수 × 10 (예: 0.5배 → 5) */
  mult10: number;
}

export const HANDS: readonly Hand[] = [
  { id: 'LOW', name: 'LOW', weight: 4980, mult10: 0 },
  { id: 'LEGEND_LEMON', name: 'LEGEND LEMON', weight: 300, mult10: -100 },
  { id: 'LEMON', name: 'LEMON', weight: 1000, mult10: -10 },
  { id: 'PARTIAL2', name: 'PARTIAL 2', weight: 1668, mult10: 11 },
  { id: 'TWO_PAIR', name: 'TWO PAIR', weight: 774, mult10: 20 },
  { id: 'PARTIAL3', name: 'PARTIAL 3', weight: 831, mult10: 12 },
  { id: 'FULL_HOUSE', name: 'FULL HOUSE', weight: 240, mult10: 30 },
  { id: 'FULL_HOUSE_TWO_PAIR', name: 'FULL HOUSE + TWO PAIR', weight: 50, mult10: 80 },
  { id: 'QUAD_PLUS', name: 'QUAD PLUS', weight: 80, mult10: 50 },
  { id: 'JACKPOT', name: 'JACKPOT', weight: 77, mult10: 1000 },
];

const TOTAL_WEIGHT = HANDS.reduce((s, h) => s + h.weight, 0);
if (TOTAL_WEIGHT !== 10_000) throw new Error(`슬롯 족보 확률 합계가 10000 이 아닙니다: ${TOTAL_WEIGHT}`);

export const handById = (id: HandId): Hand => HANDS.find((h) => h.id === id)!;

/** 배수를 사람이 읽는 글자로 (예: 5 → "0.5") */
export const multText = (mult10: number): string => (mult10 / 10).toString();

/**
 * 크레딧 변동(순이익). 맨 위 "정산" 주석 참고.
 *   배수 ≥ 0: floor(bet × 배수) − bet   (배수 = 돌려받는 총액)
 *   배수 < 0: floor(bet × 배수)         (배수 = 잃는 총액)
 */
export const netOf = (bet: number, mult10: number): number => {
  const scaled = Math.floor((bet * mult10) / 10);
  return mult10 >= 0 ? scaled - bet : scaled;
};

/** 7칸 결과를 족보로 판정해요. 판정 순서는 파일 맨 위 주석 참고. */
export function classify(reels: readonly string[]): HandId {
  const suitCounts = SUITS.map((s) => reels.filter((r) => r === s).length);
  const lemons = reels.filter((r) => r === LEMON).length;
  const groups = suitCounts.filter((c) => c >= 2).sort((a, b) => b - a);

  if (groups.length > 0) {
    const top = groups[0];
    if (top === REEL_COUNT) return 'JACKPOT';
    if (top >= 4) return 'QUAD_PLUS';
    if (top === 3) {
      if (groups.length >= 3) return 'FULL_HOUSE_TWO_PAIR'; // 3+2+2 (7칸이라 이 모양만 가능)
      if (groups.length === 2) return 'FULL_HOUSE'; // 3+2, 3+3
      return 'PARTIAL3';
    }
    return groups.length >= 2 ? 'TWO_PAIR' : 'PARTIAL2'; // 2+2(+2) / 2
  }
  if (lemons === REEL_COUNT) return 'LEGEND_LEMON';
  return lemons >= 4 ? 'LEMON' : 'LOW';
}

/** 확률표대로 족보를 하나 뽑아요. */
export function drawHand(): Hand {
  let r = randomInt(TOTAL_WEIGHT);
  for (const h of HANDS) {
    if (r < h.weight) return h;
    r -= h.weight;
  }
  return HANDS[HANDS.length - 1];
}

const randomReels = (): string[] => Array.from({ length: REEL_COUNT }, () => SYMBOLS[randomInt(SYMBOLS.length)]);

/** 정해진 족보를 만족하는 7칸을 만들어요. (조건에 맞는 배치 중 고르게 하나) */
export function generateReels(id: HandId): string[] {
  if (id === 'JACKPOT') {
    const suit = SUITS[randomInt(SUITS.length)];
    return Array.from({ length: REEL_COUNT }, () => suit);
  }
  if (id === 'LEGEND_LEMON') return Array.from({ length: REEL_COUNT }, () => LEMON);
  for (let i = 0; i < 100_000; i++) {
    const reels = randomReels();
    if (classify(reels) === id) return reels;
  }
  // JACKPOT 을 뺀 가장 드문 모양도 약 1.1% 라 여기까지 올 일은 사실상 없어요.
  throw new Error(`슬롯 결과를 만들지 못했습니다: ${id}`);
}

export interface SpinResult {
  hand: Hand;
  reels: string[];
}

/** 족보를 먼저 뽑고(확률), 그 족보에 맞는 7칸을 만들어요. */
export function spin(): SpinResult {
  const hand = drawHand();
  return { hand, reels: generateReels(hand.id) };
}

/** 기대 환급률 (내림·잔액 부족 전 기준, 1 = 100%) */
export const expectedReturn = (): number =>
  1 + HANDS.reduce((s, h) => s + (h.weight / TOTAL_WEIGHT) * (netOf(1000, h.mult10) / 1000), 0);
