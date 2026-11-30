import crypto from 'node:crypto';
import { Appointment } from '../appointments/appointment.model.js';
import { QueueSession } from '../queue/queueSession.model.js';
import { Setting } from '../settings/setting.model.js';
import { sendEmail } from './email.service.js';
import { sendSms, sendWhatsApp } from './sms.service.js';
import { Notification } from './notification.model.js';

const esc = (v = '') => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = async (key, fallback) => {
  const n = Number(await Setting.get(key, fallback));
  return Number.isFinite(n) ? n : fallback;
};

const enabled = async () => (await Setting.get('notify_auto_enabled', true)) === true;

const label = (a) => a.tokenLabel || (a.tokenNumber ? `#${a.tokenNumber}` : String(a._id).slice(-6));

/**
 * Send one message to every channel the customer has contact details for and
 * the admin has enabled. Every attempt is logged in notificationLogs.
 * Never throws — notifications must not break queue operations.
 */
export const dispatchToCustomer = async (appointment, { category, subject, text, metadata = {} }) => {
  const html = `<p>Hello ${esc(appointment.customerName || 'there')},</p><p>${esc(text)}</p>`;
  const attempts = [];

  if (appointment.customerEmail) {
    attempts.push(['email', appointment.customerEmail, () => sendEmail({ to: appointment.customerEmail, subject, html, text })]);
  }
  if (appointment.customerPhone) {
    if ((await Setting.get('sms_enabled', false)) === true) {
      attempts.push(['sms', appointment.customerPhone, () => sendSms({ to: appointment.customerPhone, message: text })]);
    }
    if ((await Setting.get('whatsapp_enabled', false)) === true) {
      attempts.push(['whatsapp', appointment.customerPhone, () => sendWhatsApp({ to: appointment.customerPhone, message: text })]);
    }
  }

  for (const [channel, recipient, send] of attempts) {
    let status = 'sent';
    let errorMessage;
    let providerMessageId;
    try {
      const result = await send();
      if (result?.mocked) status = 'mocked';
      providerMessageId = result?.sid || result?.messageId;
    } catch (error) {
      status = 'failed';
      errorMessage = error.message;
      console.error(`[Notify] ${category} via ${channel} failed for ${appointment._id}:`, error.message);
    }
    try {
      await Notification.create({
        appointmentId: appointment._id,
        userId: appointment.userId,
        channel,
        category,
        recipient,
        subject,
        message: text,
        status,
        sentAt: status === 'failed' ? undefined : new Date(),
        providerMessageId,
        errorMessage,
        metadata,
      });
    } catch (error) {
      console.error('[Notify] Could not log notification:', error.message);
    }
  }
  return attempts.length;
};

/**
 * Atomically claim a "notified" flag so a customer is only messaged once per
 * event even when several triggers (queue actions + scheduler) race.
 * `repeatAfterMinutes` lets the flag be re-claimed after a cooldown.
 */
const claim = async (id, field, extraFilter = {}, repeatAfterMinutes = null) => {
  const unset = { [field]: { $exists: false } };
  const nullish = { [field]: null };
  const cond = [unset, nullish];
  if (repeatAfterMinutes) cond.push({ [field]: { $lt: new Date(Date.now() - repeatAfterMinutes * 60000) } });
  return Appointment.findOneAndUpdate(
    { _id: id, ...extraFilter, $or: cond },
    { $set: { [field]: new Date() } },
    { new: true },
  );
};

const sortWaiting = async (scope) => {
  const strategy = await Setting.get('queue_priority_strategy', 'FIFO');
  const order = strategy === 'Priority-Based'
    ? { priorityScore: 1, tokenNumber: 1, queueJoinedAt: 1 }
    : { tokenNumber: 1, queueJoinedAt: 1 };
  return Appointment.find({ ...scope, status: 'queued', tokenNumber: { $gt: 0 } }).sort(order);
};

const scopeOf = ({ providerId, queueDate, branchCode }) => ({
  providerId,
  queueDate,
  ...(branchCode ? { branchCode } : {}),
});

/** "Your turn is approaching" for everyone within N places of the counter. */
export const notifyApproachingTurns = async (scopeInput) => {
  if (!(await enabled())) return 0;
  const scope = scopeOf(scopeInput);
  const ahead = await num('notify_approaching_positions', 2);
  const perPerson = await num('service_default_duration_minutes', 15);
  const waiting = await sortWaiting(scope);
  let sent = 0;
  for (let i = 0; i < Math.min(ahead, waiting.length); i += 1) {
    const claimed = await claim(waiting[i]._id, 'approachingNotifiedAt', { status: 'queued' });
    if (!claimed) continue;
    const eta = i * perPerson;
    const text = i === 0
      ? `Your turn is next! Token ${label(claimed)} will be called shortly — please be ready near the counter.`
      : `Your turn is approaching. ${i} ${i === 1 ? 'person is' : 'people are'} ahead of token ${label(claimed)} (about ${eta} min). Please make your way to the counter.`;
    sent += await dispatchToCustomer(claimed, {
      category: 'queue_approaching',
      subject: 'Smart Queue — Your turn is approaching',
      text,
      metadata: { position: i + 1, etaMinutes: eta },
    });
  }
  return sent;
};

