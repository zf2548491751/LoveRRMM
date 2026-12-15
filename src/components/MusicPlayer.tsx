"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";

export function MusicPlayer() {
  const playlistId = process.env.NEXT_PUBLIC_NETEASE_PLAYLIST_ID?.trim();
  const [aplayerReady, setAplayerReady] = useState(false);
  const [metingReady, setMetingReady] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!playlistId) return;
    // Inject APlayer stylesheet once
    const linkId = "aplayer-cdn-css";
    if (!document.getElementById(linkId)) {
      const link = document.createElement("link");
      link.id = linkId;
      link.rel = "stylesheet";
      link.href = "https://cdn.jsdelivr.net/npm/aplayer@1.10.1/dist/APlayer.min.css";
      document.head.appendChild(link);
    }
  }, [playlistId]);

  useEffect(() => {
    if (!playlistId || !metingReady || !containerRef.current) return;
    const container = containerRef.current;
    if (container.querySelector("meting-js")) return;

    const el = document.createElement("meting-js");
    el.setAttribute("server", "netease");
    el.setAttribute("type", "playlist");
    el.setAttribute("id", playlistId);
    el.setAttribute("fixed", "true");
    el.setAttribute("mini", "true");
    el.setAttribute("autoplay", "false");
    el.setAttribute("theme", "#f43f5e");
    container.appendChild(el);
  }, [playlistId, metingReady]);

  if (!playlistId) {
    return null;
  }

  return (
    <>
      <Script
        src="https://cdn.jsdelivr.net/npm/aplayer@1.10.1/dist/APlayer.min.js"
        strategy="afterInteractive"
        onLoad={() => setAplayerReady(true)}
      />
      {aplayerReady && (
        <Script
          src="https://cdn.jsdelivr.net/npm/meting@2.0.1/dist/Meting.min.js"
          strategy="afterInteractive"
          onLoad={() => setMetingReady(true)}
        />
      )}
      <div ref={containerRef} className="fixed bottom-4 left-4 z-50" />
    </>
  );
}
