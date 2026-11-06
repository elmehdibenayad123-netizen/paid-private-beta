import { papers } from './theme.ts';

// Original Design illustrations (byte-identical copies; see evidence/asset-import-receipt.json).
const small = {
  cleaning: require('../../assets/art/cleaning.png'),
  repairs: require('../../assets/art/repairs.png'),
  creative: require('../../assets/art/creative.png'),
  business: require('../../assets/art/business.png'),
  learning: require('../../assets/art/learning.png'),
  care: require('../../assets/art/care.png'),
  'state-work': require('../../assets/art/state-work.png'),
  'state-search': require('../../assets/art/state-search.png'),
};
const large: typeof small = {
  cleaning: require('../../assets/art/cleaning-detail.png'),
  repairs: require('../../assets/art/repairs-detail.png'),
  creative: require('../../assets/art/creative-detail.png'),
  business: require('../../assets/art/business-detail.png'),
  learning: require('../../assets/art/learning-detail.png'),
  care: require('../../assets/art/care-detail.png'),
  'state-work': require('../../assets/art/state-work-detail.png'),
  'state-search': require('../../assets/art/state-search-detail.png'),
};
export type ArtId = keyof typeof small;

// Server category text keeps its real name; only the illustration is looked up.
// Unknown categories fall back to the neutral work scene.
const byCategory: Record<string, ArtId> = {
  cleaning: 'cleaning', 'home maintenance': 'repairs', repairs: 'repairs', 'design & creative': 'creative',
  'business support': 'business', 'learning & lessons': 'learning', 'personal care': 'care',
};
export function artFor(category: string | null | undefined): ArtId {
  return (category && byCategory[category.trim().toLowerCase()]) || 'state-work';
}
export const artSource = (id: ArtId, detail = false) => (detail ? large : small)[id];
export const paperFor = (id: ArtId) => papers[id] || papers['state-work'];