/** Tell a customer their token has just been called. */
export const notifyCalled = async (appointment) => {
  if (!(await enabled()) || !appointment) return 0;
  const claimed = await claim(appointment._id, 'calledNotifiedAt');
  if (!claimed) return 0;
  const counter = claimed.assignedCounterNumber ? ` Please go to counter ${claimed.assignedCounterNumber}.` : ' Please proceed to the counter.';
  return dispatchToCustomer(claimed, {
    category: 'queue_called',
    subject: 'Smart Queue — It is your turn',
    text: `Token ${label(claimed)} is being called now.${counter}`,
  });
};

/** Delay notice to everyone currently waiting (e.g. queue paused). */
export const notifyQueueDelay = async (scopeInput, reason = 'The queue has been temporarily paused.') => {
  if (!(await enabled())) return 0;
  if ((await Setting.get('notify_delay_enabled', true)) !== true) return 0;
  const scope = scopeOf(scopeInput);
  const waiting = await sortWaiting(scope);
  let sent = 0;
  for (const appt of waiting) {
    const claimed = await claim(appt._id, 'delayNotifiedAt', { status: 'queued' }, 30);
    if (!claimed) continue;
    sent += await dispatchToCustomer(claimed, {
      category: 'queue_delay',
      subject: 'Smart Queue — Delay notice',
      text: `${reason} Token ${label(claimed)} may be delayed. We apologise for the inconvenience and will update you when service resumes.`,
      metadata: { reason },
    });
  }
  return sent;
};

/** Checked-in customers whose slot passed long ago are running behind. */
const notifyOverdueWaiting = async () => {
  if ((await Setting.get('notify_delay_enabled', true)) !== true) return 0;
  const grace = await num('notify_delay_grace_minutes', 10);
  const cutoff = new Date(Date.now() - grace * 60000);
  const late = await Appointment.find({
    status: 'queued',
    hasScheduledTime: true,
    scheduledStart: { $lt: cutoff },
    $or: [{ delayNotifiedAt: null }, { delayNotifiedAt: { $exists: false } }],
  }).limit(200);
  let sent = 0;
  for (const appt of late) {
    const claimed = await claim(appt._id, 'delayNotifiedAt', { status: 'queued' });
    if (!claimed) continue;
    const wait = claimed.estimatedWaitMinutes ? ` Estimated additional wait: about ${claimed.estimatedWaitMinutes} minutes.` : '';
    sent += await dispatchToCustomer(claimed, {
      category: 'queue_delay',
      subject: 'Smart Queue — Running behind schedule',
      text: `We are running behind schedule and your appointment (token ${label(claimed)}) will start later than planned.${wait} Thank you for your patience.`,
    });
  }
  return sent;
};

/** Appointment reminders ahead of the scheduled start. */
const notifyReminders = async () => {
  const lead = await num('notify_reminder_minutes', 60);
  if (lead <= 0) return 0;
  const now = new Date();
  const due = await Appointment.find({
    status: 'confirmed',
    hasScheduledTime: true,
    scheduledStart: { $gt: now, $lte: new Date(now.getTime() + lead * 60000) },
    $or: [{ reminderSentAt: null }, { reminderSentAt: { $exists: false } }],
  }).populate('providerId', 'name').limit(200);
  let sent = 0;
  for (const appt of due) {
    const claimed = await claim(appt._id, 'reminderSentAt', { status: 'confirmed' });
    if (!claimed) continue;
    const when = claimed.scheduledStart.toLocaleString();
    const where = appt.providerId?.name ? ` at ${appt.providerId.name}` : '';
    sent += await dispatchToCustomer(claimed, {
      category: 'appointment_reminder',
      subject: 'Smart Queue — Appointment reminder',
      text: `Reminder: your appointment${where} is scheduled for ${when}. Token ${label(claimed)}. Please arrive on time and check in with your QR code.`,
    });
  }
  return sent;
};

/**
 * Nudge confirmed-but-not-checked-in customers, with a message that matches how
 * busy the live queue is right now (quiet / moderate / peak).
 */
