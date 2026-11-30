import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { protect, authorizePermission } from '../../middlewares/auth.middleware.js';
import { getFeedbackForm, submitFeedback, listFeedback, markReviewed } from './feedback.controller.js';

const router = Router();

const publicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { message: 'Too many requests. Please try again shortly.' },
});

// Public (secured by the one-time link token sent to the customer)
router.get('/form/:token', publicLimiter, getFeedbackForm);
router.post('/form/:token', publicLimiter, submitFeedback);

// Admin panel
router.get('/', protect, authorizePermission('appointments.view'), listFeedback);
router.patch('/:id/reviewed', protect, authorizePermission('appointments.manage'), markReviewed);

export default router;
