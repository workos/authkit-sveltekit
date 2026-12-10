import { describe, it, expect, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { getPKCECookieNameForState } from '@workos/authkit-session';
import { createAuthKitHandle } from '../hooks.js';
import { createHandleCallback, createSignOut } from '../server/auth.js';

type AuthKitInstance = Parameters<typeof createAuthKitHandle>[0];
type Route = (event: RequestEvent) => Response | Promise<Response>;

const ORIGIN = 'https://app.example';
const STATE = 'xyz';
const VERIFIER_DELETE = `${getPKCECookieNameForState(STATE)}=; Path=/; Max-Age=0`;
const REFRESHED = 'wos-session=refreshed-session; Path=/; HttpOnly; Secure; SameSite=Lax';
const SIGNED_IN = 'wos-session=new-session; Path=/; HttpOnly; Secure; SameSite=Lax';
const CLEARED = 'wos-session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax';

function makeInstance(overrides: Partial<AuthKitInstance> = {}): AuthKitInstance {
  return {
    withAuth: vi.fn().mockResolvedValue({
      auth: { user: { id: 'user_test' }, sessionId: 'session_test' },
      refreshedSessionData: 'refreshed-session',
    }),
    saveSession: vi.fn().mockResolvedValue({ headers: { 'Set-Cookie': REFRESHED } }),
    signOut: vi.fn().mockResolvedValue({
      logoutUrl: 'https://auth.example/logout',
      headers: { 'Set-Cookie': CLEARED },
    }),
    handleCallback: vi.fn().mockResolvedValue({
      returnPathname: '/dashboard',
      headers: { 'Set-Cookie': [SIGNED_IN, VERIFIER_DELETE] },
    }),
    ...overrides,
  } as unknown as AuthKitInstance;
}

async function runHandle(instance: AuthKitInstance, path: string, route: Route): Promise<Response> {
  const url = new URL(path, ORIGIN);
  const event = { url, request: new Request(url), locals: {} } as unknown as RequestEvent;
  return createAuthKitHandle(instance)()({ event, resolve: route });
}

describe('authKitHandle session cookies', () => {
  it('sets the refreshed session cookie when the route sets no cookie', async () => {
    const response = await runHandle(makeInstance(), '/dashboard', () => new Response('ok'));
    expect(response.headers.getSetCookie()).toEqual([REFRESHED]);
  });

  it('puts the refreshed session cookie before all route cookies', async () => {
    const others = ['theme=dark; Path=/', 'wos-session=1; Path=/admin', 'theme=dark; Path=/'];
    const response = await runHandle(makeInstance(), '/dashboard', () => {
      const routeResponse = new Response('ok', { headers: { 'Cache-Control': 'no-store' } });
      for (const other of others) routeResponse.headers.append('Set-Cookie', other);
      return routeResponse;
    });
    expect(response.headers.getSetCookie()).toEqual([REFRESHED, ...others]);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('puts the sign-out cookie after the refreshed session cookie', async () => {
    const instance = makeInstance();
    const response = await runHandle(instance, '/auth/logout', createSignOut(instance));
    expect(response.headers.getSetCookie()).toEqual([REFRESHED, CLEARED]);
    expect(response.headers.get('Location')).toBe('https://auth.example/logout');
  });

  it('puts the callback cookies after the refreshed session cookie', async () => {
    const instance = makeInstance();
    const response = await runHandle(
      instance,
      `/auth/callback?code=abc&state=${STATE}`,
      createHandleCallback(instance)(),
    );
    expect(response.headers.getSetCookie()).toEqual([REFRESHED, SIGNED_IN, VERIFIER_DELETE]);
  });

  it('returns the route response unchanged when there is no refresh', async () => {
    const instance = makeInstance({
      withAuth: vi.fn().mockResolvedValue({ auth: { user: { id: 'user_test' }, sessionId: 'session_test' } }),
    });
    const routeResponse = new Response('ok', { headers: { 'Set-Cookie': 'theme=dark; Path=/' } });
    const response = await runHandle(instance, '/dashboard', () => routeResponse);
    expect(response).toBe(routeResponse);
    expect(response.headers.getSetCookie()).toEqual(['theme=dark; Path=/']);
    expect(instance.saveSession).not.toHaveBeenCalled();
  });
});
