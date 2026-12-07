import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ButtonInteraction,
  type CommandInteraction,
  type GuildMember,
  type Interaction,
  type Message,
  type TextChannel,
  type VoiceBasedChannel,
} from 'discord.js';
import type { Player, TrackEndReason } from 'shoukaku';
import { config } from '../config';
import { CMD, musicCommands, queues } from '../context';
import stopCommand from '../commands/stop';
import { i18n } from '../i18n';
import { getShoukaku } from '../lavalink';
import { disconnect as disconnectTts } from '../../tts';
import type { QueueOptions } from '../types';
import { canModifyQueue, ephemeral, safeReply } from '../utils';
import type { Song } from './Song';

/** 같은 서버에서 동시에 대기열을 두 번 만들지 않도록, 만드는 중인 대기열을 기억해 둬요. */
const pending = new Map<string, Promise<MusicQueue>>();

/** 디스코드가 음성 연결을 완전히 끊었을 때의 코드 (강퇴, 채널 삭제 등) */
const FATAL_CLOSE_CODES = new Set([4014, 4022]);

export class MusicQueue {
  public readonly interaction: CommandInteraction;
  public readonly player: Player;
  public readonly textChannel: TextChannel;
  public readonly guildId: string;

  public songs: Song[] = [];
  public volume = config.DEFAULT_VOLUME;
  public loop = false;
  public muted = false;
  public paused = false;
  public waitTimeout: NodeJS.Timeout | null = null;

  /** Lavalink 에 곡이 올라가 있는지 (재생 중이거나 일시정지 중) */
  private playing = false;
  private queueLock = false;
  private stopped = false;
  private destroyed = false;
  private joinedChannelId: string;

  // 재생 위치 계산용. Lavalink 는 몇 초마다만 위치를 알려 줘서 그 사이는 직접 계산해요.
  private lastPosition = 0;
  private lastPositionAt = Date.now();

  /**
   * 음성 채널에 들어가서 대기열을 만들어요. 이미 있으면 그걸 돌려줘요.
   */
  public static async getOrCreate(interaction: CommandInteraction, channel: VoiceBasedChannel): Promise<MusicQueue> {
    const guildId = channel.guild.id;
    const existing = queues.get(guildId);
    if (existing) return existing;

    let creating = pending.get(guildId);
    if (!creating) {
      creating = (async () => {
        const shoukaku = getShoukaku();

        // TTS 가 음성 채널에 있으면 먼저 내보내요. (음악이 우선이에요)
        if (disconnectTts(guildId)) await new Promise((r) => setTimeout(r, 1000));

        // 예전 연결이 덜 정리돼 남아 있으면 먼저 나가요.
        if (shoukaku.connections.has(guildId)) await shoukaku.leaveVoiceChannel(guildId).catch(() => {});

        const player = await shoukaku.joinVoiceChannel({
          guildId,
          channelId: channel.id,
          shardId: channel.guild.shardId,
          deaf: true,
        });

        const queue = new MusicQueue({
          interaction,
          textChannel: interaction.channel as TextChannel,
          player,
          channelId: channel.id,
        });
        queues.set(guildId, queue);
        return queue;
      })().finally(() => pending.delete(guildId));

      pending.set(guildId, creating);
    }

    return creating;
  }

  private constructor(options: QueueOptions) {
    this.interaction = options.interaction;
    this.textChannel = options.textChannel;
    this.player = options.player;
    this.guildId = options.player.guildId;
    this.joinedChannelId = options.channelId;

    this.player.on('start', () => {
      this.setPosition(0);
      const song = this.songs[0];
      if (song) void this.sendPlayingMessage(song);
    });

    this.player.on('end', (event) => this.onTrackEnd(event.reason));

    this.player.on('exception', (event) => {
      console.error(`[Lavalink] 재생 오류: ${event.exception.message}`);
      const song = this.songs[0];
      if (song) this.textChannel.send(i18n.__mf('play.errorPlayback', { title: song.title })).catch(console.error);
    });

    // 곡이 멈춰서 진행되지 않으면 건너뛰어요. (end 이벤트가 이어서 와요)
    this.player.on('stuck', () => {
      this.player.stopTrack().catch(console.error);
    });

    this.player.on('update', (data) => {
      this.lastPosition = data.state.position;
      this.lastPositionAt = Date.now();
    });

    this.player.on('closed', (event) => {
      console.warn(`[Lavalink] 음성 연결 닫힘 (${event.code}) ${event.reason}`);
      if (FATAL_CLOSE_CODES.has(event.code)) this.destroy();
    });
  }

  /** 봇이 지금 들어가 있는 음성 채널 ID (누가 봇을 옮겼으면 옮긴 채널) */
  public get channelId(): string {
    return getShoukaku().connections.get(this.guildId)?.channelId ?? this.joinedChannelId;
  }

