// 영단어 외우기 (/영단어 제시, /영단어 보기)
// - 제시: 영단어 하나와 뜻 4개(정답 1 + 무작위 오답 3)를 버튼으로 보여 줘요. 틀리면 내 오답 노트(amane.db)에 저장해요.
// - 보기: 내 오답 노트를 최근에 틀린 순서로 보여 줘요.
// 단어 목록은 data/voca.txt 에 있어요. (한 줄에 "영단어|뜻")
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { getDb } from './db';

const VOCA_FILE = path.join(__dirname, '..', 'data', 'voca.txt');
const CHOICES = 4;
const ANSWER_TIMEOUT_MS = 60_000;
const PAGE_SIZE = 15;
const PAGE_TIMEOUT_MS = 60_000;
const COLOR = '#4C9AFF';
const COLOR_CORRECT = '#43B581';
const COLOR_WRONG = '#F04747';

export interface Word {
  word: string;
  meaning: string;
}

export interface WrongWord extends Word {
  wrongCount: number;
}

const noMention = { parse: [] as [] };

// ───────────────────────── 단어 목록 ─────────────────────────
let cache: Word[] | null = null;

/** 단어 파일을 처음 쓸 때 한 번만 읽어요. */
export function loadWords(): Word[] {
  if (cache) return cache;
  const words = new Map<string, Word>();
  for (const line of fs.readFileSync(VOCA_FILE, 'utf8').split(/\r?\n/)) {
    if (line.startsWith('#')) continue;
    const [word, meaning] = line.split('|').map((s) => s.trim());
    if (word && meaning) words.set(word, { word, meaning });
  }
  cache = [...words.values()];
  return cache;
}

/** 뜻을 하나씩 나눠요. 겹치는지 비교하는 용도라 괄호 설명, 물결표, 띄어쓰기는 빼요. */
const senses = (w: Word): string[] => w.meaning.split(',').map((s) => s.replace(/\([^)]*\)|[~\s]/g, ''));

/** 문제 하나를 만들어요. 정답과 뜻이 겹치는 단어(예: hire/employ)는 오답 보기로 쓰지 않아요. */
export function makeQuiz(words: Word[]): { answer: Word; choices: Word[] } {
  const answer = words[randomInt(words.length)];
  const choices = [answer];
  const used = new Set(senses(answer));
  const pool = [...words];
  while (choices.length < CHOICES && pool.length > 0) {
    const [pick] = pool.splice(randomInt(pool.length), 1);
    if (senses(pick).some((s) => used.has(s))) continue;
    senses(pick).forEach((s) => used.add(s));
    choices.push(pick);
  }
  // 정답 위치 섞기
  for (let i = choices.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }
  return { answer, choices };
}

// ───────────────────────── 오답 노트 (선생님마다 따로) ─────────────────────────
export function saveWrong(userId: string, w: Word): void {
  getDb()
    .prepare(
      `INSERT INTO voca_wrong (user_id, word, meaning, wrong_count, last_wrong_at) VALUES (?, ?, ?, 1, ?)
       ON CONFLICT (user_id, word) DO UPDATE SET
         meaning = excluded.meaning, wrong_count = wrong_count + 1, last_wrong_at = excluded.last_wrong_at`,
    )
    .run(userId, w.word, w.meaning, Date.now());
}

export function listWrong(userId: string): WrongWord[] {
  return getDb()
    .prepare(
      `SELECT word, meaning, wrong_count AS wrongCount FROM voca_wrong
       WHERE user_id = ? ORDER BY last_wrong_at DESC, word`,
    )
    .all(userId) as unknown as WrongWord[];
}

// ───────────────────────── 명령어 ─────────────────────────
export function handle(interaction: ChatInputCommandInteraction): Promise<unknown> {
  return interaction.options.getSubcommand() === '보기' ? showWrong(interaction) : quiz(interaction);
}