export const notifyCheckInNudges = async (session) => {
  const scope = scopeOf(session);
  const lowMax = await num('notify_low_load_max_waiting', 3);
  const peakMin = await num('notify_peak_min_waiting', 8);
  const windowMin = await num('notify_nudge_window_minutes', 120);
  const cooldown = await num('notify_nudge_cooldown_minutes', 90);
  const perPerson = await num('service_default_duration_minutes', 15);

  const waitingCount = await Appointment.countDocuments({ ...scope, status: 'queued', tokenNumber: { $gt: 0 } });
  const eta = waitingCount * perPerson;
  const level = waitingCount <= lowMax ? 'low' : waitingCount >= peakMin ? 'peak' : 'moderate';

  const now = new Date();
  const candidates = await Appointment.find({
    ...scope,
    status: 'confirmed',
    tokenNumber: { $gt: 0 },
    $or: [
      { hasScheduledTime: false },
      { scheduledStart: { $lte: new Date(now.getTime() + windowMin * 60000) } },
    ],
  }).limit(200);

  let sent = 0;
  for (const appt of candidates) {
    const claimed = await claim(appt._id, 'checkInNudgeAt', { status: 'confirmed' }, cooldown);
    if (!claimed) continue;
    const t = label(claimed);
    let text;
    let subject;
    if (level === 'low') {
      subject = 'Smart Queue — Quiet right now, good time to check in';
      text = `The queue is quiet right now (${waitingCount} waiting, about ${eta} min). It is a good time to arrive and check in with your QR code for token ${t}.`;
    } else if (level === 'moderate') {
      subject = 'Smart Queue — Please check in for your appointment';
      text = `Your token ${t} is confirmed but you have not checked in yet. The queue is moderately busy (${waitingCount} waiting, about ${eta} min). Please arrive and scan your QR code to secure your place.`;
    } else {
      subject = 'Smart Queue — Peak hours, plan your arrival';
      text = `We are in peak hours: ${waitingCount} customers are waiting (about ${eta} min). Your token ${t} is confirmed. Please check in with your QR code as soon as you arrive so you keep your place — we will alert you again when your turn is near.`;
    }
    sent += await dispatchToCustomer(claimed, {
      category: 'checkin_reminder',
      subject,
      text,
      metadata: { loadLevel: level, waitingCount, etaMinutes: eta },
    });
  }
  return sent;
};

/**
 * After an appointment completes, send the customer a one-time link to an
 * optional feedback form. Safe to call repeatedly: only the first call sends.
 */
export const notifyFeedbackRequest = async (appointmentOrId) => {
  if (!(await enabled())) return 0;
  if ((await Setting.get('notify_feedback_enabled', true)) !== true) return 0;
  const id = appointmentOrId?._id || appointmentOrId;
  const rawToken = crypto.randomBytes(24).toString('hex');
  const claimed = await Appointment.findOneAndUpdate(
    { _id: id, status: 'completed', $or: [{ feedbackRequestedAt: null }, { feedbackRequestedAt: { $exists: false } }] },
    { $set: { feedbackRequestedAt: new Date(), feedbackTokenHash: crypto.createHash('sha256').update(rawToken).digest('hex') } },
    { new: true },
  ).populate('providerId', 'name');
  if (!claimed) return 0;
  const origin = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').replace(/[/]+$/, '');
  const link = `${origin}/feedback/${rawToken}`;
  const where = claimed.providerId?.name ? ` at ${claimed.providerId.name}` : '';
  return dispatchToCustomer(claimed, {
    category: 'feedback_request',
    subject: 'Smart Queue — How was your visit?',
    text: `Thank you for visiting${where}. Your appointment is complete. We would love your feedback (optional, takes 30 seconds): ${link}`,
  });
};

/** Picks up completions from any code path (queue, admin status change). */
const notifyCompletedAppointments = async () => {
  if ((await Setting.get('notify_feedback_enabled', true)) !== true) return 0;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const done = await Appointment.find({
    status: 'completed',
    updatedAt: { $gte: since },
    $or: [{ feedbackRequestedAt: null }, { feedbackRequestedAt: { $exists: false } }],
  }).select('_id').limit(100).lean();
  let sent = 0;
  for (const a of done) sent += await notifyFeedbackRequest(a._id);
  return sent;
};

/** Called every minute by the scheduler. */
export const processQueueNotifications = async () => {
  if (!(await enabled())) return;
  try { await notifyReminders(); } catch (e) { console.error('[Notify] reminders failed:', e); }
  try { await notifyCompletedAppointments(); } catch (e) { console.error('[Notify] feedback requests failed:', e); }
  try { await notifyOverdueWaiting(); } catch (e) { console.error('[Notify] overdue failed:', e); }
  try {
    const sessions = await QueueSession.find({ status: 'open' }).lean();
    for (const s of sessions) {
      const sc = { providerId: s.providerId, queueDate: s.queueDate, branchCode: s.branchCode };
      await notifyApproachingTurns(sc);
      await notifyCheckInNudges(sc);
    }
  } catch (e) { console.error('[Notify] approaching failed:', e); }
};

/** Fire-and-forget helper for queue actions. */
export const fireAndForget = (fn) => {
  Promise.resolve().then(fn).catch((e) => console.error('[Notify] async notification failed:', e));
};
