import type {
  ChatDeleteEvent,
  PlatformAdapter,
  PlatformStatus,
  RawPlatformMessage,
} from '../../../shared/types';
import { extractXBroadcastId, normalizeXInput } from '../../../shared/validation';
import {
  BroadcastEndedError,
  ChatmanClient,
  type FetchLike,
  type WebSocketFactory,
} from './chatman-client';
import { discoverBroadcastPublicly } from './x-discovery';
import { ElectronXSessionBridge, type XSessionBridge } from './x-session-bridge';

export const X_AUTH_REQUIRED_DETAIL =
  'X blocked automatic handle discovery — paste an x.com/i/broadcasts/... URL instead';

export interface XAdapterOptions {
  fetchFn?: FetchLike;
  wsFactory?: WebSocketFactory;
  sessionBridge?: XSessionBridge;
  pollIntervalMs?: number;
  baseReconnectMs?: number;
  maxReconnectMs?: number;
}

interface BroadcastTargetAccess {
  broadcastId: string;
  chatToken?: string;
  accessToken?: string;
  endpoint?: string;
  roomId?: string;
}

export class XAdapter implements PlatformAdapter {
  readonly platform = 'x' as const;

  private readonly fetchFn?: FetchLike;
  private readonly wsFactory?: WebSocketFactory;
  private readonly sessionBridge: XSessionBridge;
  private readonly pollIntervalMs: number;
  private readonly baseReconnectMs?: number;
  private readonly maxReconnectMs?: number;

  private readonly messageListeners = new Set<(msg: RawPlatformMessage) => void>();
  private readonly deleteListeners = new Set<(ev: ChatDeleteEvent) => void>();
  private readonly statusListeners = new Set<(status: PlatformStatus) => void>();

  private connectionGen = 0;
  private chatmanClient: ChatmanClient | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private lastStatus: PlatformStatus = {
    platform: 'x',
    state: 'idle',
    target: '',
  };

  constructor(options: XAdapterOptions = {}) {
    this.fetchFn = options.fetchFn;
    this.wsFactory = options.wsFactory;
    this.sessionBridge = options.sessionBridge ?? new ElectronXSessionBridge();
    this.pollIntervalMs = options.pollIntervalMs ?? 30_000;
    this.baseReconnectMs = options.baseReconnectMs;
    this.maxReconnectMs = options.maxReconnectMs;
  }

  onMessage(cb: (msg: RawPlatformMessage) => void): () => void {
    this.messageListeners.add(cb);
    return () => {
      this.messageListeners.delete(cb);
    };
  }

  onDelete(cb: (ev: ChatDeleteEvent) => void): () => void {
    this.deleteListeners.add(cb);
    return () => {
      this.deleteListeners.delete(cb);
    };
  }

