import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Feedback } from './feedback.model.js';
import { Appointment } from '../appointments/appointment.model.js';

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const findByToken = async (token) => {
  if (!token || typeof token !== 'string' || token.length < 20 || token.length > 128) return null;
  return Appointment.findOne({ feedbackTokenHash: hashToken(token), status: 'completed' })
    .select('+feedbackTokenHash')
    .populate('providerId', 'name');
};

// GET /api/feedback/form/:token  (public)
export const getFeedbackForm = async (req, res, next) => {
  try {
    const appointment = await findByToken(req.params.token);
    if (!appointment) return res.status(404).json({ message: 'This feedback link is invalid or has expired.' });
    const existing = await Feedback.exists({ appointmentId: appointment._id });
    return res.json({
      customerName: appointment.customerName,
      service: appointment.providerId?.name || 'our service',
      completedAt: appointment.completedAt || appointment.updatedAt,
      alreadySubmitted: Boolean(existing),
    });
  } catch (error) { next(error); }
};

// POST /api/feedback/form/:token  { rating, comment? }  (public)
export const submitFeedback = async (req, res, next) => {
  try {
    const appointment = await findByToken(req.params.token);
    if (!appointment) return res.status(404).json({ message: 'This feedback link is invalid or has expired.' });

    const rating = Number(req.body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ message: 'Please choose a rating from 1 to 5.' });
    }
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 2000) : '';

    try {
      await Feedback.create({
        appointmentId: appointment._id,
        userId: appointment.userId,
        providerId: appointment.providerId._id,
        customerName: appointment.customerName,
        rating,
        comment: comment || undefined,
        flaggedAsComplaint: rating <= 2,
      });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ message: 'Feedback has already been submitted. Thank you!' });
      throw error;
    }
    return res.status(201).json({ message: 'Thank you for your feedback!' });
  } catch (error) { next(error); }
};

// GET /api/feedback?rating=&providerId=&reviewed=&page=  (admin)
export const listFeedback = async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const filter = {};
    const rating = Number(req.query.rating);
    if (Number.isInteger(rating) && rating >= 1 && rating <= 5) filter.rating = rating;
    if (req.query.providerId && mongoose.isValidObjectId(req.query.providerId)) filter.providerId = new mongoose.Types.ObjectId(req.query.providerId);
    if (req.query.reviewed === 'true') filter.isReviewed = true;
    if (req.query.reviewed === 'false') filter.isReviewed = false;
    if (req.query.complaints === 'true') filter.flaggedAsComplaint = true;

    const [items, total, agg, distribution] = await Promise.all([
      Feedback.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
        .populate('providerId', 'name').populate('appointmentId', 'tokenLabel scheduledStart customerEmail').lean(),
      Feedback.countDocuments(filter),
      Feedback.aggregate([{ $match: filter }, { $group: { _id: null, avg: { $avg: '$rating' }, unreviewed: { $sum: { $cond: ['$isReviewed', 0, 1] } }, complaints: { $sum: { $cond: ['$flaggedAsComplaint', 1, 0] } } } }]),
      Feedback.aggregate([{ $match: filter }, { $group: { _id: '$rating', count: { $sum: 1 } } }]),
    ]);
    const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    distribution.forEach((d) => { dist[d._id] = d.count; });
    return res.json({
      items, total, page, pages: Math.max(1, Math.ceil(total / limit)),
      stats: {
        average: Math.round((agg[0]?.avg || 0) * 10) / 10,
        unreviewed: agg[0]?.unreviewed || 0,
        complaints: agg[0]?.complaints || 0,
        distribution: dist,
      },
    });
  } catch (error) { next(error); }
};

// PATCH /api/feedback/:id/reviewed  { reviewed }  (admin)
export const markReviewed = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid feedback id.' });
    const reviewed = req.body?.reviewed !== false;
    const updated = await Feedback.findByIdAndUpdate(
      req.params.id,
      { $set: { isReviewed: reviewed, reviewedBy: reviewed ? req.user?._id : undefined, reviewedAt: reviewed ? new Date() : undefined } },
      { new: true },
    );
    if (!updated) return res.status(404).json({ message: 'Feedback not found.' });
    return res.json(updated);
  } catch (error) { next(error); }
};
