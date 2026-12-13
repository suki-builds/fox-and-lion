// The Defence Tech Tracker's public pages (the /tracker table, company pages,
// the header tab, the sitemap entries) stay hidden until shadow mode ends:
// TRACKER_SHADOW_MODE=false in Vercel, then a redeploy. Until then the
// pipeline can run, and tracker articles appear in News only once released.
// To preview the pages before launch, set the variable to false for the
// Preview environment only.
export function trackerIsPublic() {
  return process.env.TRACKER_SHADOW_MODE === 'false';
}
