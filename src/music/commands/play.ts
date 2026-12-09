import {
  ActionRowBuilder,
  ComponentType,
  InteractionContextType,
  PermissionsBitField,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type TextChannel,
  type VoiceBasedChannel,
} from 'discord.js';
import youtube, { type Video } from 'youtube-sr';
import { CMD, musicCommands, queues } from '../context';
import { i18n } from '../i18n';
import { MusicQueue } from '../structs/MusicQueue';
import { Song } from '../structs/Song';
import type { MusicCommand } from '../types';
import { ephemeral, errMsg, playlistPattern, videoPattern } from '../utils';

const OPTION = '곡';

/**
 * 유튜브 영상 링크 하나를 대기열에 넣어요. (대기열이 없으면 음성 채널에 들어가 새로 만들어요.)
 * 실패하면 안내 문구를, 성공하면 null 을 돌려줘요.
 */
async function addSong(
  interaction: ChatInputCommandInteraction,
  channel: VoiceBasedChannel,
  url: string,
): Promise<string | null> {
  let song: Song;

  try {
    song = await Song.from(url);
  } catch (error) {
    console.error(errMsg(error));

    if (error instanceof Error && error.name === 'NoResults') {
      return i18n.__mf('play.errorNoResults', { url: `<${url}>` });
    }
    if (error instanceof Error && error.name === 'InvalidURL') {
      return i18n.__mf('play.errorInvalidURL', { url: `<${url}>` });
    }
    return i18n.__('common.errorCommand');
  }

  const queue = queues.get(interaction.guild!.id);

  if (queue) {
    queue.enqueue(song);
    (interaction.channel as TextChannel)
      .send({ content: i18n.__mf('play.queueAdded', { title: song.title, author: interaction.user.id }) })
      .catch(console.error);
    return null;
  }

  try {
    const newQueue = await MusicQueue.getOrCreate(interaction, channel);
    newQueue.enqueue(song);
  } catch (error) {
    console.error(`[음악] 음성 채널 연결 실패: ${errMsg(error)}`);
    return i18n.__('common.errorCommand');
  }
  return null;
}

/** 검색 결과를 선택 메뉴로 보여 주고, 고른 곡(여러 개 가능)을 차례로 대기열에 넣어요. */
async function searchAndPick(
  interaction: ChatInputCommandInteraction,
  channel: VoiceBasedChannel,
  query: string,
) {
  const say = (content: string) => interaction.editReply({ content, components: [] }).catch(console.error);

  let results: Video[] = [];
  try {
    results = await youtube.search(query, { limit: 10, type: 'video' });
  } catch (error) {
    console.error(errMsg(error));
    return say(i18n.__('common.errorCommand'));
  }

  if (!results?.length) return say(i18n.__('play.searchNoResults'));

  const options = results.map((video) => ({
    // 선택지 이름은 100자까지만 쓸 수 있어요.
    label: (video.title ?? '').slice(0, 100) || '제목 없음',
    value: video.url,
  }));

  const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('play-search-select')
      .setPlaceholder(i18n.__('play.searchPlaceholder'))
      .setMinValues(1)
      .setMaxValues(options.length)
      .addOptions(options),
  );

  const message = await interaction.editReply({ content: i18n.__('play.searchPrompt'), components: [row] });

  let select;
  try {
    select = await message.awaitMessageComponent({
      componentType: ComponentType.StringSelect,
      // 명령어를 쓴 선생님만 고를 수 있어요.
      filter: (i) => i.user.id === interaction.user.id,
      time: 30_000,
    });
  } catch {
    return say(i18n.__('play.searchTimeout'));
  }

  await select.update({ content: i18n.__('play.searchLoadingSelected'), components: [] }).catch(console.error);

  // 첫 곡으로 대기열을 만든 뒤 나머지를 차례로 추가해요.
  const errors: string[] = [];
  for (const url of select.values) {
    const error = await addSong(interaction, channel, url);
    if (error) errors.push(error);
  }

  if (errors.length) return say(errors.join('\n'));
  interaction.deleteReply().catch(() => {});
}

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.play)
    .setDescription(i18n.__('play.description'))
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option.setName(OPTION).setDescription(i18n.__('play.args.song')).setRequired(true),
    ),
  cooldown: 3,
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],
  async execute(interaction: ChatInputCommandInteraction) {
    const input = interaction.options.getString(OPTION, true).trim();

    const guildMember = interaction.guild!.members.cache.get(interaction.user.id);
    const channel = guildMember?.voice.channel;

    if (!channel) {
      return interaction
        .reply({ content: i18n.__('common.errorNotChannel'), flags: ephemeral })
        .catch(console.error);
    }

    const queue = queues.get(interaction.guild!.id);

    if (queue && channel.id !== queue.channelId) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    // 이후의 모든 안내는 이 "불러오는 중" 메시지를 고쳐서 보내요.
    await interaction.reply(i18n.__('common.loading')).catch(console.error);
    const say = (content: string) => interaction.editReply({ content }).catch(console.error);

    // 재생목록 링크면 재생목록 명령어로 넘겨요.
    if (playlistPattern.test(input)) {
      await say(i18n.__('play.linkIsPlaylist'));
      return musicCommands.get(CMD.playlist)!.execute(interaction, OPTION);
    }

    // 링크가 아니면 검색어로 보고 검색 결과에서 고르게 해요.
    if (!videoPattern.test(input)) {
      return searchAndPick(interaction, channel, input);
    }

    const error = await addSong(interaction, channel, input);
    if (error) return say(error);
    interaction.deleteReply().catch(() => {});
  },
};

export default command;
