"use client";

import { useEffect, useRef } from "react";

/** The mascot's 12 second loop, without controls. A visitor who asked for less motion sees a still picture. */
export function MascotFilm({ className = "" }: { className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) void video.current?.play().catch(() => undefined);
  }, []);
  return (
    <div className={className}>
      <video
        ref={video}
        // An iPhone that refuses to start it (low power mode) would draw its own play button over the picture.
        className="size-full object-cover object-[84%_30%] xl:object-[70%_30%] [&::-webkit-media-controls-start-playback-button]:hidden"
        src="/mascot/hero.mp4"
        poster="/mascot/hero.jpg"
        muted
        loop
        playsInline
        preload="metadata"
        aria-label="A pink rubber stamp in sunglasses jumps onto a bill and stamps it paid, then kicks away a fake refund request."
      />
    </div>
  );
}
