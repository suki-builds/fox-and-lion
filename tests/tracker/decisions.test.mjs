import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../lib/tracker/store.mjs';
import { applyApproval } from '../../lib/tracker/approvals.mjs';

// One row behind the few Supabase calls the decisions make. Like the trigger
// tracker_before_update (migration 0027), a write by the service role keeps the
// old value of any column already listed in locked_fields.
function fakeSupabase(row) {
  const write = (patch) => {
    const kept = Object.fromEntries((row.locked_fields || []).filter((c) => c !== 'locked_fields').map((c) => [c, row[c]]));
    Object.assign(row, patch, kept);
  };
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { ...row }, error: null }) }) }),
      update: (patch) => ({ eq: async () => { write(patch); return { error: null }; } }),
    }),
  };
}

const decide = (row, type, action) =>
  applyApproval(createStore(fakeSupabase(row)), { target_type: type, target_id: 'x', action });

test('a company can be rejected after approval, and approved again', async () => {
  const row = { status: 'pending', locked_fields: [] };
  await decide(row, 'company', 'approve');
  await decide(row, 'company', 'reject');
  assert.equal(row.status, 'rejected');
  await decide(row, 'company', 'approve');
  assert.equal(row.status, 'approved');
  assert.deepEqual(row.locked_fields, ['status']);
});

test('an event can be released after being hidden, and hidden again', async () => {
  const row = { held: true, held_reason: 'shadow mode', visibility: 'visible', locked_fields: [] };
  await decide(row, 'event', 'reject');
  await decide(row, 'event', 'approve');
  assert.equal(row.visibility, 'visible');
  assert.equal(row.held, false);
  await decide(row, 'event', 'reject');
  assert.equal(row.visibility, 'hidden');
});

test('an article can be published after rejection, and rejected after publication', async () => {
  const row = { status: 'draft', hold_reason: null, published_at: null, update_until: null, locked_fields: [] };
  await decide(row, 'article', 'reject');
  await decide(row, 'article', 'approve');
  assert.equal(row.status, 'published');
  assert.equal(row.hold_reason, null);
  await decide(row, 'article', 'reject');
  assert.equal(row.status, 'held');
});

test('a decision keeps locks on other columns, and the pipeline still cannot overwrite it', async () => {
  const row = { status: 'pending', name: 'Acme', locked_fields: ['name'] };
  await decide(row, 'company', 'approve');
  await fakeSupabase(row).from().update({ status: 'pending', name: 'Other' }).eq();
  assert.equal(row.status, 'approved');
  assert.equal(row.name, 'Acme');
});