  onStatus(cb: (status: PlatformStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  async connect(target: string): Promise<void> {
    const hadPreviousTarget = this.lastStatus.state !== 'idle';
    this.teardownActiveConnection();
    if (hadPreviousTarget) {
      void this.disposeSessionBridge();
    }

    const normalized = normalizeXInput(target);
    if (!normalized) {
      this.emitStatus({
        platform: 'x',
        state: 'idle',
        target: '',
      });
      return;
    }

    const gen = this.connectionGen;

    this.emitStatus({
      platform: 'x',
      state: 'connecting',
      target: normalized,
    });

    const directBroadcastId = extractXBroadcastId(normalized);
    if (directBroadcastId) {
      await this.connectChatman(gen, normalized, { broadcastId: directBroadcastId }, true);
      return;
    }

    await this.discoverAndConnect(gen, normalized, false);
  }

  async disconnect(): Promise<void> {
    this.teardownActiveConnection();
    const gen = this.connectionGen;
    await this.disposeSessionBridge();
    if (gen === this.connectionGen) {
      this.emitStatus({
        platform: 'x',
        state: 'idle',
        target: '',
      });
    }
  }

  private async disposeSessionBridge(): Promise<void> {
    try {
      await this.sessionBridge.dispose?.();
    } catch {
      // Best-effort teardown; never block disconnect or target switches.
    }
  }

  private teardownActiveConnection(): void {
    this.connectionGen += 1;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.chatmanClient) {
      this.chatmanClient.close();
      this.chatmanClient = null;
    }
  }

  private async discoverAndConnect(
    gen: number,
    handle: string,
    isPoll: boolean,
  ): Promise<void> {
    if (gen !== this.connectionGen) {
      return;
    }

    const publicResult = await discoverBroadcastPublicly(handle, this.fetchFn);
    if (gen !== this.connectionGen) {
      return;
    }

    if (publicResult.status === 'found' && publicResult.broadcastId) {
      if (isPoll) {
        this.emitStatus({
          platform: 'x',
          state: 'connecting',
          target: handle,
        });
      }
      await this.connectChatman(gen, handle, { broadcastId: publicResult.broadcastId });
      return;
    }

    const bridgeResult = await this.sessionBridge.discoverLiveBroadcast(handle);
    if (gen !== this.connectionGen) {
      return;
    }

    if (bridgeResult.status === 'found') {
      if (isPoll) {
        this.emitStatus({
          platform: 'x',
          state: 'connecting',
          target: handle,
        });
      }
      await this.connectChatman(gen, handle, {
        broadcastId: bridgeResult.broadcastId,
        chatToken: bridgeResult.chatToken,
        accessToken: bridgeResult.accessToken,
        endpoint: bridgeResult.endpoint,
        roomId: bridgeResult.roomId,
      });
      return;
    }

    if (bridgeResult.status === 'auth_required') {
      this.emitStatus({
        platform: 'x',
        state: 'auth_required',
        target: handle,
        detail: X_AUTH_REQUIRED_DETAIL,
      });
      return;
    }

    if (bridgeResult.status === 'offline') {
      this.emitStatus({
        platform: 'x',
        state: 'waiting_for_live',
        target: handle,
        detail: `Waiting for @${handle} to go live`,
      });
      this.schedulePoll(gen, handle);
      return;
    }

    if (publicResult.status === 'blocked') {
      this.emitStatus({
        platform: 'x',
        state: 'auth_required',
        target: handle,
        detail: X_AUTH_REQUIRED_DETAIL,
      });
      return;
    }

    this.emitStatus({
      platform: 'x',
      state: 'error',
      target: handle,
      detail: bridgeResult.detail,
    });
  }

  private schedulePoll(gen: number, handle: string): void {
    if (gen !== this.connectionGen) {
      return;
    }
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
    }
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (gen !== this.connectionGen) {
        return;
      }
      void this.discoverAndConnect(gen, handle, true);
    }, this.pollIntervalMs);
  }

  private async connectChatman(
    gen: number,
    target: string,
    access: BroadcastTargetAccess,
    isDirectUrl = false,
  ): Promise<void> {
    if (gen !== this.connectionGen) {
      return;
    }

    const client = new ChatmanClient({
      broadcastId: access.broadcastId,
      access: {
        chatToken: access.chatToken,
        accessToken: access.accessToken,
        endpoint: access.endpoint,
        roomId: access.roomId,
      },
      fetchFn: this.fetchFn,
      wsFactory: this.wsFactory,
      baseReconnectMs: this.baseReconnectMs,
      maxReconnectMs: this.maxReconnectMs,
      onMessage: (msg) => {
        if (gen !== this.connectionGen) {
          return;
        }
        for (const listener of this.messageListeners) {
          listener(msg);
        }
      },
      onConnected: () => {
        if (gen !== this.connectionGen) {
          return;
        }
        this.emitStatus({
          platform: 'x',
          state: 'connected',
          target,
        });
      },
      onDisconnected: ({ willReconnect }) => {
        if (gen !== this.connectionGen) {
          return;
        }
        if (willReconnect) {
          this.emitStatus({
            platform: 'x',
            state: 'connecting',
            target,
            detail: 'Reconnecting to X broadcast chat',
          });
        }
      },
    });

    this.chatmanClient = client;

    try {
      await client.connect();
    } catch (error) {
      if (gen !== this.connectionGen) {
        return;
      }
      client.close();
      if (this.chatmanClient === client) {
        this.chatmanClient = null;
      }
      if (error instanceof BroadcastEndedError && !isDirectUrl) {
        this.emitStatus({
          platform: 'x',
          state: 'waiting_for_live',
          target,
          detail: `Waiting for @${target} to go live`,
        });
        this.schedulePoll(gen, target);
        return;
      }
      this.emitStatus({
        platform: 'x',
        state: 'error',
        target,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private emitStatus(status: PlatformStatus): void {
    if (
      this.lastStatus.state === status.state &&
      this.lastStatus.target === status.target &&
      this.lastStatus.detail === status.detail
    ) {
      return;
    }
    this.lastStatus = status;
    for (const listener of this.statusListeners) {
      listener(status);
    }
  }
}
