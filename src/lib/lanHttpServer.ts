import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/** 对应 android/app/src/main/java/com/shifen/exam/LanHttpServerPlugin.java */
export interface LanRequestEvent {
  requestId: string;
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  clientIp?: string;
  bodyText?: string;
  bodyBase64?: string;
}

export interface LanResponsePayload {
  status: number;
  headers: Record<string, string>;
  bodyText?: string;
  bodyBase64?: string;
}

export interface LanStartResult {
  port: number;
  url: string;
  urls: string[];
  addresses: string[];
}

export interface LanHttpServerPlugin {
  start(): Promise<LanStartResult>;
  stop(): Promise<void>;
  respond(options: LanResponsePayload & { requestId: string }): Promise<void>;
  addListener(
    eventName: 'request',
    listener: (event: LanRequestEvent) => void | Promise<void>,
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

export const LanHttpServer = registerPlugin<LanHttpServerPlugin>('LanHttpServer');
