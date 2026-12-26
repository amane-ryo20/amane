// 단어 외우기 (/단어 <언어> 제시, /단어 <언어> 보기. 언어: 영어, 스페인어, 독일어, 라틴어, 일본어)
// - 제시: 단어 하나와 뜻 4개(정답 1 + 무작위 오답 3)를 버튼으로 보여 줘요. 틀리면 내 오답 노트(amane.db)에 저장해요.
//   맞히면 레벨 포인트를 줘요. 답이 나오면 "다음 문제" 버튼으로 같은 메시지에서 계속 풀 수 있어요.
// - 보기: 내 오답 노트를 최근에 틀린 순서로 보여 줘요. (오답 노트는 언어마다 따로예요)
// 단어 목록은 data/voca*.txt 에 있어요. (한 줄에 "단어|뜻")
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { getDb } from './db';
import { awardPoints } from './leveling';

const DATA_DIR = path.join(__dirname, '..', 'data');
const CHOICES = 4;
const CORRECT_POINTS = 10; // 정답 한 번에 주는 레벨 포인트
const ANSWER_TIMEOUT_MS = 60_000;
const NEXT_TIMEOUT_MS = 5 * 60_000; // 답이 나온 뒤 "다음 문제" 버튼을 남겨 두는 시간
const PAGE_SIZE = 15;
const PAGE_TIMEOUT_MS = 60_000;
const COLOR = '#4C9AFF';
const COLOR_CORRECT = '#43B581';
const COLOR_WRONG = '#F04747';

export interface Deck {
  /** 명령어에 쓰는 언어 이름 (/단어 영어 제시 의 "영어") */
  name: string;
  /** 오답 노트에 저장할 때 쓰는 언어 구분 */
  lang: string;
  file: string;
  /** 문제를 낼 때 묻는 것 */
  asks: string;
  description: string;
}

/** 단어장을 추가하려면 data/ 에 파일을 만들고 여기에 한 줄만 더하면 돼요. */
export const DECKS: Deck[] = [
  { name: '영어', lang: 'en', file: 'voca.txt', asks: '뜻', description: '영단어' },
  { name: '스페인어', lang: 'es', file: 'voca.es.txt', asks: '뜻', description: '기초 스페인어 단어' },
  { name: '독일어', lang: 'de', file: 'voca.de.txt', asks: '뜻', description: '기초 독일어 단어' },
  { name: '라틴어', lang: 'la', file: 'voca.la.txt', asks: '뜻', description: '성경 라틴어 단어' },
  { name: '일본어', lang: 'ja', file: 'voca.ja.txt', asks: '읽는 법과 뜻', description: 'JLPT N4 한자 단어' },
];

export const VOCA_COMMAND = '단어';

/** 디스코드에 등록할 명령어: /단어 <언어> 제시, /단어 <언어> 보기 */
export const vocaCommand = new SlashCommandBuilder()
  .setName(VOCA_COMMAND)
  .setDescription('단어 맞히기 문제를 풀고, 틀린 단어를 확인합니다.')
  .setContexts(InteractionContextType.Guild);

for (const d of DECKS) {
  vocaCommand.addSubcommandGroup((g) =>
    g
      .setName(d.name)
      .setDescription(`${d.description} 문제를 풀고, 틀린 단어를 확인합니다.`)
      .addSubcommand((s) =>
        s
          .setName('제시')
          .setDescription(`${d.description}의 ${d.asks}을 보기 ${CHOICES}개 중에서 고릅니다. 틀린 단어는 저장됩니다.`),
      )
      .addSubcommand((s) => s.setName('보기').setDescription(`선생님이 틀린 ${d.description} 목록을 표시합니다.`)),
  );
}

export interface Word {
  word: string;
  meaning: string;
}

export interface WrongWord extends Word {
  wrongCount: number;
}

const noMention = { parse: [] as [] };

// ───────────────────────── 단어 목록 ─────────────────────────
const cache = new Map<string, Word[]>();

/** 단어 파일을 처음 쓸 때 한 번만 읽어요. */
export function loadWords(deck: Deck): Word[] {
  const cached = cache.get(deck.lang);
  if (cached) return cached;
  const words = new Map<string, Word>();
  for (const line of fs.readFileSync(path.join(DATA_DIR, deck.file), 'utf8').split(/\r?\n/)) {
    if (line.startsWith('#')) continue;
    const [word, meaning] = line.split('|').map((s) => s.trim());
    if (word && meaning) words.set(word, { word, meaning });
  }
  const list = [...words.values()];
  cache.set(deck.lang, list);
  return list;
}

