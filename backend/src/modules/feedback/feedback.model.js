import mongoose from 'mongoose';

const feedbackSchema = new mongoose.Schema(
  {
    // Optional: customers can submit through the emailed link without an account
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment' },
    providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider', required: true, index: true },
    customerName: { type: String, trim: true, maxlength: 150 },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, trim: true, maxlength: 2000 }, // optional
    sentimentScore: Number,
    sentimentLabel: { type: String, enum: ['positive', 'neutral', 'negative'] },
    flaggedAsComplaint: { type: Boolean, default: false, index: true },
    complaintCategories: [{ type: String, trim: true }],
    isAnonymous: { type: Boolean, default: false },
    isReviewed: { type: Boolean, default: false, index: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
  },
  { collection: 'feedback', timestamps: true },
);

feedbackSchema.index({ providerId: 1, createdAt: -1 });
feedbackSchema.index({ userId: 1, appointmentId: 1 });
// One feedback per appointment
feedbackSchema.index({ appointmentId: 1 }, { unique: true, partialFilterExpression: { appointmentId: { $type: 'objectId' } } });

export const Feedback = mongoose.model('Feedback', feedbackSchema);
