/**
 * Hands-free Live Speech-to-Speech controller using Web Audio API:
 * - Requests mic with echoCancellation, noiseSuppression, and autoGainControl
 *   (browser-level voice normalization).
 * - Continuously measures RMS energy for automatic speech detection & barge-in.
 * - Auto-sends each utterance blob after ~1.1s of silence.
 */

export interface LiveVoiceCallbacks {
  onSpeechStart: (isBargeIn: boolean) => void;
  onUtteranceReady: (blob: Blob) => void;
  onLevel?: (level: number) => void;
  onError?: (msg: string) => void;
}

export class LiveVoiceController {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private timerId: number | null = null;
  private running = false;

  private isUserSpeaking = false;
  private speechStartedAt = 0;
  private lastLoudAt = 0;
  private loudStreak = 0;
  private isAgentBusyFn: () => boolean;
  private callbacks: LiveVoiceCallbacks;

  // Tuned thresholds for normalized laptop mic audio (fast turnaround + echo protection)
  private readonly NORMAL_THRESHOLD = 0.024;
  private readonly BARGE_IN_THRESHOLD = 0.075;
  private readonly NORMAL_STREAK_FRAMES = 2; // ~130ms fast speech start
  private readonly BARGE_IN_STREAK_FRAMES = 4; // ~260ms sustained speech to interrupt TTS
  private readonly SILENCE_END_MS = 650; // Cuts ~400ms dead wait per turn
  private readonly MIN_UTTERANCE_MS = 450;

  constructor(callbacks: LiveVoiceCallbacks, isAgentBusy: () => boolean) {
    this.callbacks = callbacks;
    this.isAgentBusyFn = isAgentBusy;
  }

  async start(): Promise<void> {
    if (this.running) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      this.stream = stream;
      const audioCtx = new AudioContext();
      this.audioCtx = audioCtx;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      const src = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      this.analyser = analyser;
      this.running = true;

      const data = new Uint8Array(analyser.frequencyBinCount);
      this.timerId = window.setInterval(() => {
        if (!this.running || !this.analyser) return;
        this.analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        this.callbacks.onLevel?.(Math.min(1, rms * 6));

        const now = Date.now();
        const busy = this.isAgentBusyFn();
        const threshold = busy ? this.BARGE_IN_THRESHOLD : this.NORMAL_THRESHOLD;
        const neededStreak = busy ? this.BARGE_IN_STREAK_FRAMES : this.NORMAL_STREAK_FRAMES;

        if (rms >= threshold) {
          this.lastLoudAt = now;
          this.loudStreak += 1;
          if (!this.isUserSpeaking && this.loudStreak >= neededStreak) {
            this.isUserSpeaking = true;
            this.speechStartedAt = now;
            this.callbacks.onSpeechStart(busy);
            this.beginRecording();
          }
        } else {
          this.loudStreak = 0;
          if (this.isUserSpeaking && now - this.lastLoudAt >= this.SILENCE_END_MS) {
            const duration = now - this.speechStartedAt;
            this.isUserSpeaking = false;
            this.finishRecording(duration >= this.MIN_UTTERANCE_MS);
          }
        }
      }, 65);
    } catch {
      this.callbacks.onError?.('Microphone permission denied or unavailable.');
      this.stop();
    }
  }

  private beginRecording(): void {
    if (!this.stream) return;
    this.chunks = [];
    const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find(
      (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
    );
    const rec = preferredMime
      ? new MediaRecorder(this.stream, { mimeType: preferredMime })
      : new MediaRecorder(this.stream);
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder = rec;
    rec.start(250); // Flush audio chunks every 250ms so short utterances never arrive empty
  }

  private finishRecording(emit: boolean): void {
    const rec = this.recorder;
    this.recorder = null;
    if (!rec || rec.state === 'inactive') return;
    rec.onstop = () => {
      if (!emit) return;
      const baseType = (rec.mimeType || 'audio/webm').split(';')[0].trim();
      const blob = new Blob(this.chunks, { type: baseType });
      this.chunks = [];
      if (blob.size > 2500) {
        this.callbacks.onUtteranceReady(blob);
      }
    };
    rec.stop();
  }

  stop(): void {
    this.running = false;
    this.isUserSpeaking = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.onstop = null;
      this.recorder.stop();
      this.recorder = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.callbacks.onLevel?.(0);
  }
}
