import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  InteractionContextType,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type CommandInteraction,
  type Interaction,
} from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { Song } from '../structs/Song';
import type { MusicCommand } from '../types';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.queue)
    .setDescription(i18n.__('queue.description'))
    .setContexts(InteractionContextType.Guild),
  cooldown: 5,
  async execute(interaction: ChatInputCommandInteraction) {
    const queue = queues.get(interaction.guild!.id);
    if (!queue || !queue.songs.length) {
      return interaction.reply({ content: i18n.__('queue.errorNotQueue') }).catch(console.error);
    }

    let currentPage = 0;
    const embeds = generateQueueEmbed(interaction, queue.songs);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('previous').setLabel(i18n.__('queue.previous')).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('stop').setLabel(i18n.__('queue.close')).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('next').setLabel(i18n.__('queue.next')).setStyle(ButtonStyle.Secondary),
    );

    const pageText = () =>
      `**${i18n.__mf('queue.currentPage', { page: currentPage + 1, length: embeds.length })}**`;

    await interaction.reply(i18n.__('queue.loadingQueue'));
    await interaction.editReply({
      content: pageText(),
      embeds: [embeds[currentPage]],
      components: [row],
    });

    const queueMessage = await interaction.fetchReply();

    const filter = (i: Interaction) => i.isButton() && i.user.id === interaction.user.id;
    const collector = queueMessage.createMessageComponentCollector({ filter, time: 60000 });

    const show = () =>
      interaction.editReply({ content: pageText(), embeds: [embeds[currentPage]], components: [row] });

    const buttonHandlers = {
      next: async () => {
        if (currentPage >= embeds.length - 1) return;
        currentPage++;
        await show();
      },
      previous: async () => {
        if (currentPage === 0) return;
        currentPage--;
        await show();
      },
      stop: async () => {
        await interaction.editReply({ components: [] });
        collector.stop();
      },
    };

    collector.on('collect', async (buttonInteraction) => {
      (buttonInteraction as ButtonInteraction).deferUpdate().catch(console.error);

      const handler = buttonHandlers[buttonInteraction.customId as keyof typeof buttonHandlers];
      if (handler) await handler();
    });

    collector.on('end', () => {
      queueMessage.edit({ components: [] }).catch(console.error);
    });
  },
};

function generateQueueEmbed(interaction: CommandInteraction, songs: Song[]): EmbedBuilder[] {
  const embeds: EmbedBuilder[] = [];

  for (let i = 0; i < songs.length; i += 10) {
    const current = songs.slice(i, i + 10);
    let j = i;

    const info = current.map((track) => `${++j} - [${track.title}](${track.url})`).join('\n');

    const embed = new EmbedBuilder()
      .setTitle(i18n.__('queue.embedTitle'))
      .setColor('#F8AA2A')
      .setDescription(i18n.__mf('queue.embedCurrentSong', { title: songs[0].title, url: songs[0].url, info }))
      .setTimestamp();

    const icon = interaction.guild?.iconURL();
    if (icon) embed.setThumbnail(icon);

    embeds.push(embed);
  }

  return embeds;
}

export default command;
