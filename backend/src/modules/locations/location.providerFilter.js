import { Location } from './location.model.js';

/**
 * Every Location is backed by a mirror Provider (the queue engine runs on Providers).
 * Providers with no active Location are leftovers (deleted/seed data) and must not
 * appear in location filters or booking lists.
 */
export const activeLocationProviderFilter = async () => {
  const locations = await Location.find({ isActive: true }).select('providerId code').lean();
  const ids = locations.map((l) => l.providerId).filter(Boolean);
  const codes = locations.map((l) => l.code).filter(Boolean);
  return {
    isActive: true,
    $or: [{ _id: { $in: ids } }, { code: { $in: codes } }],
  };
};
