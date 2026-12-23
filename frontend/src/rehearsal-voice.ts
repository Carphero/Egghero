import { useCallback, useEffect, useRef, useState } from "react";

interface Recognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
}

const browser = window as Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
const RecognitionClass = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
export const supportsRecognition = Boolean(RecognitionClass);
export const supportsRecording = typeof navigator.mediaDevices?.getUserMedia === "function"
  && "MediaRecorder" in window && "AudioContext" in window && "OfflineAudioContext" in window;
type VoicePhase = "idle" | "starting" | "recording" | "processing";
type CloudRecording = { signal: AbortController; context: AudioContext; stream?: MediaStream;
  recorder?: MediaRecorder; timer?: number };

const shopVoices = {
  clerk: { preferred: /xiaoxiao|晓晓|tingting|婷婷|huihui|慧慧/i, rate: 0.92, pitch: 1 },
  companion: { preferred: /xiaoyi|晓伊|yaoyao|瑶瑶|xiaohan|晓涵/i, rate: 0.85, pitch: 1.07 },
};

export function speakRehearsalLine(text: string, role: keyof typeof shopVoices, onSpeaking?: (speaking: boolean) => void) {
  const synthesis = window.speechSynthesis;
  if (!synthesis || !("SpeechSynthesisUtterance" in window)) return;
  const mandarin = synthesis.getVoices().filter(({ lang }) => /^zh[-_](?:CN|Hans)(?:[-_]|$)|^cmn(?:[-_]|$)/i.test(lang));
  const local = mandarin.filter(({ localService }) => localService);
  const voices = local.length ? local : mandarin;
  const profile = shopVoices[role];
  const clerk = voices.find(({ name }) => shopVoices.clerk.preferred.test(name)) ?? voices[0];
  const voice = role === "clerk" ? clerk : voices.find(({ name }) => profile.preferred.test(name)) ?? clerk;

  const line = new SpeechSynthesisUtterance(text);
  if (voice) line.voice = voice;
  line.lang = voice?.lang ?? "zh-CN";
  line.rate = profile.rate;
  line.pitch = profile.pitch;
  line.onstart = () => onSpeaking?.(true);
  line.onend = line.onerror = () => onSpeaking?.(false);
  synthesis.cancel();
  synthesis.speak(line);
}

export function useRehearsalVoice(onText: (text: string) => void, onNotice: (text: string) => void) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const active = useRef<{ recognition: Recognition; releasing: boolean; started: boolean; ended: boolean;
    timeout: number; deliver: () => void }>(null);

  function abort() {
    const current = active.current;
    active.current = null;
    if (!current) return;
    window.clearTimeout(current.timeout);
    if (!current.ended) current.recognition.abort();
  }

  useEffect(() => {
    const stop = () => { abort(); setPhase("idle"); };
    const onVisibility = () => { if (document.hidden) stop(); };
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", onVisibility);
      abort();
    };
  }, []);

  function cancel() {
    abort();
    setPhase("idle");
  }

  function start() {
    if (!RecognitionClass || active.current) return;
    const recognition = new RecognitionClass();
    recognition.lang = "zh-CN";
    recognition.interimResults = false;
    recognition.continuous = false;
    let text = "";
    const current = { recognition, releasing: false, started: false, ended: false, timeout: 0, deliver };
    active.current = current;
    setPhase("starting");
    onNotice("");
    const finish = () => {
      if (active.current !== current) return false;
      window.clearTimeout(current.timeout);
      active.current = null;
      setPhase("idle");
      return true;
    };
    function deliver() {
      if (!finish()) return;
      if (text) onText(text);
      else onNotice("没有收到这次的语音，可以再试一次或用文字继续。");
    }
    recognition.onstart = () => {
      if (active.current !== current) return;
      current.started = true;
      if (current.releasing) recognition.stop();
      else setPhase("recording");
    };
    recognition.onresult = (event) => {
      if (active.current === current) text = Array.from(event.results, (result) => result[0].transcript).join("").trim();
    };
    recognition.onerror = ({ error }) => {
      if (!finish()) return;
      onNotice(error === "not-allowed" || error === "service-not-allowed"
        ? "麦克风或语音识别权限不可用，可以用文字继续。"
        : "这次没能识别语音，可以再试一次或用文字继续。");
    };
    recognition.onend = () => {
      if (active.current !== current) return;
      current.ended = true;
      if (current.releasing) deliver();
      else setPhase("processing");
    };
    try {
      recognition.start();
      current.timeout = window.setTimeout(() => {
        if (active.current !== current) return;
        cancel();
        onNotice("这次语音等待超时了，可以再试一次或用文字继续。");
      }, 20_000);
    } catch {
      if (finish()) onNotice("当前浏览器无法启动语音识别，可以用文字继续。");
    }
  }

  function release() {
    const current = active.current;
    if (!current || current.releasing) return;
    current.releasing = true;
    setPhase("processing");
    if (current.ended) current.deliver();
    else if (current.started) current.recognition.stop();
  }

  return { phase, start, release, cancel };
}