/** 뜻(일본어는 읽는 법도)을 하나씩 나눠요. 겹치는지 비교하는 용도라 괄호 설명, 물결표, 띄어쓰기는 빼요. */
const senses = (w: Word): string[] => w.meaning.split(/,| \/ /).map((s) => s.replace(/\([^)]*\)|[~\s]/g, ''));

/** 단어 끝의 히라가나 (食べる → "る"). 읽는 법만 보고 정답을 알아채지 못하게 오답도 끝이 같은 단어로 골라요. */
const kanaEnding = (w: Word): string => /[ぁ-ん]$/.exec(w.word)?.[0] ?? '';

/** 문제 하나를 만들어요. 정답과 뜻이 겹치는 단어(예: hire/employ)는 오답 보기로 쓰지 않아요. */
export function makeQuiz(words: Word[]): { answer: Word; choices: Word[] } {
  const answer = words[randomInt(words.length)];
  const choices = [answer];
  const used = new Set(senses(answer));
  const ending = kanaEnding(answer);
  // 끝 글자가 같은 단어 → 가나로 끝나는 단어 → 아무 단어 순서로 오답을 채워요. (일본어가 아니면 모두 첫 번째에 들어가요)
  const pools = [words.filter((w) => kanaEnding(w) === ending), words.filter((w) => kanaEnding(w)), [...words]];
  for (const pool of pools) {
    while (choices.length < CHOICES && pool.length > 0) {
      const [pick] = pool.splice(randomInt(pool.length), 1);
      if (senses(pick).some((s) => used.has(s))) continue;
      senses(pick).forEach((s) => used.add(s));
      choices.push(pick);
    }
  }
  // 정답 위치 섞기
  for (let i = choices.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }
  return { answer, choices };
}

// ───────────────────────── 오답 노트 (선생님마다 따로) ─────────────────────────
export function saveWrong(userId: string, lang: string, w: Word): void {
  getDb()
    .prepare(
      `INSERT INTO voca_wrong (user_id, lang, word, meaning, wrong_count, last_wrong_at) VALUES (?, ?, ?, ?, 1, ?)
       ON CONFLICT (user_id, lang, word) DO UPDATE SET
         meaning = excluded.meaning, wrong_count = wrong_count + 1, last_wrong_at = excluded.last_wrong_at`,
    )
    .run(userId, lang, w.word, w.meaning, Date.now());
}

export function listWrong(userId: string, lang: string): WrongWord[] {
  return getDb()
    .prepare(
      `SELECT word, meaning, wrong_count AS wrongCount FROM voca_wrong
       WHERE user_id = ? AND lang = ? ORDER BY last_wrong_at DESC, word`,
    )
    .all(userId, lang) as unknown as WrongWord[];
}

// ───────────────────────── 명령어 ─────────────────────────
export function handle(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const language = interaction.options.getSubcommandGroup(true);
  const deck = DECKS.find((d) => d.name === language);
  if (!deck) throw new Error(`알 수 없는 단어장이에요: ${language}`);
  return interaction.options.getSubcommand() === '보기' ? showWrong(interaction, deck) : quiz(interaction, deck);
}

/** 정답 포인트를 지급해요. 실패해도 정답 표시는 그대로 되도록 여기서 기록만 해요. */
function award(i: ButtonInteraction): boolean {
  if (!i.inCachedGuild()) return false;
  try {
    awardPoints(i.member, CORRECT_POINTS, i.channel?.isSendable() ? i.channel : null);
    return true;
  } catch (err) {
    console.error('단어 포인트 지급 실패:', err);
    return false;
  }
}

