import Svg, { Circle, Path } from 'react-native-svg';

type P = { size?: number; color?: string; strokeWidth?: number };

const base = (size: number) => ({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none' as const });

export const Back = ({ size = 20, color = '#25302B' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2.2} strokeLinecap="round">
    <Path d="M15 6l-6 6 6 6" />
  </Svg>
);
export const Chevron = ({ size = 18, color = '#fff' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2} strokeLinecap="round">
    <Path d="M9 6l6 6-6 6" />
  </Svg>
);
export const Close = ({ size = 20, color = '#25302B' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2.2} strokeLinecap="round">
    <Path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);
export const Check = ({ size = 18, color = '#fff' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2.4} strokeLinecap="round">
    <Path d="M5 12l5 5 9-10" />
  </Svg>
);
export const Swap = ({ size = 12, color = '#8F412A' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2.4} strokeLinecap="round">
    <Path d="M4 8h14l-4-4M20 16H6l4 4" />
  </Svg>
);
export const OpenCircle = ({ size = 11, color = '#643F00' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 12 12">
    <Circle cx={6} cy={6} r={4.5} fill="none" stroke={color} strokeWidth={1.8} />
  </Svg>
);
export const Clock = ({ size = 14, color = '#5D6B64' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2.2} strokeLinecap="round">
    <Circle cx={12} cy={12} r={9} />
    <Path d="M12 7v5l3 2" />
  </Svg>
);
export const ListIcon = ({ size = 24, color = '#25302B' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2} strokeLinecap="round">
    <Path d="M4 6h16M4 12h16M4 18h10" />
  </Svg>
);
export const InboxIcon = ({ size = 24, color = '#25302B' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M3 13l3-8h12l3 8v6H3z" />
    <Path d="M3 13h5l1 2h6l1-2h5" />
  </Svg>
);
export const Plus = ({ size = 16, color = '#fff' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2.6} strokeLinecap="round">
    <Path d="M12 5v14M5 12h14" />
  </Svg>
);
export const PersonIcon = ({ size = 24, color = '#25302B' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2} strokeLinecap="round">
    <Circle cx={12} cy={8} r={4} />
    <Path d="M4 21c1-4 4-6 8-6s7 2 8 6" />
  </Svg>
);
export const Pin = ({ size = 14, color = '#5D6B64' }: P) => (
  <Svg {...base(size)} stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11z" />
    <Circle cx={12} cy={10} r={2.5} />
  </Svg>
);
export const Logo = ({ size = 32 }: P) => (
  <Svg width={size} height={size} viewBox="0 0 32 32">
    <Circle cx={12} cy={16} r={9} fill="none" stroke="#3E5C52" strokeWidth={3} />
    <Circle cx={20} cy={16} r={9} fill="none" stroke="#7FA393" strokeWidth={3} />
  </Svg>
);
