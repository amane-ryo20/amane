// 숙제 체크리스트
//   /숙제생성   : 창에 한 줄에 하나씩 항목을 적어 내 체크리스트를 만들어요.
//   /숙제수정 : 만든 체크리스트에 항목을 추가 / 삭제 / 변경해요.
//   /숙제         : 내 체크리스트를 띄워요.
// 항목은 선생님별로 amane.db 에 저장되고, 완료 여부는 버튼의 customId 안에 담아 둬요.
// customId 형식: hw|<주인 유저ID>|<완료 비트마스크>|<누른 항목 번호 또는 r(초기화)>
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type MessageMentionOptions,
  type ModalSubmitInteraction,
} from 'discord.js';
import { getDb } from './db';

/** 버튼은 한 줄에 5개 × 4줄 + 초기화 버튼 줄이라 최대 20개예요. */
export const MAX_ITEMS = 20;
/** 항목 20개가 모두 길어도 디스코드 메시지 길이(2000자)를 넘지 않도록 */
export const MAX_ITEM_LENGTH = 60;


const MODAL_ID = 'hw-create';
const MODAL_FIELD = 'items';

// ───────────────────────── 저장 ─────────────────────────
export function getItems(userId: string): string[] | null {
  const row = getDb().prepare('SELECT items FROM homework WHERE user_id = ?').get(userId) as
    | { items: string }
    | undefined;
  return row ? (JSON.parse(row.items) as string[]) : null;
}

function setItems(userId: string, items: string[]): void {
  getDb()
    .prepare(
      'INSERT INTO homework (user_id, items) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET items = excluded.items',
    )
    .run(userId, JSON.stringify(items));
}

// ───────────────────────── 체크리스트 화면 ─────────────────────────
const KST = 9 * 60 * 60 * 1000;

function todayText(): string {
  const k = new Date(Date.now() + KST);
  return `${k.getUTCMonth() + 1}월 ${k.getUTCDate()}일`;
}

const isDone = (mask: number, i: number): boolean => (mask & (1 << i)) !== 0;

interface ChecklistPayload {
  content: string;
  components: ActionRowBuilder<ButtonBuilder>[];
  allowedMentions: MessageMentionOptions;
}

export function render(ownerId: string, items: string[], mask: number): ChecklistPayload {
  const done = items.filter((_, i) => isDone(mask, i)).length;
  const lines = items.map((t, i) => (isDone(mask, i) ? `~~${i + 1}. ${t}~~ (완료)` : `${i + 1}. ${t} (미완료)`));

  let footer = `진행 상황: ${done} / ${items.length}`;
  if (done === items.length) {
    footer += '\n모든 숙제를 완료하셨습니다. 수고하셨습니다, 선생님.';
  } else if (done === 0) {
    footer += '\n아직 시작하지 않았습니다. 하나씩 진행하십시오.';
  } else {
    footer += '\n순조롭게 진행 중입니다. 남은 숙제도 마무리해 주십시오, 선생님.';
  }

  const content =
    `<@${ownerId}>선생님, ${todayText()} 숙제 체크리스트입니다. ` +
    `완료한 항목은 아래 번호 버튼을 눌러 완료로 표시해 주십시오. 잘못 누른 경우 한 번 더 누르면 취소됩니다.\n\n` +
    `${lines.join('\n')}\n\n${footer}`;

  // 버튼: 한 줄에 5개씩 번호 버튼, 마지막 줄에 초기화 버튼
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let start = 0; start < items.length; start += 5) {
    const row = new ActionRowBuilder<ButtonBuilder>();
    for (let i = start; i < Math.min(start + 5, items.length); i++) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`hw|${ownerId}|${mask}|${i}`)
          .setLabel(String(i + 1))
          .setStyle(isDone(mask, i) ? ButtonStyle.Success : ButtonStyle.Secondary),
      );
    }
    rows.push(row);
  }
  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`hw|${ownerId}|${mask}|r`)
        .setLabel('처음부터 다시')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(mask === 0),
    ),
  );

  return { content, components: rows, allowedMentions: { parse: [] } };
}

const listText = (items: string[]): string => items.map((t, i) => `${i + 1}. ${t}`).join('\n');

const NO_LIST = '선생님, 아직 숙제 체크리스트가 없습니다. 먼저 /숙제생성 으로 생성해 주십시오.';

// ───────────────────────── /숙제 ─────────────────────────
/** 내 체크리스트를 전부 미완료 상태로 공개 메시지로 띄워요. */
export async function start(interaction: ChatInputCommandInteraction) {
  const items = getItems(interaction.user.id);
  if (!items || items.length === 0) {
    return interaction.reply({ content: NO_LIST, flags: MessageFlags.Ephemeral });
  }
  const payload = render(interaction.user.id, items, 0);
  // 처음 한 번만 주인을 실제로 멘션(알림)하도록 허용
  payload.allowedMentions = { parse: [], users: [interaction.user.id] };
  return interaction.reply(payload);
}

// ───────────────────────── /숙제생성 ─────────────────────────
/** 항목을 한 줄에 하나씩 적는 창을 띄워요. 이미 있으면 지금 항목이 채워져 있고, 없으면 빈 칸이에요. */
export async function openCreateModal(interaction: ChatInputCommandInteraction) {
  const existing = getItems(interaction.user.id);

  const input = new TextInputBuilder()
    .setCustomId(MODAL_FIELD)
    .setLabel(`한 줄에 하나씩 (최대 ${MAX_ITEMS}개, 줄마다 ${MAX_ITEM_LENGTH}자까지)`)
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(4000)
    .setPlaceholder('예)\n카페 방문\n스케줄 진행');
  if (existing && existing.length > 0) input.setValue(existing.join('\n'));

  const modal = new ModalBuilder()
    .setCustomId(MODAL_ID)
    .setTitle(existing ? '숙제 체크리스트 새로 만들기 (기존 항목 대체)' : '숙제 체크리스트 만들기')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));

  return interaction.showModal(modal);
}

