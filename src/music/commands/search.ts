import {
  ActionRowBuilder,
  InteractionContextType,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import youtube, { type Video } from 'youtube-sr';
import { CMD, musicCommands } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { ephemeral } from '../utils';

const OPTION = '검색어';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.search)
    .setDescription(i18n.__('search.description'))
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option.setName(OPTION).setDescription(i18n.__('search.args.query')).setRequired(true),
    ),
  async execute(interaction: ChatInputCommandInteraction) {
    const query = interaction.options.getString(OPTION, true);
    const member = interaction.guild!.members.cache.get(interaction.user.id);

    if (!member?.voice.channel) {
      return interaction
        .reply({ content: i18n.__('common.errorNotChannel'), flags: ephemeral })
        .catch(console.error);
    }

    await interaction.reply(i18n.__('common.loading')).catch(console.error);

    let results: Video[] = [];

    try {
      results = await youtube.search(query, { limit: 10, type: 'video' });
    } catch (error) {
      console.error(error);
      interaction.editReply({ content: i18n.__('common.errorCommand') }).catch(console.error);
      return;
    }

    if (!results || !results[0]) {
      interaction.editReply({ content: i18n.__('search.noResults') }).catch(console.error);
      return;
    }

    const options = results.map((video) => ({
      // 선택지 이름은 100자까지만 쓸 수 있어요.
      label: (video.title ?? '').slice(0, 100) || '제목 없음',
      value: video.url,
    }));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('search-select')
        .setPlaceholder(i18n.__('search.placeholder'))
        .setMinValues(1)
        .setMaxValues(options.length)
        .addOptions(options),
    );

    const followUp = await interaction.followUp({
      content: i18n.__('search.prompt'),
      components: [row],
    });

    followUp
      .awaitMessageComponent({ time: 30000 })
      .then(async (selectInteraction) => {
        if (!(selectInteraction instanceof StringSelectMenuInteraction)) return;

        await selectInteraction.update({ content: i18n.__('search.loadingSelected'), components: [] });

        const play = musicCommands.get(CMD.play)!;
        const [first, ...rest] = selectInteraction.values;

        // 첫 곡으로 대기열을 만든 뒤 나머지를 차례로 추가해요.
        await play.execute(interaction, first);
        for (const url of rest) {
          await play.execute(interaction, url);
        }
      })
      .catch(console.error);
  },
};

export default command;