/** /단어 <언어> 제시 — 답이 나오면 같은 메시지에서 "다음 문제" 버튼으로 계속 풀 수 있어요. */
async function quiz(interaction: ChatInputCommandInteraction, deck: Deck): Promise<unknown> {
  const userId = interaction.user.id;
  const words = loadWords(deck);
  let { answer, choices } = makeQuiz(words);
  let round = 0; // 몇 번째 문제인지. 지난 문제의 버튼이 늦게 눌려도 새 문제의 답으로 치지 않아요.
  let done = false; // 이번 문제의 답이 나왔는지
  let timer: NodeJS.Timeout;
  // 메시지는 명령어나 버튼을 쓴 뒤 15분까지만 고칠 수 있어서, 늘 가장 최근 것으로 고쳐요.
  let latest: ChatInputCommandInteraction | ButtonInteraction = interaction;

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
          .setCustomId(`voca:${interaction.id}:${round}:${n}`)
          .setLabel(c.meaning.slice(0, 80))
          .setStyle(style)
          .setDisabled(picked !== undefined);
      }),
    );
  const nextRow = () =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`voca:${interaction.id}:${round}:next`)
        .setLabel('다음 문제')
        .setStyle(ButtonStyle.Primary),
    );

  const question = () => ({
    embeds: [embed(COLOR, `<@${userId}>선생님, 이 단어의 ${deck.asks}을 1분 안에 골라 주십시오.`)],
    components: [row()],
    allowedMentions: noMention,
  });
  const result = (picked: Word | null, color: `#${string}`, text: string) => ({
    embeds: [embed(color, text)],
    components: [row(picked), nextRow()],
    allowedMentions: noMention,
  });

  const response = await interaction.reply(question());
  const collector = response.createMessageComponentCollector({ componentType: ComponentType.Button });

  const startTimer = (ms: number, onTimeout: () => Promise<unknown>) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      onTimeout().catch((err) => {
        console.error('단어 시간 초과 처리 실패:', err);
        collector.stop(); // 메시지가 지워졌거나 고칠 수 없으면 여기서 끝내요.
      });
    }, ms);
  };

  /** 답이 나온 뒤 "다음 문제"를 한동안 누르지 않으면 그 버튼만 치우고 끝내요. */
  const waitForNext = (picked: Word | null) =>
    startTimer(NEXT_TIMEOUT_MS, () => {
      collector.stop();
      return latest.editReply({ components: [row(picked)] });
    });

  const waitForAnswer = () =>
    startTimer(ANSWER_TIMEOUT_MS, () => {
      done = true;
      waitForNext(null);
      return latest.editReply(
        result(null, COLOR, `시간이 지나 문제를 종료했습니다.\n**${answer.word}** : ${answer.meaning}`),
      );
    });

  collector.on('collect', async (i) => {
    try {
      if (i.user.id !== userId) {
        return void (await i.reply({
          content: `다른 선생님의 문제입니다. \`/${VOCA_COMMAND} ${deck.name} 제시\` 로 직접 풀어 주십시오.`,
          flags: MessageFlags.Ephemeral,
        }));
      }

      const [, , clickedRound, button] = i.customId.split(':');
      const isNext = button === 'next';
      // 지난 문제의 버튼이거나 이미 처리한 버튼이면 넘어가요. (연달아 눌렀을 때)
      if (Number(clickedRound) !== round || isNext !== done) return void (await i.deferUpdate());
      latest = i;

      if (isNext) {
        const previous = answer;
        do ({ answer, choices } = makeQuiz(words));
        while (answer === previous); // 같은 단어가 바로 이어서 나오지 않게 해요.
        round++;
        done = false;
        waitForAnswer();
        return void (await i.update(question()));
      }

      done = true;
      const picked = choices[Number(button)];
      waitForNext(picked);
      const correct = picked === answer;
      if (!correct) saveWrong(userId, deck.lang, answer);
      const awarded = correct && award(i);
      await i.update(
        correct
          ? result(
              picked,
              COLOR_CORRECT,
              `정답입니다, <@${userId}>선생님.${awarded ? ` 레벨 포인트 **${CORRECT_POINTS}** 을(를) 지급했습니다.` : ''}\n` +
                `**${answer.word}** : ${answer.meaning}`,
            )
          : result(
              picked,
              COLOR_WRONG,
              `오답입니다, <@${userId}>선생님.\n**${answer.word}** : ${answer.meaning}\n\n` +
                `틀린 단어로 저장했습니다. \`/${VOCA_COMMAND} ${deck.name} 보기\` 로 확인하실 수 있습니다.`,
            ),
      );
    } catch (err) {
      console.error('단어 답 처리 실패:', err);
    }
  });
  collector.on('end', () => clearTimeout(timer));

  waitForAnswer();
  return;
}

/** /단어 <언어> 보기 */
async function showWrong(interaction: ChatInputCommandInteraction, deck: Deck): Promise<unknown> {
  const userId = interaction.user.id;
  const list = listWrong(userId, deck.lang);
  if (list.length === 0) {
    return interaction.reply({
      content: `저장된 틀린 단어가 없습니다, 선생님. \`/${VOCA_COMMAND} ${deck.name} 제시\` 로 문제를 풀어 주십시오.`,
    });
  }

  const pages = Math.ceil(list.length / PAGE_SIZE);
  let page = 0;
  const view = (withButtons = true) => ({
    embeds: [
      new EmbedBuilder()
        .setTitle(`틀린 ${deck.description}`)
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
      console.error('단어 페이지 넘기기 실패:', err);
    }
  });
  collector.on('end', () => {
    interaction.editReply(view(false)).catch((err) => console.error('단어 버튼 정리 실패:', err));
  });
  return;
}
