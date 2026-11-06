import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { color as palette } from './theme.ts';

// The first nine glyphs reproduce Design's editable outline icon family
// (mobile-marketplace/assets/icons/*.svg). The rest are drawn in the same
// 24px grid, 1.7 stroke, round caps. Icons are UI glyphs, not Paid logos.
const glyphs = {
  home: <Path d="m3 10 9-7 9 7v11h-7v-7h-4v7H3z" />,
  requests: <><Rect x={5} y={3} width={14} height={18} rx={3} /><Path d="M9 8h6M9 12h6M9 16h4" /></>,
  inbox: <Path d="M3 3h18v14h-5l-4 4-4-4H3zM7 7h10M7 11h7" />,
  services: <><Rect x={3} y={3} width={7} height={7} rx={2} /><Rect x={14} y={3} width={7} height={7} rx={2} /><Rect x={3} y={14} width={7} height={7} rx={2} /><Rect x={14} y={14} width={7} height={7} rx={2} /></>,
  jobs: <><Rect x={3} y={7} width={18} height={14} rx={3} /><Path d="M8 7V3h8v4m-13 6h18" /></>,
  account: <><Circle cx={12} cy={7} r={4} /><Path d="M4 22v-3a8 8 0 0 1 16 0v3" /></>,
  search: <><Circle cx={10.5} cy={10.5} r={6.5} /><Path d="m16 16 5 5" /></>,
  back: <Path d="m14 5-7 7 7 7M7 12h14" />,
  check: <Path d="m5 12 5 5L20 6" />,
  chevron: <Path d="m9 5 7 7-7 7" />,
  close: <Path d="M6 6l12 12M18 6 6 18" />,
  plus: <Path d="M12 5v14M5 12h14" />,
  pin: <><Path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><Circle cx={12} cy={9.5} r={2.5} /></>,
  globe: <><Circle cx={12} cy={12} r={9} /><Path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" /></>,
  store: <Path d="M4 10v10h16V10M3 10l2-6h14l2 6M3 10c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3M10 20v-5h4v5" />,
  bell: <Path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" />,
  chat: <Path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5" />,
  clock: <><Circle cx={12} cy={12} r={9} /><Path d="M12 7v5l3 2" /></>,
  alert: <><Path d="M12 3 2 20h20z" /><Path d="M12 10v4M12 17h.01" /></>,
  info: <><Circle cx={12} cy={12} r={9} /><Path d="M12 11v5M12 8h.01" /></>,
  edit: <Path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />,
  swap: <Path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />,
  shield: <Path d="M12 3 4 6v6c0 4.5 3.4 8.2 8 9 4.6-.8 8-4.5 8-9V6z" />,
  logout: <Path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11" />,
  filter: <Path d="M4 6h16M7 12h10M10 18h4" />,
  sparkle: <Path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />,
  send: <Path d="M4 12 20 4l-6 16-3-7z" />,
} as const;
export type IconName = keyof typeof glyphs;

export function Icon({ name, size = 22, color = palette.ink, strokeWidth = 1.7 }: { name: IconName; size?: number; color?: string; strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" accessible={false} pointerEvents="none">
      {glyphs[name]}
    </Svg>
  );
}