  /** 지금 곡의 재생 위치 (ms) */
  public get position(): number {
    if (!this.playing) return 0;
    if (this.paused) return this.lastPosition;
    return this.lastPosition + (Date.now() - this.lastPositionAt);
  }

  private setPosition(ms: number): void {
    this.lastPosition = ms;
    this.lastPositionAt = Date.now();
  }

  public enqueue(...songs: Song[]): void {
    if (this.waitTimeout !== null) clearTimeout(this.waitTimeout);
    this.waitTimeout = null;
    this.stopped = false;
    this.songs = this.songs.concat(songs);
    void this.processQueue();
  }

  /** 지금 곡을 건너뛰어요. (다음 곡은 end 이벤트에서 재생돼요) */
  public skip(): void {
    this.player.stopTrack().catch(console.error);
  }

  /** 일시정지. 이미 멈춰 있거나 재생 중인 곡이 없으면 false */
  public pause(): boolean {
    if (!this.playing || this.paused) return false;
    this.setPosition(this.position);
    this.paused = true;
    this.player.setPaused(true).catch(console.error);
    return true;
  }

  /** 다시 재생. 멈춰 있지 않으면 false */
  public resume(): boolean {
    if (!this.playing || !this.paused) return false;
    this.setPosition(this.lastPosition);
    this.paused = false;
    this.player.setPaused(false).catch(console.error);
    return true;
  }

  /** 볼륨 (0 ~ 100) */
  public setVolume(volume: number): void {
    this.volume = volume;
    if (!this.muted) this.player.setGlobalVolume(volume).catch(console.error);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.player.setGlobalVolume(muted ? 0 : this.volume).catch(console.error);
  }

  public stop(): void {
    if (this.stopped) return;

    this.stopped = true;
    this.loop = false;
    this.songs = [];
    if (this.playing) this.player.stopTrack().catch(console.error);

    if (!config.PRUNING) this.textChannel.send(i18n.__('play.queueEnded')).catch(console.error);

    if (this.waitTimeout !== null) return;

    this.waitTimeout = setTimeout(() => {
      this.destroy();
      if (!config.PRUNING) this.textChannel.send(i18n.__('play.leaveChannel')).catch(console.error);
    }, config.STAY_TIME * 1000);
  }

  /** 음성 채널에서 나가고 대기열을 지워요. */
  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopped = true;
    this.songs = [];

    if (this.waitTimeout !== null) clearTimeout(this.waitTimeout);
    this.waitTimeout = null;

