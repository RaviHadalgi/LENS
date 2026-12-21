export function isYouTubeUrl(url: URL): boolean {
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    !url.username &&
    !url.password &&
    !url.port &&
    ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(
      url.hostname,
    )
  );
}

export function detectYouTubeMedia(url: URL): {
  type: "video" | "playlist";
  externalId: string;
  url: string;
  channelLookup: null;
} | null {
  if (!isYouTubeUrl(url)) return null;
  const pathVideo =
    url.hostname === "youtu.be"
      ? url.pathname.match(/^\/([\w-]+)\/?$/)?.[1]
      : url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)\/?$/)?.[1];
  const videoId =
    pathVideo ?? (url.pathname === "/watch" ? url.searchParams.get("v") : null);
  if (videoId && /^[\w-]{11}$/.test(videoId)) {
    return {
      type: "video",
      externalId: videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      channelLookup: null,
    };
  }
  const playlistId =
    url.pathname === "/playlist" ? url.searchParams.get("list") : null;
  if (playlistId && /^[\w-]{2,100}$/.test(playlistId)) {
    return {
      type: "playlist",
      externalId: playlistId,
      url: `https://www.youtube.com/playlist?list=${playlistId}`,
      channelLookup: null,
    };
  }
  return null;
}
