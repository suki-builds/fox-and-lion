import { escapeHtml as h } from './mail.mjs';

// Failure alerts: checked on a schedule of their own (every few hours), so a
// stage that has stopped running is noticed. One email lists every problem
// not already reported recently; the same problem repeats at most every
// 12 hours (72 for a permanently dead feed).

export const DEFAULTS = {
  stages: ['collect', 'extract', 'match', 'write'],
  stallHours: 10,            // schedules run every 3 hours, so this is three missed runs
  nothingCollectedHours: 36,
  noEventsDays: 7,
  sanctionsStaleHours: 72,
  formSendsPerHour: 40,      // the forms stop at 60 an hour
  guestCommentsPerHour: 20,
  sourceFailures: 6,         // consecutive failed polls before a feed is reported
  repeatHours: 12,
  repeatHoursSources: 72,
};

const hoursSince = (iso, now) => (iso ? (now.getTime() - new Date(iso).getTime()) / 3_600_000 : Infinity);

// Pure: turns the facts the store gathered into a list of problems.
export function findProblems(facts, now, config = DEFAULTS) {
  const problems = [];
  const month = now.toISOString().slice(0, 7);

  for (const stage of config.stages) {
    const s = facts.stages[stage] || {};
    if (s.latestStatus === 'failed') {
      problems.push({ key: `run-failed:${stage}`, text: `The ${stage} stage failed on its latest run: ${s.latestError || 'no error recorded'}` });
    } else if (facts.anyRunEver && hoursSince(s.lastOkAt, now) > config.stallHours) {
      problems.push({
        key: `stalled:${stage}`,
        text: s.lastOkAt
          ? `The ${stage} stage has not completed a run for ${Math.floor(hoursSince(s.lastOkAt, now))} hours. Check the Supabase schedule (cron.job_run_details) and the Vercel logs.`
          : `The ${stage} stage has never completed a run, though other stages have run. Check its schedule and environment variables.`,
      });
    }
  }
  if (facts.cappedThisMonth) {
    problems.push({ key: `capped:${month}`, text: 'The monthly cost cap was reached. Extraction and article writing have stopped until next month. Raise TRACKER_MONTHLY_CAP_USD in Vercel to continue.' });
  }
  const collectOk = facts.stages.collect && hoursSince(facts.stages.collect.lastOkAt, now) <= config.stallHours;
  if (collectOk && facts.collectedRecently === 0) {
    problems.push({ key: 'nothing-collected', text: `Collection is running but nothing new has been stored for ${config.nothingCollectedHours} hours. The sources may have changed.` });
  }
  if (facts.eventsEver > 0 && facts.eventsRecently === 0) {
    problems.push({ key: 'no-events', text: `No new funding or deal events have been recorded for ${config.noEventsDays} days.` });
  }
  const stale = Object.entries(facts.sanctions).filter(([, s]) => hoursSince(s.last_refreshed_at, now) > config.sanctionsStaleHours);
  if (facts.anyRunEver && stale.length) {
    problems.push({ key: 'sanctions-stale', text: `Sanctions lists not refreshed for over ${config.sanctionsStaleHours} hours: ${stale.map(([n]) => n).join(', ')}. Until they are current, company checks may be out of date.` });
  }
  const failedLists = Object.entries(facts.sanctions).filter(([, s]) => s.last_status === 'failed');
  if (failedLists.length) {
    problems.push({ key: 'sanctions-failed', repeatHours: 24, text: `A sanctions list refresh failed: ${failedLists.map(([n, s]) => `${n} (${s.last_error})`).join('; ')}` });
  }
  const security = facts.security || {};
  if (security.formSends >= config.formSendsPerHour) {
    problems.push({ key: 'form-flood', text: `Possible attack: ${security.formSends} form submissions in the last hour. Check the contact, pitch and application tables in Supabase, and consider Attack Challenge Mode in Vercel's Firewall.` });
  }
  if (security.guestComments >= config.guestCommentsPerHour) {
    problems.push({ key: 'comment-flood', text: `Possible attack: ${security.guestComments} guest comments in the last hour. Check https://foxandlion.pub/moderation.` });
  }
  if (facts.failingSources.length) {
    problems.push({
      key: 'sources-failing', repeatHours: config.repeatHoursSources,
      text: `Sources failing repeatedly: ${facts.failingSources.map((s) => `${s.source_key} (${s.last_error || 'error'})`).join('; ')}`,
    });
  }
  return problems;
}

// store: see lib/tracker/store.mjs. mailer: see lib/tracker/mail.mjs.
export async function runAlerts({ store, mailer, now = new Date(), options = {} }) {
  const config = { ...DEFAULTS, ...options };
  const facts = await store.getAlertFacts(now, config);
  // Optional: a failure to read these must not stop the other alerts.
  facts.security = await store.getSecurityFacts?.(now).catch(() => null);
  const problems = findProblems(facts, now, config);

  const due = [];
  for (const p of problems) {
    const last = await store.getAlertLastSent(p.key);
    if (!last || hoursSince(last, now) >= (p.repeatHours || config.repeatHours)) due.push(p);
  }
  if (!due.length) return { sent: false, problems: problems.length, due: 0 };

  await mailer.send({
    subject: `Tracker alert: ${due.length} problem${due.length === 1 ? '' : 's'}`,
    text: `${due.map((p) => `- ${p.text}`).join('\n\n')}\n\nThis alert repeats every ${config.repeatHours} hours while a problem lasts.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:640px;font-size:14px;line-height:1.45"><ul>${due.map((p) => `<li style="margin-bottom:10px">${h(p.text)}</li>`).join('')}</ul><p style="color:#888;font-size:12px">This alert repeats every ${config.repeatHours} hours while a problem lasts.</p></div>`,
  });
  for (const p of due) await store.saveAlertSent(p.key, now);
  return { sent: true, problems: problems.length, due: due.length, keys: due.map((p) => p.key) };
}