    if (queues.get(this.guildId) === this) queues.delete(this.guildId);
    getShoukaku()
      .leaveVoiceChannel(this.guildId)
      .catch((e: unknown) => console.error(e));
  }

  private onTrackEnd(reason: TrackEndReason): void {
    // 다른 곡으로 바꿔 끼운 경우에는 이미 다음 곡이 재생 중이에요.
    if (reason === 'replaced') return;

    this.playing = false;
    this.paused = false;
    if (this.stopped || this.destroyed) return;

    // 불러오기에 실패한 곡은 반복 중이어도 빼요. (안 그러면 같은 곡에서 무한 반복돼요)
    if (this.loop && this.songs.length && reason !== 'loadFailed') {
      this.songs.push(this.songs.shift()!);
    } else {
      this.songs.shift();
      if (!this.songs.length) return this.stop();
    }

    void this.processQueue();
  }

  /**
   * 대기열의 다음 곡을 재생해요. 이미 재생 중이거나 다른 처리가 진행 중이면 아무것도 하지 않아요.
   */
  public async processQueue(): Promise<void> {
    if (this.queueLock || this.playing || this.destroyed) return;

    if (!this.songs.length) return this.stop();

    this.queueLock = true;
    const next = this.songs[0];

    try {
      this.playing = true;
      this.paused = false;
      await this.player.playTrack({
        track: { encoded: next.encoded },
        volume: this.muted ? 0 : this.volume,
        paused: false,
      });
    } catch (error) {
      console.error(error);
      this.playing = false;

      // 재생에 실패한 곡은 알려 주고 건너뛴 뒤 다음 곡으로 넘어가요.
      this.textChannel.send(i18n.__mf('play.errorPlayback', { title: next.title })).catch(console.error);
      this.songs.shift();
      this.queueLock = false;
      return this.processQueue();
    } finally {
      this.queueLock = false;
    }
  }

  // ───────────────────────── 재생 메시지의 버튼 ─────────────────────────
  private async runCommand(name: string, interaction: ButtonInteraction): Promise<void> {
    await musicCommands.get(name)?.execute(interaction);
  }

  private async handleSkip(interaction: ButtonInteraction): Promise<void> {
    await this.runCommand(CMD.skip, interaction);
  }

  private async handlePlayPause(interaction: ButtonInteraction): Promise<void> {
    if (this.paused) {
      await this.runCommand(CMD.resume, interaction);
    } else {
      await this.runCommand(CMD.pause, interaction);
    }
  }

  private async handleMute(interaction: ButtonInteraction): Promise<void> {
    if (!canModifyQueue(interaction.member as GuildMember)) return this.replyNotSameChannel(interaction);

    this.setMuted(!this.muted);

    if (this.muted) {
      safeReply(interaction, i18n.__mf('play.mutedSong', { author: interaction.user.id })).catch(console.error);
    } else {
      safeReply(interaction, i18n.__mf('play.unmutedSong', { author: interaction.user.id })).catch(console.error);
    }
  }

  private async handleDecreaseVolume(interaction: ButtonInteraction): Promise<void> {
    if (!canModifyQueue(interaction.member as GuildMember)) return this.replyNotSameChannel(interaction);
    if (this.volume === 0) return void interaction.deferUpdate().catch(() => {});

    this.setVolume(Math.max(this.volume - 10, 0));

    safeReply(
      interaction,
      i18n.__mf('play.decreasedVolume', { author: interaction.user.id, volume: this.volume }),
    ).catch(console.error);
  }

  private async handleIncreaseVolume(interaction: ButtonInteraction): Promise<void> {
    if (!canModifyQueue(interaction.member as GuildMember)) return this.replyNotSameChannel(interaction);
    if (this.volume === 100) return void interaction.deferUpdate().catch(() => {});

    this.setVolume(Math.min(this.volume + 10, 100));

    safeReply(
      interaction,
      i18n.__mf('play.increasedVolume', { author: interaction.user.id, volume: this.volume }),
    ).catch(console.error);
  }

  private async handleLoop(interaction: ButtonInteraction): Promise<void> {
    await this.runCommand(CMD.loop, interaction);
  }

  private async handleShuffle(interaction: ButtonInteraction): Promise<void> {
    await this.runCommand(CMD.shuffle, interaction);
  }

  private async handleStop(interaction: ButtonInteraction): Promise<void> {
    // /정지 슬래시 명령어는 없앴지만, 버튼에서는 같은 동작을 그대로 써요.
    await stopCommand.execute(interaction);
  }

  private async replyNotSameChannel(interaction: ButtonInteraction): Promise<void> {
    await interaction
      .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
      .catch(console.error);
  }

  private commandHandlers = new Map<string, (interaction: ButtonInteraction) => Promise<void>>([
    ['skip', this.handleSkip],
    ['play_pause', this.handlePlayPause],
    ['mute', this.handleMute],
    ['decrease_volume', this.handleDecreaseVolume],
    ['increase_volume', this.handleIncreaseVolume],
    ['loop', this.handleLoop],
    ['shuffle', this.handleShuffle],
    ['stop', this.handleStop],
  ]);

  private createButtonRow(): ActionRowBuilder<ButtonBuilder>[] {
    const label = (key: string) => i18n.__(`buttons.${key}`);
    const secondary = (id: string, key: string) =>
      new ButtonBuilder().setCustomId(id).setLabel(label(key)).setStyle(ButtonStyle.Secondary);

    const firstRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      secondary('skip', 'skip'),
      secondary('play_pause', 'playPause'),
      secondary('mute', 'mute'),
      secondary('decrease_volume', 'volumeDown'),
      secondary('increase_volume', 'volumeUp'),
    );
    const secondRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      secondary('loop', 'loop'),
      secondary('shuffle', 'shuffle'),
      secondary('stop', 'stop'),
    );

    return [firstRow, secondRow];
  }

  /**
   * 재생 안내 메시지를 보내고, 그 메시지의 버튼 클릭을 처리하는 collector 를 만들어요.
   * 곡이 끝나거나 건너뛰면 버튼은 사라져요.
   */
  private async sendPlayingMessage(song: Song): Promise<void> {
    let playingMessage: Message;

    try {
      playingMessage = await this.textChannel.send({
        content: song.startMessage(),
        components: this.createButtonRow(),
      });
    } catch (error: unknown) {
      console.error(error);
      return;
    }

    const filter = (i: Interaction) => i.isButton() && i.message.id === playingMessage.id;

    const collector = playingMessage.createMessageComponentCollector({
      filter,
      time: song.duration > 0 ? song.duration * 1000 : 60000,
    });

    collector.on('collect', async (interaction) => {
      if (!interaction.isButton()) return;
      if (!this.songs) return;

      const handler = this.commandHandlers.get(interaction.customId);

      if (['skip', 'stop'].includes(interaction.customId)) collector.stop();

      if (handler) await handler.call(this, interaction);
    });

    collector.on('end', () => {
      // 곡이 끝나면 버튼을 지워요.
      playingMessage.edit({ components: [] }).catch(console.error);

      // PRUNING 이 켜져 있으면 안내 메시지도 지워요.
      if (config.PRUNING) {
        setTimeout(() => {
          playingMessage.delete().catch(() => {});
        }, 3000);
      }
    });
  }
}
