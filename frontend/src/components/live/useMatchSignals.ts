import { useEffect, useRef, useState } from "react";
import { useTelegram } from "../../hooks/useTelegram";
import type { Live } from "../../types/live";

function beep(audio: AudioContext) {
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.connect(volume).connect(audio.destination);
  tone.frequency.value = 840;
  volume.gain.setValueAtTime(0.14, audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.45);
  tone.start();
  tone.stop(audio.currentTime + 0.46);
}

export function useMatchSignals(live: Live, now: number, active: boolean, reconnect: () => void) {
  const { isTma, hapticImpact } = useTelegram();
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext>();
  const signalled = useRef(new Set<string>());
  const goal = live.goals[live.goals.length - 1];
  const previous = useRef(goal?.id);

  useEffect(() => {
    if (!active || !live.is_operator || !navigator.wakeLock) return;
    let disposed = false;
    let lock: WakeLockSentinel | undefined;
    async function acquire() {
      if (document.hidden || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (disposed || document.hidden) await next.release();
        else lock = next;
      } catch {
        /* Optional on low battery and in embedded browsers. */
      }
    }
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release();
    };
  }, [active, live.is_operator]);

  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  useEffect(() => {
    if (!active || document.hidden) return;
    const vibrate = () => {
      if (isTma) hapticImpact("heavy");
      else navigator.vibrate?.(120);
    };
    if (previous.current !== goal?.id) {
      previous.current = goal?.id;
      if (live.is_operator && goal && !goal.void && now - goal.at < 1800) vibrate();
    }
    const deadlines = {
      period: live.clocks.period?.deadline,
      change: live.clocks.change?.deadline,
      overall: live.clocks.overall?.deadline,
      restart: live.current_match?.auto_resume_at,
    };
    for (const [name, end] of Object.entries(deadlines)) {
      const token = name + "-" + end;
      if (!end || now < end || signalled.current.has(token)) continue;
      signalled.current.add(token);
      if (now - end < 1800) {
        if (sound && audio.current) beep(audio.current);
        if (sound || live.is_operator) vibrate();
      }
      if (name !== "restart") reconnect();
    }
  }, [now, live, sound, active, hapticImpact, isTma, reconnect, goal]);

  function toggleSound() {
    if (!sound && window.AudioContext) {
      audio.current ??= new AudioContext();
      void audio.current.resume();
    }
    setSound(!sound);
  }
  return { sound, toggleSound };
}