export function useCloudRecognition(endpoint: string | undefined, onText: (text: string) => void,
  onNotice: (text: string) => void) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const active = useRef<CloudRecording>(null);

  const stop = useCallback(() => {
    const current = active.current;
    active.current = null;
    if (!current) return;
    current.signal.abort();
    if (current.recorder?.state === "recording") current.recorder.stop();
    current.stream?.getTracks().forEach((track) => track.stop());
    window.clearTimeout(current.timer);
    void current.context.close().catch(() => {});
  }, []);

  const cancel = useCallback(() => { stop(); setPhase("idle"); }, [stop]);
  useEffect(() => {
    function onVisibility() { if (document.hidden) cancel(); }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", cancel);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", cancel);
      stop();
    };
  }, [cancel, stop]);

  async function start() {
    if (active.current || !endpoint || !supportsRecording) return;
    let context: AudioContext;
    try { context = new AudioContext(); }
    catch { onNotice("当前浏览器无法录音，可以用文字继续。"); return; }
    const current: CloudRecording = { signal: new AbortController(), context };
    active.current = current;
    setPhase("starting");
    onNotice("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
      if (active.current !== current) { stream.getTracks().forEach((track) => track.stop()); return; }
      current.stream = stream;
      const recorder = new MediaRecorder(stream);
      current.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        if (active.current !== current) return;
        cancel();
        onNotice("这次未能录音，可以重试或用文字继续。");
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (active.current !== current) return;
        try {
          const audio = await context.decodeAudioData(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer());
          if (audio.duration < 0.2 || audio.duration > 20) throw new Error("duration");
          const mono = new OfflineAudioContext(1, Math.floor(audio.duration * 16_000), 16_000);
          const source = mono.createBufferSource();
          source.buffer = audio;
          source.connect(mono.destination);
          source.start();
          const samples = (await mono.startRendering()).getChannelData(0);
          const pcm = new DataView(new ArrayBuffer(samples.length * 2));
          samples.forEach((sample, index) => pcm.setInt16(index * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true));
          const response = await fetch(endpoint, {
            method: "POST", body: pcm.buffer, headers: { "Content-Type": "application/octet-stream" },
            signal: AbortSignal.any([current.signal.signal, AbortSignal.timeout(10_000)]),
          });
          if (response.status === 422) throw new Error("unclear");
          if (!response.ok) throw new Error("unavailable");
          const { text } = await response.json();
          if (active.current !== current) return;
          if (typeof text !== "string" || !text.trim()) throw new Error("unclear");
          cancel();
          onText(text.trim());
        } catch (error) {
          if (active.current !== current) return;
          cancel();
          onNotice(error instanceof Error && ["unclear", "duration"].includes(error.message)
            ? "没能听清这句话，可以重录或用文字继续。" : "语音识别暂时不可用，可以用文字继续。");
        }
      };
      recorder.start();
      setPhase("recording");
      current.timer = window.setTimeout(() => {
        cancel();
        onNotice("这次超过了 20 秒，可以分成两句说，或用文字继续。");
      }, 20_000);
    } catch {
      if (active.current !== current) return;
      cancel();
      onNotice("麦克风权限或设备不可用，可以用文字继续。");
    }
  }

  function release() {
    const current = active.current;
    if (!current) return;
    if (!current.recorder) {
      cancel();
      onNotice("麦克风还在准备，请再按住说话。");
    } else if (current.recorder.state === "recording") {
      window.clearTimeout(current.timer);
      current.recorder.stop();
      setPhase("processing");
    }
  }

  return { phase, start, release, cancel };
}

export function useRehearsalPlayback(onClerkSpeaking: (speaking: boolean) => void) {
  const active = useRef<{ abort: AbortController; audio?: HTMLAudioElement; url?: string }>(null);
  const stop = useCallback(() => {
    const current = active.current;
    active.current = null;
    current?.abort.abort();
    current?.audio?.pause();
    if (current?.url) URL.revokeObjectURL(current.url);
    window.speechSynthesis?.cancel();
    onClerkSpeaking(false);
  }, [onClerkSpeaking]);

  useEffect(() => {
    function onVisibility() { if (document.hidden) stop(); }
    document.addEventListener("visibilitychange", onVisibility);
    return () => { document.removeEventListener("visibilitychange", onVisibility); stop(); };
  }, [stop]);

  async function play(text: string, role: keyof typeof shopVoices, endpoint?: string) {
    stop();
    const setSpeaking = role === "clerk" ? onClerkSpeaking : undefined;
    if (!endpoint) { speakRehearsalLine(text, role, setSpeaking); return; }
    const current: NonNullable<typeof active.current> = { abort: new AbortController() };
    active.current = current;
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, role }),
        signal: AbortSignal.any([current.abort.signal, AbortSignal.timeout(9_000)]),
      });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("audio/mpeg")) throw new Error("synthesis");
      const audio = await response.blob();
      if (active.current !== current) return;
      current.url = URL.createObjectURL(audio);
      current.audio = new Audio(current.url);
      current.audio.onplaying = () => { if (active.current === current) setSpeaking?.(true); };
      current.audio.onended = () => { if (active.current === current) stop(); };
      await current.audio.play();
    } catch {
      if (active.current !== current) return;
      stop();
      speakRehearsalLine(text, role, setSpeaking);
    }
  }
  return { play, stop };
}
