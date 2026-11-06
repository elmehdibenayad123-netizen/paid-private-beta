// Paid rebuild tokens. Brand colours from Design's VISUAL_DIRECTION.md.
export const color = {
  forest: '#10372F',
  // Matches the opaque background of PAID_Logo_Deep_Green.png so the lockup blends into the header.
  header: '#0E2F2C',
  forestSoft: '#E3ECE6',
  lime: '#D1F45B',
  limeSoft: '#F1FAD2',
  canvas: '#F5F7F1',
  surface: '#FFFFFF',
  ink: '#193C2F',
  muted: '#586E60',
  line: '#E1E7DC',
  inputBorder: '#7C9075',
  error: '#A33D29',
  errorSoft: '#FBE9E4',
  warn: '#7A5300',
  warnSoft: '#FCF1D8',
  success: '#2B6A3E',
  successSoft: '#E2F2E5',
  info: '#24527A',
  infoSoft: '#E5EEF7',
  onForest: '#FFFFFF',
  onForestMuted: '#B9CBC2',
} as const;

export const papers: Record<string, string> = {
  cleaning: '#E2F1E9', repairs: '#E4EBF3', creative: '#EDE8F5', business: '#E9EFDC', learning: '#FAEED6', care: '#F5E7EB',
  'state-work': '#EEF1EA', 'state-search': '#EEF1EA',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;
export const radius = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 } as const;

export const type = {
  display: { fontSize: 28, lineHeight: 34, fontWeight: '800' as const, letterSpacing: -0.4 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '800' as const, letterSpacing: -0.2 },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '700' as const },
  body: { fontSize: 16, lineHeight: 23, fontWeight: '400' as const },
  bodyStrong: { fontSize: 16, lineHeight: 23, fontWeight: '600' as const },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '500' as const },
  tiny: { fontSize: 12, lineHeight: 16, fontWeight: '600' as const },
};
export type TypeVariant = keyof typeof type;

export const shadow = {
  card: { shadowColor: '#10372F', shadowOpacity: 0.07, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  raised: { shadowColor: '#10372F', shadowOpacity: 0.14, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
};
export const CONTENT_MAX = 720;
/** Composed marketplace layouts (Home, service detail) on wide screens. */
export const WIDE_MAX = 1180;
export const BREAK = { medium: 640, wide: 960 } as const;
export const CONTROL_HEIGHT = 52;
