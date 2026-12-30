"use client";

import { PauseIcon, PlayIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";

/** The mascot's 12 second loop. Starts by itself unless the visitor asked for less motion; can always be paused. */
export function MascotFilm({ className = "" }: { className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) void video.current?.play().catch(() => undefined);
  }, []);
  return (
    <div className={className}>
      <video
        ref={video}
        className="size-full object-cover object-[84%_30%] xl:object-[70%_30%]"
        src="/mascot/hero.mp4"
        poster="/mascot/hero.jpg"
        muted
        loop
        playsInline
        preload="metadata"
        aria-label="A pink rubber stamp in sunglasses jumps onto a bill and stamps it paid, then kicks away a fake refund request."
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <button
        type="button"
        onClick={() => (playing ? video.current?.pause() : void video.current?.play())}
        aria-label={playing ? "Pause the animation" : "Play the animation"}
        className="absolute right-4 bottom-4 z-10 grid size-11 place-items-center rounded-full bg-black/45 text-white hover:bg-black/65"
      >
        {playing ? <PauseIcon size={19} weight="fill" aria-hidden /> : <PlayIcon size={19} weight="fill" aria-hidden />}
      </button>
    </div>
  );
}
