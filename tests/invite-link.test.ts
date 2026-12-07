import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));
vi.mock('expo-linking', () => ({ createURL: (p: string) => `teamhome://${p}` }));

const { inviteUrl, parseInviteCode, shareMessage } = await import('../src/invite/link');

describe('invite links (FR9)', () => {
  it('builds a link from the code', () => {
    expect(inviteUrl('K7Q2MF', 'https://teamhome.app/')).toBe('https://teamhome.app/join/K7Q2MF');
    expect(inviteUrl('K7Q2MF', '')).toBe('teamhome://join/K7Q2MF');
  });

  it('reads the code back from any form of the link', () => {
    expect(parseInviteCode('https://teamhome.app/join/K7Q2MF')).toBe('K7Q2MF');
    expect(parseInviteCode('teamhome://join/k7q2mf')).toBe('K7Q2MF');
    expect(parseInviteCode('exp://192.168.1.4:8081/--/join/K7Q2MF?x=1')).toBe('K7Q2MF');
    expect(parseInviteCode('https://teamhome.app/?invite=K7Q2MF')).toBe('K7Q2MF');
  });

  it('ignores links that are not invites', () => {
    expect(parseInviteCode('teamhome://commitment/abc')).toBeNull();
    expect(parseInviteCode('teamhome://join/K7Q2M')).toBeNull();
    expect(parseInviteCode('teamhome://join/K7Q2MFX')).toBeNull();
    expect(parseInviteCode('teamhome://join/K7Q0MF')).toBeNull(); // 0 is never used in codes
    expect(parseInviteCode(null)).toBeNull();
  });

  it('the share message carries the link and the code', () => {
    const m = shareMessage('K7Q2MF', 'Priya');
    expect(m).toContain('Priya invited you to TeamHome');
    expect(m).toContain('/join/K7Q2MF');
    expect(m).toContain('K7Q2MF');
  });
});
