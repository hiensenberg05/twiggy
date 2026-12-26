export type VoiceWsEvent =
  | { type: 'ready'; user_id: string }
  | { type: 'stt'; transcript: string; language_code: string; stt_latency_ms: number }
  | {
      type: 'agent';
      user_message: string;
      reply: string;
      trace_id?: string | null;
      conversation_id?: string | null;
      conversation_title?: string | null;
      latency_ms?: number;
      stt_latency_ms?: number | null;
      language_code?: string;
      steps: unknown[];
      dishes: unknown[];
      warning?: string | null;
      pending_preview?: {
        confirmation_id: string;
        expires_at: string;
        total: number;
        requires_extra_approval: boolean;
      } | null;
    }
  | {
      type: 'agent_chunk';
      conversation_id?: string | null;
      text: string;
      done?: boolean;
    }
  | {
      type: 'tts';
      message_id?: string | null;
      audio_base64: string;
      content_type: string;
      tts_latency_ms: number;
    }
  | { type: 'interrupted' }
  | { type: 'error'; detail: string };

export class VoiceWsClient {
  private ws: WebSocket | null = null;
  private onEvent: (ev: VoiceWsEvent) => void;

  constructor(onEvent: (ev: VoiceWsEvent) => void) {
    this.onEvent = onEvent;
  }

  connect(token: string): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/api/voice/ws?token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('WebSocket connection failed'));
      ws.onmessage = (e) => {
        try {
          const ev = JSON.parse(e.data) as VoiceWsEvent;
          this.onEvent(ev);
        } catch {
          // ignore malformed event
        }
      };
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
      };
    });
  }

  isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  interrupt(): void {
    this.send({ type: 'interrupt' });
  }

  close(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
