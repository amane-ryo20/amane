import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.uptime)
    .setDescription(i18n.__('uptime.description'))
    .setContexts(InteractionContextType.Guild),
  execute(interaction: ChatInputCommandInteraction) {
    let seconds = Math.floor((interaction.client.uptime ?? 0) / 1000);
    let minutes = Math.floor(seconds / 60);
    let hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    seconds %= 60;
    minutes %= 60;
    hours %= 24;

    return interaction
      .reply({ content: i18n.__mf('uptime.result', { days, hours, minutes, seconds }) })
      .catch(console.error);
  },
};

export default command;