/** /숙제생성 창에서 저장을 눌렀을 때. 이 모듈의 창이면 true */
export async function handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
  if (interaction.customId !== MODAL_ID) return false;

  const items = interaction.fields
    .getTextInputValue(MODAL_FIELD)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const problem =
    items.length === 0
      ? '항목이 하나도 없습니다.'
      : items.length > MAX_ITEMS
        ? `항목이 ${items.length}개입니다. 최대 ${MAX_ITEMS}개까지 생성할 수 있습니다.`
        : items.some((t) => t.length > MAX_ITEM_LENGTH)
          ? `${MAX_ITEM_LENGTH}자를 초과하는 줄이 있습니다: "${items.find((t) => t.length > MAX_ITEM_LENGTH)!.slice(0, 30)}…"`
          : null;

  if (problem) {
    await interaction.reply({
      content: `선생님, 저장하지 못했습니다. ${problem}\n/숙제생성 으로 다시 시도해 주십시오.`,
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  setItems(interaction.user.id, items);
  await interaction.reply({
    content: `숙제 체크리스트를 생성했습니다. (${items.length}개)\n${listText(items)}\n\n이제 /숙제 로 표시할 수 있습니다.`,
    flags: MessageFlags.Ephemeral,
  });
  return true;
}

// ───────────────────────── /숙제수정 ─────────────────────────
export async function edit(interaction: ChatInputCommandInteraction) {
  const userId = interaction.user.id;
  const items = getItems(userId);
  if (!items) return interaction.reply({ content: NO_LIST, flags: MessageFlags.Ephemeral });

  const fail = (content: string) => interaction.reply({ content: `선생님, ${content}`, flags: MessageFlags.Ephemeral });
  const sub = interaction.options.getSubcommand();
  let done: string;

  if (sub === '추가') {
    const text = interaction.options.getString('항목', true).trim();
    const position = interaction.options.getInteger('위치');
    if (!text) return fail('추가할 내용을 입력해 주십시오.');
    if (items.length >= MAX_ITEMS) return fail(`항목은 최대 ${MAX_ITEMS}개까지입니다. 먼저 하나를 삭제해 주십시오.`);

    const at = position ? Math.min(Math.max(position, 1), items.length + 1) - 1 : items.length;
    items.splice(at, 0, text);
    done = `${at + 1}번에 "${text}" 을(를) 추가했습니다.`;
  } else {
    const n = interaction.options.getInteger('번호', true);
    if (n < 1 || n > items.length) return fail(`${n}번 항목이 없습니다. 1 ~ ${items.length} 중에서 선택하십시오.`);

    if (sub === '삭제') {
      const [removed] = items.splice(n - 1, 1);
      done = `${n}번 "${removed}" 을(를) 삭제했습니다.`;
    } else {
      const text = interaction.options.getString('내용', true).trim();
      if (!text) return fail('변경할 내용을 입력해 주십시오.');
      const before = items[n - 1];
      items[n - 1] = text;
      done = `${n}번을 "${before}" → "${text}" 로 변경했습니다.`;
    }
  }

  setItems(userId, items);
  return interaction.reply({
    content: `${done}\n\n현재 체크리스트 (${items.length}개)\n${items.length ? listText(items) : '(비어 있음)'}`,
    flags: MessageFlags.Ephemeral,
  });
}

/** /숙제수정 의 "번호" 자동완성: 내 항목 목록을 보여 줘요. */
export async function autocomplete(interaction: AutocompleteInteraction) {
  const items = getItems(interaction.user.id) ?? [];
  const focused = String(interaction.options.getFocused()).toLowerCase();
  const choices = items
    .map((t, i) => ({ name: `${i + 1}. ${t}`.slice(0, 100), value: i + 1 }))
    .filter((c) => c.name.toLowerCase().includes(focused))
    .slice(0, 25);
  return interaction.respond(choices);
}

// ───────────────────────── 버튼 ─────────────────────────
/** 버튼 클릭 처리. 이 모듈의 버튼이면 true 반환 */
export async function handleButton(interaction: ButtonInteraction): Promise<boolean> {
  if (!interaction.customId.startsWith('hw|')) return false;

  const [, ownerId, maskText, action] = interaction.customId.split('|');

  if (interaction.user.id !== ownerId) {
    await interaction.reply({
      content: `이 체크리스트는 <@${ownerId}>선생님의 것입니다. 선생님의 체크리스트가 필요하시면 /숙제생성 을 입력해 주십시오.`,
      allowedMentions: { parse: [] },
      flags: MessageFlags.Ephemeral, // 다른 사람이 눌렀을 때의 안내만 본인에게만 보입니다.
    });
    return true;
  }

  // 체크리스트를 띄운 뒤에 항목을 고쳤다면 바뀐 항목으로 다시 그려요.
  const items = getItems(ownerId) ?? [];
  let mask = Number(maskText) || 0;
  if (action === 'r') {
    mask = 0;
  } else {
    const i = Number(action);
    if (Number.isInteger(i) && i >= 0 && i < items.length) mask ^= 1 << i;
  }
  mask &= (1 << items.length) - 1; // 지워진 항목의 완료 표시는 버려요

  await interaction.update(render(ownerId, items, mask));
  return true;
}