/** /영단어 제시 */
async function quiz(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const userId = interaction.user.id;
  const { answer, choices } = makeQuiz(loadWords());

  const embed = (color: `#${string}`, text: string) =>
    new EmbedBuilder().setTitle(answer.word).setDescription(text).setColor(color);

  /** picked 가 없으면 문제, 있으면(시간 초과는 null) 정답을 표시한 결과 버튼 */
  const row = (picked?: Word | null) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      choices.map((c, n) => {
        const style =
          picked === undefined
            ? ButtonStyle.Primary
            : c === answer
              ? ButtonStyle.Success
              : c === picked
                ? ButtonStyle.Danger
                : ButtonStyle.Secondary;
        return new ButtonBuilder()
          .setCustomId(`voca:${interaction.id}:${n}`)
          .setLabel(c.meaning.slice(0, 80))
          .setStyle(style)
          .setDisabled(picked !== undefined);
      }),
    );

  const response = await interaction.reply({
    embeds: [embed(COLOR, `<@${userId}>선생님, 이 단어의 뜻을 1분 안에 골라 주십시오.`)],
    components: [row()],
    allowedMentions: noMention,
  });

  let done = false;
  const collector = response.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: ANSWER_TIMEOUT_MS,
  });

  collector.on('collect', async (i) => {
    try {
      if (i.user.id !== userId) {
        return void (await i.reply({
          content: '다른 선생님의 문제입니다. `/영단어 제시` 로 직접 풀어 주십시오.',
          flags: MessageFlags.Ephemeral,
        }));
      }
      if (done) return void (await i.deferUpdate());
      done = true;
      collector.stop('answered');

      const picked = choices[Number(i.customId.split(':')[2])];
      const correct = picked === answer;
      if (!correct) saveWrong(userId, answer);
      await i.update({
        embeds: [
          correct
            ? embed(COLOR_CORRECT, `정답입니다, <@${userId}>선생님.\n**${answer.word}** : ${answer.meaning}`)
            : embed(
                COLOR_WRONG,
                `오답입니다, <@${userId}>선생님.\n**${answer.word}** : ${answer.meaning}\n\n` +
                  '틀린 단어로 저장했습니다. `/영단어 보기` 로 확인하실 수 있습니다.',
              ),
        ],
        components: [row(picked)],
        allowedMentions: noMention,
      });
    } catch (err) {
      console.error('영단어 답 처리 실패:', err);
    }
  });

  collector.on('end', () => {
    if (done) return;
    done = true;
    interaction
      .editReply({
        embeds: [embed(COLOR, `시간이 지나 문제를 종료했습니다.\n**${answer.word}** : ${answer.meaning}`)],
        components: [row(null)],
        allowedMentions: noMention,
      })
      .catch((err) => console.error('영단어 시간 초과 처리 실패:', err));
  });
  return;
}

/** /영단어 보기 */
async function showWrong(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const userId = interaction.user.id;
  const list = listWrong(userId);
  if (list.length === 0) {
    return interaction.reply({ content: '저장된 틀린 단어가 없습니다, 선생님. `/영단어 제시` 로 문제를 풀어 주십시오.' });
  }

  const pages = Math.ceil(list.length / PAGE_SIZE);
  let page = 0;
  const view = (withButtons = true) => ({
    embeds: [
      new EmbedBuilder()
        .setTitle('틀린 영단어')
        .setDescription(
          `<@${userId}>선생님이 틀린 단어는 ${list.length}개입니다.\n\n` +
            list
              .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
              .map((w) => `**${w.word}** : ${w.meaning}${w.wrongCount > 1 ? ` (${w.wrongCount}회)` : ''}`)
              .join('\n'),
        )
        .setFooter({ text: `${page + 1} / ${pages} 페이지` })
        .setColor(COLOR),
    ],
    components:
      withButtons && pages > 1
        ? [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setCustomId(`voca:${interaction.id}:prev`)
                .setLabel('이전')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(page === 0),
              new ButtonBuilder()
                .setCustomId(`voca:${interaction.id}:next`)
                .setLabel('다음')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(page === pages - 1),
            ),
          ]
        : [],
    allowedMentions: noMention,
  });

  const response = await interaction.reply(view());
  if (pages === 1) return;

  const collector = response.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: PAGE_TIMEOUT_MS,
  });
  collector.on('collect', async (i) => {
    try {
      if (i.user.id !== userId) {
        return void (await i.reply({
          content: '명령어를 사용한 선생님만 페이지를 넘길 수 있습니다.',
          flags: MessageFlags.Ephemeral,
        }));
      }
      page = Math.min(pages - 1, Math.max(0, page + (i.customId.endsWith(':next') ? 1 : -1)));
      await i.update(view());
    } catch (err) {
      console.error('영단어 페이지 넘기기 실패:', err);
    }
  });
  collector.on('end', () => {
    interaction.editReply(view(false)).catch((err) => console.error('영단어 버튼 정리 실패:', err));
  });
  return;
}
