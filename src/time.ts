// 한국 시간(KST, UTC+9, 서머타임 없음) 기준 시각 파싱
export const KST = 9 * 60 * 60 * 1000;
export const DAY = 24 * 60 * 60 * 1000;

/**
 * "HH:mm"            -> 오늘(이미 지났으면 내일) 해당 시각
 * "YYYY-MM-DD HH:mm" -> 해당 날짜/시각 (미래여야 함)
 * 반환: epoch ms, 형식 오류/과거면 null
 */
export function parseKst(input: string, now: number = Date.now()): number | null {
  const text = input.trim();

  let m = text.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const [h, min] = [Number(m[1]), Number(m[2])];
    if (h > 23 || min > 59) return null;
    const k = new Date(now + KST); // UTC getter로 읽으면 KST 값
    let t = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), h, min) - KST;
    if (t <= now) t += DAY;
    return t;
  }

  m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/);
  if (m) {
    const [y, mo, d, h, min] = m.slice(1).map(Number);
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || min > 59) return null;
    const probe = new Date(Date.UTC(y, mo - 1, d, h, min));
    if (probe.getUTCMonth() !== mo - 1) return null; // 2월 30일 같은 날짜 방지
    const t = probe.getTime() - KST;
    return t > now ? t : null;
  }

  return null;
}
