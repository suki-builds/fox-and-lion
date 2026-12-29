// Links that come from job boards, feeds or imported data are only rendered
// if they are ordinary web or email addresses, never javascript: or data:.
export const webUrl = (url) => {
  const value = String(url ?? '').trim();
  return /^(https?:\/\/|mailto:)/i.test(value) ? value : undefined;
};
